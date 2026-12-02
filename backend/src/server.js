import express from 'express';
import { createEmailService } from './emailService.js';
import { createEmailWorkflows } from './emailWorkflows.js';
import { createNotificationScheduler } from './notificationScheduler.js';
import { createAuthService, createRequireAuth } from './auth.js';
import { createDatabaseStore } from './database.js';
import { seedDemoActivities } from './seedActivities.js';
import { activitiesWithinPreferredDistance, recommendActivities } from './recommendations.js';
import { createActivity, updateActivity, deleteActivity, cancelActivityRegistration, setActivityReaction, markAttendance, saveFeedback, publicActivityListings } from './activityService.js';
import { registerActivityWithConfirmation, resendActivityRegistrationConfirmation, sendActivityRegistrationOtp, verifyActivityRegistrationOtp, registrationEmailKey } from './activityRegistrationService.js';
import { clearUserLocation, updateUserLocation } from './locationService.js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
const store = createDatabaseStore({ dataPath });
await store.connect();
const { loadDb, saveDb } = store;
const db = await loadDb();
for (const collection of ['users', 'activities', 'searches', 'activityRegistrations', 'interactions', 'sentNotifications', 'emailEvents', 'revokedTokens']) db[collection] ||= [];
const allowedRadiiKm = [2, 5, 10, 15, 25, 50];
let migratedProfileRadii = false;
for (const user of db.users) {
  if (allowedRadiiKm.includes(Number(user.preferredDistanceKm))) continue;
  const previous = Number(user.preferredDistanceKm) || 25;
  user.preferredDistanceKm = allowedRadiiKm.reduce((closest, radius) => Math.abs(radius - previous) < Math.abs(closest - previous) ? radius : closest, 25);
  migratedProfileRadii = true;
}
const seededActivities = seedDemoActivities(db);
if (migratedProfileRadii || seededActivities.inserted.length || seededActivities.repaired.length) await saveDb(db);
let activities = db.activities;
const app = express();
const allowedOrigins = new Set((process.env.FRONTEND_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((origin) => origin.trim()).filter(Boolean));
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(origin && allowedOrigins.has(origin) ? 204 : 403);
  next();
});
app.use(express.json({ limit: '32kb' }));
const normalized = (value = '') => value.toLowerCase().replace(/hangouts?/g, 'hangout').trim();
const isUpcoming = (activity) => new Date(activity.startsAt) > new Date();
function rankActivities(user, searches = []) {
  const interests = (user?.interests || []).map(normalized);
  const terms = searches.flatMap((search) => search.query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  return activities.filter((activity) => activity.status === 'published' && isUpcoming(activity)).map((activity) => {
    const haystack = `${activity.title} ${activity.category} ${activity.location} ${activity.venue} ${activity.address} ${activity.description}`.toLowerCase();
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
app.get('/api/activities', (req, res) => {
  const list = publicActivityListings(db, { category: req.query.category, search: req.query.search });
  res.json({ activities: list });
});
app.get('/api/activities/nearby', requireAuth, (req, res) => {
  const activities = activitiesWithinPreferredDistance({ user: req.authUser, activities: db.activities });
  res.json({ activities, preferredDistanceKm: Number(req.authUser.preferredDistanceKm) || 25, locationRequired: !req.authUser.location });
});
app.get('/api/activities/:activityId', (req, res) => {
  const activity = db.activities.find((item) => item.id === req.params.activityId && item.status === 'published' && isUpcoming(item));
  if (!activity) return res.status(404).json({ error: 'Activity not found.' });
  res.json({ activity: { ...activity, isFull: activity.participantCount >= activity.capacity } });
});
app.post('/api/activities', requireAuth, async (req, res, next) => {
  try {
    const result = createActivity(db, req.authUser, req.body || {});
    if (result.status !== 201) return res.status(result.status).json(result);
    await saveDb(db);
    res.status(201).json({ activity: result.activity });
  } catch (error) { next(error); }
});
app.get('/api/organizer/activities', requireAuth, (req, res) => {
  if (req.authUser.role !== 'organizer') return res.status(403).json({ error: 'Organizer access is required.' });
  res.json({ activities: db.activities.filter((item) => item.organizerId === req.authUser.id && item.status !== 'deleted') });
});
app.get('/api/activities/:activityId/participants', requireAuth, (req, res) => {
  const activity = db.activities.find((item) => item.id === req.params.activityId && item.status !== 'deleted');
  if (!activity) return res.status(404).json({ error: 'Activity not found.' });
  if (activity.organizerId !== req.authUser.id) return res.status(403).json({ error: 'You can only view participants for your activities.' });
  const participants = db.activityRegistrations.filter((item) => item.activityId === activity.id && ['registered', 'attended'].includes(item.status))
    .map((registration) => {
      const user = db.users.find((item) => item.id === registration.userId);
      // This contact data is returned only to the authenticated organizer who owns this activity.
      return user && { id: user.id, name: registration.attendee?.name || user.name, email: registration.attendee?.email || user.email, phone: registration.attendee?.phone || '', ageGroup: registration.attendee?.ageGroup || user.ageGroup || '', status: registration.status, registeredAt: registration.registeredAt };
    }).filter(Boolean);
  res.json({ participants, participantCount: activity.participantCount, capacity: activity.capacity });
});
app.patch('/api/activities/:activityId', requireAuth, async (req, res, next) => {
  try {
    const result = updateActivity(db, req.authUser, req.params.activityId, req.body || {});
    if (result.status !== 200) return res.status(result.status).json(result);
    await saveDb(db);
    res.json({ activity: result.activity });
  } catch (error) { next(error); }
});
app.delete('/api/activities/:activityId', requireAuth, async (req, res, next) => {
  try {
    const result = deleteActivity(db, req.authUser, req.params.activityId);
    if (result.status !== 200) return res.status(result.status).json(result);
    await saveDb(db);
    res.json({ activity: result.activity });
  } catch (error) { next(error); }
});
app.get('/api/recommendations', requireAuth, (req, res) => {
  const result = recommendActivities({ user: req.authUser, activities: db.activities, interactions: db.interactions, searches: db.searches });
  res.json(result);
});
app.get('/api/me/activity-state', requireAuth, (req, res) => {
  const registrations = db.activityRegistrations.filter((item) => item.userId === req.authUser.id && (!item.status || item.status === 'registered'));
  const pendingConfirmationActivityIds = registrations.filter((registration) => {
    const legacyKey = `activity-registration:${registration.id}`;
    return !db.emailEvents.some((event) => [registrationEmailKey(registration), legacyKey].includes(event.key) && event.status === 'sent');
  }).map((registration) => registration.activityId);
  res.json({
    interactions: db.interactions.filter((item) => item.userId === req.authUser.id),
    registrations,
    pendingConfirmationActivityIds,
  });
});
app.patch('/api/profile/location', requireAuth, async (req, res, next) => {
  try {
    const result = updateUserLocation(req.authUser, req.body);
    if (result.status !== 200) return res.status(result.status).json({ error: result.error });
    await saveDb(db);
    res.json({ location: result.location });
  } catch (error) { next(error); }
});
app.delete('/api/profile/location', requireAuth, async (req, res, next) => {
  try {
    clearUserLocation(req.authUser);
    await saveDb(db);
    res.json({ location: null });
  } catch (error) { next(error); }
});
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
app.post('/api/auth/legacy-password-setup/send-code', async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (!mailer.configured) return res.status(503).json({ error: 'Email verification is temporarily unavailable.' });
    const db = await loadDb();
    const user = db.users.find((item) => item.email === email);
    if (!user || user.passwordHash) return res.status(202).json({ message: 'If an older passwordless profile exists for this address, a verification code has been sent.' });
    const result = await workflows.sendOtp(db, email, { allowVerified: true });
    if (!result.accepted) return res.status(429).json({ error: 'Please wait before requesting another code.', retryAfterSeconds: result.retryAfterSeconds });
    if (!result.sent) return res.status(result.notFound ? 202 : 503).json({ message: 'If an older passwordless profile exists for this address, a verification code has been sent.', ...(!result.notFound ? { error: 'Email verification is temporarily unavailable.' } : {}) });
    res.status(202).json({ message: 'If an older passwordless profile exists for this address, a verification code has been sent.' });
  } catch (error) { next(error); }
});
app.post('/api/auth/legacy-password-setup/complete', async (req, res, next) => {
  try {
    if (!auth.configured) return res.status(503).json({ error: 'Authentication is temporarily unavailable.' });
    const { email, otp, newPassword } = req.body || {};
    if (typeof email !== 'string' || typeof otp !== 'string') return res.status(400).json({ error: 'Email and verification code are required.' });
    const db = await loadDb();
    const normalizedEmail = email.trim().toLowerCase();
    const user = db.users.find((item) => item.email === normalizedEmail && !item.passwordHash);
    if (!user) return res.status(400).json({ error: 'The profile or verification code is invalid or expired.' });
    const verification = await workflows.verifyOtp(db, normalizedEmail, otp, { allowVerified: true });
    if (!verification.verified) return res.status(400).json({ error: 'The profile or verification code is invalid or expired.', attemptsRemaining: verification.attemptsRemaining });
    const result = await auth.setLegacyPassword(db, { email: normalizedEmail, newPassword });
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
app.post('/api/activities/:activityId/register', requireAuth, async (req, res, next) => {
  try {
    const result = await registerActivityWithConfirmation({ db, user: req.authUser, activityId: req.params.activityId, attendee: req.body?.attendee, saveDb, mailer });
    if (result.status !== 201) return res.status(result.status).json(result);
    res.status(201).json({ registration: result.registration, activity: result.activity, emailSent: result.emailSent, emailConfigured: result.emailConfigured });
  } catch (error) { next(error); }
});
app.post('/api/activities/:activityId/registration-otp', requireAuth, async (req, res, next) => {
  try {
    const result = await sendActivityRegistrationOtp({ db, user: req.authUser, activityId: req.params.activityId, email: req.body?.email, saveDb, mailer });
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.post('/api/activities/:activityId/registration-otp/verify', requireAuth, async (req, res, next) => {
  try {
    const result = await verifyActivityRegistrationOtp({ db, user: req.authUser, activityId: req.params.activityId, email: req.body?.email, otp: req.body?.otp, saveDb });
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.post('/api/activities/:activityId/register/confirmation', requireAuth, async (req, res, next) => {
  try {
    const result = await resendActivityRegistrationConfirmation({ db, user: req.authUser, activityId: req.params.activityId, saveDb, mailer });
    const { status, ...body } = result;
    res.status(status).json(body);
  } catch (error) { next(error); }
});
app.delete('/api/activities/:activityId/register', requireAuth, async (req, res, next) => {
  try {
    const result = cancelActivityRegistration(db, req.authUser, req.params.activityId);
    if (result.status !== 200) return res.status(result.status).json(result);
    await saveDb(db);
    res.json({ registration: result.registration, activity: result.activity });
  } catch (error) { next(error); }
});
app.post('/api/activities/:activityId/interactions', requireAuth, async (req, res, next) => {
  try {
    const result = setActivityReaction(db, req.authUser, req.params.activityId, req.body?.type);
    if (result.status !== 200) return res.status(result.status).json(result);
    await saveDb(db);
    res.json({ interaction: result.interaction });
  } catch (error) { next(error); }
});
app.post('/api/activities/:activityId/attendance', requireAuth, async (req, res, next) => {
  try {
    const result = markAttendance(db, req.authUser, req.params.activityId);
    if (result.status !== 200) return res.status(result.status).json(result);
    await saveDb(db);
    res.json({ registration: result.registration });
  } catch (error) { next(error); }
});
app.post('/api/activities/:activityId/feedback', requireAuth, async (req, res, next) => {
  try {
    const result = saveFeedback(db, req.authUser, req.params.activityId, req.body?.rating, req.body?.comment);
    if (result.status !== 200) return res.status(result.status).json(result);
    await saveDb(db);
    res.json({ feedback: result.interaction });
  } catch (error) { next(error); }
});
app.get('/api/recommendations/:userId', async (req, res, next) => {
  try {
    const db = await loadDb();
    const user = db.users.find((item) => item.id === req.params.userId);
    if (!user) return res.status(404).json({ error: 'Profile not found.' });
    if (!(await authorizeOwnedProfile(req, res, user))) return;
    const recentSearches = db.searches.filter((item) => item.userId === user.id).slice(-10).reverse();
    const result = recommendActivities({ user, activities: db.activities, interactions: db.interactions, searches: recentSearches });
    res.json({ user: publicUser(user), activities: result.recommendations, locationRequired: result.locationRequired, recentSearches });
  } catch (error) { next(error); }
});
app.post('/api/searches', async (req, res, next) => {
  try {
    const { userId: requestedUserId, query } = req.body || {};
    if (typeof query !== 'string' || query.trim().length < 2) return res.status(400).json({ error: 'Search must contain at least 2 characters.' });
    const db = await loadDb();
    const identity = await auth.authenticate(req.get('authorization'));
    const userId = identity?.user.id || requestedUserId;
    if (userId && !db.users.some((item) => item.id === userId)) return res.status(404).json({ error: 'Profile not found.' });
    if (userId) {
      const user = db.users.find((item) => item.id === userId);
      if (user.passwordHash && !identity) { res.status(401).json({ error: 'Authentication required.' }); return; }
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
if (process.env.DISABLE_NOTIFICATION_SCHEDULER === 'true') console.info('Activity notification scheduler disabled by configuration.');
else scheduler.start();

app.use((error, _req, res, _next) => {
  console.error(`API request failed (${error.code || 'REQUEST_ERROR'}).`);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
const port = Number(process.env.PORT || 3001);
app.listen(port, () => console.log(`Nearby API listening on http://localhost:${port}`));
