const radians = (degrees) => degrees * Math.PI / 180;

export function hasValidPoint(point) {
  return Number.isFinite(point?.latitude) && point.latitude >= -90 && point.latitude <= 90
    && Number.isFinite(point?.longitude) && point.longitude >= -180 && point.longitude <= 180;
}

export function haversineKm(a, b) {
  if (!hasValidPoint(a) || !hasValidPoint(b)) return null;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const TRAVEL_MODES = new Set(['driving', 'walking', 'bicycling', 'transit']);

export function buildDirectionsUrl(activity, location, travelMode = 'driving') {
  const hasVerifiedPoint = hasValidPoint(activity) && activity.coordinatesApproximate !== true;
  const destination = hasVerifiedPoint
    ? `${activity.latitude},${activity.longitude}`
    : String(activity.address || activity.venue || '').trim();
  if (!destination) return null;
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  if (hasValidPoint(location)) url.searchParams.set('origin', `${location.latitude},${location.longitude}`);
  url.searchParams.set('destination', destination);
  url.searchParams.set('travelmode', TRAVEL_MODES.has(travelMode) ? travelMode : 'driving');
  return url.toString();
}
