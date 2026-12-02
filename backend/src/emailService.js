import nodemailer from 'nodemailer';

const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function formatActivity(activity) {
  const timeZone = activity.timeZone || 'Asia/Kolkata';
  const date = new Date(activity.startsAt);
  const time = (value) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone }).format(new Date(value));
  return {
    date: new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone }).format(date),
    startTime: time(activity.startsAt),
    endTime: activity.endsAt ? time(activity.endsAt) : 'To be confirmed',
  };
}

export const templates = {
  welcome(user) {
    const name = escapeHtml(user.name);
    return { subject: 'Welcome to Nearby!', text: `Hi ${user.name},\n\nWelcome to Nearby. Your profile is ready, and we'll help you find activities that fit your interests.\n\nSee you nearby!`, html: `<p>Hi ${name},</p><p>Welcome to <strong>Nearby</strong>! Your profile is ready, and we'll help you find activities that fit your interests.</p><p>See you nearby!</p>` };
  },
  otp(user, otp, expiresMinutes) {
    const name = escapeHtml(user.name);
    return { subject: 'Verify your Nearby email', text: `Hi ${user.name},\n\nYour Nearby verification code is ${otp}. It expires in ${expiresMinutes} minutes. If you didn't request this code, you can ignore this email.`, html: `<p>Hi ${name},</p><p>Your Nearby verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${otp}</p><p>This code expires in ${expiresMinutes} minutes. If you didn't request it, you can ignore this email.</p>` };
  },
  activityRegistrationOtp(user, activity, otp, expiresMinutes) {
    const name = escapeHtml(user.name);
    const title = escapeHtml(activity.title);
    return { subject: 'Verify your email for your Nearby activity registration', text: `Hi ${user.name},\n\nYour verification code for ${activity.title} is ${otp}. It expires in ${expiresMinutes} minutes. If you did not request this code, you can ignore this email.`, html: `<p>Hi ${name},</p><p>Use this code to verify your email for <strong>${title}</strong>:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${otp}</p><p>This code expires in ${expiresMinutes} minutes. If you did not request it, you can ignore this email.</p>` };
  },
  passwordResetOtp(user, otp, expiresMinutes) {
    const name = escapeHtml(user.name);
    return { subject: 'Reset your Nearby password', text: `Hi ${user.name},\n\nYour Nearby password reset code is ${otp}. It expires in ${expiresMinutes} minutes. If you didn't request a reset, you can ignore this email.`, html: `<p>Hi ${name},</p><p>Your Nearby password reset code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px">${otp}</p><p>This code expires in ${expiresMinutes} minutes. If you didn't request a reset, you can ignore this email.</p>` };
  },
  activityConfirmation(user, activity) {
    return { ...activityMessage(user, activity, 'Your Nearby activity registration is confirmed!', 'Your registration is confirmed for'), subject: 'Your Nearby activity registration is confirmed!' };
  },
  activityReminder(user, activity) {
    return activityMessage(user, activity, 'A Nearby reminder', 'This is a reminder for');
  },
  activityRecommendation(user, activity) {
    return activityMessage(user, activity, 'An upcoming activity for you', 'This activity may be a good match for you');
  },
};

function activityMessage(user, activity, subject, intro) {
  const name = escapeHtml(user.name);
  const title = escapeHtml(activity.title);
  const location = escapeHtml(activity.venue ? `${activity.venue}${activity.address ? `, ${activity.address}` : ''}` : activity.location || 'Location to be confirmed');
  const locationText = activity.venue ? `${activity.venue}${activity.address ? `, ${activity.address}` : ''}` : activity.location || 'Location to be confirmed';
  const { date, startTime, endTime } = formatActivity(activity);
  const nameText = user.name;
  const introText = intro;
  return {
    subject: `${subject}: ${activity.title}`,
    text: `Hi ${nameText},\n\n${introText}: ${activity.title}\nDate: ${date}\nStart time: ${startTime}\nEnd time: ${endTime}\nVenue: ${locationText}\n\nSee you nearby!`,
    html: `<p>Hi ${name},</p><p>${escapeHtml(intro)}:</p><p><strong>${title}</strong><br>Date: ${escapeHtml(date)}<br>Start time: ${escapeHtml(startTime)}<br>End time: ${escapeHtml(endTime)}<br>Venue: ${location}</p><p>See you nearby!</p>`,
  };
}

export function createEmailService({ transport, from } = {}) {
  const smtpTransport = transport || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
    ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 465),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
    : null);
  const sender = from || process.env.MAIL_FROM || process.env.SMTP_USER;
  return {
    configured: Boolean(smtpTransport && sender),
    async verify() {
      if (!smtpTransport || !sender) throw new Error('Email delivery is not configured.');
      if (typeof smtpTransport.verify !== 'function') throw new Error('SMTP transport verification is unavailable.');
      return smtpTransport.verify();
    },
    async send({ to, subject, text, html }) {
      if (!smtpTransport || !sender) throw new Error('Email delivery is not configured.');
      return smtpTransport.sendMail({ from: sender, to, subject, text, html });
    },
  };
}

// Persist the claim before sending so a restart cannot repeat a successful delivery.
// A crash while the message is in flight can leave an event in `sending`; this is
// deliberately not retried automatically because SMTP cannot guarantee exactly-once delivery.
const inFlight = new Map();
const deliveredKeys = new Set();

export async function sendOnce(options) {
  const { key, db } = options;
  if (deliveredKeys.has(key)) return { sent: true, duplicate: true };
  if (inFlight.has(key)) return inFlight.get(key);
  const persisted = db.emailEvents?.find((event) => event.key === key);
  if (persisted?.status === 'sent') {
    deliveredKeys.add(key);
    return { sent: true, duplicate: true };
  }
  const pending = sendOnceInternal(options);
  inFlight.set(key, pending);
  try { return await pending; }
  finally { inFlight.delete(key); }
}

async function sendOnceInternal({ db, saveDb, mailer, key, to, message, now = Date.now }) {
  if (!mailer?.configured) return { sent: false, reason: 'unconfigured' };
  db.emailEvents ||= [];
  const previous = db.emailEvents.find((event) => event.key === key);
  if (previous?.status === 'sent' || previous?.status === 'sending') return { sent: previous.status === 'sent', duplicate: true };
  const event = previous || { key };
  Object.assign(event, { status: 'sending', attemptedAt: new Date(now()).toISOString() });
  if (!previous) db.emailEvents.push(event);
  await saveDb(db);
  try {
    await mailer.send({ to, ...message });
    Object.assign(event, { status: 'sent', sentAt: new Date(now()).toISOString() });
    delete event.error;
    await saveDb(db);
    deliveredKeys.add(key);
    return { sent: true };
  } catch (error) {
    Object.assign(event, { status: 'failed', failedAt: new Date(now()).toISOString(), error: error.code || 'DELIVERY_FAILED' });
    await saveDb(db);
    // Do not log recipient addresses, message content, OTPs, or SMTP error details.
    console.error(`Email delivery failed (${error.code || 'DELIVERY_FAILED'}).`);
    return { sent: false, reason: 'delivery-failed' };
  }
}
