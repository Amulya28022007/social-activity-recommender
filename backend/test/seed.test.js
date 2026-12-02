import test from 'node:test';
import assert from 'node:assert/strict';
import demoActivities, { seedDemoActivities } from '../src/seedActivities.js';
import { activitiesWithinPreferredDistance } from '../src/recommendations.js';

test('demo seed covers requested categories and supplies labelled approximate neighbourhood coordinates', () => {
  const categories = new Set(demoActivities.map((activity) => activity.category));
  for (const category of ['Sports', 'Music', 'Workshops', 'Food', 'Hangout', 'Adventure']) assert.ok(categories.has(category));
  for (const activity of demoActivities) {
    assert.equal(activity.sample, true);
    assert.ok(activity.venue && activity.address);
    assert.equal(Number.isFinite(activity.latitude), true);
    assert.equal(Number.isFinite(activity.longitude), true);
    assert.equal(activity.coordinatesApproximate, true);
    assert.ok(new Date(activity.endsAt) > new Date(activity.startsAt));
  }
});

test('demo seed is repeatable and preserves unrelated user activity data', () => {
  const userActivity = { id: 'custom-event', title: 'User-created event', sample: false };
  const db = { activities: [userActivity] };
  const first = seedDemoActivities(db);
  const second = seedDemoActivities(db);
  assert.equal(first.inserted.length, demoActivities.length);
  assert.equal(second.inserted.length, 0);
  assert.equal(second.repaired.length, 0);
  assert.equal(db.activities.filter((activity) => activity.id === 'custom-event').length, 1);
  assert.equal(db.activities.length, demoActivities.length + 1);
});

test('demo seed backfills only invalid coordinates and preserves valid and organiser records', () => {
  const validSample = { ...demoActivities[0], latitude: 12.97, longitude: 77.75, coordinatesApproximate: false };
  const invalidSample = { ...demoActivities[1], latitude: 999, longitude: null };
  const userEvent = { id: 'custom-event', sample: false, latitude: null, longitude: null };
  const db = { activities: [validSample, invalidSample, userEvent] };
  const result = seedDemoActivities(db);
  assert.deepEqual(result.repaired, [validSample.id, invalidSample.id]);
  assert.equal(db.activities[0].latitude, 12.97);
  assert.equal(db.activities[0].longitude, 77.75);
  assert.equal(db.activities[0].coordinatesApproximate, true);
  assert.equal(db.activities[1].latitude, demoActivities[1].latitude);
  assert.equal(db.activities[1].longitude, demoActivities[1].longitude);
  assert.equal(db.activities[1].coordinatesApproximate, true);
  assert.equal(db.activities[2].latitude, null);
});

test('all eight seeded demo neighbourhoods can be distance-ranked from a Bengaluru GPS point', () => {
  const db = { activities: [] };
  seedDemoActivities(db);
  const nearby = activitiesWithinPreferredDistance({
    user: { id: 'map-user', location: { latitude: 12.9352, longitude: 77.6245 }, preferredDistanceKm: 50 },
    activities: db.activities,
    now: Date.parse('2026-12-02T00:00:00+05:30'),
  });
  assert.equal(nearby.length, 8);
  assert.ok(nearby.every((activity) => Number.isFinite(activity.distanceKm)));
  assert.equal(nearby[0].title, 'Community Build Night');
});
