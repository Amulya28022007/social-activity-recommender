import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailWorkflows } from '../src/emailWorkflows.js';
import { createNotificationScheduler } from '../src/notificationScheduler.js';

const activity = {
  id: 'test-hike', title: 'Sunrise Hike', category: 'Adventure', location: 'Nandi Hills',
  startsAt: '2026-12-05T06:30:00+05:30',
};
const input = { name: 'Asha', email: 'asha@example.com', ageGroup: '22-25', availability: 'Weekends', interests: ['Adventure'] };

function harness({ currentTime = Date.parse('2026-12-01T00:00:00Z'), sendError = null } = {}) {
  const db = { users: [], searches: [], sentNotifications: [], emailEvents: [], activityRegistrations: [] };
  const deliveries = [];
  const mailer = {
    configured: true,
    async send(message) {
      deliveries.push(message);
      if (sendError) throw sendError;
    },
  };
  const saveDb = async () => {};
  const workflows = createEmailWorkflows({ saveDb, mailer, activities: [activity], now: () => currentTime });
  return { db, deliveries, mailer, saveDb, workflows, setTime: (value) => { currentTime = value; }, getTime: () => currentTime };
}

test('registration sends one personalized welcome email and is idempotent', async () => {
  const h = harness();
  const first = await h.workflows.registerUser(h.db, input);
  const second = await h.workflows.registerUser(h.db, input);
  assert.equal(first.created, true);
  assert.equal(first.emailSent, true);
  assert.match(h.deliveries[0].text, /Hi Asha/);
  assert.equal(second.created, false);
  assert.equal(h.deliveries.length, 1);
});

test('OTP is hashed, expires, is single use, and is resend limited', async () => {
  const h = harness();
  await h.workflows.registerUser(h.db, input);
  const sent = await h.workflows.sendOtp(h.db, input.email);
  const code = h.deliveries.at(-1).text.match(/code is (\d{6})/)[1];
  assert.equal(sent.sent, true);
  assert.equal(JSON.stringify(h.db).includes(code), false);
  assert.equal(typeof h.db.users[0].otpState.hash, 'string');
  assert.notEqual(h.db.users[0].otpState.hash, code);
  assert.equal((await h.workflows.sendOtp(h.db, input.email)).accepted, false);
  assert.equal((await h.workflows.verifyOtp(h.db, input.email, code)).verified, true);
  assert.equal((await h.workflows.verifyOtp(h.db, input.email, code)).verified, false);
});

test('OTP attempt limit locks verification until a fresh code is requested', async () => {
  const h = harness();
  await h.workflows.registerUser(h.db, input);
  await h.workflows.sendOtp(h.db, input.email);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await h.workflows.verifyOtp(h.db, input.email, '000000');
    assert.equal(result.verified, false);
  }
  const rightCode = h.deliveries.at(-1).text.match(/code is (\d{6})/)[1];
  assert.equal((await h.workflows.verifyOtp(h.db, input.email, rightCode)).verified, false);
});

test('OTP resend limit caps delivery at five codes per hour', async () => {
  const h = harness();
  await h.workflows.registerUser(h.db, input);
  for (let send = 0; send < 5; send += 1) {
    const result = await h.workflows.sendOtp(h.db, input.email);
    assert.equal(result.sent, true);
    h.setTime(h.getTime() + 60_001);
  }
  const blocked = await h.workflows.sendOtp(h.db, input.email);
  assert.equal(blocked.accepted, false);
  assert.ok(blocked.retryAfterSeconds > 0);
  assert.equal(h.deliveries.length, 6); // One welcome and five OTP messages.
});

test('expired OTP cannot verify', async () => {
  const h = harness();
  await h.workflows.registerUser(h.db, input);
  await h.workflows.sendOtp(h.db, input.email);
  const code = h.deliveries.at(-1).text.match(/code is (\d{6})/)[1];
  h.setTime(h.getTime() + 11 * 60_000);
  assert.equal((await h.workflows.verifyOtp(h.db, input.email, code)).verified, false);
});

test('activity registration is persisted before one confirmation email', async () => {
  const h = harness();
  const { user } = await h.workflows.registerUser(h.db, input);
  h.deliveries.length = 0;
  h.mailer.send = async (message) => {
    assert.equal(h.db.activityRegistrations.length, 1);
    h.deliveries.push(message);
  };
  const first = await h.workflows.registerForActivity(h.db, user.id, activity.id);
  const duplicate = await h.workflows.registerForActivity(h.db, user.id, activity.id);
  assert.equal(first.emailSent, true);
  assert.match(h.deliveries[0].text, /Sunrise Hike/);
  assert.match(h.deliveries[0].text, /Nandi Hills/);
  assert.equal(duplicate.duplicate, true);
  assert.equal(h.deliveries.length, 1);
});

test('failed activity email does not undo its saved registration', async () => {
  const h = harness();
  const { user } = await h.workflows.registerUser(h.db, input);
  h.mailer.send = async () => { throw Object.assign(new Error('private smtp details'), { code: 'EDELIVERY' }); };
  const result = await h.workflows.registerForActivity(h.db, user.id, activity.id);
  assert.equal(result.emailSent, false);
  assert.equal(h.db.activityRegistrations.length, 1);
});

test('scheduler sends a timezone-aware reminder once, including after scheduler restart', async () => {
  const h = harness({ currentTime: Date.parse('2026-12-04T12:00:00Z') });
  const { user } = await h.workflows.registerUser(h.db, { ...input, interests: ['Sports'] });
  h.db.activityRegistrations.push({ id: 'registration-1', userId: user.id, activityId: activity.id });
  h.deliveries.length = 0;
  const scheduler = createNotificationScheduler({ loadDb: async () => h.db, saveDb: h.saveDb, mailer: h.mailer, activities: [activity], now: h.getTime });
  await scheduler.run();
  const restartedScheduler = createNotificationScheduler({ loadDb: async () => h.db, saveDb: h.saveDb, mailer: h.mailer, activities: [activity], now: h.getTime });
  await restartedScheduler.run();
  assert.equal(h.deliveries.length, 1);
  assert.match(h.deliveries[0].subject, /reminder/i);
  assert.match(h.deliveries[0].text, /Nandi Hills/);
  assert.match(h.deliveries[0].text, /December/);
});
