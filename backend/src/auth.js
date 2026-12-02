import { randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { sendOnce, templates } from './emailService.js';

const scryptAsync = promisify(scrypt);
const RESET_OTP_TTL_MS = 10 * 60_000;
const RESEND_DELAY_MS = 60_000;
const RESEND_WINDOW_MS = 60 * 60_000;
const MAX_RESET_SENDS = 5;
const MAX_RESET_ATTEMPTS = 5;
const PREFERRED_RADII_KM = [2, 5, 10, 15, 25, 50];
const TOKEN_TTL_SECONDS = 15 * 60;
const ISSUER = 'nearby-api';
const AUDIENCE = 'nearby-client';
const resetLocks = new Map();

const cleanUser = (user) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  emailVerified: user.emailVerified === true,
  role: user.role || 'user',
  ageGroup: user.ageGroup || '',
  availability: user.availability || '',
  interests: user.interests || [],
  preferredDistanceKm: PREFERRED_RADII_KM.includes(Number(user.preferredDistanceKm)) ? Number(user.preferredDistanceKm)
    : PREFERRED_RADII_KM.reduce((closest, radius) => Math.abs(radius - Number(user.preferredDistanceKm || 25)) < Math.abs(closest - Number(user.preferredDistanceKm || 25)) ? radius : closest, 25),
  location: user.location || null,
  createdAt: user.createdAt,
});

const validEmail = (value) => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const validPassword = (value) => typeof value === 'string' && Buffer.byteLength(value, 'utf8') >= 10 && Buffer.byteLength(value, 'utf8') <= 72;
const passwordMessage = 'Password must be at least 10 characters and no more than 72 UTF-8 bytes.';
const hashOtp = (otp, salt) => scryptAsync(otp, salt, 64);

async function withResetLock(key, task) {
  const previous = resetLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  resetLocks.set(key, current);
  await previous;
  try { return await task(); }
  finally {
    release();
    if (resetLocks.get(key) === current) resetLocks.delete(key);
  }
}

export function createAuthService({ loadDb, saveDb, mailer, workflows, jwtSecret = process.env.JWT_SECRET, now = Date.now }) {
  const configured = typeof jwtSecret === 'string' && Buffer.byteLength(jwtSecret) >= 32;

  async function register(db, input) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const email = validEmail(input.email) ? input.email.trim().toLowerCase() : '';
    if (!name || name.length > 100 || !email || !validPassword(input.password)) {
      return { status: 400, error: !validPassword(input.password) ? passwordMessage : 'Enter a valid name and email address.' };
    }
    if (input.ageGroup !== undefined && !['18-21', '22-25', '26-30', '30+'].includes(input.ageGroup)) return { status: 400, error: 'Select a valid age group.' };
    if (input.availability !== undefined && !['Weekdays', 'Weekends', 'Both'].includes(input.availability)) return { status: 400, error: 'Select a valid availability.' };
    if (input.preferredDistanceKm !== undefined && !PREFERRED_RADII_KM.includes(input.preferredDistanceKm)) return { status: 400, error: 'Choose a preferred distance of 2, 5, 10, 15, 25, or 50 km.' };
    if (input.accountType !== undefined && !['user', 'organizer'].includes(input.accountType)) return { status: 400, error: 'Select a valid account type.' };
    if (input.interests !== undefined && (!Array.isArray(input.interests) || input.interests.length > 20 || input.interests.some((item) => typeof item !== 'string' || !item.trim() || item.length > 60))) {
      return { status: 400, error: 'Choose up to 20 valid interests.' };
    }

    let existing = db.users.find((user) => user.email === email);
    if (existing?.passwordHash) return { status: 409, error: 'An account with this email already exists.' };
    if (existing && existing.emailVerified !== true) return { status: 409, error: 'This email already has a profile. Verify the email before adding a password.' };

    const passwordHash = await bcrypt.hash(input.password, 12);
    // Recheck after async hashing so simultaneous requests cannot create duplicate accounts.
    existing = db.users.find((user) => user.email === email);
    if (existing?.passwordHash) return { status: 409, error: 'An account with this email already exists.' };
    if (existing && existing.emailVerified !== true) return { status: 409, error: 'This email already has a profile. Verify the email before adding a password.' };
    let user = existing;
    const created = !user;
    if (!user) {
      user = {
        id: randomUUID(), name, email, ageGroup: input.ageGroup || '',
        availability: input.availability || '', interests: [], preferredDistanceKm: input.preferredDistanceKm || 25, emailVerified: !mailer.configured,
        ...(!mailer.configured ? { emailVerifiedAt: new Date(now()).toISOString() } : {}),
        role: input.accountType || 'user', authVersion: 0, createdAt: new Date(now()).toISOString(),
      };
      db.users.push(user);
    }
    Object.assign(user, {
      name,
      passwordHash,
      ageGroup: input.ageGroup ?? user.ageGroup ?? '',
      availability: input.availability ?? user.availability ?? '',
      interests: input.interests ? [...new Set(input.interests.map((interest) => interest.trim()))] : (user.interests || []),
      role: user.role || input.accountType || 'user',
      preferredDistanceKm: input.preferredDistanceKm ?? user.preferredDistanceKm ?? 25,
      authVersion: user.authVersion || 0,
      passwordUpdatedAt: new Date(now()).toISOString(),
    });
    await saveDb(db);

    const welcome = await sendOnce({ db, saveDb, mailer, key: `welcome:${user.id}`, to: user.email, message: templates.welcome(user), now });
    const verification = user.emailVerified ? { sent: false } : await workflows.sendOtp(db, user.email);
    return {
      status: created ? 201 : 200,
      user: cleanUser(user),
      welcomeEmailSent: welcome.sent,
      verificationEmailSent: verification.sent === true,
      emailConfigured: mailer.configured,
    };
  }

  async function login(db, input) {
    if (!validEmail(input.email) || typeof input.password !== 'string' || Buffer.byteLength(input.password, 'utf8') > 72) return { status: 400, error: 'Enter a valid email and password.' };
    const email = input.email.trim().toLowerCase();
    const user = db.users.find((item) => item.email === email);
    if (!user?.passwordHash || !(await bcrypt.compare(input.password, user.passwordHash))) return { status: 401, error: 'Email or password is incorrect.' };
    if (user.emailVerified !== true) return { status: 403, error: 'Verify your email before logging in.', code: 'EMAIL_NOT_VERIFIED' };
    if (!configured) return { status: 503, error: 'Authentication is temporarily unavailable.' };
    const tokenId = randomUUID();
    const token = jwt.sign({ sub: user.id, ver: user.authVersion || 0, iat: Math.floor(now() / 1000) }, jwtSecret, {
      algorithm: 'HS256', expiresIn: TOKEN_TTL_SECONDS, jwtid: tokenId, issuer: ISSUER, audience: AUDIENCE,
    });
    return { status: 200, token, tokenType: 'Bearer', expiresIn: TOKEN_TTL_SECONDS, user: cleanUser(user) };
  }

  async function setLegacyPassword(db, input) {
    if (!validEmail(input?.email) || !validPassword(input?.newPassword)) {
      return { status: 400, error: !validPassword(input?.newPassword) ? passwordMessage : 'Enter a valid email address.' };
    }
    const email = input.email.trim().toLowerCase();
    let user = db.users.find((item) => item.email === email);
    if (!user || user.passwordHash) return { status: 409, error: 'This profile cannot be converted. Sign in or use password reset instead.' };
    if (user.emailVerified !== true) return { status: 403, error: 'Verify the email address before setting a password.' };
    const passwordHash = await bcrypt.hash(input.newPassword, 12);
    user = db.users.find((item) => item.email === email);
    if (!user || user.passwordHash) return { status: 409, error: 'This profile already has a password. Sign in or use password reset instead.' };
    if (user.emailVerified !== true) return { status: 403, error: 'Verify the email address before setting a password.' };
    user.passwordHash = passwordHash;
    user.authVersion = user.authVersion || 0;
    user.passwordUpdatedAt = new Date(now()).toISOString();
    await saveDb(db);
    return login(db, { email, password: input.newPassword });
  }

  async function authenticate(authorization) {
    if (!configured || typeof authorization !== 'string') return null;
    const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
    if (!match) return null;
    let claims;
    try {
      claims = jwt.verify(match[1], jwtSecret, {
        algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE,
        clockTimestamp: Math.floor(now() / 1000),
      });
    } catch { return null; }
    if (typeof claims.sub !== 'string' || typeof claims.jti !== 'string') return null;
    const db = await loadDb();
    const user = db.users.find((item) => item.id === claims.sub);
    if (!user || (user.authVersion || 0) !== (claims.ver || 0)) return null;
    db.revokedTokens ||= [];
    if (db.revokedTokens.some((item) => item.jti === claims.jti && item.expiresAt > now())) return null;
    return { user, claims };
  }

  async function logout(db, claims) {
    db.revokedTokens ||= [];
    db.revokedTokens = db.revokedTokens.filter((item) => item.expiresAt > now());
    if (!db.revokedTokens.some((item) => item.jti === claims.jti)) db.revokedTokens.push({ jti: claims.jti, expiresAt: claims.exp * 1000 });
    await saveDb(db);
    return { loggedOut: true };
  }

  async function forgotPassword(db, rawEmail) {
    const email = validEmail(rawEmail) ? rawEmail.trim().toLowerCase() : '';
    if (!email) return { status: 400, error: 'Enter a valid email address.' };
    if (!mailer.configured) return { status: 503, error: 'Password reset email is temporarily unavailable.' };
    const user = db.users.find((item) => item.email === email && item.passwordHash);
    if (!user) return { status: 202, message: 'If an account exists for that address, a password reset code will be sent.' };
    return withResetLock(email, async () => {
      const current = now();
      const previous = user.passwordResetOtp || { windowStartedAt: current, sendsInWindow: 0 };
      if (current - previous.windowStartedAt >= RESEND_WINDOW_MS) {
        previous.windowStartedAt = current;
        previous.sendsInWindow = 0;
      }
      if (previous.sendsInWindow >= MAX_RESET_SENDS || (previous.lastSentAt && current - previous.lastSentAt < RESEND_DELAY_MS)) {
        return { status: 429, error: 'Please wait before requesting another reset code.' };
      }
      const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const salt = randomBytes(16).toString('hex');
      const issuedAt = new Date(current).toISOString();
      const state = {
        salt, hash: null, expiresAt: current + RESET_OTP_TTL_MS, attempts: 0,
        lastSentAt: current, windowStartedAt: previous.windowStartedAt,
        sendsInWindow: previous.sendsInWindow + 1, usedAt: null,
      };
      user.passwordResetOtp = state;
      await saveDb(db);
      const hash = await hashOtp(otp, salt);
      state.hash = hash.toString('hex');
      await saveDb(db);
      const delivery = await sendOnce({
        db, saveDb, mailer, key: `password-reset-otp:${user.id}:${issuedAt}`,
        to: user.email, message: templates.passwordResetOtp(user, otp, RESET_OTP_TTL_MS / 60_000), now,
      });
      return { status: 202, sent: delivery.sent, message: 'If an account exists for that address, a password reset code will be sent.' };
    });
  }

  async function resetPassword(db, input) {
    if (!validEmail(input.email) || typeof input.otp !== 'string' || !validPassword(input.newPassword)) {
      return { status: 400, error: !validPassword(input.newPassword) ? passwordMessage : 'Enter a valid email and reset code.' };
    }
    const email = input.email.trim().toLowerCase();
    return withResetLock(email, async () => {
      const user = db.users.find((item) => item.email === email && item.passwordHash);
      const state = user?.passwordResetOtp;
      if (!user || !state || !state.hash || state.usedAt || state.expiresAt <= now() || state.attempts >= MAX_RESET_ATTEMPTS) {
        return { status: 400, error: 'The reset code is invalid or expired.' };
      }
      if (!/^\d{6}$/.test(input.otp)) {
        state.attempts += 1;
        await saveDb(db);
        return { status: 400, error: 'The reset code is invalid or expired.' };
      }
      const candidate = await hashOtp(input.otp, state.salt);
      const expected = Buffer.from(state.hash, 'hex');
      if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
        state.attempts += 1;
        await saveDb(db);
        return { status: 400, error: 'The reset code is invalid or expired.' };
      }
      user.passwordHash = await bcrypt.hash(input.newPassword, 12);
      state.usedAt = now();
      user.authVersion = (user.authVersion || 0) + 1;
      user.passwordUpdatedAt = new Date(now()).toISOString();
      user.emailVerified = true;
      user.emailVerifiedAt ||= new Date(now()).toISOString();
      await saveDb(db);
      return { status: 200, message: 'Password reset successfully. Please log in with your new password.' };
    });
  }

  function getProfile(user) {
    return cleanUser(user);
  }

  async function updateProfile(db, user, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { status: 400, error: 'Profile data must be an object.' };
    const allowed = new Set(['name', 'ageGroup', 'availability', 'interests', 'preferredDistanceKm']);
    if (Object.keys(input).some((key) => !allowed.has(key))) return { status: 400, error: 'Only name, age group, availability, interests, and preferred distance can be updated.' };
    const updated = {};
    if ('name' in input) {
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 100) return { status: 400, error: 'Name must be 1–100 characters.' };
      updated.name = input.name.trim();
    }
    if ('ageGroup' in input) {
      if (!['18-21', '22-25', '26-30', '30+'].includes(input.ageGroup)) return { status: 400, error: 'Select a valid age group.' };
      updated.ageGroup = input.ageGroup;
    }
    if ('availability' in input) {
      if (!['Weekdays', 'Weekends', 'Both'].includes(input.availability)) return { status: 400, error: 'Select a valid availability.' };
      updated.availability = input.availability;
    }
    if ('preferredDistanceKm' in input) {
      if (!PREFERRED_RADII_KM.includes(input.preferredDistanceKm)) return { status: 400, error: 'Choose a preferred distance of 2, 5, 10, 15, 25, or 50 km.' };
      updated.preferredDistanceKm = input.preferredDistanceKm;
    }
    if ('interests' in input) {
      if (!Array.isArray(input.interests) || input.interests.length > 20 || input.interests.some((item) => typeof item !== 'string' || !item.trim() || item.length > 60)) return { status: 400, error: 'Choose up to 20 valid interests.' };
      updated.interests = [...new Set(input.interests.map((item) => item.trim()))];
    }
    Object.assign(user, updated, { updatedAt: new Date(now()).toISOString() });
    await saveDb(db);
    return { status: 200, user: cleanUser(user) };
  }

  return { configured, register, login, setLegacyPassword, authenticate, logout, forgotPassword, resetPassword, getProfile, updateProfile };
}

export function createRequireAuth(auth) {
  return async (req, res, next) => {
    try {
      const identity = await auth.authenticate(req.get('authorization'));
      if (!identity) return res.status(401).json({ error: 'Authentication required.' });
      req.authUser = identity.user;
      req.authClaims = identity.claims;
      next();
    } catch (error) { next(error); }
  };
}
