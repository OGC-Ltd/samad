// The Timeline section of a driver-hours alert's panel (lib/hoursTimeline):
// where the driving or work started, each stop, and where it stands now,
// drawn as a ladder (a dot per event, joined by a line, NOW on the live one),
// then one sentence on the breaks.

import { useEffect, useState } from 'react';
import { loadDay } from '../../lib/vehicleDay';
import { dayKept, daysFor, foldItems, timelineFor } from '../../lib/hoursTimeline';
import { usePlaceName } from '../../hooks/usePlaceName';
import './HoursTimeline.scss';

function Place({ pos }) {
  const place = usePlaceName(pos?.lat ?? null, pos?.lng ?? null);
  if (!pos) return null;
  return <> · {place ?? `${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}`}</>;
}

export default function HoursTimeline({ alert }) {
  const [state, setState] = useState({ key: null, tl: null, error: null });
  const [open, setOpen] = useState(false);
  const key = `${alert.orgId}|${alert.id}`;
  const days = daysFor(alert);
  const gone = days && !days.every((d) => dayKept(d));

  useEffect(() => {
    if (!days || gone) return undefined;
    let alive = true;
    Promise.all(days.map((d) => loadDay(alert.orgId, alert.vehicleId, d)))
      .then((res) => {
        if (!alive) return;
        const pings = res.flatMap((r) => r?.pings ?? []).sort((a, b) => a.t - b.t);
        setState({ key, tl: timelineFor(alert, pings), error: null });
      })
      .catch((err) => { if (alive) setState({ key, tl: null, error: err }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!days) return null;
  if (gone) return <p className="dsb__note">Timeline not available: the unit's readings are kept for 31 days.</p>;
  if (state.key !== key) return <p className="dsb__note">Reading the unit's day…</p>;
  if (state.error) return <p className="dsb__note">The unit's readings for that day could not be read.</p>;
  if (!state.tl) return <p className="dsb__note">No driving in the unit's readings for this breach.</p>;

  const { items, summary, short } = state.tl;
  return (
    <div className="htl">
      <ol className="htl__list">
        {foldItems(items, open).map((it, i) => (it.fold ? (
          <li key={i} className="htl__item htl__item--fold">
            <span className="htl__dot" aria-hidden="true" />
            <button type="button" className="htl__more" onClick={() => setOpen(true)}>
              Show {it.fold} more {it.fold === 1 ? 'stop' : 'stops'}
            </button>
          </li>
        ) : (
          <li key={i} className={`htl__item htl__item--${it.kind}`}>
            <span className="htl__dot" aria-hidden="true" />
            <span className="htl__title">
              {it.title}
              {it.kind === 'now' && <span className="htl__now">Now</span>}
            </span>
            <span className="htl__when">{it.when}<Place pos={it.pos} /></span>
          </li>
        )))}
      </ol>
      <p className="htl__summary">{summary}</p>
      {short && (
        <p className="htl__note">
          The stored readings do not fully match the live count: the tracker was probably out of signal for part of
          this time and sent its readings later.
        </p>
      )}
    </div>
  );
}
