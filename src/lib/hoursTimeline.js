// What happened in a driver-hours breach, as a timeline for the Alerts panel
// (operator, 2026-12-09): where the driving or the work started, each stop on
// the way, and where it stands now, then one sentence on the breaks.
//
// Two rules for now: No break after 4.5 h driving, and Over 8 h work in a day.
// They are drawn from the unit's readings (lib/vehicleDay, the same ones
// Playback uses), counted the way the server counts the breach
// (server/hours.go), so the timeline does not argue with the alert:
//
//   driving   engine on at 1 km/h or more
//   working   engine on, or moving
//   a slice between two readings is in the state of the first, for at most
//   5 min: a tracker quiet for longer was parked (the server's hoursGapCap)
//   a break   a pause in the driving of 30 min or more
//
// Stops shorter than 3 min (traffic, a gate) are not listed, as in Playback.

import { spanWords } from './breachCopy';

const MIN = 60_000;
const GAP_CAP = 5 * MIN;
const BREAK_MS = 30 * MIN;
const STOP_MIN_MS = 3 * MIN;
const BRIEF_MS = MIN;            // a halt this long or more counts as a brief halt
const DRIVE_LIMIT_MS = 4.5 * 60 * MIN;
const WORK_LIMIT_MS = 8 * 60 * MIN;
const LIVE_MS = 10 * MIN;        // a last reading this recent is "now"
export const READINGS_KEPT_DAYS = 31;

export const TIMELINE_RULES = new Set(['no_break', 'working_hours_day']);

const EAT_MS = 3 * 3600_000;
/** The fleet day (Nairobi) of an instant, "2026-12-09". */
export const fleetDayOf = (ms) => new Date(ms + EAT_MS).toISOString().slice(0, 10);
const clock = (ms) => new Date(ms + EAT_MS).toISOString().slice(11, 16);
const dayWords = (ms) => {
  const d = new Date(ms + EAT_MS);
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
};

/** "11:07", or "8 Dec 23:10" when it is not the breach's own day. */
function at(ms, day) {
  return fleetDayOf(ms) === day ? clock(ms) : `${dayWords(ms)} ${clock(ms)}`;
}

/** A list of minutes, "12 and 9 min", "4, 12 and 9 min". */
function minutesList(spans) {
  const m = spans.map((s) => String(Math.round(s / MIN)));
  const list = m.length > 1 ? `${m.slice(0, -1).join(', ')} and ${m[m.length - 1]}` : m[0];
  return `${list} min`;
}

const isDriving = (p) => p.engineOn === true && (p.speedKmh ?? 0) >= 1;
const isWorking = (p) => p.engineOn === true || (p.speedKmh ?? 0) >= 1;
const isIdling = (p) => p.engineOn === true && (p.speedKmh ?? 0) < 1;

/**
 * The readings cut into runs of one state, `{ from, to, on }`, the way the
 * server counts them: each slice in the state of the reading it starts at, for
 * at most five minutes, the rest of a longer silence off.
 */
export function runsOf(pings, test) {
  const out = [];
  const push = (from, to, on) => {
    if (to <= from) return;
    const last = out[out.length - 1];
    if (last && last.on === on && last.to === from) last.to = to;
    else out.push({ from, to, on });
  };
  for (let i = 0; i + 1 < pings.length; i++) {
    const a = pings[i], b = pings[i + 1];
    const on = test(a);
    const counted = Math.min(b.t - a.t, GAP_CAP);
    push(a.t, a.t + counted, on);
    push(a.t + counted, b.t, false);
  }
  return out;
}

/** Where the unit was at `t`: the reading with a position nearest it. */
function placeAt(pings, t) {
  let best = null;
  for (const p of pings) {
    if (p.lat == null || p.lng == null) continue;
    if (!best || Math.abs(p.t - t) < Math.abs(best.t - t)) best = p;
  }
  return best ? { lat: best.lat, lng: best.lng } : null;
}

const onOf = (runs) => runs.reduce((n, r) => n + (r.on ? r.to - r.from : 0), 0);

/**
 * A No break breach: from `start` (the stretch's first driving, from the
 * breach's id) to the break that ended it, or to the last reading.
 *
 * @returns {{ items: object[], summary: string, short: boolean } | null}
 */
export function noBreakTimeline(pings, start, { now = Date.now() } = {}) {
  const day = fleetDayOf(start);
  const runs = runsOf(pings, isDriving).filter((r) => r.to > start)
    .map((r) => ({ ...r, from: Math.max(r.from, start) }));
  if (!runs.some((r) => r.on)) return null;

  const items = [{ kind: 'start', title: 'Started driving', when: at(start, day), pos: placeAt(pings, start) }];
  const stops = [];
  let brief = 0;
  let end = null;       // the break, when the stretch had one
  let lastDrive = null;
  let drivingSince = start; // the end of the last stop listed
  const seen = [];
  for (const r of runs) {
    if (r.on) { lastDrive = r; seen.push(r); continue; }
    if (!lastDrive) continue;                       // before the first driving
    const len = r.to - r.from;
    if (len >= BREAK_MS) { end = r; break; }
    seen.push(r);
    if (len >= STOP_MIN_MS) {
      stops.push(len);
      drivingSince = r.to;
      items.push({
        kind: 'stop', title: `Stopped for ${spanWords(len)}`,
        when: `${at(r.from, day)} – ${clock(r.to)}`, pos: placeAt(pings, r.from),
      });
    } else if (len >= BRIEF_MS) {
      brief++;
    }
  }
  // A pause still going at the last reading is not over: it is where it stands.
  const tail = seen[seen.length - 1];
  const lastT = pings[pings.length - 1].t;
  const live = !end && now - lastT <= LIVE_MS;
  if (!end && tail && !tail.on && tail.to - tail.from >= STOP_MIN_MS) {
    items.pop();
    stops.pop();
    items.push({
      kind: live ? 'now' : 'end', title: live ? `Stopped since ${clock(tail.from)}` : 'Last reading',
      when: live ? `${spanWords(tail.to - tail.from)} so far` : at(lastT, day), pos: placeAt(pings, tail.from),
    });
  } else if (end) {
    items.push({
      kind: 'break', title: `Took a ${spanWords(end.to - end.from)} break`,
      when: `${at(end.from, day)} – ${clock(end.to)}`, pos: placeAt(pings, end.from),
    });
  } else {
    items.push({
      kind: live ? 'now' : 'end',
      title: live ? `Driving since ${clock(drivingSince)}` : 'Last reading',
      when: live ? clock(lastT) : at(lastT, day), pos: placeAt(pings, lastT),
    });
  }

  const driven = onOf(seen);
  const span = end ? `from ${clock(start)} to ${clock(end.from)}` : `since ${clock(start)}`;
  const lead = `Within ${spanWords(driven)} of driving ${span}, the driver`;
  let summary;
  if (stops.length === 0) {
    summary = brief > 0
      ? `${lead} never took a full 30 min break, only brief halts of under 3 min.`
      : `${lead} did not stop at all.`;
  } else {
    const all = stops.reduce((a, b) => a + b, 0);
    const n = stops.length;
    summary = n <= 5
      ? `${lead} never took a full 30 min break, only ${n === 1 ? '1 short stop' : `${n} short stops`} of ${minutesList(stops)}${n > 1 ? ` (${spanWords(all)} in all)` : ''}.`
      : `${lead} never took a full 30 min break, only ${n} short stops, ${spanWords(all)} in all, the longest ${spanWords(Math.max(...stops))}.`;
  }
  return { items, summary, short: driven < DRIVE_LIMIT_MS };
}

/**
 * An Over 8 h work breach: the fleet day `day`, from the first work to now or
 * the end of the last.
 *
 * @returns {{ items: object[], summary: string, short: boolean } | null}
 */
export function workDayTimeline(pings, day, { now = Date.now() } = {}) {
  const inDay = pings.filter((p) => fleetDayOf(p.t) === day);
  const work = runsOf(inDay, isWorking);
  const first = work.find((r) => r.on);
  if (!first) return null;
  const lastWork = [...work].reverse().find((r) => r.on);

  const events = [{ t: first.from, kind: 'start', title: 'Started work (engine on)', pos: placeAt(inDay, first.from) }];
  const rests = [];
  for (const r of work) {
    if (r.on || r.from < first.from || r.to > lastWork.to) continue;
    const len = r.to - r.from;
    if (len < STOP_MIN_MS) continue;
    rests.push(len);
    events.push({
      t: r.from, kind: 'stop', title: `Rested ${spanWords(len)} (engine off)`,
      when: `${clock(r.from)} – ${clock(r.to)}`, pos: placeAt(inDay, r.from),
    });
  }
  for (const r of runsOf(inDay, isIdling)) {
    if (!r.on || r.to - r.from < STOP_MIN_MS) continue;
    events.push({
      t: r.from, kind: 'idle', title: `Idled ${spanWords(r.to - r.from)} (engine on, counts as work)`,
      when: `${clock(r.from)} – ${clock(r.to)}`, pos: placeAt(inDay, r.from),
    });
  }
  // When the day's work reached 8 h.
  let sum = 0;
  for (const r of work) {
    if (!r.on) continue;
    if (sum + (r.to - r.from) >= WORK_LIMIT_MS) {
      const t = r.from + (WORK_LIMIT_MS - sum);
      events.push({ t, kind: 'mark', title: 'Reached 8 h of work', pos: placeAt(inDay, t) });
      break;
    }
    sum += r.to - r.from;
  }
  events.sort((a, b) => a.t - b.t);

  const lastT = inDay[inDay.length - 1].t;
  const live = fleetDayOf(now) === day && now - lastT <= LIVE_MS;
  const working = live && lastWork.to >= lastT - GAP_CAP && isWorking(inDay[inDay.length - 1]);
  if (working) {
    events.push({ t: lastT, kind: 'now', title: 'Still working', pos: placeAt(inDay, lastT) });
  } else if (live) {
    events.push({ t: lastWork.to, kind: 'now', title: `Resting since ${clock(lastWork.to)}`, when: `${spanWords(lastT - lastWork.to)} so far`, pos: placeAt(inDay, lastWork.to) });
  } else {
    events.push({ t: lastWork.to, kind: 'end', title: 'Finished work', pos: placeAt(inDay, lastWork.to) });
  }

  const worked = onOf(work);
  const over = worked - WORK_LIMIT_MS;
  const when = fleetDayOf(now) === day ? 'so far today' : `on ${dayWords(first.from)}`;
  const head = over >= MIN
    ? `Worked ${spanWords(worked)} ${when}, ${spanWords(over)} over the 8 h limit.`
    : `Worked ${spanWords(worked)} ${when}.`;
  const restWords = rests.length === 0
    ? 'No rest with the engine off.'
    : rests.length <= 5
      ? `Rest taken: ${rests.length === 1 ? '1 stop' : `${rests.length} stops`} of ${minutesList(rests)} with the engine off.`
      : `Rest taken: ${rests.length} stops with the engine off, ${spanWords(rests.reduce((a, b) => a + b, 0))} in all.`;

  return {
    items: events.map(({ t, when, ...e }) => ({ ...e, when: when ?? clock(t) })),
    summary: `${head} ${restWords}`,
    short: worked < WORK_LIMIT_MS,
  };
}

/** A No break breach's stretch start, from its id "hours:no_break:<vehicle>:20261209T080700" (UTC). */
export function stretchStartOf(id) {
  const m = /:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(id ?? '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/** The fleet days a breach's timeline reads, or null when it cannot be drawn. */
export function daysFor(alert, now = Date.now()) {
  const rule = alert?.hours?.rule;
  if (rule === 'no_break') {
    const s = stretchStartOf(alert.id);
    if (s == null) return null;
    const end = Math.min(now, s + 36 * 3600_000);
    const days = [];
    for (let t = s; fleetDayOf(t) <= fleetDayOf(end); t += 86_400_000) days.push(fleetDayOf(t));
    return days;
  }
  if (rule === 'working_hours_day') {
    const d = (alert.id ?? '').split(':')[3];
    return /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? [d] : null;
  }
  return null;
}

/** Whether a fleet day is still within the readings kept. */
export function dayKept(day, now = Date.now()) {
  return Date.parse(`${fleetDayOf(now)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`) <= READINGS_KEPT_DAYS * 86_400_000;
}

/** The timeline for a breach from its days' readings, or null. */
export function timelineFor(alert, pings, { now = Date.now() } = {}) {
  if (!pings?.length) return null;
  if (alert.hours?.rule === 'no_break') {
    const s = stretchStartOf(alert.id);
    return s == null ? null : noBreakTimeline(pings, s, { now });
  }
  if (alert.hours?.rule === 'working_hours_day') return workDayTimeline(pings, daysFor(alert, now)?.[0], { now });
  return null;
}

// A long day of stops folds its middle away: the start, the 8 h mark and the
// last few events stay, with the rest one click away.
const FOLD_OVER = 9;
const KEEP_HEAD = 2;
const KEEP_TAIL = 4;

/** The items to draw, with a `{ fold: n }` marker where some are folded. */
export function foldItems(items, open) {
  if (open || items.length <= FOLD_OVER) return items;
  const out = [];
  let folded = 0;
  items.forEach((it, i) => {
    const keep = i < KEEP_HEAD || i >= items.length - KEEP_TAIL || it.kind === 'mark';
    if (keep) {
      if (folded) out.push({ fold: folded });
      folded = 0;
      out.push(it);
    } else {
      folded++;
    }
  });
  return out;
}
