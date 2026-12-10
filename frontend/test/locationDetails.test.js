import test from 'node:test';
import assert from 'node:assert/strict';
import { locationErrorMessage, parseReverseGeocodeResult, readLastDetectedLocation, requestCurrentPosition, reverseGeocode, saveLastDetectedLocation } from '../src/locationDetails.js';

const position = { coords: { latitude: 12.97, longitude: 77.71, accuracy: 25 }, timestamp: 1_800_000_000_000 };

test('location is read only after the caller requests a position and resolves the accepted coordinates', async () => {
  let requestCount = 0;
  const result = await requestCurrentPosition({ getCurrentPosition(success) { requestCount += 1; success(position); } });
  assert.equal(requestCount, 1);
  assert.equal(result.coords.latitude, 12.97);
  await requestCurrentPosition({ getCurrentPosition(success) { requestCount += 1; success(position); } });
  assert.equal(requestCount, 2);
});

test('permission denial, unsupported browsers and timeouts have actionable states', async () => {
  await assert.rejects(requestCurrentPosition(null), (error) => {
    assert.equal(error.code, 'UNSUPPORTED');
    assert.match(locationErrorMessage(error), /does not support location/i);
    return true;
  });
  await assert.rejects(requestCurrentPosition({ getCurrentPosition(_success, fail) { fail({ code: 1 }); } }), (error) => {
    assert.match(locationErrorMessage(error), /browser.*settings/i);
    return true;
  });
  await assert.rejects(requestCurrentPosition({ getCurrentPosition(_success, fail) { fail({ code: 3 }); } }), (error) => {
    assert.match(locationErrorMessage(error), /too long/i);
    return true;
  });
});

test('Photon reverse lookup returns only place fields supplied by OpenStreetMap', async () => {
  const place = parseReverseGeocodeResult({ features: [{ properties: { name: 'Brookefield', suburb: 'Brookefield', city: 'Bengaluru', state: 'Karnataka' } }] });
  assert.deepEqual(place, { city: 'Bengaluru', neighbourhood: 'Brookefield', region: 'Karnataka' });
  assert.throws(() => parseReverseGeocodeResult({ features: [] }), /No place name/);
});

test('reverse lookup failure is surfaced for the card to show a coordinate fallback', async () => {
  await assert.rejects(reverseGeocode(12.971, 77.715, async () => ({ ok: false, status: 503 })), /HTTP 503/);
});

test('reverse lookup caches a place name within the session and avoids another request', async () => {
  const previousStorage = globalThis.sessionStorage;
  const memory = new Map();
  globalThis.sessionStorage = {
    getItem(key) { return memory.get(key) ?? null; },
    setItem(key, value) { memory.set(key, value); },
    removeItem(key) { memory.delete(key); },
  };
  let fetches = 0;
  const fetchImpl = async () => {
    fetches += 1;
    return { ok: true, json: async () => ({ features: [{ properties: { city: 'Bengaluru', suburb: 'Brookefield', state: 'Karnataka' } }] }) };
  };
  const first = await reverseGeocode(12.9698, 77.715, fetchImpl);
  const cached = await reverseGeocode(12.96981, 77.71501, fetchImpl);
  assert.deepEqual(first, cached);
  assert.equal(fetches, 1);
  const lastLocation = { latitude: 12.97, longitude: 77.71, accuracy: 25, timestamp: new Date(1_800_000_000_000).toISOString() };
  saveLastDetectedLocation(lastLocation);
  assert.deepEqual(readLastDetectedLocation(), lastLocation);
  if (previousStorage === undefined) delete globalThis.sessionStorage;
  else globalThis.sessionStorage = previousStorage;
});
