import express from 'express';
import { createEmailService } from './emailService.js';
import { createEmailWorkflows } from './emailWorkflows.js';
import { createNotificationScheduler } from './notificationScheduler.js';
import { createAuthService, createRequireAuth } from './auth.js';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
try {
  const env = await readFile(path.join(here, '..', '.env'), 'utf8');
  for (const line of env.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch (error) { if (error.code !== 'ENOENT') throw error; }
const dataPath = path.join(here, '..', 'data', 'db.json');
const app = express();
app.use(express.json({ limit: '32kb' }));

const activities = [
  { id: 'badminton-buddies', title: 'Badminton Buddies', category: 'Sports', location: 'Whitefield', startsAt: '2026-12-05T17:00:00+05:30', description: 'Meet new people and enjoy a friendly badminton session.' },
  { id: 'coffee-conversations', title: 'Coffee & Conversations', category: 'Hangout', location: 'Brookefield', startsAt: '2026-12-06T16:00:00+05:30', description: 'A relaxed coffee meetup to connect with new people.' },
  { id: 'beginner-art-workshop', title: 'Beginner Art Workshop', category: 'Workshops', location: 'Marathahalli', startsAt: '2026-12-12T11:00:00+05:30', description: 'Explore your creative side in a beginner-friendly session.' },
  { id: 'indie-music-evening', title: 'Indie Music Evening', category: 'Music', location: 'Indiranagar', startsAt: '2026-12-13T18:30:00+05:30', description: 'Discover local artists and enjoy a laid-back live set.' },
  { id: 'street-food-walk', title: 'Bengaluru Street Food Walk', category: 'Food', location: 'VV Puram', startsAt: '2026-12-19T17:30:00+05:30', description: 'Sample local favorites with a small group of food lovers.' },
  { id: 'sunrise-trail', title: 'Sunrise Nature Trail', category: 'Adventure', location: 'Nandi Hills', startsAt: '2026-12-20T05:30:00+05:30', description: 'Start the day outdoors on an easy guided hike.' },
  { id: 'tech-build-night', title: 'Community Build Night', category: 'Technology', location: 'Koramangala', startsAt: '2026-12-26T16:00:00+05:30', description: 'Bring an idea, meet makers, and build something together.' },
  { id: 'weekend-football', title: 'Weekend Football', category: 'Sports', location: 'HSR Layout', startsAt: '2026-12-27T08:00:00+05:30', description: 'A casual, all-levels game followed by breakfast.' },
];

let dbCache;
let dbLoadPromise;
async function loadDb() {
  if (dbCache) return dbCache;
  if (!dbLoadPromise) {
    dbLoadPromise = (async () => {
      try { return JSON.parse(await readFile(dataPath, 'utf8')); }
      catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return { users: [], searches: [], sentNotifications: [] };
      }
    })();
  }
  dbCache = await dbLoadPromise;
  dbCache.users ||= [];
  dbCache.searches ||= [];
  dbCache.sentNotifications ||= [];
  return dbCache;
}
let writeQueue = Promise.resolve();
function saveDb(db) {
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    await mkdir(path.dirname(dataPath), { recursive: true });
    const tempPath = `${dataPath}.${process.pid}.tmp`;
    await writeFile(tempPath, JSON.stringify(db, null, 2), { mode: 0o600 });
    await rename(tempPath, dataPath);
  });
  return writeQueue;
}
const normalized = (value = '') => value.toLowerCase().replace(/hangouts?/g, 'hangout').trim();
const isUpcoming = (activity) => new Date(activity.startsAt) > new Date();
function rankActivities(user, searches = []) {
  const interests = (user?.interests || []).map(normalized);
  const terms = searches.flatMap((search) => search.query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  return activities.filter(isUpcoming).map((activity) => {
    const haystack = `${activity.title} ${activity.category} ${activity.location} ${activity.description}`.toLowerCase();
    const category = normalized(activity.category);
    const interestScore = interests.some((interest) => category.includes(interest) || interest.includes(category)) ? 5 : 0;
    const searchScore = terms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0);
    const weekend = [0, 6].includes(new Date(activity.startsAt).getDay());
    const availabilityScore = user?.availability === 'Both' || (weekend && user?.availability === 'Weekends') || (!weekend && user?.availability === 'Weekdays') ? 2 : 0;
    return { ...activity, score: interestScore + searchScore + availabilityScore };
  }).sort((a, b) => b.score - a.score || new Date(a.startsAt) - new Date(b.startsAt));
}

const mailer = createEmailService();
const workflows = createEmailWorkflows({ saveDb, mailer, activities });
const auth = createAuthService({ loadDb, saveDb, mailer, workflows });
const requireAuth = createRequireAuth(auth);
const isDevelopment = process.env.NODE_ENV === 'development' || (!process.env.NODE_ENV && process.execArgv.includes('--watch'));

const publicUser = (user) => auth.getProfile(user);

async function authorizeOwnedProfile(req, res, user) {
  if (!user.passwordHash) return true;
  const identity = await auth.authenticate(req.get('authorization'));
  if (!identity) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  if (identity.user.id !== user.id) {
    res.status(403).json({ error: 'You cannot access another user’s data.' });
    return false;
  }
  return true;
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));
if (isDevelopment) {
  let lastEmailTestAt = 0;
  app.get('/api/email-test', async (req, res) => {
    const remoteAddress = req.socket.remoteAddress;
    const isLoopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress);
    if (!isLoopback) return res.status(404).json({ ok: false, error: 'Not found.' });
    if (!mailer.configured || !process.env.SMTP_USER) {
      return res.status(503).json({ ok: false, error: 'SMTP is not configured. Check backend/.env and restart the backend.' });
    }
    if (Date.now() - lastEmailTestAt < 60_000) {
      return res.status(429).json({ ok: false, error: 'Wait one minute before sending another test email.' });
    }
    lastEmailTestAt = Date.now();
    try {
      await mailer.verify();
      await mailer.send({
        to: process.env.SMTP_USER,
        subject: 'Nearby SMTP connection test',
        text: 'Your Nearby backend successfully connected to its configured SMTP server and sent this test email.',
        html: '<p>Your Nearby backend successfully connected to its configured SMTP server and sent this test email.</p>',
      });
      res.json({ ok: true, message: 'SMTP connection verified and test email sent to the configured SMTP user.' });
    } catch (error) {
      const code = ['EAUTH', 'ESOCKET', 'ECONNECTION', 'ETIMEDOUT', 'EDNS'].includes(error.code) ? error.code : 'SMTP_SEND_FAILED';
      console.error(`SMTP test failed (${code}).`);
      res.status(502).json({ ok: false, error: 'SMTP connection or email delivery failed. Check backend/.env and the backend logs.', code });
    }
  });
}
app.get('/api/activities', (_req, res) => res.json(activities.filter(isUpcoming)));
app.post('/api/register', async (req, res, next) => {
  try {
    const { name, email, ageGroup, availability, interests } = req.body || {};
    if (![name, email, ageGroup, availability].every((value) => typeof value === 'string' && value.trim()) || !Array.isArray(interests) || !interests.length) {
      return res.status(400).json({ error: 'Please complete all fields and choose at least one interest.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const db = await loadDb();
    if (db.users.some((user) => user.email === email.trim().toLowerCase() && user.passwordHash)) {
      return res.status(409).json({ error: 'This account uses password authentication. Sign in to update your profile.' });
    }
    const result = await workflows.registerUser(db, { name, email, ageGroup, availability, interests });
    res.status(result.created ? 201 : 200).json({ user: result.user, emailSent: result.emailSent, emailConfigured: result.emailConfigured });
  } catch (error) { next(error); }
});
app.post('/api/auth/register', async (req, res, next) => {
  try {
    if (!auth.configured) return res.status(503).json({ error: 'Authentication is not configured. Set JWT_SECRET in backend/.env.' });
    const result = await auth.register(await loadDb(), req.body || {});
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.post('/api/auth/login', async (req, res, next) => {
  try {
    const result = await auth.login(await loadDb(), req.body || {});
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.post('/api/auth/logout', requireAuth, async (req, res, next) => {
  try { res.json(await auth.logout(await loadDb(), req.authClaims)); }
  catch (error) { next(error); }
});
app.post('/api/auth/forgot-password', async (req, res, next) => {
  try {
    const result = await auth.forgotPassword(await loadDb(), req.body?.email);
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.post('/api/auth/reset-password', async (req, res, next) => {
  try {
    const result = await auth.resetPassword(await loadDb(), req.body || {});
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.get('/api/profile', requireAuth, async (req, res) => res.json({ user: auth.getProfile(req.authUser) }));
app.patch('/api/profile', requireAuth, async (req, res, next) => {
  try {
    const result = await auth.updateProfile(await loadDb(), req.authUser, req.body);
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.post('/api/verification/send-otp', async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!mailer.configured) return res.status(503).json({ error: 'Email verification is temporarily unavailable.' });
    const result = await workflows.sendOtp(await loadDb(), email);
    if (!result.accepted) return res.status(429).json({ error: 'Please wait before requesting another code.', retryAfterSeconds: result.retryAfterSeconds });
    if (result.notFound) return res.status(202).json({ message: 'If this address can be verified, a code has been sent.' });
    if (!result.sent) return res.status(503).json({ error: 'Email verification is temporarily unavailable.' });
    res.status(202).json({ message: 'If this address can be verified, a code has been sent.' });
  } catch (error) { next(error); }
});
app.post('/api/verification/verify-otp', async (req, res, next) => {
  try {
    const { email, otp } = req.body || {};
    if (typeof email !== 'string' || typeof otp !== 'string') return res.status(400).json({ error: 'Email and verification code are required.' });
    const result = await workflows.verifyOtp(await loadDb(), email, otp);
    res.status(result.verified ? 200 : 400).json({ verified: result.verified, attemptsRemaining: result.attemptsRemaining });
  } catch (error) { next(error); }
});
app.post('/api/activities/:activityId/register', async (req, res, next) => {
  try {
    const { userId } = req.body || {};
    if (typeof userId !== 'string' || !userId.trim()) return res.status(400).json({ error: 'A user ID is required.' });
    const db = await loadDb();
    const user = db.users.find((item) => item.id === userId);
    if (user && !(await authorizeOwnedProfile(req, res, user))) return;
    const result = await workflows.registerForActivity(db, userId, req.params.activityId);
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(result.duplicate ? 200 : 201).json({ registration: result.registration, activity: result.activity, emailSent: result.emailSent, emailConfigured: result.emailConfigured });
  } catch (error) { next(error); }
});
app.get('/api/recommendations/:userId', async (req, res, next) => {
  try {
    const db = await loadDb();
    const user = db.users.find((item) => item.id === req.params.userId);
    if (!user) return res.status(404).json({ error: 'Profile not found.' });
    if (!(await authorizeOwnedProfile(req, res, user))) return;
    const recentSearches = db.searches.filter((item) => item.userId === user.id).slice(-10).reverse();
    res.json({ user: publicUser(user), activities: rankActivities(user, recentSearches), recentSearches });
  } catch (error) { next(error); }
});
app.post('/api/searches', async (req, res, next) => {
  try {
    const { userId, query } = req.body || {};
    if (typeof query !== 'string' || query.trim().length < 2) return res.status(400).json({ error: 'Search must contain at least 2 characters.' });
    const db = await loadDb();
    if (userId && !db.users.some((item) => item.id === userId)) return res.status(404).json({ error: 'Profile not found.' });
    if (userId) {
      const user = db.users.find((item) => item.id === userId);
      if (!(await authorizeOwnedProfile(req, res, user))) return;
    }
    if (userId) {
      db.searches.push({ userId, query: query.trim().slice(0, 100), createdAt: new Date().toISOString() });
      db.searches = db.searches.slice(-5000);
      await saveDb(db);
    }
    const recentSearches = userId ? db.searches.filter((item) => item.userId === userId).slice(-10).reverse() : [];
    res.json({ activities: rankActivities(userId ? db.users.find((item) => item.id === userId) : null, userId ? recentSearches : [{ query: query.trim() }]), recentSearches });
  } catch (error) { next(error); }
});

const scheduler = createNotificationScheduler({ loadDb, saveDb, mailer, activities });
scheduler.start();

app.use((error, _req, res, _next) => {
  console.error(`API request failed (${error.code || 'REQUEST_ERROR'}).`);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
const port = Number(process.env.PORT || 3001);
app.listen(port, () => console.log(`Nearby API listening on http://localhost:${port}`));
