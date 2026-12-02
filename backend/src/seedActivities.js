const sampleRows = [
  ['badminton-buddies', 'Badminton Buddies', 'Sports', 'Whitefield Sports Centre (demo venue)', 'Whitefield, Bengaluru', '2026-12-05T17:00:00+05:30', 'Meet new people and enjoy a friendly badminton session.', 12.9698, 77.75],
  ['coffee-conversations', 'Coffee & Conversations', 'Hangout', 'Brookefield Cafe District (demo venue)', 'Brookefield, Bengaluru', '2026-12-06T16:00:00+05:30', 'A relaxed coffee meetup to connect with new people.', 12.9698, 77.715],
  ['beginner-art-workshop', 'Beginner Art Workshop', 'Workshops', 'Marathahalli Community Studio (demo venue)', 'Marathahalli, Bengaluru', '2026-12-12T11:00:00+05:30', 'Explore your creative side in a beginner-friendly session.', 12.956, 77.701],
  ['indie-music-evening', 'Indie Music Evening', 'Music', 'Indiranagar Live Room (demo venue)', 'Indiranagar, Bengaluru', '2026-12-13T18:30:00+05:30', 'Discover local artists and enjoy a laid-back live set.', 12.9784, 77.6408],
  ['street-food-walk', 'Bengaluru Street Food Walk', 'Food', 'VV Puram Food Street (demo venue)', 'VV Puram, Bengaluru', '2026-12-19T17:30:00+05:30', 'Sample local favorites with a small group of food lovers.', 12.9547, 77.5684],
  ['sunrise-trail', 'Sunrise Nature Trail', 'Adventure', 'Nandi Hills (demo meeting point)', 'Nandi Hills, Karnataka', '2026-12-20T05:30:00+05:30', 'Start the day outdoors on an easy guided hike.', 13.3702, 77.6835],
  ['tech-build-night', 'Community Build Night', 'Technology', 'Koramangala Makerspace (demo venue)', 'Koramangala, Bengaluru', '2026-12-26T16:00:00+05:30', 'Bring an idea, meet makers, and build something together.', 12.9352, 77.6245],
  ['weekend-football', 'Weekend Football', 'Sports', 'HSR Layout Community Ground (demo venue)', 'HSR Layout, Bengaluru', '2026-12-27T08:00:00+05:30', 'A casual, all-levels game followed by breakfast.', 12.9116, 77.6474],
];

const demoEvents = sampleRows.map(([id, title, category, venue, area, startsAt, description, latitude, longitude]) => ({
  id,
  title,
  description,
  category,
  venue,
  address: `${area} — demonstration listing; exact venue to be confirmed`,
  latitude,
  longitude,
  coordinatesApproximate: true,
  startsAt,
  endsAt: new Date(new Date(startsAt).getTime() + 2 * 60 * 60_000).toISOString(),
  timeZone: 'Asia/Kolkata',
  organizerId: 'nearby-demo',
  organizerName: 'Nearby Demo Organiser',
  capacity: 20,
  participantCount: 0,
  status: 'published',
  sample: true,
}));

const validCoordinatePair = (activity) => Number.isFinite(activity.latitude) && activity.latitude >= -90 && activity.latitude <= 90
  && Number.isFinite(activity.longitude) && activity.longitude >= -180 && activity.longitude <= 180;

// Adds missing demo records and backfills only invalid coordinates on known
// demo rows. These neighbourhood-centre points are approximate, not venues.
export function seedDemoActivities(db) {
  db.activities ||= [];
  const inserted = [];
  const repaired = [];
  for (const demo of demoEvents) {
    const existing = db.activities.find((item) => item.id === demo.id);
    if (!existing) {
      db.activities.push({ ...demo });
      inserted.push(demo.id);
      continue;
    }
    if (existing.sample !== true) continue;
    let changed = false;
    for (const field of ['venue', 'address', 'endsAt', 'timeZone']) {
      const missing = existing[field] === undefined || existing[field] === null || existing[field] === '';
      if (missing) { existing[field] = demo[field]; changed = true; }
    }
    if (!validCoordinatePair(existing)) {
      existing.latitude = demo.latitude;
      existing.longitude = demo.longitude;
      changed = true;
    }
    if (existing.coordinatesApproximate !== true) { existing.coordinatesApproximate = true; changed = true; }
    if (!existing.venue && existing.location) { existing.venue = existing.location; changed = true; }
    if (changed) repaired.push(demo.id);
  }
  return { inserted, repaired };
}

export default demoEvents;
