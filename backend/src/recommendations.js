const radians = (degrees) => (degrees * Math.PI) / 180;

export function haversineKm(a, b) {
  const earthRadiusKm = 6371.0088;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function activitiesWithinPreferredDistance({ user, activities, now = Date.now() }) {
  if (!validPoint(user?.location)) return [];
  const maxDistanceKm = Number(user.preferredDistanceKm) || 25;
  return activities.flatMap((activity) => {
    if (activity.status !== 'published' || new Date(activity.startsAt).getTime() <= now
      || !validPoint({ latitude: activity.latitude, longitude: activity.longitude })) return [];
    const distanceKm = haversineKm(user.location, activity);
    return distanceKm <= maxDistanceKm ? [{ ...activity, distanceKm, isFull: activity.participantCount >= activity.capacity }] : [];
  }).sort((a, b) => a.distanceKm - b.distanceKm || new Date(a.startsAt) - new Date(b.startsAt));
}

function validPoint(point) {
  return point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
    && point.latitude >= -90 && point.latitude <= 90 && point.longitude >= -180 && point.longitude <= 180;
}

function eventDay(activity) {
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: activity.timeZone || 'Asia/Kolkata' }).format(new Date(activity.startsAt));
  return weekday === 'Sat' || weekday === 'Sun' ? 'weekend' : 'weekday';
}

export function recommendActivities({ user, activities, interactions = [], searches = [], now = Date.now() }) {
  if (!validPoint(user?.location)) return { locationRequired: true, recommendations: [] };
  const maxDistanceKm = Number(user.preferredDistanceKm) || 25;
  const history = interactions.filter((item) => item.userId === user.id);
  const skipped = new Set(history.filter((item) => item.type === 'skip').map((item) => item.activityId));
  const alreadyJoined = new Set(history.filter((item) => ['registered', 'attend', 'attended'].includes(item.type)).map((item) => item.activityId));
  const searchTerms = searches.filter((item) => item.userId === user.id).slice(-10).map((item) => String(item.query || '').toLowerCase());

  const recommendations = activities.flatMap((activity) => {
    if (activity.status !== 'published' || new Date(activity.startsAt).getTime() <= now) return [];
    if (activity.participantCount >= activity.capacity || skipped.has(activity.id) || alreadyJoined.has(activity.id)) return [];
    if (!validPoint({ latitude: activity.latitude, longitude: activity.longitude })) return [];
    const distanceKm = haversineKm(user.location, activity);
    if (distanceKm > maxDistanceKm) return [];

    const category = String(activity.category || '').toLowerCase();
    const userInterests = (user.interests || []).map((item) => String(item).toLowerCase());
    const exactInterest = userInterests.some((interest) => interest === category || category.includes(interest) || interest.includes(category));
    const interestScore = exactInterest ? 100 : 0;
    const distanceScore = Math.max(0, 100 * (1 - distanceKm / maxDistanceKm));
    const available = user.availability === 'Both'
      || (user.availability === 'Weekends' && eventDay(activity) === 'weekend')
      || (user.availability === 'Weekdays' && eventDay(activity) === 'weekday');
    const availabilityScore = available ? 100 : 0;
    const relatedHistory = history.filter((item) => item.activityId === activity.id || item.category?.toLowerCase() === category);
    const ratings = relatedHistory.filter((item) => item.type === 'feedback' && Number.isFinite(item.rating)).map((item) => item.rating);
    const interactionScore = ratings.length
      ? Math.max(0, Math.min(100, ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length * 20))
      : relatedHistory.some((item) => ['like', 'registered', 'attend', 'attended'].includes(item.type)) ? 100 : 50;
    const haystack = `${activity.title} ${activity.category} ${activity.description} ${activity.venue} ${activity.address}`.toLowerCase();
    const relevanceScore = searchTerms.some((term) => term && haystack.includes(term)) ? 100 : (exactInterest ? 100 : 50);
    const score = 0.35 * interestScore + 0.25 * distanceScore + 0.2 * availabilityScore + 0.1 * interactionScore + 0.1 * relevanceScore;
    const reasons = [];
    if (exactInterest) reasons.push(`Matches your interest in ${activity.category.toLowerCase()}`);
    reasons.push(`${distanceKm.toFixed(1)} km from your location`);
    if (available) reasons.push('Fits your availability');
    if (relatedHistory.some((item) => ['like', 'registered', 'attended'].includes(item.type))) reasons.push('Similar to activities you liked or joined');
    if (searchTerms.some((term) => term && haystack.includes(term))) reasons.push('Matches a recent search');
    return [{ ...activity, distanceKm, score: Math.round(score * 100) / 100, reasons }];
  });

  recommendations.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm || new Date(a.startsAt) - new Date(b.startsAt));
  return { locationRequired: false, recommendations };
}
