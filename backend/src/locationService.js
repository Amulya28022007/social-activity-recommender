export function updateUserLocation(user, input, now = Date.now()) {
  const { latitude, longitude, accuracy, timestamp } = input || {};
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { status: 400, error: 'Provide valid latitude and longitude coordinates.' };
  }
  if (accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100_000)) {
    return { status: 400, error: 'Accuracy must be between 0 and 100000 metres.' };
  }
  const time = timestamp === undefined ? now : new Date(timestamp).getTime();
  if (!Number.isFinite(time) || time > now + 5 * 60_000) {
    return { status: 400, error: 'Provide a valid location timestamp.' };
  }
  user.location = { latitude, longitude, accuracy: accuracy ?? null, timestamp: new Date(time).toISOString() };
  return { status: 200, location: user.location };
}

export function clearUserLocation(user) {
  user.location = null;
  return user.location;
}
