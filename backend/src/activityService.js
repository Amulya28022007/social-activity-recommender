import { randomUUID } from 'node:crypto';

export const ACTIVITY_CATEGORIES = ['Sports', 'Music', 'Workshops', 'Food', 'Hangout', 'Adventure', 'Technology', 'Art'];

export function publicActivityListings(db, { category = '', search = '', now = Date.now() } = {}) {
  const normalizedCategory = String(category).trim().toLowerCase();
  const term = String(search).trim().toLowerCase();
  return db.activities.filter((activity) => activity.status === 'published' && new Date(activity.startsAt).getTime() > now)
    .filter((activity) => !normalizedCategory || String(activity.category || '').toLowerCase() === normalizedCategory)
    .filter((activity) => !term || `${activity.title} ${activity.description} ${activity.category} ${activity.venue} ${activity.address}`.toLowerCase().includes(term))
    .map((activity) => {
      const latitude = Number(activity.latitude);
      const longitude = Number(activity.longitude);
      const hasCoordinates = activity.latitude !== null && activity.latitude !== undefined && activity.latitude !== ''
        && activity.longitude !== null && activity.longitude !== undefined && activity.longitude !== ''
        && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
        && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
      return {
        ...activity,
        latitude: hasCoordinates ? latitude : null,
        longitude: hasCoordinates ? longitude : null,
        isFull: activity.participantCount >= activity.capacity,
      };
    });
}

function activityValues(input, existing, now) {
  const merged = { ...existing, ...input };
  const errors = [];
  for (const field of ['title', 'description', 'category', 'venue', 'address', 'startsAt', 'endsAt']) {
    if (merged[field] === undefined || merged[field] === null || String(merged[field]).trim() === '') errors.push(`${field} is required.`);
  }
  if (String(merged.title || '').trim().length > 120) errors.push('Title must be at most 120 characters.');
  if (String(merged.description || '').length > 3000) errors.push('Description must be at most 3000 characters.');
  const imageUrl = typeof merged.imageUrl === 'string' ? merged.imageUrl.trim() : '';
  if (imageUrl.length > 2000) errors.push('Image URL must be at most 2000 characters.');
  if (imageUrl) {
    try { if (new URL(imageUrl).protocol !== 'https:') errors.push('Image URL must use HTTPS.'); }
    catch { errors.push('Enter a valid HTTPS image URL.'); }
  }
  const status = merged.status || 'published';
  if (!['draft', 'published', 'cancelled'].includes(status)) errors.push('Choose draft, published, or cancelled status.');
  if (!ACTIVITY_CATEGORIES.includes(merged.category)) errors.push('Select a valid activity category.');
  if (String(merged.venue || '').trim().length > 160 || String(merged.address || '').trim().length > 300) errors.push('Venue or address is too long.');
  const startsAt = new Date(merged.startsAt);
  const endsAt = new Date(merged.endsAt);
  if (!Number.isFinite(startsAt.getTime()) || startsAt.getTime() <= now) errors.push('Start time must be a valid future date and time.');
  if (!Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) errors.push('End time must be after the start time.');
  if (!Number.isFinite(merged.latitude) || merged.latitude < -90 || merged.latitude > 90) errors.push('Latitude must be between -90 and 90.');
  if (!Number.isFinite(merged.longitude) || merged.longitude < -180 || merged.longitude > 180) errors.push('Longitude must be between -180 and 180.');
  if (!Number.isInteger(Number(merged.capacity)) || Number(merged.capacity) < 1 || Number(merged.capacity) > 5000) errors.push('Capacity must be between 1 and 5000.');
  try { new Intl.DateTimeFormat('en', { timeZone: merged.timeZone || 'Asia/Kolkata' }); }
  catch { errors.push('Select a valid event timezone.'); }
  return { errors, values: { ...merged, title: String(merged.title || '').trim(), description: String(merged.description || '').trim(), imageUrl, status, venue: String(merged.venue || '').trim(), address: String(merged.address || '').trim(), startsAt, endsAt, timeZone: merged.timeZone || 'Asia/Kolkata', capacity: Number(merged.capacity) } };
}

export function createActivity(db, user, input, now = Date.now()) {
  if (user.role !== 'organizer') return { status: 403, error: 'Organizer access is required.' };
  const { errors, values } = activityValues(input, null, now);
  if (errors.length) return { status: 400, errors };
  const activity = {
    id: randomUUID(), organizerId: user.id, organizerName: user.name,
    title: values.title, description: values.description, imageUrl: values.imageUrl,
    category: values.category, venue: values.venue, address: values.address,
    latitude: values.latitude, longitude: values.longitude,
    coordinatesApproximate: false,
    startsAt: values.startsAt, endsAt: values.endsAt, timeZone: values.timeZone,
    capacity: values.capacity, participantCount: 0, status: values.status, sample: false,
    createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
  };
  db.activities.push(activity);
  return { status: 201, activity };
}

export function updateActivity(db, user, activityId, input, now = Date.now()) {
  const activity = db.activities.find((item) => item.id === activityId && item.status !== 'deleted');
  if (!activity) return { status: 404, error: 'Activity not found.' };
  if (activity.organizerId !== user.id) return { status: 403, error: 'You can only edit your own activities.' };
  if (new Date(activity.startsAt).getTime() <= now) return { status: 409, error: 'Started activities cannot be edited.' };
  const { errors, values } = activityValues(input, activity, now);
  if (errors.length) return { status: 400, errors };
  if (values.capacity < activity.participantCount) return { status: 409, error: 'Capacity cannot be lower than the current participant count.' };
  for (const key of ['title', 'description', 'imageUrl', 'category', 'venue', 'address', 'latitude', 'longitude', 'startsAt', 'endsAt', 'timeZone', 'capacity', 'status']) activity[key] = values[key];
  activity.updatedAt = new Date(now).toISOString();
  if (values.status === 'cancelled') {
    for (const registration of db.activityRegistrations || []) {
      if (registration.activityId === activity.id && registration.status === 'registered') {
        registration.status = 'cancelled';
        registration.cancelledAt = new Date(now).toISOString();
      }
    }
    activity.participantCount = 0;
  }
  return { status: 200, activity };
}

export function deleteActivity(db, user, activityId) {
  const activity = db.activities.find((item) => item.id === activityId && item.status !== 'deleted');
  if (!activity) return { status: 404, error: 'Activity not found.' };
  if (activity.organizerId !== user.id) return { status: 403, error: 'You can only delete your own activities.' };
  activity.status = 'deleted';
  for (const registration of db.activityRegistrations || []) {
    if (registration.activityId === activity.id && registration.status === 'registered') {
      registration.status = 'cancelled';
      registration.cancelledAt = new Date().toISOString();
    }
  }
  activity.participantCount = 0;
  return { status: 200, activity };
}

export function registerForActivity(db, user, activityId, now = Date.now(), attendee = null) {
  const activity = db.activities.find((item) => item.id === activityId && item.status === 'published');
  if (!activity) return { status: 404, error: 'Activity not found.' };
  if (new Date(activity.startsAt).getTime() <= now) return { status: 409, error: 'This activity has already started.' };
  const current = db.activityRegistrations.find((item) => item.userId === user.id && item.activityId === activity.id);
  if (current?.status === 'registered' || current?.status === 'attended') return { status: 409, error: 'You are already registered for this activity.' };
  if (activity.participantCount >= activity.capacity) return { status: 409, error: 'This activity is full.' };
  let registration = current;
  if (registration) Object.assign(registration, { status: 'registered', registeredAt: new Date(now).toISOString(), cancelledAt: null, ...(attendee ? { attendee } : {}) });
  else {
    registration = { id: randomUUID(), userId: user.id, activityId: activity.id, status: 'registered', registeredAt: new Date(now).toISOString(), ...(attendee ? { attendee } : {}) };
    db.activityRegistrations.push(registration);
  }
  activity.participantCount += 1;
  const oldInteraction = db.interactions.find((item) => item.userId === user.id && item.activityId === activity.id && item.type === 'registered');
  if (!oldInteraction) db.interactions.push({ id: randomUUID(), userId: user.id, activityId: activity.id, category: activity.category, type: 'registered', createdAt: new Date(now).toISOString() });
  return { status: 201, activity, registration, repeated: Boolean(current) };
}

export function cancelActivityRegistration(db, user, activityId, now = Date.now()) {
  const registration = db.activityRegistrations.find((item) => item.userId === user.id && item.activityId === activityId && item.status === 'registered');
  if (!registration) return { status: 404, error: 'Active registration not found.' };
  const activity = db.activities.find((item) => item.id === activityId);
  if (new Date(activity.startsAt).getTime() <= now) return { status: 409, error: 'Started activities cannot be cancelled.' };
  registration.status = 'cancelled';
  registration.cancelledAt = new Date(now).toISOString();
  activity.participantCount = Math.max(0, activity.participantCount - 1);
  db.interactions = db.interactions.filter((item) => !(item.userId === user.id && item.activityId === activityId && item.type === 'registered'));
  return { status: 200, registration, activity };
}

export function setActivityReaction(db, user, activityId, type, now = Date.now()) {
  if (!['like', 'skip'].includes(type)) return { status: 400, error: 'Choose like or skip.' };
  const activity = db.activities.find((item) => item.id === activityId && item.status === 'published');
  if (!activity) return { status: 404, error: 'Activity not found.' };
  db.interactions = db.interactions.filter((item) => !(item.userId === user.id && item.activityId === activityId && ['like', 'skip'].includes(item.type)));
  const interaction = { id: randomUUID(), userId: user.id, activityId, category: activity.category, type, createdAt: new Date(now).toISOString() };
  db.interactions.push(interaction);
  return { status: 200, interaction };
}

export function markAttendance(db, user, activityId, now = Date.now()) {
  const registration = db.activityRegistrations.find((item) => item.userId === user.id && item.activityId === activityId && item.status === 'registered');
  const activity = db.activities.find((item) => item.id === activityId);
  if (!registration || !activity) return { status: 404, error: 'A current registration is required to mark attendance.' };
  if (new Date(activity.endsAt).getTime() > now) return { status: 409, error: 'Attendance can be marked after the activity ends.' };
  registration.status = 'attended';
  let interaction = db.interactions.find((item) => item.userId === user.id && item.activityId === activityId && item.type === 'attend');
  if (interaction) Object.assign(interaction, { createdAt: new Date(now).toISOString() });
  else {
    interaction = { id: randomUUID(), userId: user.id, activityId, category: activity.category, type: 'attend', createdAt: new Date(now).toISOString() };
    db.interactions.push(interaction);
  }
  return { status: 200, registration, interaction };
}

export function saveFeedback(db, user, activityId, rating, comment, now = Date.now()) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || (comment !== undefined && (typeof comment !== 'string' || comment.length > 1000))) return { status: 400, error: 'Rating must be 1–5 and feedback must be under 1000 characters.' };
  const registration = db.activityRegistrations.find((item) => item.userId === user.id && item.activityId === activityId && item.status === 'attended');
  if (!registration) return { status: 403, error: 'Feedback is available after attendance.' };
  let interaction = db.interactions.find((item) => item.userId === user.id && item.activityId === activityId && item.type === 'feedback');
  if (interaction) Object.assign(interaction, { rating, comment: comment || '', createdAt: new Date(now).toISOString() });
  else {
    interaction = { id: randomUUID(), userId: user.id, activityId, type: 'feedback', rating, comment: comment || '', createdAt: new Date(now).toISOString() };
    db.interactions.push(interaction);
  }
  return { status: 200, interaction };
}
