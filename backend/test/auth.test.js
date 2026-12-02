import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailWorkflows } from '../src/emailWorkflows.js';
import { createAuthService, createRequireAuth } from '../src/auth.js';

const JWT_SECRET = 'test-only-secret-value-with-at-least-32-bytes';

function createHarness() {
  let current = Date.parse('2026-11-27T00:00:00Z');
  const db = { users: [], searches: [], sentNotifications: [], emailEvents: [], revokedTokens: [] };
  const sent = [];
  const mailer = { configured: true, async send(message) { sent.push(message); } };
  const saveDb = async () => {};
  const loadDb = async () => db;
  const workflows = createEmailWorkflows({ saveDb, mailer, activities: [], now: () => current });
  const auth = createAuthService({ loadDb, saveDb, mailer, workflows, jwtSecret: JWT_SECRET, now: () => current });
  return { db, sent, auth, saveDb, workflows, setTime: (value) => { current = value; }, getTime: () => current };
}

const account = { name: 'Asha Rao', email: 'asha@example.com', password: 'Nearby-Secure-Password-123' };

async function registerVerified(h, data = account) {
  const result = await h.auth.register(h.db, data);
  assert.equal(result.status, 201);
  const verificationEmail = h.sent.find((message) => message.subject === 'Verify your Nearby email' && message.to === data.email);
  const otp = verificationEmail.text.match(/code is (\d{6})/)[1];
  assert.equal((await h.workflows.verifyOtp(h.db, data.email, otp)).verified, true);
  return result.user;
}

test('registration hashes password, starts OTP verification, and returns no secret fields', async () => {
  const h = createHarness();
  const result = await h.auth.register(h.db, account);
  assert.equal(result.status, 201);
  assert.equal(result.user.emailVerified, false);
  assert.equal('passwordHash' in result.user, false);
  assert.equal('otpState' in result.user, false);
  assert.match(h.db.users[0].passwordHash, /^\$2[aby]\$12\$/);
  assert.equal(h.db.users[0].otpState.hash.length, 128);
  assert.equal(h.sent.length, 2); // Welcome and email verification.
});

test('local signup remains usable when optional SMTP is not configured', async () => {
  const h = createHarness();
  h.auth = createAuthService({ loadDb: async () => h.db, saveDb: h.saveDb, mailer: { configured: false }, workflows: h.workflows, jwtSecret: JWT_SECRET, now: h.getTime });
  const result = await h.auth.register(h.db, account);
  assert.equal(result.status, 201);
  assert.equal(result.user.emailVerified, true);
  assert.equal((await h.auth.login(h.db, account)).status, 200);
});

test('duplicate account registration is rejected', async () => {
  const h = createHarness();
  await h.auth.register(h.db, account);
  const duplicate = await h.auth.register(h.db, account);
  assert.equal(duplicate.status, 409);
  assert.equal(h.db.users.length, 1);
});

test('simultaneous registrations for the same email create only one account', async () => {
  const h = createHarness();
  const results = await Promise.all([h.auth.register(h.db, account), h.auth.register(h.db, account)]);
  assert.equal(h.db.users.length, 1);
  assert.equal(results.filter((result) => result.status === 201).length, 1);
  assert.equal(results.filter((result) => result.status === 409).length, 1);
});

test('verified user can log in; incorrect and unverified credentials are rejected', async () => {
  const h = createHarness();
  await h.auth.register(h.db, account);
  assert.equal((await h.auth.login(h.db, account)).status, 403);
  const verificationEmail = h.sent.find((message) => message.subject === 'Verify your Nearby email');
  const otp = verificationEmail.text.match(/code is (\d{6})/)[1];
  await h.workflows.verifyOtp(h.db, account.email, otp);
  assert.equal((await h.auth.login(h.db, { ...account, password: 'wrong-password-value' })).status, 401);
  const login = await h.auth.login(h.db, account);
  assert.equal(login.status, 200);
  assert.equal(login.tokenType, 'Bearer');
  assert.equal((await h.auth.authenticate(`Bearer ${login.token}`)).user.email, account.email);
});

test('legacy passwordless profile can set a password after email OTP and then log in', async () => {
  const h = createHarness();
  const legacy = { id: 'legacy-1', name: 'Legacy User', email: 'legacy@example.com', emailVerified: true, interests: ['Sports'], authVersion: 0 };
  h.db.users.push(legacy);

  // Existing profiles may be verified already, so this recovery flow explicitly
  // permits sending and consuming a fresh OTP for that verified email address.
  const sent = await h.workflows.sendOtp(h.db, legacy.email, { allowVerified: true });
  assert.equal(sent.sent, true);
  const verificationEmail = h.sent.find((message) => message.subject === 'Verify your Nearby email');
  const otp = verificationEmail.text.match(/code is (\d{6})/)[1];
  assert.equal((await h.workflows.verifyOtp(h.db, legacy.email, otp, { allowVerified: true })).verified, true);

  const password = 'Legacy-Secure-Password-123';
  const setup = await h.auth.setLegacyPassword(h.db, { email: legacy.email, newPassword: password });
  assert.equal(setup.status, 200);
  assert.ok(setup.token);
  assert.equal(setup.user.name, 'Legacy User');
  assert.deepEqual(setup.user.interests, ['Sports']);
  assert.equal('passwordHash' in setup.user, false);
  assert.match(legacy.passwordHash, /^\$2[aby]\$12\$/);
  assert.equal((await h.auth.login(h.db, { email: legacy.email, password })).status, 200);
});

test('legacy password setup cannot replace an existing password', async () => {
  const h = createHarness();
  await registerVerified(h);
  const result = await h.auth.setLegacyPassword(h.db, { email: account.email, newPassword: 'Another-Secure-Password-456' });
  assert.equal(result.status, 409);
});

test('expired JWT is rejected', async () => {
  const h = createHarness();
  await registerVerified(h);
  const login = await h.auth.login(h.db, account);
  h.setTime(h.getTime() + 16 * 60_000);
  assert.equal(await h.auth.authenticate(`Bearer ${login.token}`), null);
});

test('auth middleware rejects anonymous requests and exposes verified caller identity', async () => {
  const h = createHarness();
  await registerVerified(h);
  const login = await h.auth.login(h.db, account);
  const middleware = createRequireAuth(h.auth);
  const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  let advanced = false;
  await middleware({ get: () => undefined }, res, () => { advanced = true; });
  assert.equal(res.code, 401);
  assert.equal(advanced, false);
  const req = { get: () => `Bearer ${login.token}` };
  await middleware(req, res, () => { advanced = true; });
  assert.equal(req.authUser.email, account.email);
  assert.equal(advanced, true);
});

test('logout revokes a token', async () => {
  const h = createHarness();
  await registerVerified(h);
  const login = await h.auth.login(h.db, account);
  const identity = await h.auth.authenticate(`Bearer ${login.token}`);
  await h.auth.logout(h.db, identity.claims);
  assert.equal(await h.auth.authenticate(`Bearer ${login.token}`), null);
});

test('forgot password OTP resets password once and invalidates previous sessions', async () => {
  const h = createHarness();
  await registerVerified(h);
  const login = await h.auth.login(h.db, account);
  assert.equal((await h.auth.forgotPassword(h.db, account.email)).status, 202);
  const resetEmail = h.sent.find((message) => message.subject === 'Reset your Nearby password');
  const otp = resetEmail.text.match(/code is (\d{6})/)[1];
  const nextPassword = 'Another-Secure-Password-456';
  const reset = await h.auth.resetPassword(h.db, { email: account.email, otp, newPassword: nextPassword });
  assert.equal(reset.status, 200);
  assert.equal((await h.auth.login(h.db, account)).status, 401);
  const nextLogin = await h.auth.login(h.db, { email: account.email, password: nextPassword });
  assert.equal(nextLogin.status, 200);
  assert.equal(await h.auth.authenticate(`Bearer ${login.token}`), null);
  assert.equal((await h.auth.resetPassword(h.db, { email: account.email, otp, newPassword: account.password })).status, 400);
});

test('expired password reset OTP is rejected', async () => {
  const h = createHarness();
  await registerVerified(h);
  await h.auth.forgotPassword(h.db, account.email);
  const resetEmail = h.sent.find((message) => message.subject === 'Reset your Nearby password');
  const otp = resetEmail.text.match(/code is (\d{6})/)[1];
  h.setTime(h.getTime() + 11 * 60_000);
  assert.equal((await h.auth.resetPassword(h.db, { email: account.email, otp, newPassword: 'Another-Secure-Password-456' })).status, 400);
});

test('profile updates allow preference fields but reject protected account fields', async () => {
  const h = createHarness();
  const user = await registerVerified(h);
  const result = await h.auth.updateProfile(h.db, h.db.users[0], { name: 'Asha New', interests: ['Music', 'Art'] });
  assert.equal(result.status, 200);
  assert.equal(result.user.name, 'Asha New');
  assert.deepEqual(result.user.interests, ['Music', 'Art']);
  assert.equal('passwordHash' in result.user, false);
  const blocked = await h.auth.updateProfile(h.db, h.db.users[0], { role: 'admin', id: 'different-id' });
  assert.equal(blocked.status, 400);
  assert.equal(h.db.users[0].id, user.id);
  assert.equal(h.db.users[0].role, 'user');
});

test('preferred activity radius accepts only the six saved radius options', async () => {
  const h = createHarness();
  await registerVerified(h);
  const selected = await h.auth.updateProfile(h.db, h.db.users[0], { preferredDistanceKm: 15 });
  assert.equal(selected.status, 200);
  assert.equal(selected.user.preferredDistanceKm, 15);
  assert.equal(h.db.users[0].preferredDistanceKm, 15);
  assert.equal((await h.auth.updateProfile(h.db, h.db.users[0], { preferredDistanceKm: 12 })).status, 400);
});

test('authenticated identity is bound to one account, not a caller-supplied user ID', async () => {
  const h = createHarness();
  await registerVerified(h, account);
  const other = { name: 'Mira Rao', email: 'mira@example.com', password: 'Another-Secure-Password-789' };
  await registerVerified(h, other);
  const firstLogin = await h.auth.login(h.db, account);
  const identity = await h.auth.authenticate(`Bearer ${firstLogin.token}`);
  assert.equal(identity.user.email, account.email);
  assert.notEqual(identity.user.id, h.db.users.find((user) => user.email === other.email).id);
});
