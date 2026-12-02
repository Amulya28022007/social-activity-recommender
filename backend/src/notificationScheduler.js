import { sendOnce, templates } from './emailService.js';

const DAY_MS = 24 * 60 * 60_000;

export function createNotificationScheduler({ loadDb, saveDb, mailer, activities, now = Date.now, leadHours = 24 }) {
  let running = false;
  async function run() {
    if (running || !mailer.configured) return;
    running = true;
    try {
      const db = await loadDb();
      db.sentNotifications ||= [];
      const current = now();
      const leadMs = leadHours * 60 * 60_000;

      // Keep the existing interest-based upcoming activity email feature.
      for (const user of db.users || []) {
        const interests = (user.interests || []).map((value) => value.toLowerCase());
        const matches = activities.filter((activity) => {
          if (activity.status && activity.status !== 'published') return false;
          const timeUntil = new Date(activity.startsAt).getTime() - current;
          const category = activity.category.toLowerCase();
          return timeUntil > 0 && timeUntil <= 7 * DAY_MS && interests.some((interest) => category.includes(interest) || interest.includes(category));
        });
        for (const activity of matches) {
          const legacyKey = `${user.id}:${activity.id}`;
          if (db.sentNotifications.includes(legacyKey)) continue;
          const result = await sendOnce({
            db, saveDb, mailer, key: `recommendation:${legacyKey}`, to: user.email,
            message: templates.activityRecommendation(user, activity), now,
          });
          if (result.sent) {
            db.sentNotifications.push(legacyKey);
            await saveDb(db);
          }
        }
      }

      // Reminders target confirmed activity registrations, and are durably
      // deduplicated by registration ID so restart does not send them again.
      for (const registration of db.activityRegistrations || []) {
        if (registration.status && registration.status !== 'registered') continue;
        const user = db.users.find((item) => item.id === registration.userId);
        const activity = activities.find((item) => item.id === registration.activityId);
        if (!user || !activity || (activity.status && activity.status !== 'published')) continue;
        const timeUntil = new Date(activity.startsAt).getTime() - current;
        if (timeUntil <= 0 || timeUntil > leadMs) continue;
        await sendOnce({
          db, saveDb, mailer, key: `reminder:${registration.id}:${leadHours}h`, to: user.email,
          message: templates.activityReminder(user, activity), now,
        });
      }
    } finally {
      running = false;
    }
  }

  function start(intervalMinutes = Number(process.env.NOTIFICATION_CHECK_MINUTES || 60)) {
    if (!mailer.configured) {
      console.warn('Email notifications are disabled because SMTP is not configured.');
      return null;
    }
    const minutes = Number.isFinite(intervalMinutes) && intervalMinutes > 0 ? intervalMinutes : 60;
    run().catch((error) => console.error(`Notification scheduler failed (${error.code || 'SCHEDULER_ERROR'}).`));
    return setInterval(() => run().catch((error) => console.error(`Notification scheduler failed (${error.code || 'SCHEDULER_ERROR'}).`)), minutes * 60_000).unref();
  }

  return { run, start };
}
