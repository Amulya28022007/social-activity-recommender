import test from 'node:test';
import assert from 'node:assert/strict';
import { clearUserLocation, updateUserLocation } from '../src/locationService.js';

test('location update stores only the latest validated point and its metadata', () => {
  const user = { id: 'user-1', location: { latitude: 1, longitude: 2 } };
  const now = Date.parse('2026-12-01T10:00:00.000Z');
  const result = updateUserLocation(user, {
    latitude: 12.9716,
    longitude: 77.5946,
    accuracy: 18.5,
    timestamp: '2026-12-01T09:59:00.000Z',
  }, now);

  assert.equal(result.status, 200);
  assert.deepEqual(user.location, {
    latitude: 12.9716,
    longitude: 77.5946,
    accuracy: 18.5,
    timestamp: '2026-12-01T09:59:00.000Z',
  });
});

test('location update rejects invalid coordinates, accuracy, and future timestamps', () => {
  const user = { id: 'user-1', location: null };
  const now = Date.parse('2026-12-01T10:00:00.000Z');
  assert.equal(updateUserLocation(user, { latitude: 91, longitude: 0 }, now).status, 400);
  assert.equal(updateUserLocation(user, { latitude: 0, longitude: 181 }, now).status, 400);
  assert.equal(updateUserLocation(user, { latitude: 0, longitude: 0, accuracy: -1 }, now).status, 400);
  assert.equal(updateUserLocation(user, { latitude: 0, longitude: 0, timestamp: now + 6 * 60_000 }, now).status, 400);
  assert.equal(user.location, null);
});

test('disabling location clears the saved point', () => {
  const user = { id: 'user-1', location: { latitude: 12, longitude: 77, accuracy: 10, timestamp: new Date().toISOString() } };
  assert.equal(clearUserLocation(user), null);
  assert.equal(user.location, null);
});
