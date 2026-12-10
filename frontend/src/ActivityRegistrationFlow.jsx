import { useEffect, useState } from 'react';
import { api } from './api';
import './ActivityRegistrationFlow.css';

const ageGroups = ['18-21', '22-25', '26-30', '30+'];

export default function ActivityRegistrationFlow({ activity, user, onClose, onComplete }) {
  const [attendee, setAttendee] = useState({ name: user.name || '', email: user.email || '', phone: '', ageGroup: user.ageGroup || '', additionalInfo: '' });
  const [otp, setOtp] = useState('');
  const [phase, setPhase] = useState('details');
  const [emailVerified, setEmailVerified] = useState(user.emailVerified === true);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendAfter, setResendAfter] = useState(0);
  const [emailSent, setEmailSent] = useState(false);

  const sameVerifiedAddress = user.emailVerified === true && attendee.email.trim().toLowerCase() === user.email.toLowerCase();

  useEffect(() => {
    if (!resendAfter) return undefined;
    const timer = window.setInterval(() => setResendAfter((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [resendAfter]);

  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', closeOnEscape); document.body.style.overflow = oldOverflow; };
  }, [busy, onClose]);

  function update(field) {
    return (event) => {
      const value = event.target.value;
      setAttendee((current) => ({ ...current, [field]: value }));
      if (field === 'email') setEmailVerified(false);
    };
  }

  async function sendCode() {
    const result = await api(`/activities/${activity.id}/registration-otp`, { method: 'POST', body: JSON.stringify({ email: attendee.email.trim().toLowerCase() }) });
    setResendAfter(result.resendAfterSeconds || 60);
    setOtp('');
    setPhase('verify');
    setError('');
  }

  async function continueToReview(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      if (sameVerifiedAddress) {
        setEmailVerified(true);
        setPhase('review');
      } else await sendCode();
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  async function verifyEmail(event) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await api(`/activities/${activity.id}/registration-otp/verify`, { method: 'POST', body: JSON.stringify({ email: attendee.email.trim().toLowerCase(), otp }) });
      setEmailVerified(true);
      setPhase('review');
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  async function confirmRegistration(event) {
    event.preventDefault();
    if (!confirmed || !emailVerified) return;
    setBusy(true); setError('');
    try {
      const result = await api(`/activities/${activity.id}/register`, { method: 'POST', body: JSON.stringify({ attendee: { ...attendee, email: attendee.email.trim().toLowerCase(), phone: attendee.phone.replace(/[\s().-]/g, '') } }) });
      setEmailSent(result.emailSent === true);
      onComplete(result);
      setPhase('done');
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  const formattedDate = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: activity.timeZone || undefined }).format(new Date(activity.startsAt));
  const formattedTime = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: activity.timeZone || undefined }).format(new Date(activity.startsAt));

  return <div className="registration-flow-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="registration-flow" role="dialog" aria-modal="true" aria-labelledby="registration-flow-title">
      <button className="registration-flow-close" type="button" aria-label="Close registration" disabled={busy} onClick={onClose}>×</button>
      <p className="section-tag">NEARBY ACTIVITY REGISTRATION</p>
      <div className="registration-steps" aria-label="Registration steps"><span className={phase === 'details' ? 'active' : ''}>1 Details</span><span className={phase === 'verify' ? 'active' : ''}>2 Verify</span><span className={phase === 'review' ? 'active' : ''}>3 Review</span></div>
      <h2 id="registration-flow-title">{phase === 'details' ? 'Who’s joining?' : phase === 'verify' ? 'Check your inbox' : phase === 'review' ? 'Review your plans' : 'You’re on the list!'}</h2>
      <p className="registration-flow-event">{activity.title} <span>·</span> {activity.venue || activity.location}</p>

      {phase === 'details' && <form onSubmit={continueToReview} className="registration-flow-form">
        <label>Full name <span>Required</span><input required maxLength="100" autoComplete="name" value={attendee.name} onChange={update('name')} /></label>
        <label>Email address <span>Required</span><input required type="email" maxLength="254" autoComplete="email" value={attendee.email} onChange={update('email')} /></label>
        <label>Mobile number <span>Required</span><input required type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" value={attendee.phone} onChange={update('phone')} /><small>The organiser may use this number for important activity updates. Nearby does not send SMS verification codes.</small></label>
        <label>Age group <span>Required</span><select required value={attendee.ageGroup} onChange={update('ageGroup')}><option value="">Choose your age group</option>{ageGroups.map((group) => <option key={group}>{group}</option>)}</select></label>
        <label>Anything the organiser should know? <span>Optional</span><textarea maxLength="500" rows="3" placeholder="Accessibility needs or activity-specific details" value={attendee.additionalInfo} onChange={update('additionalInfo')} /></label>
        {error && <p className="registration-flow-error" role="alert">{error}</p>}
        <button className="registration-submit" disabled={busy}>{busy ? 'Continuing…' : sameVerifiedAddress ? 'Review registration →' : 'Verify email →'}</button>
      </form>}

      {phase === 'verify' && <form onSubmit={verifyEmail} className="registration-flow-form">
        <p className="registration-flow-copy">Enter the six-digit code sent to <strong>{attendee.email}</strong>. It expires in 10 minutes.</p>
        <label>Email verification code <span>Required</span><input required inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ''))} /></label>
        {error && <p className="registration-flow-error" role="alert">{error}</p>}
        <button className="registration-submit" disabled={busy || otp.length !== 6}>{busy ? 'Checking…' : 'Verify and continue →'}</button>
        <button className="registration-flow-link" type="button" disabled={busy || resendAfter > 0} onClick={async () => { setBusy(true); setError(''); try { await sendCode(); } catch (cause) { setError(cause.message); } finally { setBusy(false); } }}>{resendAfter > 0 ? `Send another code in ${resendAfter}s` : 'Resend code'}</button>
        <button className="registration-flow-link" type="button" disabled={busy} onClick={() => { setPhase('details'); setError(''); }}>Back to attendee details</button>
      </form>}

      {phase === 'review' && <form onSubmit={confirmRegistration} className="registration-flow-form">
        <dl className="registration-review"><div><dt>Activity</dt><dd>{activity.title}</dd></div><div><dt>Venue</dt><dd>{activity.venue || activity.location}</dd></div><div><dt>Date</dt><dd>{formattedDate}</dd></div><div><dt>Time</dt><dd>{formattedTime}</dd></div><div><dt>Attendee</dt><dd>{attendee.name}</dd></div><div><dt>Verified email</dt><dd>{attendee.email}</dd></div><div><dt>Mobile</dt><dd>{attendee.phone}</dd></div>{attendee.additionalInfo && <div><dt>Additional details</dt><dd>{attendee.additionalInfo}</dd></div>}</dl>
        <label className="registration-confirm-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>I confirm that these details are correct and I want to register for this activity.</span></label>
        {error && <p className="registration-flow-error" role="alert">{error}</p>}
        <button className="registration-submit" disabled={busy || !confirmed}>{busy ? 'Saving your place…' : 'Confirm My Registration'}</button>
        <button className="registration-flow-link" type="button" disabled={busy} onClick={() => { setPhase('details'); setConfirmed(false); }}>Edit attendee details</button>
      </form>}

      {phase === 'done' && <div className="registration-flow-done"><div className="registration-success-mark">✓</div><p>{emailSent ? 'Your place is saved and a confirmation email is on its way.' : 'Your place is saved. We could not deliver the confirmation email, but your registration is safe.'}</p><button className="registration-submit" onClick={onClose}>Done</button></div>}
    </section>
  </div>;
}
