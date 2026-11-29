import { useEffect, useMemo, useState } from "react";
import Registration from "./Registration";
import "./App.css";

const categories = ["All", "Sports", "Music", "Workshops", "Food", "Hangout", "Adventure", "Technology"];
const dateLabel = (value) => new Intl.DateTimeFormat("en-IN", { weekday: "long", month: "short", day: "numeric" }).format(new Date(value));

function App() {
  const [showRegistration, setShowRegistration] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [interested, setInterested] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("nearbyInterestedActivities") || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [activities, setActivities] = useState([]);
  const [user, setUser] = useState(null);
  const [search, setSearch] = useState("");
  const [recentSearches, setRecentSearches] = useState([]);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const userId = localStorage.getItem("nearbyUserId");
    const load = async () => {
      try {
        const response = await fetch(userId ? `/api/recommendations/${userId}` : "/api/activities");
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load activities.");
        if (userId) setUser(data.user);
        setActivities(userId ? data.activities : data);
        setRecentSearches(data.recentSearches || []);
      } catch {
        setLoadError("We couldn't reach the activity server. Start the backend and refresh.");
      }
    };
    load();
  }, []);

  useEffect(() => {
    localStorage.setItem("nearbyInterestedActivities", JSON.stringify(interested));
  }, [interested]);

  useEffect(() => {
    const userId = localStorage.getItem("nearbyUserId");
    if (search.trim().length < 2 || !userId) return undefined;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/searches", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId, query: search.trim() }),
        });
        const data = await response.json();
        if (response.ok) {
          setActivities(data.activities);
          setRecentSearches(data.recentSearches || []);
        }
      } catch { /* The existing activity list remains usable while offline. */ }
    }, 700);
    return () => clearTimeout(timer);
  }, [search]);

  const visibleActivities = useMemo(() => activities.filter((activity) => {
    const matchesCategory = selectedCategory === "All" || activity.category.toLowerCase() === selectedCategory.toLowerCase();
    const text = `${activity.title} ${activity.category} ${activity.location} ${activity.description}`.toLowerCase();
    return matchesCategory && text.includes(search.trim().toLowerCase());
  }), [activities, selectedCategory, search]);
  const interestedActivities = activities.filter((activity) => interested.includes(activity.id));

  function toggleInterested(id) {
    setInterested((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  if (showRegistration) {
    return <Registration onBack={() => setShowRegistration(false)} onRegistered={setUser} />;
  }

  return (
    <div className="app">
      <nav className="navbar">
        <div className="logo">nearby.</div>
        <div className="nav-links">
          <a href="#home">Home</a><a href="#categories">Categories</a><a href="#my-interests">My interests</a><a href="#activities">Explore</a>
        </div>
        <button className="profile-btn" onClick={() => setShowRegistration(true)}>{user ? "Update profile" : "Get Started"}</button>
      </nav>

      <section className="hero" id="home">
        <div className="hero-content">
          <p className="hero-tag">FIND YOUR PEOPLE, NEARBY</p>
          <h1>Your city.<br />Your people.<br />Your plans.</h1>
          <p>Discover activities happening around you, meet like-minded people, and turn free time into meaningful experiences.</p>
          <button className="explore-btn" onClick={() => document.getElementById("activities").scrollIntoView({ behavior: "smooth" })}>Explore activities →</button>
          <p className="location-note">Discover what's happening around you.</p>
        </div>
        <div className="hero-visual"><div className="visual-circle"></div></div>
      </section>

      <section className="categories-section" id="categories">
        <p className="section-tag">FIND YOUR INTEREST</p>
        <h2>What are you in the mood for?</h2>
        <div className="category-list">
          {categories.map((category) => <button key={category} className={`category-btn ${selectedCategory === category ? "active" : ""}`} onClick={() => setSelectedCategory(category)}>{category}</button>)}
        </div>
      </section>

      <section className="my-interests-section" id="my-interests">
        <p className="section-tag">YOUR NEARBY LIST</p>
        <h2>My interests</h2>

        <div className="my-interest-group">
          <h3>Your selected interests</h3>
          {user?.interests?.length ? (
            <div className="saved-interest-chips">
              {user.interests.map((interest) => <span className="saved-interest-chip" key={interest}>{interest}</span>)}
            </div>
          ) : (
            <p className="empty-interests">Create a profile to save the categories you enjoy.</p>
          )}
        </div>

        <div className="my-interest-group">
          <h3>Activities you’re interested in <span className="interest-count">{interestedActivities.length}</span></h3>
          {interestedActivities.length ? (
            <div className="saved-activities-list">
              {interestedActivities.map((activity) => (
                <article className="saved-activity" key={activity.id}>
                  <div>
                    <span className="activity-category">{activity.category}</span>
                    <h4>{activity.title}</h4>
                    <p>{activity.location} · {dateLabel(activity.startsAt)}</p>
                  </div>
                  <button type="button" className="remove-interest-btn" onClick={() => toggleInterested(activity.id)} aria-label={`Remove ${activity.title} from interested activities`}>Remove</button>
                </article>
              ))}
            </div>
          ) : (
            <p className="empty-interests">No activities saved yet. Choose “I’m interested” on an activity to add it here.</p>
          )}
        </div>
      </section>

      <section className="activities-section" id="activities">
        <p className="section-tag">{user ? "BASED ON YOUR INTERESTS & SEARCHES" : "MADE FOR YOU"}</p>
        <h2>{user ? "Picked for you" : "Explore what's happening"}</h2>
        {user && recentSearches.length > 0 && <p className="recent-search-note">Recent searches: {recentSearches.slice(0, 3).map((item) => item.query).join(" · ")}</p>}
        <label className="activity-search-label" htmlFor="activity-search">Search activities</label>
        <input id="activity-search" className="activity-search" type="search" placeholder="Try music, food, Whitefield…" value={search} onChange={(event) => setSearch(event.target.value)} />
        {loadError && <p className="load-error" role="alert">{loadError}</p>}
        <div className="activity-grid">
          {visibleActivities.length > 0 ? visibleActivities.map((activity) => (
            <div className="activity-card" key={activity.id}>
              <span className="activity-category">{activity.category}</span>
              <h3>{activity.title}</h3>
              <p className="activity-description">{activity.description}</p>
              <div className="activity-details"><span>{activity.location}</span><span>{dateLabel(activity.startsAt)}</span><span>{new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" }).format(new Date(activity.startsAt))}</span></div>
              <button className="interest-btn" onClick={() => toggleInterested(activity.id)}>{interested.includes(activity.id) ? "Interested ✓" : "I'm interested →"}</button>
            </div>
          )) : <p>No activities available for this search and category.</p>}
        </div>
      </section>

      <footer className="footer"><div className="logo">nearby.</div><p>Find your people. Find your plans.</p></footer>
    </div>
  );
}

export default App;
