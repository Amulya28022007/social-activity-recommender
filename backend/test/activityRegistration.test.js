import test from 'node:test';
import assert from 'node:assert/strict';
import { registerActivityWithConfirmation, resendActivityRegistrationConfirmation, sendActivityRegistrationOtp, verifyActivityRegistrationOtp } from '../src/activityRegistrationService.js';

const now = Date.parse('2026-11-30T08:00:00Z');
const user = { id: 'user-1', name: 'Asha Rao', email: 'asha@example.test', emailVerified: true, ageGroup: '22-25' };
const attendee = { name: 'Asha Rao', email: user.email, phone: '+919876543210', ageGroup: '22-25' };
const activity = {
  id: 'event-1', title: 'Coffee & Conversations', category: 'Hangout', venue: 'Brookefield Cafe',
  address: 'Brookefield, Bengaluru', startsAt: '2026-12-05T10:00:00+05:30', endsAt: '2026-12-05T12:00:00+05:30',
  timeZone: 'Asia/Kolkata', capacity: 2, participantCount: 0, status: 'published',
};

function createHarness({ sendError } = {}) {
  const db = { activities: [{ ...activity }], activityRegistrations: [], interactions: [], emailEvents: [] };
  const sent = [];
  let persisted = false;
  const saveDb = async () => { persisted = true; };
  const mailer = { configured: true, async send(message) { assert.equal(persisted, true); sent.push(message); if (sendError) throw sendError; } };
  const register = (activityId = activity.id, attendeeDetails = attendee, account = user) => registerActivityWithConfirmation({ db, user: account, activityId, attendee: attendeeDetails, saveDb, mailer, now: () => now });
  return { db, sent, register, saveDb, mailer, isPersisted: () => persisted };
}

test('activity confirmation is sent after persistence with name, venue and timezone-aware start/end times', async () => {
  const h = createHarness();
  const result = await h.register();
  assert.equal(result.status, 201);
  assert.equal(result.emailSent, true);
  assert.equal(h.sent.length, 1);
  assert.match(h.sent[0].text, /Hi Asha Rao/);
  assert.match(h.sent[0].text, /Coffee & Conversations/);
  assert.match(h.sent[0].text, /Brookefield Cafe/);
  assert.match(h.sent[0].text, /Start time:/);
  assert.match(h.sent[0].text, /End time:/);
  assert.match(h.sent[0].text, /registration is confirmed/i);
});

test('duplicate or unsuccessful registration sends no additional confirmation email', async () => {
  const h = createHarness();
  assert.equal((await h.register('missing-event')).status, 404);
  assert.equal((await h.register()).status, 201);
  assert.equal((await h.register()).status, 409);
  assert.equal(h.sent.length, 1);
});

test('confirmation retry is idempotent after a successful send', async () => {
  const h = createHarness();
  await h.register();
  h.db.activityRegistrations[0].registeredAt = new Date(h.db.activityRegistrations[0].registeredAt);
  const result = await resendActivityRegistrationConfirmation({ db: h.db, user, activityId: activity.id, saveDb: h.saveDb, mailer: h.mailer, now: () => now + 1000 });
  assert.equal(result.emailSent, true);
  assert.equal(result.duplicate, true);
  assert.equal(h.sent.length, 1);
});

test('email failure leaves the persisted registration successful', async () => {
  const h = createHarness({ sendError: Object.assign(new Error('private SMTP failure'), { code: 'EDELIVERY' }) });
  const result = await h.register();
  assert.equal(result.status, 201);
  assert.equal(result.emailSent, false);
  assert.equal(h.db.activityRegistrations.length, 1);
  assert.equal(h.isPersisted(), true);
});

test('unconfigured SMTP does not prevent successful registration', async () => {
  const h = createHarness();
  h.mailer.configured = false;
  const result = await h.register();
  assert.equal(result.status, 201);
  assert.equal(result.emailConfigured, false);
  assert.equal(result.emailSent, false);
  assert.equal(h.db.activityRegistrations.length, 1);
  assert.equal(h.sent.length, 0);
});

test('email notification bookkeeping failure does not turn a saved registration into an error', async () => {
  const h = createHarness();
  let writes = 0;
  const saveDb = async () => { writes += 1; if (writes > 1) throw new Error('notification store unavailable'); };
  const result = await registerActivityWithConfirmation({ db: h.db, user, activityId: activity.id, attendee, saveDb, mailer: h.mailer, now: () => now });
  assert.equal(result.status, 201);
  assert.equal(result.emailSent, false);
  assert.equal(h.db.activityRegistrations.length, 1);
  assert.equal(h.sent.length, 0);
});

test('persistence failure does not send a confirmation and rolls back in-memory registration', async () => {
  const h = createHarness();
  h.saveDb = async () => { throw new Error('database unavailable'); };
  await assert.rejects(() => registerActivityWithConfirmation({ db: h.db, user, activityId: activity.id, attendee, saveDb: h.saveDb, mailer: h.mailer, now: () => now }), /database unavailable/);
  assert.equal(h.sent.length, 0);
  assert.equal(h.db.activityRegistrations.length, 0);
  assert.equal(h.db.activities[0].participantCount, 0);
});

test('confirmation retry resends a failed notification without duplicating the registration', async () => {
  const h = createHarness({ sendError: Object.assign(new Error('temporary SMTP outage'), { code: 'ETEMP' }) });
  const first = await h.register();
  assert.equal(first.emailSent, false);
  const registrationCount = h.db.activityRegistrations.length;
  h.sent.length = 0;
  h.mailer.send = async (message) => { h.sent.push(message); };
  const retried = await resendActivityRegistrationConfirmation({ db: h.db, user, activityId: activity.id, saveDb: h.saveDb, mailer: h.mailer, now: () => now + 1000 });
  assert.equal(retried.status, 200);
  assert.equal(retried.emailSent, true);
  assert.equal(h.db.activityRegistrations.length, registrationCount);
  assert.equal(h.sent.length, 1);
});

test('a different attendee email must pass hashed OTP verification before registration', async () => {
  const h = createHarness();
  const alternate = { ...attendee, email: 'asha.alt@example.test' };
  const blocked = await h.register(activity.id, alternate);
  assert.equal(blocked.status, 403);

  const sentCode = await sendActivityRegistrationOtp({ db: h.db, user, activityId: activity.id, email: alternate.email, saveDb: h.saveDb, mailer: h.mailer, now: () => now });
  assert.equal(sentCode.status, 200);
  assert.equal('otp' in sentCode, false);
  assert.equal(h.db.users?.length || 0, 0);
  const otpState = user.activityRegistrationOtp;
  assert.equal(otpState.email, alternate.email);
  const otp = h.sent[0].text.match(/code for .* is (\d{6})/)[1];
  assert.equal(otpState.hash.includes(otp), false);
  assert.equal((await verifyActivityRegistrationOtp({ db: h.db, user, activityId: activity.id, email: alternate.email, otp, saveDb: h.saveDb, now: () => now })).verified, true);

  const registered = await h.register(activity.id, alternate);
  assert.equal(registered.status, 201);
  assert.deepEqual(registered.registration.attendee, { ...alternate, additionalInfo: '' });
  assert.equal(h.sent[1].to, alternate.email);
  assert.equal(h.sent[1].subject, 'Your Nearby activity registration is confirmed!');
});

test('registration email OTP is cooldown-limited, attempt-limited, and expires', async () => {
  const h = createHarness();
  const email = 'new.attendee@example.test';
  const sent = await sendActivityRegistrationOtp({ db: h.db, user, activityId: activity.id, email, saveDb: h.saveDb, mailer: h.mailer, now: () => now });
  assert.equal(sent.status, 200);
  assert.equal((await sendActivityRegistrationOtp({ db: h.db, user, activityId: activity.id, email, saveDb: h.saveDb, mailer: h.mailer, now: () => now + 1000 })).status, 429);
  const actualOtp = h.sent[0].text.match(/code for .* is (\d{6})/)[1];
  const wrongOtp = actualOtp === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i += 1) {
    const result = await verifyActivityRegistrationOtp({ db: h.db, user, activityId: activity.id, email, otp: wrongOtp, saveDb: h.saveDb, now: () => now + 61_000 });
    assert.equal(result.status, 400);
  }
  assert.equal(user.activityRegistrationOtp.attempts, 5);

  const h2 = createHarness();
  await sendActivityRegistrationOtp({ db: h2.db, user, activityId: activity.id, email, saveDb: h2.saveDb, mailer: h2.mailer, now: () => now });
  const expired = await verifyActivityRegistrationOtp({ db: h2.db, user, activityId: activity.id, email, otp: '123456', saveDb: h2.saveDb, now: () => now + 10 * 60_000 + 1 });
  assert.equal(expired.status, 400);
});

test('concurrent registrations cannot exceed activity capacity', async () => {
  const h = createHarness();
  h.db.activities[0].capacity = 1;
  const user2 = { id: 'user-2', name: 'Devi Rao', email: 'devi@example.test', emailVerified: true, ageGroup: '26-30' };
  const attendee2 = { name: user2.name, email: user2.email, phone: '+919876543211', ageGroup: user2.ageGroup };
  const results = await Promise.all([
    h.register(activity.id, attendee, user),
    h.register(activity.id, attendee2, user2),
  ]);
  assert.equal(results.filter((result) => result.status === 201).length, 1);
  assert.equal(results.filter((result) => result.status === 409).length, 1);
  assert.equal(h.db.activities[0].participantCount, 1);
  assert.equal(h.db.activityRegistrations.length, 1);
});
