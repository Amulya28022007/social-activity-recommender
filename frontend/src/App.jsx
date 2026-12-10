import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Registration from './Registration';
import ActivityRegistrationFlow from './ActivityRegistrationFlow';
import { PosterCarousel, PosterIllustration } from './EventPoster';
import { themes } from './eventThemes';
import GoogleMapView from './GoogleMapView';
import { buildDirectionsUrl, haversineKm, hasValidPoint } from './locationUtils';
import LocationCard from './LocationCard';
import { locationErrorMessage, readLastDetectedLocation, requestCurrentPosition, saveLastDetectedLocation } from './locationDetails';
import { api, clearSession } from './api';
import './App.css';

const categories = ['All', 'Sports', 'Music', 'Workshops', 'Food', 'Hangout', 'Adventure', 'Technology', 'Art'];
const radiusOptionsKm = [2, 5, 10, 15, 25, 50];
const dateLabel = (value, zone) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', month: 'short', day: 'numeric', timeZone: zone || undefined }).format(new Date(value));
const timeLabel = (value, zone) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: zone || undefined }).format(new Date(value));
const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
const emptyActivity = { title: '', description: '', category: 'Sports', imageUrl: '', venue: '', address: '', latitude: '', longitude: '', startsAt: '', endsAt: '', timeZone: browserTimeZone, capacity: 20, status: 'published' };
const toLocalDateTime = (value) => { const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

export default function App() {
  const [authMode, setAuthMode] = useState('');
  const [user, setUser] = useState(() => { try { return JSON.parse(sessionStorage.getItem('nearbyUser') || 'null'); } catch { return null; } });
  const [activities, setActivities] = useState([]);
  const [currentLocation, setCurrentLocation] = useState(readLastDetectedLocation);
  const [activitiesLoading, setActivitiesLoading] = useState(true);
  const [activitiesError, setActivitiesError] = useState('');
  const [recommendations, setRecommendations] = useState([]);
  const [interactions, setInteractions] = useState({});
  const [registrations, setRegistrations] = useState({});
  const [pendingConfirmationIds, setPendingConfirmationIds] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [recentSearches, setRecentSearches] = useState([]);
  const [searchResults, setSearchResults] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [emailRetryActivityId, setEmailRetryActivityId] = useState('');
  const [locationStatus, setLocationStatus] = useState(() => {
    if (hasValidPoint(readLastDetectedLocation())) return 'available';
    try {
      const savedUser = JSON.parse(sessionStorage.getItem('nearbyUser') || 'null');
      return savedUser?.id && localStorage.getItem(`nearbyLocationChoice:${savedUser.id}`) === 'denied' ? 'denied' : 'idle';
    } catch { return 'idle'; }
  });
  const [locationError, setLocationError] = useState('');
  const [organizer, setOrganizer] = useState([]);
  const [participants, setParticipants] = useState({});
  const [activityForm, setActivityForm] = useState(emptyActivity);
  const [editingId, setEditingId] = useState('');
  const [profileForm, setProfileForm] = useState(null);
  const [page, setPage] = useState('home');
  const [registrationActivity, setRegistrationActivity] = useState(null);
  const [mapActive, setMapActive] = useState(false);
  const [mapDetailsActivity, setMapDetailsActivity] = useState(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('any');
  const [sortBy, setSortBy] = useState('recommended');
  const lastSentLocation = useRef(null);
  const locationUpdateInFlight = useRef(false);
  const locationRequestInFlight = useRef(false);
  const locationTrackingEnabled = useRef(false);

  const refresh = useCallback(async () => {
    let fetchedActivities;
    try {
      const activityData = await api('/activities');
      fetchedActivities = Array.isArray(activityData) ? activityData : activityData.activities;
      if (!Array.isArray(fetchedActivities)) throw new Error('The activities API returned an unexpected response. Restart the backend from the project folder and retry.');
      setActivities(fetchedActivities);
      setActivitiesError('');
      setLoadError('');
    } catch (error) {
      setActivitiesError(error.message);
      setLoadError(error.message);
      setActivitiesLoading(false);
      return;
    }
    setActivitiesLoading(false);

    try {
      const profileData = sessionStorage.getItem('nearbyToken') ? await api('/profile').catch(() => null) : null;
      if (profileData?.user) {
        setUser(profileData.user);
        setProfileForm({ ...profileData.user, preferredDistanceKm: String(profileData.user.preferredDistanceKm || 25) });
        sessionStorage.setItem('nearbyUser', JSON.stringify(profileData.user));
        if (hasValidPoint(profileData.user.location)) {
          setCurrentLocation(profileData.user.location);
          setLocationStatus('available');
        }
      }
      setActivities(fetchedActivities);
      if (profileData?.user?.id) {
        const [recommendData, organizerData, stateData] = await Promise.all([
          api('/recommendations').catch(() => ({ recommendations: [] })),
          profileData.user.role === 'organizer' ? api('/organizer/activities').catch(() => ({ activities: [] })) : Promise.resolve({ activities: [] }),
          api('/me/activity-state').catch(() => ({ interactions: [], registrations: [] })),
        ]);
        setRecommendations(recommendData.recommendations || []);
        setOrganizer(organizerData.activities || []);
        setInteractions(Object.fromEntries(stateData.interactions.filter((item) => ['like', 'skip', 'attend', 'feedback'].includes(item.type)).map((item) => [item.activityId, item.type])));
        setRegistrations(Object.fromEntries(stateData.registrations.map((item) => [item.activityId, true])));
        setPendingConfirmationIds(stateData.pendingConfirmationActivityIds || []);
        setEmailRetryActivityId(stateData.pendingConfirmationActivityIds?.[0] || '');
      } else { setUser(null); setRecommendations([]); setPendingConfirmationIds([]); setEmailRetryActivityId(''); }
      setLoadError('');
    } catch (error) {
      console.error('[Nearby] Activity list loaded, but profile data could not be refreshed.', error);
      setLoadError(error.message);
    }
  }, []);

  useEffect(() => { const timer = window.setTimeout(refresh, 0); return () => window.clearTimeout(timer); }, [refresh]);

  useEffect(() => {
    if (!['home', 'explore'].includes(page)) return undefined;
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = window.setInterval(refreshWhenVisible, 45000);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refreshWhenVisible); document.removeEventListener('visibilitychange', refreshWhenVisible); };
  }, [page, refresh]);

  useEffect(() => {
    if (!user || !search.trim() || search.trim().length < 2) { const timer = window.setTimeout(() => setSearchResults(null), 0); return () => window.clearTimeout(timer); }
    const timer = setTimeout(async () => {
      try {
        const result = await api('/searches', { method: 'POST', body: JSON.stringify({ query: search.trim() }) });
        setSearchResults(result.activities || []); setRecentSearches(result.recentSearches || []);
        const personalized = await api('/recommendations').catch(() => null);
        if (personalized) setRecommendations(personalized.recommendations || []);
      } catch { setSearchResults(null); }
    }, 500);
    return () => clearTimeout(timer);
  }, [search, user]);

  const userId = user?.id;

  const updateLocation = useCallback(async (position, force = false) => {
    if (!locationTrackingEnabled.current) return;
    if (locationUpdateInFlight.current) return;
    const point = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy, timestamp: new Date(position.timestamp).toISOString() };
    const previous = lastSentLocation.current;
    if (!force && previous) {
      const radians = (value) => value * Math.PI / 180;
      const dLat = radians(point.latitude - previous.latitude);
      const dLon = radians(point.longitude - previous.longitude);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(previous.latitude)) * Math.cos(radians(point.latitude)) * Math.sin(dLon / 2) ** 2;
      const movedKm = 6371.0088 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
      if (movedKm < 0.1) return;
    }
    locationUpdateInFlight.current = true;
    try {
      const savedLocation = await api('/profile/location', { method: 'PATCH', body: JSON.stringify(point) });
      setCurrentLocation(savedLocation.location);
      lastSentLocation.current = point;
      setLocationStatus('available');
      setLocationError('');
      if (previous && (haversineKm(previous, point) || 0) >= 0.1) setNotice('Your location changed. Nearby activities have been updated.');
    } catch {
      setLocationStatus('error');
      setLocationError('Your location could not be saved right now. Nearby recommendations will refresh when the connection returns.');
      locationUpdateInFlight.current = false;
      return;
    }
    locationUpdateInFlight.current = false;
    if (!locationTrackingEnabled.current) return;
    const [recommendationResult, nearbyResult] = await Promise.allSettled([api('/recommendations'), api('/activities/nearby')]);
    if (recommendationResult.status === 'fulfilled') setRecommendations(recommendationResult.value.recommendations || []);
    else setLocationError('Location is saved. Nearby recommendations could not refresh right now.');
    if (nearbyResult.status === 'rejected') console.error('[Nearby] Location saved, but the nearby activity endpoint could not refresh.', nearbyResult.reason);
  }, []);

  const handleLocationError = useCallback(async (error) => {
    if (error.code === 1) {
      locationTrackingEnabled.current = false;
      if (userId) localStorage.setItem(`nearbyLocationChoice:${userId}`, 'denied');
      while (locationUpdateInFlight.current) await new Promise((resolve) => window.setTimeout(resolve, 25));
      if (userId) {
        await api('/profile/location', { method: 'DELETE' }).catch(() => {});
        setCurrentLocation(null);
        saveLastDetectedLocation(null);
        const result = await api('/activities').catch(() => null);
        if (Array.isArray(result?.activities)) setActivities(result.activities);
      }
      setLocationStatus('denied');
      setRecommendations([]);
      setCurrentLocation(null);
      saveLastDetectedLocation(null);
      setLocationError(locationErrorMessage(error));
    } else if (error.code === 2) {
      setLocationStatus('unavailable');
      setLocationError(locationErrorMessage(error));
    } else {
      setLocationStatus('timeout');
      setLocationError(locationErrorMessage(error));
    }
  }, [userId]);

  useEffect(() => {
    if (!mapActive || !userId || !navigator.geolocation?.watchPosition) return undefined;
    locationTrackingEnabled.current = true;
    const watchId = navigator.geolocation.watchPosition(
      (position) => { void updateLocation(position); },
      (error) => { if (error?.code === 1 || error?.code === 2) void handleLocationError(error); },
      { enableHighAccuracy: false, maximumAge: 5 * 60_000, timeout: 20_000 },
    );
    return () => {
      navigator.geolocation.clearWatch(watchId);
      locationTrackingEnabled.current = false;
    };
  }, [mapActive, userId, updateLocation, handleLocationError]);

  function requestLocation() {
    if (locationRequestInFlight.current) return;
    locationRequestInFlight.current = true;
    setLocationStatus('requesting');
    setLocationError('');
    requestCurrentPosition().then(async (position) => {
      const point = { latitude: position.coords.latitude, longitude: position.coords.longitude, accuracy: position.coords.accuracy, timestamp: new Date(position.timestamp).toISOString() };
      setCurrentLocation(point);
      saveLastDetectedLocation(point);
      if (userId) {
        localStorage.setItem(`nearbyLocationChoice:${userId}`, 'allowed');
        locationTrackingEnabled.current = true;
        await updateLocation(position, true);
        locationTrackingEnabled.current = false;
      } else setLocationStatus('available');
      setNotice(userId ? 'Location enabled — finding activities near you.' : 'Location enabled.');
    }).catch(async (error) => {
      if (error?.code === 'UNSUPPORTED') {
        setLocationStatus('unavailable');
        setLocationError(locationErrorMessage(error));
      } else await handleLocationError(error);
    }).finally(() => { locationRequestInFlight.current = false; });
  }

  async function disableLocation() {
    locationTrackingEnabled.current = false;
    while (locationUpdateInFlight.current) await new Promise((resolve) => window.setTimeout(resolve, 25));
    let locationCleared = true;
    try {
      if (userId) await api('/profile/location', { method: 'DELETE' });
      setCurrentLocation(null);
      saveLastDetectedLocation(null);
      if (userId) {
        const result = await api('/activities');
        if (Array.isArray(result.activities)) setActivities(result.activities);
      }
    }
    catch { locationCleared = false; }
    if (userId) {
      localStorage.setItem(`nearbyLocationChoice:${userId}`, 'disabled');
    }
    setLocationStatus('disabled');
    setLocationError('');
    setRecommendations([]);
    setCurrentLocation(null);
    lastSentLocation.current = null;
    setNotice(locationCleared ? 'Saved location cleared. You can still browse all activities.' : 'Location is cleared on this device, but the saved profile location could not be cleared. Try again when you are online.');
  }

  const interestMap = useMemo(() => Object.fromEntries(Object.entries(interactions).filter(([, value]) => value === 'like').map(([id]) => [id, true])), [interactions]);
  const visibleActivities = useMemo(() => {
    const source = searchResults
      ? (locationStatus === 'available' ? searchResults.filter((result) => activities.some((activity) => activity.id === result.id)) : searchResults)
      : activities;
    return source.map((item) => {
      const distanceKm = locationStatus === 'available' ? haversineKm(currentLocation, item) : item.distanceKm;
      return distanceKm == null ? item : { ...item, distanceKm };
    }).filter((item) => {
      const starts = new Date(item.startsAt);
      const distance = item.distanceKm == null ? NaN : Number(item.distanceKm);
      const activityDay = starts.getDay();
      const dateMatch = (!dateFrom || starts >= new Date(`${dateFrom}T00:00:00`)) && (!dateTo || starts <= new Date(`${dateTo}T23:59:59`));
      const fitsSchedule = user?.availability === 'Both' || !user?.availability || (user.availability === 'Weekends' ? activityDay === 0 || activityDay === 6 : activityDay > 0 && activityDay < 6);
      const hasSpots = !item.isFull && Number(item.participantCount ?? 0) < Number(item.capacity ?? Infinity);
      const availabilityMatch = availabilityFilter === 'any' || (availabilityFilter === 'open' && hasSpots) || (availabilityFilter === 'schedule' && fitsSchedule);
      const radiusLimit = Number(user?.preferredDistanceKm || 25);
      const radiusMatch = mapActive || locationStatus !== 'available' || !hasValidPoint(item) || (Number.isFinite(distance) && distance <= radiusLimit);
      return dateMatch && availabilityMatch && radiusMatch
        && (selectedCategory === 'All' || item.category?.toLowerCase() === selectedCategory.toLowerCase())
        && (!search.trim() || `${item.title} ${item.category} ${item.venue} ${item.address} ${item.location} ${item.description}`.toLowerCase().includes(search.trim().toLowerCase()));
    });
  }, [activities, searchResults, selectedCategory, search, dateFrom, dateTo, availabilityFilter, user, currentLocation, locationStatus, mapActive]);

  const sortedVisibleActivities = useMemo(() => [...visibleActivities].sort((a, b) => {
    if (sortBy === 'soonest') return new Date(a.startsAt) - new Date(b.startsAt);
    if (sortBy === 'popular') return Number(b.participantCount || 0) - Number(a.participantCount || 0);
    if (sortBy === 'nearest') return Number(a.distanceKm ?? Infinity) - Number(b.distanceKm ?? Infinity);
    const rank = new Map(recommendations.map((item, index) => [item.id, index]));
    return (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || new Date(a.startsAt) - new Date(b.startsAt);
  }), [visibleActivities, sortBy, recommendations]);

  function changeUser(nextUser) {
    setUser(nextUser);
    if (!hasValidPoint(currentLocation) && localStorage.getItem(`nearbyLocationChoice:${nextUser.id}`) === 'denied') setLocationStatus('denied');
    sessionStorage.setItem('nearbyUser', JSON.stringify(nextUser)); setAuthMode(''); setPage('home'); refresh();
  }
  async function logout() {
    locationTrackingEnabled.current = false;
    while (locationUpdateInFlight.current) await new Promise((resolve) => window.setTimeout(resolve, 25));
    try { await api('/profile/location', { method: 'DELETE' }); } catch { /* Signing out must still stop local tracking if the server is offline. */ }
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* Local logout still clears the expired or unavailable session. */ }
    clearSession(); saveLastDetectedLocation(null); setUser(null); setCurrentLocation(null); setRecommendations([]); setLocationStatus('idle'); setLocationError(''); lastSentLocation.current = null; setMapActive(false); setMapDetailsActivity(null); setEmailRetryActivityId(''); setPendingConfirmationIds([]); setNotice('You are signed out.');
  }
  async function runAction(id, type) {
    if (!user) { setAuthMode('login'); return false; }
    if (type === 'register') {
      const activity = activities.find((item) => item.id === id) || recommendations.find((item) => item.id === id);
      if (activity) setRegistrationActivity(activity);
      return Boolean(activity);
    }
    try {
      if (type === 'retry-email') {
        const result = await api(`/activities/${id}/register/confirmation`, { method: 'POST' });
        setEmailRetryActivityId(result.emailSent ? '' : id);
        setPendingConfirmationIds((old) => result.emailSent ? old.filter((pendingId) => pendingId !== id) : [...new Set([...old, id])]);
        setNotice(result.emailSent ? 'Registration confirmation email sent.' : result.emailConfigured ? 'Your registration is saved, but the confirmation email could not be delivered.' : 'Your registration is saved. Configure valid SMTP settings in backend/.env, then retry the email.');
      } else if (type === 'cancel') {
        await api(`/activities/${id}/register`, { method: 'DELETE' }); setRegistrations((old) => ({ ...old, [id]: false })); setNotice('Your registration was cancelled.');
        setEmailRetryActivityId((current) => current === id ? '' : current);
        setPendingConfirmationIds((old) => old.filter((pendingId) => pendingId !== id));
      } else {
        await api(`/activities/${id}/interactions`, { method: 'POST', body: JSON.stringify({ type }) });
        setInteractions((old) => ({ ...old, [id]: type }));
      }
      await refresh();
      return true;
    } catch (e) { setNotice(e.message); return false; }
  }
  async function retryRegistrationEmail() {
    if (!emailRetryActivityId) return;
    try {
      const result = await api(`/activities/${emailRetryActivityId}/register/confirmation`, { method: 'POST' });
      if (result.emailSent) {
        setEmailRetryActivityId('');
        setPendingConfirmationIds((old) => old.filter((id) => id !== emailRetryActivityId));
        setNotice(result.duplicate ? 'Your registration confirmation was already sent.' : 'Registration confirmation email sent.');
      } else {
        setNotice(result.emailConfigured ? 'Your registration is saved, but the confirmation email still could not be delivered.' : 'Your registration is saved. Configure valid SMTP settings in backend/.env, then retry the email.');
      }
    } catch (e) { setNotice(e.message); }
  }
  async function createOrUpdateActivity(event) {
    event.preventDefault(); setNotice('');
    const status = event.nativeEvent.submitter?.value || activityForm.status || 'published';
    const body = { ...activityForm, status, latitude: Number(activityForm.latitude), longitude: Number(activityForm.longitude), capacity: Number(activityForm.capacity), startsAt: new Date(activityForm.startsAt).toISOString(), endsAt: new Date(activityForm.endsAt).toISOString() };
    try {
      await api(editingId ? `/activities/${editingId}` : '/activities', { method: editingId ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      setActivityForm(emptyActivity); setEditingId(''); setNotice(status === 'draft' ? 'Activity saved as a draft.' : editingId ? 'Activity updated.' : 'Activity published.'); await refresh();
    } catch (e) { setNotice(e.message); }
  }
  async function editActivity(item) {
    setEditingId(item.id); setActivityForm({ ...item, startsAt: toLocalDateTime(item.startsAt), endsAt: toLocalDateTime(item.endsAt) });
    setPage('organizer');
  }
  async function loadParticipants(id) {
    try { const result = await api(`/activities/${id}/participants`); setParticipants((old) => ({ ...old, [id]: result })); }
    catch (e) { setNotice(e.message); }
  }
  async function saveProfile(event) {
    event.preventDefault();
    try {
      const result = await api('/profile', { method: 'PATCH', body: JSON.stringify({ name: profileForm.name, ageGroup: profileForm.ageGroup, availability: profileForm.availability, interests: profileForm.interests, preferredDistanceKm: Number(profileForm.preferredDistanceKm) }) });
      setUser(result.user); sessionStorage.setItem('nearbyUser', JSON.stringify(result.user));
      setProfileForm({ ...result.user, preferredDistanceKm: String(result.user.preferredDistanceKm) });
      setNotice('Profile and preferences updated.'); await refresh();
    }
    catch (e) { setNotice(e.message); }
  }
  async function updatePreferredRadius(radius) {
    if (!user || !radiusOptionsKm.includes(Number(radius))) return;
    const preferredDistanceKm = Number(radius);
    setUser((previous) => ({ ...previous, preferredDistanceKm }));
    setProfileForm((previous) => previous ? { ...previous, preferredDistanceKm: String(preferredDistanceKm) } : previous);
    try {
      const result = await api('/profile', { method: 'PATCH', body: JSON.stringify({ preferredDistanceKm }) });
      setUser(result.user); sessionStorage.setItem('nearbyUser', JSON.stringify(result.user));
      const [nearby, recommendationResult] = await Promise.all([api('/activities/nearby'), api('/recommendations')]);
      setRecommendations(recommendationResult.recommendations || []);
      setNotice(`Showing activities within ${preferredDistanceKm} km of your current location.`);
      return nearby.activities;
    } catch (error) {
      setNotice(`Could not save your preferred radius: ${error.message}`);
      refresh();
      return undefined;
    }
  }
  const openMapDetails = useCallback((activity) => setMapDetailsActivity(activity), []);
  const recommendationCards = recommendations.filter((item) => selectedCategory === 'All' || item.category === selectedCategory);
  const homeActivities = [...recommendationCards, ...activities.filter((activity) => !recommendationCards.some((item) => item.id === activity.id))]
    .filter((item) => (selectedCategory === 'All' || item.category === selectedCategory)
      && (!search.trim() || `${item.title} ${item.category} ${item.venue} ${item.address} ${item.description}`.toLowerCase().includes(search.trim().toLowerCase())))
    .sort((a, b) => Number(b.participantCount || 0) - Number(a.participantCount || 0));
  const explorePoster = (activity) => { setSelectedCategory('All'); setSearch(activity.title); setPage('explore'); };
  const usedPosterIds = new Set(homeActivities.slice(0, 10).map((item) => item.id));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const saturday = new Date(today); saturday.setDate(today.getDate() + (today.getDay() === 0 ? -1 : (6 - today.getDay() + 7) % 7));
  const monday = new Date(saturday); monday.setDate(saturday.getDate() + 2);
  const weekendActivities = activities.filter((item) => { const date = new Date(item.startsAt); return date >= saturday && date < monday && !usedPosterIds.has(item.id); }).slice(0, 8);
  weekendActivities.forEach((item) => usedPosterIds.add(item.id));
  const interestsActivities = homeActivities.filter((item) => user?.interests?.includes(item.category) && !usedPosterIds.has(item.id)).slice(0, 8);
  interestsActivities.forEach((item) => usedPosterIds.add(item.id));
  const workshopActivities = activities.filter((item) => item.category === 'Workshops' && !usedPosterIds.has(item.id)).slice(0, 8);
  workshopActivities.forEach((item) => usedPosterIds.add(item.id));
  const adventureActivities = activities.filter((item) => item.category === 'Adventure' && !usedPosterIds.has(item.id)).slice(0, 8);
  adventureActivities.forEach((item) => usedPosterIds.add(item.id));
  const moreActivities = homeActivities.filter((item) => !usedPosterIds.has(item.id));
  return <div className="app">
    <nav className="navbar"><button className="logo logo-button" onClick={() => setPage('home')}>nearby.</button><div className="nav-links"><button className={page === 'home' ? 'current' : ''} onClick={() => setPage('home')}>Home</button><button className={page === 'explore' ? 'current' : ''} onClick={() => setPage('explore')}>Explore</button>{user && <button className={page === 'interests' ? 'current' : ''} onClick={() => setPage('interests')}>My interests</button>}{user && <button className={page === 'profile' ? 'current' : ''} onClick={() => setPage('profile')}>Profile</button>}{user?.role === 'organizer' && <button className={page === 'organizer' ? 'current' : ''} onClick={() => setPage('organizer')}>Organiser</button>}</div>
      {user ? <div className="nav-account"><span>Hi, {user.name.split(' ')[0]}</span><button className="profile-btn" onClick={logout}>Log out</button></div> : <button className="profile-btn" onClick={() => setAuthMode('register')}>Get Started</button>}</nav>
    {page === 'home' && <><section className="hero" id="home"><div className="hero-content"><p className="hero-tag">FIND YOUR PEOPLE, NEARBY</p><h1>Your city.<br />Your people.<br />Your plans.</h1><p>Discover activities happening around you, meet like-minded people, and turn free time into meaningful experiences.</p><button className="explore-btn" onClick={() => setPage('explore')}>Explore activities →</button><p className="location-note">{locationStatus === 'available' ? 'Location enabled' : locationStatus === 'requesting' ? 'Detecting your location…' : locationStatus === 'denied' ? 'Location permission denied' : user ? 'Location-based recommendations are unavailable.' : 'Sign in for personalised nearby recommendations.'}</p></div><div className="hero-visual"><div className="visual-circle" /></div></section>
      <div className="location-card-row"><LocationCard status={locationStatus} location={currentLocation} error={locationError} onRequest={requestLocation} onClear={disableLocation} canClear={Boolean(currentLocation)} /></div>
      <section className="recommendation-section home-discovery"><div className="home-discovery-heading"><div><p className="section-tag">{user ? 'A GOOD PLAN, PICKED FOR YOU' : 'UP NEXT IN YOUR CITY'}</p><h2>Something exciting is happening near you.</h2><p>Find your people. Discover your city. Make memories.</p></div><button className="text-link-button" onClick={() => setPage('explore')}>Explore all <span>↗</span></button></div>
        <div className="home-tools"><label className="home-search"><span aria-hidden="true">⌕</span><input type="search" aria-label="Search activities" placeholder="Search activities, places, or interests" value={search} onChange={(e) => setSearch(e.target.value)} /></label><div className="home-category-pills" aria-label="Quick activity categories">{['All', ...categories.slice(1)].map((category) => <button key={category} className={selectedCategory === category ? 'selected' : ''} onClick={() => setSelectedCategory(category)}>{category}</button>)}</div></div>
        {activitiesLoading ? <p className="activity-state" role="status">Finding plans near you…</p> : activitiesError ? <div className="activity-state activity-error" role="alert"><p>{activitiesError}</p><button onClick={() => { setActivitiesLoading(true); refresh(); }}>Retry</button></div> : homeActivities.length ? <>
          <PosterCarousel id="trending" title="Trending around you" subtitle="Plans people are saving and joining." activities={homeActivities.slice(0, 10)} onExplore={explorePoster} />
          {weekendActivities.length > 0 && <PosterCarousel id="weekend" title="This weekend in Bengaluru" subtitle="Make a little room in your weekend." activities={weekendActivities} onExplore={explorePoster} />}
          {user?.interests?.length ? interestsActivities.length > 0 && <PosterCarousel id="interests" title="Made for your interests" subtitle="Your favourite things are better shared." activities={interestsActivities} onExplore={explorePoster} /> : <section className="category-discovery"><div><p className="section-tag">FIND YOUR KIND OF FUN</p><h2>What are you in the mood for?</h2></div><div className="category-art-grid">{categories.slice(1).map((category) => <button className="category-art-card" key={category} onClick={() => { setSelectedCategory(category); setPage('explore'); }}><PosterIllustration category={category} /><span>{category}<b>Explore ↗</b></span></button>)}</div></section>}
          {workshopActivities.length > 0 && <PosterCarousel id="workshops" title="Workshops worth exploring" subtitle="Learn something new with good company." activities={workshopActivities} onExplore={explorePoster} />}
          {adventureActivities.length > 0 && <PosterCarousel id="adventure" title="Adventure awaits" subtitle="A change of scene and a few new faces." activities={adventureActivities} onExplore={explorePoster} />}
          {moreActivities.length > 0 && <PosterCarousel id="popular" title="More to discover" subtitle="Every upcoming public activity, gathered in one place." activities={moreActivities} onExplore={explorePoster} />}
        </> : <p className="activity-state">{activities.length ? 'No plans match that search yet. Try another interest or explore all activities.' : 'There are no upcoming activities yet. Please check back soon.'}</p>}
        <section className="home-final-cta"><p className="section-tag">MAKE IT A GOOD ONE</p><h2>Your next favourite memory starts here.</h2><button className="explore-btn" onClick={() => setPage('explore')}>Explore activities <span>→</span></button></section></section></>}
    {page === 'interests' && <section className="my-interests-section page-section" id="my-interests"><p className="section-tag">YOUR NEARBY LIST</p><h1>My interests</h1><div className="my-interest-group"><h3>Your selected interests</h3>{user?.interests?.length ? <div className="saved-interest-chips">{user.interests.map((item) => <span className="saved-interest-chip" key={item}>{item}</span>)}</div> : <p className="empty-interests">Create a profile to save your interests.</p>}</div><div className="my-interest-group"><h3>Activities you liked <span className="interest-count">{Object.keys(interestMap).length}</span></h3>{activities.filter((item) => interestMap[item.id]).length ? <div className="saved-activities-list">{activities.filter((item) => interestMap[item.id]).map((item) => <article className="saved-activity" key={item.id}><div><span className="activity-category">{item.category}</span><h4>{item.title}</h4><p>{item.venue} · {dateLabel(item.startsAt, item.timeZone)}</p></div><button className="remove-interest-btn" onClick={() => runAction(item.id, 'skip')}>Remove</button></article>)}</div> : <p className="empty-interests">Like an activity to add it here.</p>}</div></section>}
    {page === 'profile' && user && profileForm && <section className="profile-section page-section" id="profile"><p className="section-tag">YOUR ACCOUNT</p><h1>Profile and preferences</h1><form className="organizer-form" onSubmit={saveProfile}><div className="organizer-fields"><label>Name<input required maxLength="100" value={profileForm.name} onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} /></label><label>Age group<select value={profileForm.ageGroup} onChange={(e) => setProfileForm({ ...profileForm, ageGroup: e.target.value })}>{['18-21','22-25','26-30','30+'].map((item) => <option key={item}>{item}</option>)}</select></label><label>Availability<select value={profileForm.availability} onChange={(e) => setProfileForm({ ...profileForm, availability: e.target.value })}>{['Weekdays','Weekends','Both'].map((item) => <option key={item}>{item}</option>)}</select></label><label>Preferred activity radius<select value={profileForm.preferredDistanceKm} onChange={(e) => setProfileForm({ ...profileForm, preferredDistanceKm: e.target.value })}>{radiusOptionsKm.map((radius) => <option key={radius} value={radius}>{radius} km</option>)}</select></label></div><label className="profile-interest-label">Interests</label><div className="interest-options">{categories.slice(1).map((item) => <button type="button" key={item} className={`interest-option ${profileForm.interests.includes(item) ? 'selected' : ''}`} onClick={() => setProfileForm({ ...profileForm, interests: profileForm.interests.includes(item) ? profileForm.interests.filter((x) => x !== item) : [...profileForm.interests, item] })}>{profileForm.interests.includes(item) ? '✓ ' : '+ '}{item}</button>)}</div><button className="registration-submit">Save preferences</button></form></section>}
    {page === 'explore' && (mapActive ? <GoogleMapView activities={sortedVisibleActivities} allActivities={activities} location={currentLocation} radiusKm={user?.preferredDistanceKm || 25} categories={categories} selectedCategory={selectedCategory} sortBy={sortBy} activitiesError={activitiesError} activitiesLoading={activitiesLoading} locationStatus={locationStatus} locationError={locationError} onCategoryChange={setSelectedCategory} onRadiusChange={updatePreferredRadius} onSortChange={setSortBy} onRefreshLocation={requestLocation} onBack={() => setMapActive(false)} onViewDetails={openMapDetails} /> : <section className="activities-section page-section" id="activities"><p className="section-tag">{user ? 'ACTIVITY DISCOVERY' : 'MADE FOR YOU'}</p><h1>Find your next plan</h1><p className="explore-intro">Choose a date, pick what works for you, and discover something good to do.</p><div className="explore-location-bar"><p role="status">{locationStatus === 'available' ? `Showing activities within ${user?.preferredDistanceKm || 25} km of your current location.` : 'Location is unavailable. You can browse all activities; enable location to see distances and nearby results.'}</p><div><button className="secondary-btn" onClick={() => !user ? setAuthMode('login') : locationStatus === 'available' ? setMapActive(true) : requestLocation()}>View Nearby on Map</button>{locationStatus !== 'available' && user && <button className="text-link-button" onClick={requestLocation}>Enable or retry location</button>}</div></div><label className="activity-search-label" htmlFor="activity-search">Search activities</label><input id="activity-search" className="activity-search" type="search" placeholder="Try music, food, Bengaluru…" value={search} onChange={(e) => setSearch(e.target.value)} /><div className="explore-layout"><aside className="explore-sidebar">
      <div className="filter-group"><h3>Categories</h3><div className="category-list">{categories.map((category) => <button key={category} className={`category-btn ${selectedCategory === category ? 'active' : ''}`} onClick={() => setSelectedCategory(category)}>{category}</button>)}</div></div>
      <div className="filter-group"><h3>When</h3><div className="filter-choice-list"><button className={!dateFrom && !dateTo ? 'chosen' : ''} onClick={() => { setDateFrom(''); setDateTo(''); }}>Any date</button><button onClick={() => { const d = new Date(); d.setHours(0,0,0,0); const sat = new Date(d); sat.setDate(d.getDate() + ((6-d.getDay()+7)%7 || 7)); const mon = new Date(sat); mon.setDate(sat.getDate()+2); setDateFrom(sat.toLocaleDateString('en-CA')); setDateTo(new Date(mon.getTime()-86400000).toLocaleDateString('en-CA')); }}>This weekend</button><button onClick={() => { const today = new Date(); const end = new Date(); end.setDate(today.getDate()+7); setDateFrom(today.toLocaleDateString('en-CA')); setDateTo(end.toLocaleDateString('en-CA')); }}>Next 7 days</button></div><label className="filter-input-label">Choose a date<input type="date" value={dateFrom} onChange={(e) => { const value = e.target.value; setDateFrom(value); setDateTo(value); }} /></label><label className="filter-input-label">Through<input type="date" min={dateFrom || undefined} value={dateTo} onChange={(e) => setDateTo(e.target.value)} /></label></div>
      <div className="filter-group"><h3>Availability</h3><div className="filter-choice-list"><button className={availabilityFilter === 'any' ? 'chosen' : ''} onClick={() => setAvailabilityFilter('any')}>Show all</button><button className={availabilityFilter === 'open' ? 'chosen' : ''} onClick={() => setAvailabilityFilter('open')}>Spots available</button><button disabled={!user?.availability} className={availabilityFilter === 'schedule' ? 'chosen' : ''} onClick={() => setAvailabilityFilter('schedule')}>Fits my schedule{user?.availability && <small>{user.availability}</small>}</button></div></div>
      <div className="filter-group"><h3>Distance radius</h3><div className="radius-options">{radiusOptionsKm.map((radius) => <button key={radius} disabled={locationStatus !== 'available' || !user} className={Number(user?.preferredDistanceKm) === radius ? 'chosen' : ''} onClick={() => updatePreferredRadius(radius)}>{radius} km</button>)}</div>{locationStatus !== 'available' && <small className="filter-hint">Enable location on Home to use your saved radius. Browse all activities while location is unavailable.</small>}{locationStatus === 'available' && <small className="filter-hint">Showing within {user?.preferredDistanceKm || 25} km of your current GPS location.</small>}</div>
      <button className="clear-filters" onClick={() => { setDateFrom(''); setDateTo(''); setAvailabilityFilter('any'); setSelectedCategory('All'); setSearch(''); setSearchResults(null); setSortBy('recommended'); }}>Clear all filters</button></aside><div className="explore-results">{recentSearches.length > 0 && <p className="recent-search-note">Recent searches: {recentSearches.slice(0, 3).map((item) => item.query).join(' · ')}</p>}{loadError && <p className="load-error" role="alert">{loadError}</p>}{notice && <p className="form-notice" role="status">{notice}</p>}{emailRetryActivityId && <button className="secondary-btn email-retry-button" onClick={retryRegistrationEmail}>Retry confirmation email</button>}{activitiesLoading ? <p className="activity-state" role="status">Loading activities…</p> : activitiesError ? <div className="activity-state activity-error" role="alert"><p>{activitiesError}</p><button onClick={() => { setActivitiesLoading(true); refresh(); }}>Retry</button></div> : <><div className="explore-results-toolbar"><p className="results-count">Showing {sortedVisibleActivities.length} activities</p><label>Sort by<select value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="recommended">Recommended</option><option value="soonest">Soonest</option><option value="nearest" disabled={locationStatus !== 'available'}>Nearest</option><option value="popular">Most popular</option></select></label></div><div className="activity-grid">{sortedVisibleActivities.length ? sortedVisibleActivities.map((item) => <ActivityCard key={item.id} item={item} location={currentLocation} onAction={runAction} registered={registrations[item.id]} emailPending={pendingConfirmationIds.includes(item.id)} liked={interestMap[item.id]} attended={interactions[item.id] === 'attend' || interactions[item.id] === 'feedback'} />) : <p className="activity-state">{activities.length ? 'No activities match these filters. Try adjusting your date or availability.' : 'There are no upcoming activities yet. Please check back soon.'}</p>}</div></>}</div></div></section>)}
    {page === 'organizer' && user?.role === 'organizer' && <section className="organizer-section page-section" id="organizer"><p className="section-tag">ORGANISER TOOLS</p><h1>Manage your activities</h1><form className="organizer-form" onSubmit={createOrUpdateActivity}><div className="organizer-fields">{[['title','Title'],['description','Description'],['imageUrl','Event image URL (optional)'],['venue','Venue'],['address','Full address'],['latitude','Latitude'],['longitude','Longitude'],['startsAt','Start date and time'],['endsAt','End date and time'],['capacity','Capacity']].map(([key,label]) => <label key={key}>{label}<input required={key !== 'imageUrl'} type={key === 'startsAt' || key === 'endsAt' ? 'datetime-local' : key === 'latitude' || key === 'longitude' || key === 'capacity' ? 'number' : key === 'imageUrl' ? 'url' : 'text'} step={key === 'latitude' || key === 'longitude' ? 'any' : undefined} value={activityForm[key] || ''} onChange={(e) => setActivityForm((old) => ({ ...old, [key]: e.target.value }))} /></label>)}<label>Category<select value={activityForm.category} onChange={(e) => setActivityForm((old) => ({ ...old, category: e.target.value }))}>{categories.slice(1).map((c) => <option key={c}>{c}</option>)}</select></label></div><p className="field-hint">Use the event’s verified latitude and longitude. Times are interpreted in its timezone (Asia/Kolkata by default).</p><button className="registration-submit" name="status" value="published">{editingId ? 'Save and publish' : 'Publish activity'}</button><button className="secondary-btn" name="status" value="draft">Save as draft</button>{editingId && <button type="button" className="secondary-btn" onClick={() => { setEditingId(''); setActivityForm(emptyActivity); }}>Cancel edit</button>}</form><div className="organizer-list">{organizer.map((item) => <article key={item.id} className="saved-activity"><div><h3>{item.title}</h3><p>{item.status || 'published'} · {item.participantCount}/{item.capacity} registered · {dateLabel(item.startsAt, item.timeZone)}</p></div><div className="organizer-actions"><button onClick={() => editActivity(item)}>Edit</button>{item.status !== 'published' && <button onClick={async () => { try { await api(`/activities/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'published' }) }); setNotice('Activity published.'); await refresh(); } catch (e) { setNotice(e.message); } }}>Publish</button>}{item.status !== 'cancelled' && <button onClick={async () => { if (!window.confirm(`Cancel “${item.title}”?`)) return; try { await api(`/activities/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) }); setNotice('Activity cancelled.'); await refresh(); } catch (e) { setNotice(e.message); } }}>Cancel activity</button>}<button onClick={async () => { if (!window.confirm(`Delete “${item.title}”?`)) return; try { await api(`/activities/${item.id}`, { method: 'DELETE' }); await refresh(); } catch (e) { setNotice(e.message); } }}>Delete</button><button onClick={() => loadParticipants(item.id)}>Participants</button></div>{participants[item.id] && <p>{participants[item.id].participants.map((person) => `${person.name} (${person.status})`).join(' · ') || 'No registrations yet.'}</p>}</article>)}</div></section>}
    <footer className="footer"><div className="logo">nearby.</div><p>Find your people. Find your plans.</p></footer>
    {mapDetailsActivity && <ActivityDetailsModal item={mapDetailsActivity} location={currentLocation} registered={registrations[mapDetailsActivity.id]} onAction={runAction} onClose={() => setMapDetailsActivity(null)} />}
    {registrationActivity && user && <ActivityRegistrationFlow activity={registrationActivity} user={user} onClose={() => setRegistrationActivity(null)} onComplete={(result) => { const id = registrationActivity.id; setRegistrations((old) => ({ ...old, [id]: true })); setEmailRetryActivityId(result.emailSent ? '' : id); setPendingConfirmationIds((old) => result.emailSent ? old.filter((pendingId) => pendingId !== id) : [...new Set([...old, id])]); setNotice(result.emailSent ? 'Your registration is confirmed by email.' : 'Your registration is saved. Email confirmation could not be delivered.'); refresh(); }} />}
    {authMode && <Registration mode={authMode} onBack={() => setAuthMode('')} onRegistered={changeUser} />}
  </div>;
}

function ActivityCard({ item, location, onAction, registered, emailPending = false, liked, attended = false }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const [themeBg, themeAccent] = themes[item.category] || themes.Hangout;
  const finished = new Date(item.endsAt || item.startsAt) < new Date();
  const directionsUrl = buildDirectionsUrl(item, location);
  return <>
    <article className="activity-card">
      <div
        className="activity-card-media"
        style={{ background: `linear-gradient(155deg, ${themeBg}, #101915 130%)`, color: themeAccent }}
        aria-hidden="true"
      >
        {item.imageUrl
          ? <img src={item.imageUrl} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
          : <PosterIllustration category={item.category} />}
      </div>
      <div className="activity-card-body">
        <span className="activity-category">{item.category}{item.sample && ' · demo'}</span>
        <h3>{item.title}</h3>
        <p className="activity-description">{item.description}</p>
        <div className="activity-details">
          <div><span>Location</span><strong>{item.venue || item.location || 'To be confirmed'}</strong></div>
          <div><span>Date</span><strong>{dateLabel(item.startsAt, item.timeZone)}</strong></div>
          <div><span>Time</span><strong>{timeLabel(item.startsAt, item.timeZone)}</strong></div>
          <div><span>Participants · spots left</span><strong>{item.participantCount ?? 0} / {item.capacity ?? '—'} · {Number.isFinite(Number(item.capacity)) ? Math.max(0, Number(item.capacity) - Number(item.participantCount || 0)) : '—'}</strong></div>
          {item.distanceKm != null && Number.isFinite(Number(item.distanceKm)) && <div><span>Distance</span><strong>{Number(item.distanceKm).toFixed(1)} km away</strong></div>}
        </div>
        {item.sample && <p className="activity-sample-note">Demonstration activity</p>}
        {item.reasons?.length > 0 && <p className="recommendation-reasons">{item.reasons.join(' · ')}</p>}
        <div className="card-actions">
          <button onClick={() => setDetailsOpen(true)}>Details</button>
          {registered
            ? <button onClick={() => onAction(item.id, 'cancel')}>Cancel registration</button>
            : <button disabled={item.isFull} onClick={() => onAction(item.id, 'register')}>{item.isFull ? 'Full' : 'Register'}</button>}
        </div>
        <div className="card-actions card-actions-secondary">
          <button onClick={() => onAction(item.id, liked ? 'skip' : 'like')}>{liked ? 'Liked ✓' : 'Like'}</button>
          <button onClick={() => onAction(item.id, 'skip')}>Skip</button>
          {directionsUrl
            ? <a className="card-directions" href={directionsUrl} target="_blank" rel="noopener noreferrer">Directions</a>
            : <span className="card-directions card-directions-disabled" title="This activity has no verified location for directions">Directions</span>}
          {registered && emailPending && <button onClick={() => onAction(item.id, 'retry-email')}>Retry email</button>}
          {(registered || attended) && finished && <button onClick={() => setFeedback((old) => !old)}>{attended ? 'Feedback' : 'Attendance / feedback'}</button>}
        </div>
        {feedback && <FeedbackForm activity={item} onClose={() => setFeedback(false)} />}
      </div>
    </article>
    {detailsOpen && <ActivityDetailsModal item={item} location={location} registered={registered} onAction={onAction} onClose={() => setDetailsOpen(false)} />}
  </>;
}

function ActivityDetailsModal({ item, location, registered, onAction, onClose }) {
  const directionsUrl = buildDirectionsUrl(item, location);
  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', closeOnEscape); document.body.style.overflow = previousOverflow; };
  }, [onClose]);
  return createPortal(<div className="activity-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="activity-modal" role="dialog" aria-modal="true" aria-labelledby={`activity-title-${item.id}`}>
      <button className="activity-modal-close" aria-label="Close activity details" onClick={onClose}>×</button>
      {item.imageUrl && <div className="activity-modal-media"><img src={item.imageUrl} alt="" onError={(event) => { event.currentTarget.closest('.activity-modal-media')?.remove(); }} /></div>}
      <span className="activity-category">{item.category}{item.sample && ' · demonstration activity'}</span>
      <h2 id={`activity-title-${item.id}`}>{item.title}</h2>
      <p className="activity-modal-description">{item.description}</p>
      <dl className="activity-modal-details">
        <div><dt>Venue</dt><dd>{item.venue || item.location || 'To be confirmed'}</dd></div>
        <div><dt>Address</dt><dd>{item.address || item.location || 'To be confirmed'}</dd></div>
        <div><dt>Date</dt><dd>{dateLabel(item.startsAt, item.timeZone)}</dd></div>
        <div><dt>Start time</dt><dd>{timeLabel(item.startsAt, item.timeZone)}</dd></div>
        <div><dt>End time</dt><dd>{item.endsAt ? timeLabel(item.endsAt, item.timeZone) : 'To be confirmed'}</dd></div>
        <div><dt>Organiser</dt><dd>{item.organizerName || 'Nearby community organiser'}</dd></div>
        <div><dt>Participants</dt><dd>{item.participantCount ?? 0} registered · capacity {item.capacity ?? 'not specified'}</dd></div>
        {Number.isFinite(item.distanceKm) && <div><dt>Distance</dt><dd>{item.distanceKm.toFixed(1)} km from you</dd></div>}
      </dl>
      <div className="activity-modal-actions">
        {registered ? <button className="registration-submit" onClick={async () => { if (await onAction(item.id, 'cancel')) onClose(); }}>Cancel registration</button>
          : <button className="registration-submit" disabled={item.isFull} onClick={async () => { if (await onAction(item.id, 'register')) onClose(); }}>{item.isFull ? 'Activity full' : 'Register for activity'}</button>}
        {directionsUrl
          ? <a className="secondary-btn activity-modal-directions" href={directionsUrl} target="_blank" rel="noopener noreferrer">Get directions</a>
          : <span className="secondary-btn activity-modal-directions activity-modal-directions-disabled" title="This activity has no verified location for directions">Directions unavailable</span>}
        <button className="secondary-btn" onClick={onClose}>Close</button>
      </div>
    </section>
  </div>, document.body);
}

function FeedbackForm({ activity, onClose }) {
  const [rating, setRating] = useState(5); const [comment, setComment] = useState(''); const [message, setMessage] = useState('');
  return <form className="feedback-form" onSubmit={async (e) => { e.preventDefault(); try { await api(`/activities/${activity.id}/attendance`, { method: 'POST' }).catch(() => {}); await api(`/activities/${activity.id}/feedback`, { method: 'POST', body: JSON.stringify({ rating: Number(rating), comment }) }); setMessage('Feedback saved.'); } catch (error) { setMessage(error.message); } }}><label>Rating<select value={rating} onChange={(e) => setRating(e.target.value)}>{[5,4,3,2,1].map((n) => <option key={n}>{n}</option>)}</select></label><label>Your feedback<textarea maxLength="1000" value={comment} onChange={(e) => setComment(e.target.value)} /></label>{message && <p>{message}</p>}<button>Save feedback</button><button type="button" onClick={onClose}>Close</button></form>;
}
