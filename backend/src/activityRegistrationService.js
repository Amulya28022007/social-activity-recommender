import { randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { sendOnce, templates } from './emailService.js';
import { registerForActivity } from './activityService.js';

const scryptAsync = promisify(scrypt);
const OTP_TTL_MS = 10 * 60_000;
const OTP_RESEND_MS = 60_000;
const OTP_WINDOW_MS = 60 * 60_000;
const OTP_MAX_SENDS = 5;
const OTP_MAX_ATTEMPTS = 5;
const locks = new Map();

async function withLock(key, operation) {
  const previous = locks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  locks.set(key, current);
  await previous;
  try { return await operation(); }
  finally { release(); if (locks.get(key) === current) locks.delete(key); }
}

const validEmail = (value) => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const canonicalEmail = (value) => value.trim().toLowerCase();
const validAgeGroup = (value) => ['18-21', '22-25', '26-30', '30+'].includes(value);

function normalizedPhone(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\s().-]/g, '');
}

export function validateAttendeeDetails(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Enter your attendee details.' };
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const email = typeof input.email === 'string' ? canonicalEmail(input.email) : '';
  const phone = normalizedPhone(input.phone);
  const ageGroup = input.ageGroup;
  const additionalInfo = typeof input.additionalInfo === 'string' ? input.additionalInfo.trim() : '';
  if (!name || name.length > 100) return { error: 'Enter a name between 1 and 100 characters.' };
  if (!validEmail(email)) return { error: 'Enter a valid attendee email address.' };
  if (!/^\+?[1-9]\d{7,14}$/.test(phone)) return { error: 'Enter a valid mobile number with country code, for example +919876543210.' };
  if (!validAgeGroup(ageGroup)) return { error: 'Select a valid age group.' };
  if (additionalInfo.length > 500) return { error: 'Additional details must be 500 characters or fewer.' };
  return { attendee: { name, email, phone, ageGroup, additionalInfo } };
}

export async function sendActivityRegistrationOtp({ db, user, activityId, email, saveDb, mailer, now = Date.now }) {
  const address = typeof email === 'string' ? canonicalEmail(email) : '';
  if (!validEmail(address)) return { status: 400, error: 'Enter a valid email address.' };
  if (user.emailVerified === true && address === canonicalEmail(user.email)) return { status: 409, error: 'Your account email is already verified.' };
  const activity = db.activities.find((item) => item.id === activityId && item.status === 'published' && new Date(item.startsAt).getTime() > now());
  if (!activity) return { status: 404, error: 'Upcoming activity not found.' };
  if (!mailer?.configured) return { status: 503, error: 'Email verification is unavailable. Use your already verified account email or try again later.' };

  return withLock(`otp:${user.id}:${activityId}`, async () => {
    const current = now();
    const existing = user.activityRegistrationOtp;
    const sameRequest = existing?.activityId === activityId && existing.email === address;
    const state = sameRequest ? existing : { activityId, email: address, windowStartedAt: current, sendsInWindow: 0 };
    if (current - state.windowStartedAt >= OTP_WINDOW_MS) Object.assign(state, { windowStartedAt: current, sendsInWindow: 0 });
    if (state.sendsInWindow >= OTP_MAX_SENDS) return { status: 429, error: 'Too many verification emails. Try again later.' };
    if (state.lastSentAt && current - state.lastSentAt < OTP_RESEND_MS) {
      return { status: 429, error: 'Please wait before requesting another code.', retryAfterSeconds: Math.ceil((OTP_RESEND_MS - (current - state.lastSentAt)) / 1000) };
    }

    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const salt = randomBytes(16).toString('hex');
    const hash = await scryptAsync(otp, salt, 64);
    Object.assign(state, {
      activityId, email: address, salt, hash: hash.toString('hex'),
      expiresAt: current + OTP_TTL_MS, attempts: 0, lastSentAt: current,
      sendsInWindow: state.sendsInWindow + 1, verifiedAt: null, completedAt: null,
    });
    user.activityRegistrationOtp = state;
    await saveDb(db);
    const sent = await sendOnce({
      db, saveDb, mailer, key: `activity-registration-otp:${user.id}:${activityId}:${randomUUID()}`,
      to: address, message: templates.activityRegistrationOtp(user, activity, otp, OTP_TTL_MS / 60_000), now,
    });
    if (!sent.sent) return { status: 503, error: 'We could not deliver the verification email. Check the address and try again.' };
    return { status: 200, emailSent: true, expiresInSeconds: OTP_TTL_MS / 1000, resendAfterSeconds: OTP_RESEND_MS / 1000 };
  });
}

export async function verifyActivityRegistrationOtp({ db, user, activityId, email, otp, saveDb, now = Date.now }) {
  const address = typeof email === 'string' ? canonicalEmail(email) : '';
  const state = user.activityRegistrationOtp;
  if (!validEmail(address) || typeof otp !== 'string' || !/^\d{6}$/.test(otp)
    || !state || state.activityId !== activityId || state.email !== address
    || state.completedAt || state.expiresAt <= now() || state.attempts >= OTP_MAX_ATTEMPTS) {
    return { status: 400, error: 'The verification code is invalid or expired.', attemptsRemaining: Math.max(0, OTP_MAX_ATTEMPTS - (state?.attempts || 0)) };
  }
  const candidate = await scryptAsync(otp, state.salt, 64);
  const expected = Buffer.from(state.hash, 'hex');
  if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
    state.attempts += 1;
    await saveDb(db);
    return { status: 400, error: 'The verification code is invalid or expired.', attemptsRemaining: Math.max(0, OTP_MAX_ATTEMPTS - state.attempts) };
  }
  state.verifiedAt = now();
  await saveDb(db);
  return { status: 200, verified: true, attemptsRemaining: OTP_MAX_ATTEMPTS - state.attempts };
}

function validatedEmailForRegistration(user, activityId, attendee, now) {
  if (user.emailVerified === true && attendee.email === canonicalEmail(user.email)) return true;
  const state = user.activityRegistrationOtp;
  return Boolean(state && state.activityId === activityId && state.email === attendee.email
    && state.verifiedAt && state.verifiedAt + OTP_TTL_MS >= now && !state.completedAt);
}

async function sendRegistrationConfirmation({ db, registration, activity, user, saveDb, mailer, now }) {
  const legacyKey = `activity-registration:${registration.id}`;
  const legacyEvent = db.emailEvents?.find((event) => event.key === legacyKey);
  if (legacyEvent?.status === 'sent') return { sent: true, duplicate: true, emailConfigured: Boolean(mailer?.configured) };
  const recipient = registration.attendee?.email || user.email;
  const attendeeUser = { ...user, name: registration.attendee?.name || user.name, email: recipient };
  const result = await sendOnce({
    db, saveDb, mailer,
    key: legacyEvent ? legacyKey : registrationEmailKey(registration),
    to: recipient,
    message: templates.activityConfirmation(attendeeUser, activity),
    now,
  });
  return { ...result, emailConfigured: Boolean(mailer?.configured) };
}

export const registrationEmailKey = (registration) => {
  const registeredAt = new Date(registration.registeredAt);
  const timestamp = Number.isFinite(registeredAt.getTime()) ? registeredAt.toISOString() : String(registration.registeredAt || '');
  return `activity-registration:${registration.id}:${timestamp}`;
};

export async function registerActivityWithConfirmation({ db, user, activityId, attendee: attendeeInput, saveDb, mailer, now = Date.now }) {
  db.activityRegistrations ||= [];
  db.interactions ||= [];
  const attendeeResult = validateAttendeeDetails(attendeeInput);
  if (attendeeResult.error) return { status: 400, error: attendeeResult.error };
  const attendee = attendeeResult.attendee;
  if (!validatedEmailForRegistration(user, activityId, attendee, now())) return { status: 403, error: 'Verify this attendee email before confirming the registration.' };

  return withLock(`register:${activityId}`, async () => {
    const activity = db.activities.find((item) => item.id === activityId);
    const previousActivity = activity ? { ...activity } : null;
    const previousRegistrations = db.activityRegistrations.map((item) => ({ ...item }));
    const previousInteractions = db.interactions.map((item) => ({ ...item }));
    const otpState = user.activityRegistrationOtp;
    const previousCompletedAt = otpState?.completedAt;
    const result = registerForActivity(db, user, activityId, now(), attendee);
    if (result.status !== 201) return result;

    if (otpState && otpState.activityId === activityId && otpState.email === attendee.email && otpState.verifiedAt) otpState.completedAt = now();
    try { await saveDb(db); }
    catch (error) {
      if (activity && previousActivity) Object.assign(activity, previousActivity);
      db.activityRegistrations.splice(0, db.activityRegistrations.length, ...previousRegistrations);
      db.interactions.splice(0, db.interactions.length, ...previousInteractions);
      if (otpState) otpState.completedAt = previousCompletedAt;
      throw error;
    }

    let emailResult = { sent: false };
    try { emailResult = await sendRegistrationConfirmation({ db, registration: result.registration, activity: result.activity, user, saveDb, mailer, now }); }
    catch (error) { console.error(`Activity confirmation could not be completed (${error.code || 'EMAIL_NOTIFICATION_ERROR'}).`); }
    return { ...result, emailSent: emailResult.sent, emailConfigured: Boolean(mailer?.configured) };
  });
}

export async function resendActivityRegistrationConfirmation({ db, user, activityId, saveDb, mailer, now = Date.now }) {
  const registration = db.activityRegistrations?.find((item) => item.userId === user.id && item.activityId === activityId && (!item.status || item.status === 'registered'));
  if (!registration) return { status: 404, error: 'An active registration is required before sending its confirmation.' };
  const activity = db.activities.find((item) => item.id === activityId);
  if (!activity) return { status: 404, error: 'Activity not found.' };
  try {
    const result = await sendRegistrationConfirmation({ db, registration, activity, user, saveDb, mailer, now });
    return { status: 200, emailSent: result.sent, emailConfigured: result.emailConfigured, duplicate: result.duplicate === true };
  } catch (error) {
    console.error(`Activity confirmation retry failed (${error.code || 'EMAIL_NOTIFICATION_ERROR'}).`);
    return { status: 200, emailSent: false, emailConfigured: Boolean(mailer?.configured) };
  }
}
