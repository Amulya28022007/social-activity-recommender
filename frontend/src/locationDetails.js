const reverseCache = new Map();
let lastReverseRequestAt = 0;
let reverseQueue = Promise.resolve();

export function readLastDetectedLocation() {
  try {
    const profileLocation = JSON.parse(sessionStorage.getItem('nearbyUser') || 'null')?.location;
    const detected = JSON.parse(sessionStorage.getItem('nearbyLastLocation') || 'null')?.location;
    return profileLocation || detected || null;
  } catch {
    return null;
  }
}

export function saveLastDetectedLocation(location) {
  try {
    if (location) sessionStorage.setItem('nearbyLastLocation', JSON.stringify({ location }));
    else sessionStorage.removeItem('nearbyLastLocation');
  } catch { /* Session storage can be unavailable in restricted browser modes. */ }
}

export function requestCurrentPosition(geolocation = globalThis.navigator?.geolocation) {
  if (!geolocation?.getCurrentPosition) {
    return Promise.reject(Object.assign(new Error('This browser does not support location services.'), { code: 'UNSUPPORTED' }));
  }
  return new Promise((resolve, reject) => {
    try {
      geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        maximumAge: 60_000,
        timeout: 15_000,
      });
    } catch (error) { reject(error); }
  });
}

export function locationErrorMessage(error) {
  if (error?.code === 1) return 'Location access is disabled. Allow it in your browser’s site settings, then retry.';
  if (error?.code === 2) return 'Your device could not determine a location. Check that device location services are on, then retry.';
  if (error?.code === 3) return 'Location took too long to respond. Check your connection or device settings, then retry.';
  if (error?.code === 'UNSUPPORTED') return 'This browser does not support location services. You can still browse activities.';
  return 'Location could not be retrieved. Check that this page is open on HTTPS or localhost, then retry.';
}

function placeFromFeature(feature) {
  const properties = feature?.properties;
  if (!properties) return null;
  const city = properties.city || properties.town || properties.village || properties.locality || '';
  const neighbourhood = properties.suburb || properties.neighbourhood || properties.district || '';
  const region = properties.state || properties.county || '';
  if (!city && !neighbourhood && !region) return null;
  return { city, neighbourhood, region };
}

export function parseReverseGeocodeResult(data) {
  const place = placeFromFeature(data?.features?.[0]);
  if (!place) throw new Error('No place name was returned for this location.');
  return place;
}

function cacheKey(latitude, longitude) {
  // Three decimal places are sufficient for a neighbourhood label and avoid
  // repeated lookups as GPS readings move by a few metres.
  return `${Number(latitude).toFixed(3)},${Number(longitude).toFixed(3)}`;
}

function getCachedPlace(key) {
  if (reverseCache.has(key)) return reverseCache.get(key);
  try {
    const cached = JSON.parse(sessionStorage.getItem(`nearbyPlace:${key}`) || 'null');
    if (cached?.city || cached?.neighbourhood || cached?.region) {
      reverseCache.set(key, cached);
      return cached;
    }
  } catch { /* Ignore invalid or unavailable session cache. */ }
  return null;
}

async function waitForRateLimit() {
  const delay = Math.max(0, 1100 - (Date.now() - lastReverseRequestAt));
  if (delay) await new Promise((resolve) => globalThis.setTimeout(resolve, delay));
  lastReverseRequestAt = Date.now();
}

export function reverseGeocode(latitude, longitude, fetchImpl = globalThis.fetch) {
  const key = cacheKey(latitude, longitude);
  const cached = getCachedPlace(key);
  if (cached) return Promise.resolve(cached);
  if (reverseCache.has(`pending:${key}`)) return reverseCache.get(`pending:${key}`);

  const lookup = reverseQueue.catch(() => {}).then(async () => {
    await waitForRateLimit();
    const url = new URL('https://photon.komoot.io/reverse');
    url.searchParams.set('lat', String(latitude));
    url.searchParams.set('lon', String(longitude));
    url.searchParams.set('lang', 'en');
    const controller = new AbortController();
    const timeout = globalThis.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Reverse geocoding failed with HTTP ${response.status}.`);
      const place = parseReverseGeocodeResult(await response.json());
      reverseCache.set(key, place);
      try { sessionStorage.setItem(`nearbyPlace:${key}`, JSON.stringify(place)); } catch { /* Cache is optional. */ }
      return place;
    } finally { globalThis.clearTimeout(timeout); }
  });
  reverseQueue = lookup;
  reverseCache.set(`pending:${key}`, lookup);
  return lookup.finally(() => reverseCache.delete(`pending:${key}`));
}
