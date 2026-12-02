import test from 'node:test';
import assert from 'node:assert/strict';
import { createActivity, updateActivity, registerForActivity, cancelActivityRegistration, setActivityReaction, deleteActivity, publicActivityListings } from '../src/activityService.js';
import { activitiesWithinPreferredDistance, haversineKm, recommendActivities } from '../src/recommendations.js';

const now = Date.parse('2026-11-01T00:00:00Z');
const organizer = { id: 'org-1', role: 'organizer', name: 'Organizer' };
const attendee = { id: 'user-1', role: 'user', name: 'Asha', interests: ['Sports'], availability: 'Both', preferredDistanceKm: 30, location: { latitude: 12.9716, longitude: 77.5946 } };
const input = { title: 'City football', description: 'Friendly match', category: 'Sports', venue: 'Park', address: 'Bengaluru', latitude: 12.9716, longitude: 77.5946, startsAt: '2026-12-15T10:00:00+05:30', endsAt: '2026-12-15T12:00:00+05:30', capacity: 1, timeZone: 'Asia/Kolkata' };

test('Haversine computes zero and a realistic Bengaluru distance', () => {
  assert.equal(haversineKm({ latitude: 12, longitude: 77 }, { latitude: 12, longitude: 77 }), 0);
  assert.ok(haversineKm({ latitude: 12.9716, longitude: 77.5946 }, { latitude: 12.9352, longitude: 77.6245 }) < 6);
});

test('organisers create activities and users cannot create or edit them', () => {
  const db = { activities: [], activityRegistrations: [], interactions: [] };
  assert.equal(createActivity(db, attendee, input, now).status, 403);
  const created = createActivity(db, organizer, input, now);
  assert.equal(created.status, 201);
  assert.equal(created.activity.participantCount, 0);
  assert.equal(created.activity.sample, false);
  assert.equal(deleteActivity(db, { ...organizer, id: 'another' }, created.activity.id).status, 403);
  assert.equal(updateActivity(db, { ...organizer, id: 'another' }, created.activity.id, input, now).status, 403);
});

test('drafts stay private until published; cancellation removes them from discovery', () => {
  const db = { activities: [], activityRegistrations: [], interactions: [] };
  const draft = createActivity(db, organizer, { ...input, status: 'draft', imageUrl: 'https://example.com/event.jpg' }, now);
  assert.equal(draft.status, 201);
  assert.equal(draft.activity.imageUrl, 'https://example.com/event.jpg');
  assert.deepEqual(publicActivityListings(db, { now }), []);

  const published = updateActivity(db, organizer, draft.activity.id, { ...input, status: 'published' }, now);
  assert.equal(published.status, 200);
  assert.equal(publicActivityListings(db, { now, search: 'friendly' }).length, 1);
  assert.equal(publicActivityListings(db, { now, category: 'Sports' }).length, 1);
  assert.equal(publicActivityListings(db, { now, category: 'Music' }).length, 0);
  assert.equal(publicActivityListings(db, { now: Date.parse('2026-12-16T00:00:00Z') }).length, 0);

  assert.equal(updateActivity(db, organizer, draft.activity.id, { ...input, status: 'cancelled' }, now).status, 200);
  assert.deepEqual(publicActivityListings(db, { now }), []);
});

test('activity images require HTTPS', () => {
  const db = { activities: [], activityRegistrations: [], interactions: [] };
  assert.equal(createActivity(db, organizer, { ...input, imageUrl: 'http://example.com/image.jpg' }, now).status, 400);
});

test('public activity API normalizes numeric coordinate strings and keeps missing points invalid', () => {
  const db = { activities: [
    { id: 'point', title: 'Point event', category: 'Sports', venue: 'Park', address: 'Bengaluru', description: 'A match', startsAt: input.startsAt, latitude: '12.9716', longitude: '77.5946', participantCount: 0, capacity: 20, status: 'published' },
    { id: 'no-point', title: 'No point', category: 'Sports', venue: 'Park', address: 'Bengaluru', description: 'A match', startsAt: input.startsAt, latitude: null, longitude: null, participantCount: 0, capacity: 20, status: 'published' },
  ] };
  const listings = publicActivityListings(db, { now });
  assert.equal(typeof listings[0].latitude, 'number');
  assert.equal(typeof listings[0].longitude, 'number');
  assert.equal(listings[1].latitude, null);
  assert.equal(listings[1].longitude, null);
});

test('registration prevents duplicates and capacity overflow; cancellation frees a place', () => {
  const db = { activities: [], activityRegistrations: [], interactions: [] };
  const { activity } = createActivity(db, organizer, input, now);
  assert.equal(registerForActivity(db, attendee, activity.id, now).status, 201);
  assert.equal(registerForActivity(db, attendee, activity.id, now).status, 409);
  assert.equal(activity.participantCount, 1);
  assert.equal(cancelActivityRegistration(db, attendee, activity.id, now).status, 200);
  assert.equal(activity.participantCount, 0);
  assert.equal(registerForActivity(db, attendee, activity.id, now).status, 201);
});

test('recommendations apply weighted preference, distance, availability and skip rules', () => {
  const near = { id: 'near', ...input, startsAt: '2026-12-15T10:00:00+05:30', participantCount: 0, status: 'published' };
  const far = { ...near, id: 'far', category: 'Music', latitude: 13.05, longitude: 77.7 };
  const result = recommendActivities({ user: attendee, activities: [far, near], now, interactions: [] });
  assert.equal(result.locationRequired, false);
  assert.equal(result.recommendations[0].id, 'near');
  assert.equal(result.recommendations[0].score > result.recommendations[1].score, true);
  const skipped = recommendActivities({ user: attendee, activities: [near], now, interactions: [{ userId: attendee.id, activityId: near.id, type: 'skip' }] });
  assert.equal(skipped.recommendations.length, 0);
});

test('activities without a user location do not receive fabricated nearby ranking', () => {
  const result = recommendActivities({ user: { ...attendee, location: null }, activities: [{ id: 'one', ...input }] });
  assert.equal(result.locationRequired, true);
  assert.deepEqual(result.recommendations, []);
});

test('nearby activity listing uses the authenticated user location and preferred radius', () => {
  const nearby = { id: 'nearby', latitude: 12.98, longitude: 77.59, startsAt: '2027-01-01T10:00:00Z', status: 'published', participantCount: 2, capacity: 10 };
  const farAway = { ...nearby, id: 'far', latitude: 13.4, longitude: 77.6 };
  const result = activitiesWithinPreferredDistance({ user: attendee, activities: [farAway, nearby], now: Date.parse('2026-12-01T00:00:00Z') });
  assert.deepEqual(result.map((item) => item.id), ['nearby']);
  assert.ok(result[0].distanceKm > 0);
  assert.equal(result[0].isFull, false);
});
