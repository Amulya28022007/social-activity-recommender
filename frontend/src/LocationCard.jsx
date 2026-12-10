import { useEffect, useState } from 'react';
import { hasValidPoint } from './locationUtils';
import { reverseGeocode } from './locationDetails';
import './LocationCard.css';

function LocationIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.4" /></svg>;
}

export default function LocationCard({ status, location, error, onRequest, onClear, canClear = false }) {
  const hasLocation = hasValidPoint(location);
  const locationKey = hasLocation ? `${location.latitude},${location.longitude}` : '';
  const [placeResult, setPlaceResult] = useState({ key: '', place: null, status: 'idle' });
  const place = placeResult.key === locationKey ? placeResult.place : null;
  const placeStatus = placeResult.key === locationKey ? placeResult.status : hasLocation ? 'loading' : 'idle';

  useEffect(() => {
    if (!hasLocation) return undefined;
    let active = true;
    reverseGeocode(location.latitude, location.longitude)
      .then((result) => { if (active) setPlaceResult({ key: locationKey, place: result, status: 'success' }); })
      .catch(() => { if (active) setPlaceResult({ key: locationKey, place: null, status: 'error' }); });
    return () => { active = false; };
  }, [hasLocation, location?.latitude, location?.longitude, locationKey]);

  const requesting = status === 'requesting';
  const denied = status === 'denied';
  const detected = hasLocation;
  const title = denied ? 'Location access is disabled' : 'Your Location';
  const buttonLabel = denied || ['timeout', 'unavailable', 'error'].includes(status) ? 'Retry Location' : 'Enable Location';
  const description = denied
    ? 'Allow location access in your browser settings, then retry.'
    : 'Discover activities and experiences around you.';

  return <section className={`location-card ${detected ? 'location-card-detected' : ''} ${denied ? 'location-card-denied' : ''}`} aria-labelledby="location-card-title">
    <div className="location-card-topline">
      <span className="location-card-icon"><LocationIcon /></span>
      {detected && <span className="location-enabled"><i aria-hidden="true" />Location enabled</span>}
    </div>
    <h2 id="location-card-title">{detected ? 'You’re near' : title}</h2>
    {requesting ? <div className="location-card-loading" role="status"><span className="location-spinner" />Finding your current location…</div>
      : detected ? <>
        <div className="location-card-place" aria-live="polite">
          {requesting && <p className="location-place-pending location-refreshing" role="status"><span className="location-spinner" />Refreshing your current location…</p>}
          {!requesting && placeStatus === 'loading' && <p className="location-place-pending">Looking up your area…</p>}
          {!requesting && placeStatus === 'success' && <>
            {place.neighbourhood && <strong>{place.neighbourhood}</strong>}
            {place.city && <span>{place.city}</span>}
            {place.region && <small>{place.region}</small>}
            <small className="location-area-note">Area name from OpenStreetMap</small>
          </>}
          {!requesting && placeStatus === 'error' && <>
            <p className="location-place-pending">Area name unavailable right now.</p>
            <span className="location-coordinates">Detected coordinates · {location.latitude.toFixed(4)}, {location.longitude.toFixed(4)}</span>
          </>}
        </div>
        <div className="location-card-actions">
          <button className="location-card-primary" onClick={onRequest} disabled={requesting} aria-label="Refresh your current location">
            <LocationIcon />Refresh Location
          </button>
          {canClear && <button className="location-card-clear" onClick={onClear}>Clear saved location</button>}
        </div>
      </> : <>
        <p className="location-card-description">{description}</p>
        {error && <p className="location-card-error" role="alert">{error}</p>}
        <button className="location-card-primary" onClick={onRequest} disabled={requesting}>
          <LocationIcon />{buttonLabel}
        </button>
      </>}
    {detected && error && <p className="location-card-error" role="status">{error}</p>}
    {!detected && !denied && ['timeout', 'unavailable', 'error'].includes(status) && !error && <p className="location-card-error" role="alert">{status === 'timeout' ? 'Location retrieval timed out. Please retry.' : status === 'unavailable' ? 'Location is unavailable on this device.' : 'Location could not be retrieved. Please retry.'}</p>}
    <p className="location-card-attribution">Place names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a></p>
  </section>;
}
