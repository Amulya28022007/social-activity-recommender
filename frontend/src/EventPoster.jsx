import { useRef } from 'react';
import { slogans, themes } from './eventThemes';
import './EventPoster.css';

const titleCase = (value = '') => value.replace(/\b\w/g, (char) => char.toUpperCase());

function eventSlogan(activity) {
  const category = activity.category;
  if (category === 'Hangout' && /coffee/i.test(activity.title)) return 'Meet strangers. Leave as friends.';
  if (category === 'Adventure' && /trail|hike|trek/i.test(activity.title)) return 'Wake up. Step out. Explore more.';
  return slogans[category] || 'Find your people. Make a day of it.';
}

export function PosterIllustration({ category }) {
  if (category === 'Sports') return <svg viewBox="0 0 420 260" aria-hidden="true"><circle cx="318" cy="74" r="72" fill="currentColor" opacity=".15"/><path d="M28 206 396 98M28 235 396 127M79 260 171 0M216 260 308 0" stroke="currentColor" strokeWidth="3" opacity=".48"/><ellipse cx="286" cy="133" rx="43" ry="58" transform="rotate(35 286 133)" fill="none" stroke="currentColor" strokeWidth="8"/><path d="m250 99 67 68m-81-47 93 30m-69-67-34 99" stroke="currentColor" strokeWidth="2" opacity=".7"/><circle cx="167" cy="76" r="18" fill="#f1ad5b"/><path d="m151 63 31 25m-31 0 31-25" stroke="#fff4df" strokeWidth="3"/></svg>;
  if (category === 'Music') return <svg viewBox="0 0 420 260" aria-hidden="true"><circle cx="331" cy="87" r="80" fill="currentColor" opacity=".15"/><path d="M30 169h24v-38h18v81H54v-24H30zm56-55h18v133H86zm39 24h18v84h-18zm42-67h18v198h-18zm44 48h18v111h-18zm43-35h18v181h-18zm44 60h18v58h-18zm42-77h18v212h-18zm42 42h18v129h-18z" fill="currentColor" opacity=".7"/><path d="M95 67c13-20 36-20 49 0m-62-18c22-32 63-32 85 0" fill="none" stroke="#f1aa60" strokeWidth="6" strokeLinecap="round"/></svg>;
  if (category === 'Food') return <svg viewBox="0 0 420 260" aria-hidden="true"><circle cx="92" cy="95" r="72" fill="currentColor" opacity=".14"/><path d="M113 102h148l-14 130H128z" fill="currentColor" opacity=".68"/><path d="M104 99h166v25H104z" fill="#f5cf91"/><path d="M138 77c-19-30 18-31 1-61m47 61c-18-31 20-31 2-61m46 62c-18-30 18-31 2-61" fill="none" stroke="#fff0d5" strokeWidth="7" strokeLinecap="round"/><circle cx="314" cy="140" r="45" fill="#e8984e"/><path d="M300 90c10-24 33-28 45-15-6 22-21 33-45 15" fill="#9ab078"/></svg>;
  if (category === 'Adventure') return <svg viewBox="0 0 420 260" aria-hidden="true"><circle cx="324" cy="66" r="49" fill="#f3bd70"/><path d="m0 226 113-157 99 157zm118 34 135-195 167 195z" fill="currentColor" opacity=".58"/><path d="m82 111 31-42 29 46-31-12-16 20zm133-10 38-56 46 69-39-15-20 24z" fill="#f6f1dd" opacity=".85"/><path d="M0 222q86-28 166 3t254-4v39H0z" fill="#315f51"/></svg>;
  if (category === 'Workshops' || category === 'Art') return <svg viewBox="0 0 420 260" aria-hidden="true"><circle cx="131" cy="127" r="94" fill="currentColor" opacity=".28"/><circle cx="130" cy="127" r="63" fill="none" stroke="#ffe8bf" strokeWidth="17" strokeDasharray="67 20"/><circle cx="130" cy="127" r="14" fill="#f1b35f"/><path d="m255 207 71-133 22 12-72 133-36 19z" fill="#f1b35f"/><path d="m326 74 10-19c4-8 14-11 21-7l14 8c7 4 10 14 6 21l-10 18z" fill="#fff1d4"/><circle cx="307" cy="69" r="18" fill="#e78e7d"/><circle cx="356" cy="124" r="17" fill="#95b59a"/><circle cx="281" cy="156" r="13" fill="#d4c8ed"/></svg>;
  if (category === 'Technology') return <svg viewBox="0 0 420 260" aria-hidden="true"><rect x="103" y="42" width="218" height="157" rx="21" fill="currentColor" opacity=".46"/><rect x="122" y="60" width="180" height="120" rx="9" fill="#e6f2dd" opacity=".85"/><path d="M146 136h34l19-42 27 60 19-34h34" fill="none" stroke="#4f8f81" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round"/><path d="M72 83h31m218 0h33M72 156h31m218 0h33M158 199v27m107-27v27" stroke="#bde1d0" strokeWidth="7" strokeLinecap="round"/><circle cx="73" cy="83" r="8" fill="#f1b35f"/><circle cx="353" cy="156" r="8" fill="#f1b35f"/></svg>;
  return <svg viewBox="0 0 420 260" aria-hidden="true"><circle cx="111" cy="117" r="56" fill="currentColor" opacity=".5"/><circle cx="211" cy="89" r="67" fill="#f0b269" opacity=".86"/><circle cx="313" cy="126" r="59" fill="#f4e5c5" opacity=".84"/><path d="M62 218c4-52 31-77 68-77s64 25 68 77m-27 16c4-66 36-100 83-100s79 34 83 100m-28-15c4-48 29-74 65-74s59 26 63 74" fill="currentColor" opacity=".62"/></svg>;
}

export function EventPoster({ activity, onExplore }) {
  const [background, accent] = themes[activity.category] || themes.Hangout;
  return <article className={`event-poster poster-${activity.category.toLowerCase()}`} style={{ '--poster-bg': background, '--poster-accent': accent }}>
    <div className="poster-art"><PosterIllustration category={activity.category} />{activity.imageUrl && <img className="poster-image" src={activity.imageUrl} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />}<div className="poster-grain" /></div>
    <div className="poster-date"><span>{new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: activity.timeZone || undefined }).format(new Date(activity.startsAt))}</span><strong>{new Intl.DateTimeFormat('en-IN', { day: '2-digit', timeZone: activity.timeZone || undefined }).format(new Date(activity.startsAt))}</strong><small>{new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: activity.timeZone || undefined }).format(new Date(activity.startsAt))}</small></div>
    <div className="poster-info">
      <span className="poster-category">{activity.category}</span>
      <h3>{titleCase(activity.title)}</h3>
      <p className="poster-slogan">{eventSlogan(activity)}{activity.description ? ` ${activity.description.slice(0, 78)}${activity.description.length > 78 ? '…' : ''}` : ''}</p>
      <p className="poster-venue"><span aria-hidden="true">⌖</span>{activity.venue || activity.address || 'Venue to be confirmed'}</p>
      <button onClick={() => onExplore(activity)}>Explore Event <span aria-hidden="true">↗</span></button>
    </div>
  </article>;
}

export function PosterCarousel({ title, subtitle, activities, onExplore, id }) {
  const rail = useRef(null);
  if (!activities?.length) return null;
  const scroll = (direction) => rail.current?.scrollBy({ left: direction * Math.max(300, rail.current.clientWidth * 0.72), behavior: 'smooth' });
  return <section className="poster-section" aria-labelledby={`${id}-title`}>
    <div className="poster-section-heading"><div><p className="section-tag">NEARBY PICKS</p><h2 id={`${id}-title`}>{title}</h2><p>{subtitle}</p></div><div className="poster-carousel-controls"><button aria-label={`Scroll ${title} left`} onClick={() => scroll(-1)}>←</button><button aria-label={`Scroll ${title} right`} onClick={() => scroll(1)}>→</button></div></div>
    <div className="poster-carousel" ref={rail}>{activities.map((activity) => <EventPoster key={`${id}-${activity.id}`} activity={activity} onExplore={onExplore} />)}</div>
  </section>;
}
