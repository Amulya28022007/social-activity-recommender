// Demo listings point at real venues sourced from OpenStreetMap. They remain
// sample activities (sample: true) with approximate flags until an organiser
// confirms the exact booking details.
const sampleRows = [
  ['badminton-buddies', 'Badminton Buddies', 'Sports', 'PowerPlay Two Sports Centre', 'PowerPlay Two Sports Centre, Seetharampalya Road, Marathahalli, Bengaluru', '2026-12-05T17:00:00+05:30', 'Meet new people and enjoy a friendly badminton session.', 12.98135, 77.71411],
  ['coffee-conversations', 'Coffee & Conversations', 'Hangout', 'Third Wave Coffee Roasters', 'Third Wave Coffee Roasters, Kundalahalli Main Road, Brookefield, Bengaluru', '2026-12-06T16:00:00+05:30', 'A relaxed coffee meetup to connect with new people.', 12.96322, 77.71718],
  ['beginner-art-workshop', 'Beginner Art Workshop', 'Workshops', 'Mugdha Art Studio', 'Mugdha Art Studio, Service Road, Ashwath Nagar, Marathahalli, Bengaluru', '2026-12-12T11:00:00+05:30', 'Explore your creative side in a beginner-friendly session.', 12.96022, 77.70169],
  ['indie-music-evening', 'Indie Music Evening', 'Music', 'LBB – Life Behind Bars', 'LBB – Life Behind Bars, 100 Feet Road, Indiranagar, Bengaluru', '2026-12-13T18:30:00+05:30', 'Discover local artists and enjoy a laid-back live set.', 12.98339, 77.64042],
  ['street-food-walk', 'Bengaluru Street Food Walk', 'Food', 'V. V. Puram Food Street', 'V. V. Puram Food Street, Old Market Street, VV Puram, Bengaluru', '2026-12-19T17:30:00+05:30', 'Sample local favorites with a small group of food lovers.', 12.95134, 77.57742],
  ['sunrise-trail', 'Sunrise Nature Trail', 'Adventure', 'Sunrise Viewpoint', 'Sunrise Viewpoint, Nandi Hill Road, Nandi Hills, Karnataka', '2026-12-20T05:30:00+05:30', 'Start the day outdoors on an easy guided hike.', 13.36809, 77.68317],
  ['tech-build-night', 'Community Build Night', 'Technology', 'Infomart Tech Park', 'Infomart Tech Park, 5th Cross Road, Adugodi, Bengaluru', '2026-12-26T16:00:00+05:30', 'Bring an idea, meet makers, and build something together.', 12.936, 77.62126],
  ['weekend-football', 'Weekend Football', 'Sports', 'Roots Football School', 'Roots Football School, 14th Main Road, HSR Layout, Bengaluru', '2026-12-27T08:00:00+05:30', 'A casual, all-levels game followed by breakfast.', 12.9232, 77.63908],
];

const demoEvents = sampleRows.map(([id, title, category, venue, address, startsAt, description, latitude, longitude]) => ({
  id,
  title,
  description,
  category,
  venue,
  address,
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
