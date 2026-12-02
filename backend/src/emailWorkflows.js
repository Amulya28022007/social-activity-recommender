import { randomInt, randomBytes, scrypt, timingSafeEqual, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { sendOnce, templates } from './emailService.js';

const scryptAsync = promisify(scrypt);
const OTP_LIFETIME_MS = 10 * 60_000;
const OTP_RESEND_DELAY_MS = 60_000;
const OTP_WINDOW_MS = 60 * 60_000;
const OTP_MAX_SENDS = 5;
const OTP_MAX_ATTEMPTS = 5;
const otpLocks = new Map();

async function withOtpLock(key, task) {
  const previous = otpLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  otpLocks.set(key, current);
  await previous;
  try { return await task(); }
  finally {
    release();
    if (otpLocks.get(key) === current) otpLocks.delete(key);
  }
}

const safeUser = ({ otpState, ...user }) => user;
const hashOtp = (otp, salt) => scryptAsync(otp, salt, 64);

export function createEmailWorkflows({ saveDb, mailer, activities, now = Date.now }) {
  async function registerUser(db, input) {
    const email = input.email.trim().toLowerCase();
    let user = db.users.find((item) => item.email === email);
    const created = !user;
    if (created) {
      user = {
        id: randomUUID(), name: input.name.trim(), email, ageGroup: input.ageGroup,
        availability: input.availability,
        interests: [...new Set(input.interests.map((item) => String(item).trim()).filter(Boolean))],
        emailVerified: false, createdAt: new Date(now()).toISOString(),
      };
      db.users.push(user);
    } else {
      Object.assign(user, {
        name: input.name.trim(), ageGroup: input.ageGroup, availability: input.availability,
        interests: [...new Set(input.interests.map((item) => String(item).trim()).filter(Boolean))],
        updatedAt: new Date(now()).toISOString(),
      });
    }
    await saveDb(db);
    const previousWelcome = db.emailEvents?.find((event) => event.key === `welcome:${user.id}`);
    const emailResult = created || previousWelcome?.status === 'failed'
      ? await sendOnce({ db, saveDb, mailer, key: `welcome:${user.id}`, to: user.email, message: templates.welcome(user), now })
      : { sent: false, duplicate: true };
    return { user: safeUser(user), created, emailSent: emailResult.sent, emailConfigured: mailer.configured };
  }

  async function sendOtp(db, email, { allowVerified = false } = {}) {
    const normalizedEmail = email.trim().toLowerCase();
    return withOtpLock(normalizedEmail, async () => {
    const user = db.users.find((item) => item.email === normalizedEmail);
    if (!user || (user.emailVerified && !allowVerified)) return { accepted: true, sent: false, notFound: true };
    const current = now();
    const state = user.otpState || { windowStartedAt: current, sendsInWindow: 0 };
    if (current - state.windowStartedAt >= OTP_WINDOW_MS) {
      state.windowStartedAt = current;
      state.sendsInWindow = 0;
    }
    if (state.sendsInWindow >= OTP_MAX_SENDS) {
      return { accepted: false, sent: false, retryAfterSeconds: Math.max(1, Math.ceil((state.windowStartedAt + OTP_WINDOW_MS - current) / 1000)) };
    }
    if (state.lastSentAt && current - state.lastSentAt < OTP_RESEND_DELAY_MS) {
      return { accepted: false, sent: false, retryAfterSeconds: Math.max(1, Math.ceil((OTP_RESEND_DELAY_MS - (current - state.lastSentAt)) / 1000)) };
    }
    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const salt = randomBytes(16).toString('hex');
    const createdAt = new Date(current).toISOString();
    user.otpState = {
      salt, hash: null, expiresAt: current + OTP_LIFETIME_MS,
      attempts: 0, lastSentAt: current, windowStartedAt: state.windowStartedAt,
      sendsInWindow: state.sendsInWindow + 1, usedAt: null,
    };
    await saveDb(db);
    const hash = await hashOtp(otp, salt);
    user.otpState.hash = hash.toString('hex');
    await saveDb(db);
    const result = await sendOnce({
      db, saveDb, mailer, key: `otp:${user.id}:${createdAt}`, to: user.email,
      message: templates.otp(user, otp, OTP_LIFETIME_MS / 60_000), now,
    });
    return { accepted: true, sent: result.sent };
    });
  }

  async function verifyOtp(db, email, otp, { allowVerified = false } = {}) {
    const normalizedEmail = email.trim().toLowerCase();
    return withOtpLock(normalizedEmail, async () => {
    const user = db.users.find((item) => item.email === normalizedEmail);
    const state = user?.otpState;
    if (!user || (user.emailVerified && !allowVerified) || !state || !state.hash || state.usedAt || state.expiresAt <= now() || state.attempts >= OTP_MAX_ATTEMPTS) {
      return { verified: false, attemptsRemaining: 0 };
    }
    if (!/^\d{6}$/.test(otp)) {
      state.attempts += 1;
      await saveDb(db);
      return { verified: false, attemptsRemaining: Math.max(0, OTP_MAX_ATTEMPTS - state.attempts) };
    }
    const candidate = await hashOtp(otp, state.salt);
    const expected = Buffer.from(state.hash, 'hex');
    const matches = expected.length === candidate.length && timingSafeEqual(expected, candidate);
    if (!matches) {
      state.attempts += 1;
      await saveDb(db);
      return { verified: false, attemptsRemaining: Math.max(0, OTP_MAX_ATTEMPTS - state.attempts) };
    }
    state.usedAt = now();
    user.emailVerified = true;
    user.emailVerifiedAt = new Date(now()).toISOString();
    await saveDb(db);
    return { verified: true, attemptsRemaining: OTP_MAX_ATTEMPTS - state.attempts };
    });
  }

  async function registerForActivity(db, userId, activityId) {
    const user = db.users.find((item) => item.id === userId);
    if (!user) return { error: 'Profile not found.', status: 404 };
    const activity = activities.find((item) => item.id === activityId);
    if (!activity) return { error: 'Activity not found.', status: 404 };
    if (new Date(activity.startsAt).getTime() <= now()) return { error: 'This activity has already started.', status: 409 };
    db.activityRegistrations ||= [];
    let registration = db.activityRegistrations.find((item) => item.userId === user.id && item.activityId === activity.id);
    if (registration) {
      const previousEmail = db.emailEvents?.find((event) => event.key === `activity-registration:${registration.id}`);
      const emailResult = previousEmail?.status === 'failed'
        ? await sendOnce({ db, saveDb, mailer, key: `activity-registration:${registration.id}`, to: user.email, message: templates.activityConfirmation(user, activity), now })
        : { sent: false, duplicate: true };
      return { registration, activity, duplicate: true, emailSent: emailResult.sent, emailConfigured: mailer.configured };
    }
    registration = { id: randomUUID(), userId: user.id, activityId: activity.id, registeredAt: new Date(now()).toISOString() };
    db.activityRegistrations.push(registration);
    await saveDb(db);
    const emailResult = await sendOnce({
      db, saveDb, mailer, key: `activity-registration:${registration.id}`,
      to: user.email, message: templates.activityConfirmation(user, activity), now,
    });
    return { registration, activity, duplicate: false, emailSent: emailResult.sent, emailConfigured: mailer.configured };
  }

  return { registerUser, sendOtp, verifyOtp, registerForActivity };
}
