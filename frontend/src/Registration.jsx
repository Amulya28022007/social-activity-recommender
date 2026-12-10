import { useState } from 'react';
import { api, saveSession } from './api';
import './Registration.css';

const interestOptions = ['Sports', 'Music', 'Workshops', 'Food', 'Hangout', 'Adventure', 'Technology', 'Art'];

export default function Registration({ onBack, onRegistered, mode: initialMode = 'register' }) {
  const [mode, setMode] = useState(initialMode);
  const [step, setStep] = useState('form');
  const [form, setForm] = useState({ name: '', email: '', password: '', ageGroup: '', availability: '', preferredDistanceKm: '25', accountType: 'user' });
  const [interests, setInterests] = useState([]);
  const [otp, setOtp] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      if (mode === 'register') {
        const result = await api('/auth/register', { method: 'POST', body: JSON.stringify({ ...form, preferredDistanceKm: Number(form.preferredDistanceKm), interests }) });
        if (result.user?.emailVerified) {
          const session = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email, password: form.password }) });
          saveSession(session); onRegistered(session.user); onBack();
        } else {
          setStep('verify');
          setNotice(result.verificationEmailSent ? `A verification code was sent to ${form.email}.` : `Account saved, but the verification email could not be delivered. Check SMTP settings, then request another code.`);
        }
      } else if (mode === 'login') {
        const result = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email, password: form.password }) });
        saveSession(result); onRegistered(result.user); onBack();
      } else if (mode === 'legacy-setup' && step === 'form') {
        const result = await api('/auth/legacy-password-setup/send-code', { method: 'POST', body: JSON.stringify({ email: form.email }) });
        setStep('legacy-otp'); setNotice(result.message || 'If an older passwordless profile exists, a code has been sent.');
      } else if (mode === 'legacy-setup') {
        const result = await api('/auth/legacy-password-setup/complete', { method: 'POST', body: JSON.stringify({ email: form.email, otp, newPassword: form.password }) });
        saveSession(result); onRegistered(result.user); onBack();
      } else if (mode === 'forgot') {
        const result = await api('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email: form.email }) });
        setMode('reset'); setStep('form'); setNotice(result.message || 'If the account exists, a reset code was sent.');
      } else {
        await api('/auth/reset-password', { method: 'POST', body: JSON.stringify({ email: form.email, otp, newPassword: form.password }) });
        setMode('login'); setStep('form'); setNotice('Password reset. Sign in with your new password.');
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function verify() {
    setBusy(true); setError('');
    try {
      const result = await api('/verification/verify-otp', { method: 'POST', body: JSON.stringify({ email: form.email, otp }) });
      if (!result.verified) throw new Error(`That code is invalid or expired. ${result.attemptsRemaining} attempts remain.`);
      const session = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: form.email, password: form.password }) });
      saveSession(session); onRegistered(session.user); onBack();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function resend() {
    setBusy(true); setError('');
    try { await api('/verification/send-otp', { method: 'POST', body: JSON.stringify({ email: form.email }) }); setNotice('If the address can be verified, a new code has been sent.'); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  return <div className="registration-overlay"><div className="registration-card">
    <button className="back-btn" onClick={onBack}>← Back</button>
    <p className="eyebrow">NEARBY ACCOUNT</p>
    <h2>{step === 'verify' ? 'Verify your email' : mode === 'register' ? 'Create your profile' : mode === 'login' ? 'Welcome back' : mode === 'forgot' ? 'Reset your password' : mode === 'legacy-setup' && step === 'form' ? 'Access an existing profile' : 'Choose a new password'}</h2>
    {mode === 'legacy-setup' && step === 'form' && <p className="registration-description">If you created a Nearby profile before password sign-in was added, verify its email to choose a password.</p>}
    {notice && <p className="email-result email-result-success" role="status">{notice}</p>}
    {step === 'verify' ? <div className="auth-form">
      <p className="registration-description">Enter the six-digit code sent to {form.email}. The code expires after 10 minutes.</p>
      <label htmlFor="otp">Email verification code</label><input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="registration-submit" disabled={busy || otp.length !== 6} onClick={verify}>{busy ? 'Verifying…' : 'Verify and continue'}</button>
      <button type="button" className="text-action" disabled={busy} onClick={resend}>Resend code</button>
    </div> : <form onSubmit={submit}>
      {mode === 'register' && <><label htmlFor="name">Your name</label><input id="name" autoComplete="name" value={form.name} onChange={update('name')} required maxLength="100" />
        <label htmlFor="accountType">Account type</label><select id="accountType" value={form.accountType} onChange={update('accountType')}><option value="user">Activity participant</option><option value="organizer">Organiser</option></select></>}
      <label htmlFor="email">Email address</label><input id="email" type="email" autoComplete="email" value={form.email} onChange={update('email')} required />
      {mode !== 'forgot' && mode !== 'legacy-setup' && <><label htmlFor="password">Password</label><input id="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength="10" maxLength="72" value={form.password} onChange={update('password')} required />{mode !== 'login' && <p className="field-hint">Use 10 or more characters.</p>}</>}
      {mode === 'legacy-setup' && step === 'legacy-otp' && <><label htmlFor="legacyNewPassword">New password</label><input id="legacyNewPassword" type="password" autoComplete="new-password" minLength="10" maxLength="72" value={form.password} onChange={update('password')} required /><p className="field-hint">Choose at least 10 characters.</p><label htmlFor="legacyOtp">Email verification code</label><input id="legacyOtp" inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required /></>}
      {mode === 'reset' && <><label htmlFor="resetOtp">Reset code</label><input id="resetOtp" inputMode="numeric" maxLength="6" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required /></>}
      {mode === 'register' && <><label htmlFor="ageGroup">Age group</label><select id="ageGroup" value={form.ageGroup} onChange={update('ageGroup')} required><option value="">Select age group</option>{['18-21', '22-25', '26-30', '30+'].map((item) => <option key={item}>{item}</option>)}</select>
        <label>Interests</label><div className="interest-options">{interestOptions.map((item) => <button type="button" key={item} className={`interest-option ${interests.includes(item) ? 'selected' : ''}`} onClick={() => setInterests((old) => old.includes(item) ? old.filter((x) => x !== item) : [...old, item])}>{interests.includes(item) ? '✓ ' : '+ '}{item}</button>)}</div>
        <label htmlFor="availability">Availability</label><select id="availability" value={form.availability} onChange={update('availability')} required><option value="">Select availability</option><option>Weekdays</option><option>Weekends</option><option>Both</option></select>
        <label htmlFor="distance">Preferred activity radius</label><select id="distance" value={form.preferredDistanceKm} onChange={update('preferredDistanceKm')} required>{[2, 5, 10, 15, 25, 50].map((radius) => <option key={radius} value={radius}>{radius} km</option>)}</select></>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button type="submit" className="registration-submit" disabled={busy || (mode === 'register' && interests.length === 0) || (mode === 'reset' && otp.length !== 6) || (mode === 'legacy-setup' && step === 'legacy-otp' && otp.length !== 6)}>{busy ? 'Please wait…' : mode === 'register' ? 'Create account →' : mode === 'login' ? 'Sign in →' : mode === 'forgot' ? 'Send reset code →' : mode === 'legacy-setup' ? step === 'form' ? 'Email me a verification code →' : 'Verify and set password →' : 'Reset password →'}</button>
      {mode === 'login' && <button type="button" className="text-action" onClick={() => { setMode('forgot'); setError(''); setNotice(''); }}>Forgot password?</button>}
      {mode === 'login' && <button type="button" className="text-action" onClick={() => { setMode('legacy-setup'); setStep('form'); setOtp(''); setError(''); setNotice(''); }}>Set a password for an existing profile</button>}
      {mode === 'legacy-setup' && step === 'legacy-otp' && <button type="button" className="text-action" disabled={busy} onClick={async () => { setBusy(true); setError(''); try { const result = await api('/auth/legacy-password-setup/send-code', { method: 'POST', body: JSON.stringify({ email: form.email }) }); setNotice(result.message); } catch (e) { setError(e.message); } finally { setBusy(false); } }}>Resend verification code</button>}
    </form>}
    {step !== 'verify' && <div className="auth-switch">{mode === 'register' ? <>Already registered? <button onClick={() => { setMode('login'); setError(''); }}>Sign in</button></> : mode === 'login' ? <>New to Nearby? <button onClick={() => { setMode('register'); setError(''); }}>Create an account</button></> : <button onClick={() => { setMode('login'); setStep('form'); setOtp(''); setError(''); }}>Back to sign in</button>}</div>}
  </div></div>;
}
