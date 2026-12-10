import { useEffect, useMemo, useRef, useState } from 'react';
import { MarkerClusterer } from '@googlemaps/markerclusterer';
import { buildDirectionsUrl, haversineKm, hasValidPoint } from './locationUtils';
import './GoogleMapView.css';

const MAPS_LOAD_TIMEOUT_MS = 15_000;
let mapsPromise;

function loadGoogleMaps(apiKey) {
  if (window.google?.maps?.importLibrary) return Promise.resolve(window.google.maps);
  if (mapsPromise) return mapsPromise;

  const load = new Promise((resolve, reject) => {
    let timeout;
    let script;
    let settled = false;
    const previousAuthFailure = window.gm_authFailure;

    const cleanup = (restoreAuthFailure = true) => {
      window.clearTimeout(timeout);
      if (window.__nearbyGoogleMapsReady === ready) delete window.__nearbyGoogleMapsReady;
      if (restoreAuthFailure && window.gm_authFailure === authFailure) {
        if (previousAuthFailure) window.gm_authFailure = previousAuthFailure;
        else delete window.gm_authFailure;
      }
    };
    const fail = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      script?.remove();
      reject(new Error(message));
    };
    const ready = () => {
      if (!window.google?.maps?.importLibrary) {
        fail('Google Maps loaded without its JavaScript API. Check the API key and Maps JavaScript API settings.');
        return;
      }
      if (settled) return;
      settled = true;
      cleanup(false);
      resolve(window.google.maps);
    };
    const authFailure = () => {
      const message = 'Google rejected this API key. Check that billing and the Maps JavaScript API are enabled and that this site is allowed by the key’s HTTP referrer restrictions.';
      if (settled) window.dispatchEvent(new CustomEvent('nearby-google-maps-auth-failure', { detail: message }));
      else fail(message);
      if (typeof previousAuthFailure === 'function') previousAuthFailure();
    };

    window.__nearbyGoogleMapsReady = ready;
    window.gm_authFailure = authFailure;
    timeout = window.setTimeout(() => {
      fail('Google Maps took too long to load. Check your connection, API key, billing, and website restrictions.');
    }, MAPS_LOAD_TIMEOUT_MS);

    script = document.querySelector('script[data-nearby-google-maps]');
    if (!script) {
      script = document.createElement('script');
      script.dataset.nearbyGoogleMaps = 'true';
      const url = new URL('https://maps.googleapis.com/maps/api/js');
      url.searchParams.set('key', apiKey);
      url.searchParams.set('v', 'weekly');
      url.searchParams.set('loading', 'async');
      url.searchParams.set('callback', '__nearbyGoogleMapsReady');
      script.src = url.toString();
      script.async = true;
      document.head.appendChild(script);
    }

    script.addEventListener('error', () => {
      fail('Google Maps could not be downloaded. Check your connection, API key, and Maps JavaScript API settings.');
    }, { once: true });
    script.addEventListener('load', () => {
      if (window.google?.maps?.importLibrary) ready();
      else fail('Google Maps loaded without its JavaScript API. Check the API key and Maps JavaScript API settings.');
    }, { once: true });
    if (window.google?.maps?.importLibrary) ready();
  });

  mapsPromise = load;
  load.catch(() => {
    if (mapsPromise === load) mapsPromise = undefined;
  });
  return load;
}

const radiusOptions = [2, 5, 10, 15, 25, 50];
const colors = {
  Sports: '#d57442',
  Music: '#7654a2',
  Workshops: '#bd8040',
  Food: '#ad5738',
  Hangout: '#47755a',
  Adventure: '#37746d',
  Technology: '#3b7890',
  Art: '#a64f72',
};
const dateLabel = (value, zone) => new Intl.DateTimeFormat('en-IN', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  timeZone: zone || undefined,
}).format(new Date(value));
const timeLabel = (value, zone) => new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: zone || undefined,
}).format(new Date(value));

function supportedRadius(value) {
  const radius = Number(value);
  if (radiusOptions.includes(radius)) return radius;
  return radiusOptions.reduce((nearest, option) => (
    Math.abs(option - radius) < Math.abs(nearest - radius) ? option : nearest
  ), radiusOptions[0]);
}

const pinIconCache = new Map();

function categoryInitial(category = '') {
  return (String(category).trim()[0] || '•').toUpperCase();
}

function activityPinIcon(maps, activity, selected = false) {
  const color = colors[activity.category] || '#47755a';
  const approximate = activity.coordinatesApproximate === true;
  const key = `${activity.category}|${approximate}|${selected}`;
  if (pinIconCache.has(key)) return pinIconCache.get(key);
  const scale = selected ? 1.18 : 1;
  const width = Math.round(34 * scale);
  const height = Math.round(46 * scale);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 34 46"><path d="M17 1C8.2 1 1 8.2 1 17c0 12 16 28 16 28s16-16 16-28C33 8.2 25.8 1 17 1z" fill="${color}" stroke="#ffffff" stroke-width="${selected ? 3 : 2.4}"/>${approximate ? '<circle cx="17" cy="16" r="11" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-dasharray="3.5 3" opacity=".95"/>' : ''}<circle cx="17" cy="16" r="6.4" fill="#ffffff"/><text x="17" y="19.4" text-anchor="middle" font-family="Arial, sans-serif" font-size="8.5" font-weight="700" fill="${color}">${categoryInitial(activity.category)}</text>${selected ? '<circle cx="17" cy="45" r="2.4" fill="#ffffff"/>' : ''}</svg>`;
  const icon = {
    url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    scaledSize: new maps.Size(width, height),
    anchor: new maps.Point(width / 2, height - 2),
  };
  pinIconCache.set(key, icon);
  return icon;
}

function clusterRenderer({ count, markers }) {
  const dominant = markers.reduce((totals, marker) => {
    const category = marker.activityCategory || '';
    totals[category] = (totals[category] || 0) + 1;
    return totals;
  }, {});
  const topCategory = Object.entries(dominant).sort((a, b) => b[1] - a[1])[0]?.[0];
  const color = colors[topCategory] || '#47755a';
  const element = document.createElement('div');
  element.className = 'nearby-map-cluster';
  element.style.setProperty('--cluster-color', color);
  element.textContent = String(count);
  return { element };
}

export default function GoogleMapView({
  activities,
  allActivities,
  location,
  radiusKm,
  categories,
  selectedCategory,
  sortBy,
  activitiesError,
  activitiesLoading,
  locationStatus,
  locationError,
  onCategoryChange,
  onRadiusChange,
  onSortChange,
  onRefreshLocation,
  onBack,
  onViewDetails,
}) {
  const mapElement = useRef(null);
  const mapRef = useRef(null);
  const lastCenteredPointRef = useRef(null);
  const markerRefs = useRef(new Map());
  const infoRef = useRef(null);
  const userMarkerRef = useRef(null);
  const radiusCircleRef = useRef(null);
  const accuracyCircleRef = useRef(null);
  const clustererRef = useRef(null);
  const userInteractedRef = useRef(false);
  const fitBoundsKeyRef = useRef('');
  const autoLocationRequestedRef = useRef(false);
  const travelModeRef = useRef('driving');
  const locationRef = useRef(null);
  const [mapLoadStatus, setMapLoadStatus] = useState(() => (
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY ? 'loading' : 'missing-key'
  ));
  const [mapError, setMapError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [travelMode, setTravelMode] = useState('driving');
  const [mapRadiusKm, setMapRadiusKm] = useState(() => supportedRadius(radiusKm));
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  const orderedActivities = useMemo(() => activities
    .filter((activity) => hasValidPoint(activity))
    .filter((activity) => !hasValidPoint(location)
      || (haversineKm(location, activity) ?? Infinity) <= mapRadiusKm)
    .sort((a, b) => {
      if (sortBy === 'soonest') return new Date(a.startsAt) - new Date(b.startsAt);
      if (sortBy === 'popular') return Number(b.participantCount || 0) - Number(a.participantCount || 0);
      return (haversineKm(location, a) ?? Infinity) - (haversineKm(location, b) ?? Infinity);
    }), [activities, location, mapRadiusKm, sortBy]);
  const centerLatitude = hasValidPoint(location) ? location.latitude : orderedActivities[0]?.latitude;
  const centerLongitude = hasValidPoint(location) ? location.longitude : orderedActivities[0]?.longitude;
  const mapStatus = mapLoadStatus === 'loading' && (!Number.isFinite(centerLatitude) || !Number.isFinite(centerLongitude))
    ? 'no-coordinates'
    : mapLoadStatus;
  const activeSelectedId = orderedActivities.some((activity) => activity.id === selectedId) ? selectedId : '';
  const missingCoordinates = useMemo(() => allActivities.filter((activity) => (
    !hasValidPoint(activity) && (selectedCategory === 'All' || activity.category === selectedCategory)
  )), [allActivities, selectedCategory]);

  useEffect(() => {
    if (!apiKey || mapRef.current) return undefined;
    if (!Number.isFinite(centerLatitude) || !Number.isFinite(centerLongitude)) return undefined;

    let active = true;
    const mapId = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || undefined;
    loadGoogleMaps(apiKey).then(async (maps) => {
      const { Map } = await maps.importLibrary('maps');
      if (!active || !mapElement.current) return;
      mapRef.current = new Map(mapElement.current, {
        center: { lat: Number(centerLatitude), lng: Number(centerLongitude) },
        zoom: 12,
        ...(mapId ? { mapId } : {}),
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        clickableIcons: false,
      });
      mapRef.current.addListener('dragstart', () => { userInteractedRef.current = true; });
      infoRef.current = new maps.InfoWindow();
      setMapLoadStatus('ready');
    }).catch((error) => {
      if (active) {
        setMapError(error.message);
        setMapLoadStatus('error');
      }
    });
    return () => { active = false; };
  }, [apiKey, centerLatitude, centerLongitude]);

  useEffect(() => {
    travelModeRef.current = travelMode;
    locationRef.current = location;
  });

  const [syncedRadiusKm, setSyncedRadiusKm] = useState(radiusKm);
  if (syncedRadiusKm !== radiusKm) {
    setSyncedRadiusKm(radiusKm);
    setMapRadiusKm(supportedRadius(radiusKm));
  }

  useEffect(() => {
    if (autoLocationRequestedRef.current) return;
    if (locationStatus === 'idle' && !hasValidPoint(location)) {
      autoLocationRequestedRef.current = true;
      onRefreshLocation?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onAuthFailure = (event) => {
      setMapError(event.detail);
      setMapLoadStatus('error');
    };
    window.addEventListener('nearby-google-maps-auth-failure', onAuthFailure);
    return () => window.removeEventListener('nearby-google-maps-auth-failure', onAuthFailure);
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const maps = window.google?.maps;
    if (mapStatus !== 'ready' || !map || !maps) return;
    if (!hasValidPoint(location)) {
      userMarkerRef.current?.setMap(null);
      userMarkerRef.current = null;
      radiusCircleRef.current?.setMap(null);
      radiusCircleRef.current = null;
      accuracyCircleRef.current?.setMap(null);
      accuracyCircleRef.current = null;
      return;
    }

    const position = { lat: location.latitude, lng: location.longitude };
    const lastCenteredPoint = lastCenteredPointRef.current;
    if (!userInteractedRef.current && (!lastCenteredPoint || lastCenteredPoint.lat !== position.lat || lastCenteredPoint.lng !== position.lng)) {
      map.setCenter(position);
      lastCenteredPointRef.current = position;
    }
    userMarkerRef.current?.setMap(null);
    userMarkerRef.current = new maps.Marker({
      map,
      position,
      title: 'Your current GPS location',
      zIndex: 1000,
      icon: {
        url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#4285F4" fill-opacity=".2"/><circle cx="20" cy="20" r="8" fill="#1A73E8" stroke="#fff" stroke-width="3"/></svg>')}`,
        scaledSize: new maps.Size(40, 40),
        anchor: new maps.Point(20, 20),
      },
    });
    userMarkerRef.current.addListener('click', () => {
      const content = document.createElement('div');
      content.className = 'nearby-map-info';
      const title = document.createElement('strong');
      title.textContent = 'Your current location';
      const radius = document.createElement('span');
      radius.textContent = `Showing activities within ${mapRadiusKm} km.`;
      content.append(title, radius);
      infoRef.current.setContent(content);
      infoRef.current.open({ map, anchor: userMarkerRef.current });
    });

    radiusCircleRef.current?.setMap(null);
    radiusCircleRef.current = new maps.Circle({
      map,
      center: position,
      radius: mapRadiusKm * 1000,
      fillColor: '#648c72',
      fillOpacity: 0.06,
      strokeColor: '#648c72',
      strokeOpacity: 0.55,
      strokeWeight: 1,
      clickable: false,
    });

    accuracyCircleRef.current?.setMap(null);
    const accuracy = Number(location.accuracy);
    if (Number.isFinite(accuracy) && accuracy > 0) {
      accuracyCircleRef.current = new maps.Circle({
        map,
        center: position,
        radius: accuracy,
        fillColor: '#4285F4',
        fillOpacity: 0.15,
        strokeColor: '#1A73E8',
        strokeOpacity: 0.65,
        strokeWeight: 1,
        clickable: false,
      });
    } else {
      accuracyCircleRef.current = null;
    }
  }, [mapStatus, location, mapRadiusKm]);

  useEffect(() => {
    const map = mapRef.current;
    const maps = window.google?.maps;
    if (mapStatus !== 'ready' || !map || !maps) return;

    markerRefs.current.forEach((marker) => marker.setMap(null));
    markerRefs.current.clear();
    if (!clustererRef.current) {
      clustererRef.current = new MarkerClusterer({ map, markers: [], renderer: clusterRenderer });
    } else {
      clustererRef.current.clearMarkers();
    }
    const markers = [];
    for (const activity of orderedActivities) {
      const point = { lat: Number(activity.latitude), lng: Number(activity.longitude) };
      const isApproximate = activity.coordinatesApproximate === true;
      const marker = new maps.Marker({
        position: point,
        title: `${activity.title}${isApproximate ? ' — approximate area' : ''}`,
        icon: activityPinIcon(maps, activity, activeSelectedId === activity.id),
        zIndex: activeSelectedId === activity.id ? 500 : 1,
      });
      marker.activity = activity;
      marker.activityCategory = activity.category;
      marker.addListener('click', () => {
        setSelectedId(activity.id);
        const distance = haversineKm(locationRef.current, activity);
        const content = document.createElement('div');
        content.className = 'nearby-map-info';
        const title = document.createElement('strong');
        title.textContent = activity.title;
        const meta = document.createElement('span');
        meta.textContent = `${activity.category} · ${activity.venue || 'Venue to be confirmed'}${isApproximate ? ' · Approximate neighbourhood location, not the exact venue' : ''}`;
        const when = document.createElement('span');
        when.textContent = `${dateLabel(activity.startsAt, activity.timeZone)} · ${timeLabel(activity.startsAt, activity.timeZone)}`;
        const count = document.createElement('span');
        const availableSpots = Math.max(0, Number(activity.capacity || 0) - Number(activity.participantCount || 0));
        const distanceLabel = distance == null ? 'Distance unavailable'
          : `${isApproximate ? 'Approx. ' : ''}${distance.toFixed(1)} km away`;
        count.textContent = `${availableSpots} spots available · ${distanceLabel}`;
        const actions = document.createElement('div');
        actions.className = 'nearby-map-info-actions';
        const detailLink = document.createElement('button');
        detailLink.type = 'button';
        detailLink.textContent = 'View details';
        detailLink.addEventListener('click', () => onViewDetails(activity));
        actions.append(detailLink);
        const directionsHref = buildDirectionsUrl(activity, locationRef.current, travelModeRef.current);
        if (directionsHref) {
          const directions = document.createElement('a');
          directions.textContent = 'Get directions';
          directions.target = '_blank';
          directions.rel = 'noopener noreferrer';
          directions.href = directionsHref;
          actions.append(directions);
        } else {
          const unavailable = document.createElement('span');
          unavailable.className = 'nearby-map-info-unavailable';
          unavailable.textContent = 'No verified location for directions';
          actions.append(unavailable);
        }
        content.append(title, meta, when, count, actions);
        infoRef.current.setContent(content);
        infoRef.current.open({ map, anchor: marker });
      });
      markerRefs.current.set(activity.id, marker);
      markers.push(marker);
    }
    clustererRef.current.addMarkers(markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapStatus, orderedActivities, onViewDetails]);

  useEffect(() => {
    const maps = window.google?.maps;
    if (mapStatus !== 'ready' || !maps) return;
    markerRefs.current.forEach((marker, id) => {
      if (!marker.activity) return;
      const selected = id === activeSelectedId;
      marker.setIcon(activityPinIcon(maps, marker.activity, selected));
      marker.setZIndex(selected ? 900 : 1);
    });
    if (activeSelectedId) {
      document.querySelector(`[data-map-activity="${CSS.escape(activeSelectedId)}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [mapStatus, activeSelectedId]);

  useEffect(() => {
    const map = mapRef.current;
    const maps = window.google?.maps;
    if (mapStatus !== 'ready' || !map || !maps || userInteractedRef.current) return;
    const points = [];
    if (hasValidPoint(location)) points.push({ lat: Number(location.latitude), lng: Number(location.longitude) });
    for (const activity of orderedActivities) {
      points.push({ lat: Number(activity.latitude), lng: Number(activity.longitude) });
    }
    if (!points.length) return;
    const key = points.map((point) => `${point.lat.toFixed(3)},${point.lng.toFixed(3)}`).sort().join('|');
    if (fitBoundsKeyRef.current === key) return;
    fitBoundsKeyRef.current = key;
    if (points.length === 1) {
      map.setCenter(points[0]);
      map.setZoom(13);
      return;
    }
    const bounds = new maps.LatLngBounds();
    points.forEach((point) => bounds.extend(point));
    map.fitBounds(bounds, { top: 70, right: 70, bottom: 70, left: 70 });
  }, [mapStatus, orderedActivities, location]);

  function focusActivity(activity) {
    setSelectedId(activity.id);
    const marker = markerRefs.current.get(activity.id);
    if (marker && mapRef.current) {
      mapRef.current.panTo(marker.getPosition());
      marker.trigger('click');
    }
  }

  function changeRadius(event) {
    const nextRadius = Number(event.target.value);
    setMapRadiusKm(nextRadius);
    onRadiusChange(nextRadius);
  }

  const effectiveSort = ['nearest', 'soonest', 'popular'].includes(sortBy) ? sortBy : 'nearest';

  return <section className="nearby-map-page page-section" aria-label="Nearby activities map">
    <div className="nearby-map-heading">
      <div>
        <p className="section-tag">LIVE NEARBY</p>
        <h1>Explore the map</h1>
        <p>{hasValidPoint(location)
          ? `Showing activities within ${mapRadiusKm} km of your current location.`
          : 'Enable location to see activities around you.'}</p>
      </div>
      <button className="secondary-btn" onClick={onBack}>← Back to activities</button>
    </div>
    <div className="nearby-map-controls">
      <label>Radius<select value={mapRadiusKm} onChange={changeRadius}>
        {radiusOptions.map((radius) => <option key={radius} value={radius}>{radius} km</option>)}
      </select></label>
      <label>Category<select value={selectedCategory} onChange={(event) => onCategoryChange(event.target.value)}>
        {categories.map((category) => <option key={category}>{category}</option>)}
      </select></label>
      <label>Sort activities<select value={effectiveSort} onChange={(event) => onSortChange(event.target.value)}>
        <option value="nearest">Nearest first</option>
        <option value="soonest">Soonest first</option>
        <option value="popular">Most popular</option>
      </select></label>
      <label>Directions mode<select value={travelMode} onChange={(event) => setTravelMode(event.target.value)}>
        <option value="driving">Driving</option>
        <option value="walking">Walking</option>
        <option value="bicycling">Cycling</option>
      </select></label>
      <button onClick={onRefreshLocation}>Refresh my location</button>
      <button onClick={() => {
        userInteractedRef.current = false;
        fitBoundsKeyRef.current = '';
        if (mapRef.current && hasValidPoint(location)) {
          mapRef.current.panTo({ lat: location.latitude, lng: location.longitude });
          mapRef.current.setZoom(13);
        }
      }}>Recenter map</button>
    </div>
    {['denied', 'unavailable', 'timeout', 'error'].includes(locationStatus) && <div className="map-setup-message" role="alert">
      <strong>Your location is unavailable</strong>
      <p>{locationError || 'Allow location access in your browser settings, then select “Refresh my location”.'}</p>
    </div>}
    <div className="nearby-map-layout">
      <div className="nearby-map-canvas-wrap">
        {mapStatus === 'loading' && <div className="nearby-map-loading" role="status">Loading Google Maps…</div>}
        <div
          className={`nearby-map-canvas ${['missing-key', 'error', 'no-coordinates'].includes(mapStatus) ? 'hidden' : ''}`}
          ref={mapElement}
          aria-label="Google Map showing your location and nearby activities"
        />
        {mapStatus === 'missing-key' && <div className="nearby-map-state-overlay">
          <div className="map-setup-message" role="status">
            <strong>Google Maps setup needed</strong>
            <p>Add <code>VITE_GOOGLE_MAPS_API_KEY</code> to <code>frontend/.env</code>, enable the Maps JavaScript API, then restart Vite. Activity browsing and Google Maps directions remain available without the embedded map key.</p>
          </div>
        </div>}
        {mapStatus === 'error' && <div className="nearby-map-state-overlay">
          <div className="map-setup-message" role="alert">
            <strong>Google Maps could not start</strong>
            <p>{mapError}</p>
          </div>
        </div>}
        {mapStatus === 'no-coordinates' && <div className="nearby-map-state-overlay">
          <div className="map-setup-message" role="status">
            <strong>No map coordinates yet</strong>
            <p>Enable location or add valid coordinates to a published activity to centre the map accurately.</p>
          </div>
        </div>}
        {mapStatus === 'ready' && <div className="nearby-map-legend" aria-hidden="true">
          <span><i className="legend-swatch legend-you" />You</span>
          <span><i className="legend-swatch legend-activity" />Activity</span>
          <span><i className="legend-swatch legend-approx" />Approximate area</span>
        </div>}
      </div>
      <aside className="nearby-map-list">
        <h2>Nearby activities <span>{orderedActivities.length}</span></h2>
        {activitiesError && <p className="nearby-map-empty" role="alert">Activities could not be refreshed: {activitiesError}</p>}
        {activitiesLoading && <p className="nearby-map-empty" role="status">Loading activities…</p>}
        {!activitiesLoading && !activitiesError && !orderedActivities.length
          && <p className="nearby-map-empty">No activities with coordinates match this radius and category.</p>}
        {orderedActivities.map((activity) => {
          const distance = haversineKm(location, activity);
          const distanceLabel = distance == null ? 'Distance unavailable'
            : `${activity.coordinatesApproximate ? 'Approx. ' : ''}${distance.toFixed(1)} km`;
          return <article
            key={activity.id}
            data-map-activity={activity.id}
            className={`nearby-map-activity ${activeSelectedId === activity.id ? 'selected' : ''}`}
            onClick={() => focusActivity(activity)}
          >
            <div>
              <span style={{ color: colors[activity.category] || undefined }}>{activity.category}</span>
              <h3>{activity.title}</h3>
              <p>{activity.venue || 'Venue to be confirmed'} · {distanceLabel}{activity.coordinatesApproximate ? ' · approximate area' : ''}</p>
            </div>
            <div className="nearby-map-list-actions">
              <button onClick={(event) => {
                event.stopPropagation();
                onViewDetails(activity);
              }}>Details</button>
              {buildDirectionsUrl(activity, location, travelMode)
                ? <a
                  onClick={(event) => event.stopPropagation()}
                  target="_blank"
                  rel="noopener noreferrer"
                  href={buildDirectionsUrl(activity, location, travelMode)}
                >Directions</a>
                : <span className="nearby-map-directions-disabled" title="This activity has no verified location for directions">Directions</span>}
            </div>
          </article>;
        })}
        {missingCoordinates.length > 0 && <div className="nearby-map-missing">
          <h3>Location not mapped yet</h3>
          <p>These activities have no valid coordinates, so they remain in the list without a map pin.</p>
          {missingCoordinates.map((activity) => <div key={activity.id}>
            {activity.title} · {activity.venue || activity.address || 'Venue to be confirmed'}
          </div>)}
        </div>}
      </aside>
    </div>
  </section>;
}
