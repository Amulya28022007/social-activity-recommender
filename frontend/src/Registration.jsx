
import { useState } from "react";
import "./Registration.css";

function Registration({ onBack, onRegistered }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [ageGroup, setAgeGroup] = useState("");
  const [availability, setAvailability] = useState("");
  const [interests, setInterests] = useState([]);
  const [submitted, setSubmitted] = useState(false);
  const [emailConfigured, setEmailConfigured] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [newProfile, setNewProfile] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const interestOptions = [
    "Sports",
    "Music",
    "Workshops",
    "Food",
    "Hangouts",
    "Adventure",
    "Technology",
    "Art",
  ];

  function handleInterest(interest) {
    if (interests.includes(interest)) {
      setInterests(interests.filter((item) => item !== interest));
    } else {
      setInterests([...interests, interest]);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (interests.length === 0) {
      alert("Please select at least one interest.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, ageGroup, availability, interests }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not create your profile.");
      localStorage.setItem("nearbyUserId", result.user.id);
      setEmailConfigured(result.emailConfigured);
      setEmailSent(result.emailSent === true);
      setNewProfile(response.status === 201);
      onRegistered?.(result.user);
      setSubmitted(true);
    } catch (submitError) {
      setError(submitError.message || "Could not reach the server. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (submitted) {
    return (
      <div className="registration-overlay">
        <div className="registration-card success-card">
          <div className="success-icon">✓</div>

          <h2>You're all set, {name}!</h2>

          <p>Your profile and preferences have been saved.</p>

          <p className={`email-result ${emailSent ? "email-result-success" : "email-result-warning"}`} role="status">
            {emailSent ? (
              <>Welcome email sent to <strong>{email}</strong>. Check your inbox and spam folder.</>
            ) : !emailConfigured ? (
              <>Your profile is saved, but no welcome email was sent to <strong>{email}</strong> because the backend email service is not configured. Add your SMTP settings to <code>backend/.env</code> and restart the backend.</>
            ) : newProfile ? (
              <>Your profile is saved, but the welcome email could not be delivered to <strong>{email}</strong>. Check the backend mail configuration and try again.</>
            ) : (
              <>Your profile is saved. A welcome email is sent only once per profile, so it was not sent again to <strong>{email}</strong>.</>
            )}
          </p>

          <p className="success-note">Your activity recommendations are ready based on your preferences.</p>

          <button
            className="registration-submit"
            onClick={onBack}
          >
            Back to homepage
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="registration-overlay">
      <div className="registration-card">
        <button className="back-btn" onClick={onBack}>
          ← Back
        </button>

        <p className="eyebrow">LET'S GET TO KNOW YOU</p>

        <h2>Create your profile</h2>

        <p className="registration-description">
          Tell us a little about yourself so we can
          recommend activities you'll enjoy.
        </p>

        <form onSubmit={handleSubmit}>
          <label>Your name</label>
          <input
            type="text"
            placeholder="Enter your name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />

          <label>Email address</label>
          <input
            type="email"
            placeholder="Enter your email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />

          <label>Age group</label>
          <select
            value={ageGroup}
            onChange={(event) => setAgeGroup(event.target.value)}
            required
          >
            <option value="">Select your age group</option>
            <option value="18-21">18–21</option>
            <option value="22-25">22–25</option>
            <option value="26-30">26–30</option>
            <option value="30+">30+</option>
          </select>

          <label>What are your interests?</label>
          <p className="field-hint">Select all that apply.</p>

          <div className="interest-options">
            {interestOptions.map((interest) => (
              <button
                type="button"
                key={interest}
                className={`interest-option ${
                  interests.includes(interest) ? "selected" : ""
                }`}
                onClick={() => handleInterest(interest)}
              >
                {interests.includes(interest) ? "✓ " : "+ "}
                {interest}
              </button>
            ))}
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          <label>When are you usually available?</label>
          <select
            value={availability}
            onChange={(event) => setAvailability(event.target.value)}
            required
          >
            <option value="">Select availability</option>
            <option value="Weekdays">Weekdays</option>
            <option value="Weekends">Weekends</option>
            <option value="Both">Both weekdays and weekends</option>
          </select>

          <button type="submit" className="registration-submit" disabled={saving}>
            {saving ? "Saving your profile…" : "Create my profile →"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default Registration;
