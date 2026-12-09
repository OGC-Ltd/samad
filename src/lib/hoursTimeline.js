// What happened in a driver-hours breach, as a timeline for the Alerts panel
// (operator, 2026-12-09): where the driving or the work started, each stop on
// the way, and where it stands now, then one sentence on the breaks.
//
// The day rules: No break after 4.5 h driving, Over 8 h and Over 12 h work in
// a day, Over 9 h driving in a day, and Daily rest too short (the weekly ones
// would need a week of readings: later, a line a day). They are drawn from the unit's readings (lib/vehicleDay, the same ones
// Playback uses), counted the way the server counts the breach
// (server/hours.go), so the timeline does not argue with the alert:
//
//   driving   engine on at 1 km/h or more
//   working   engine on, or moving
//   a slice between two readings is in the state of the first, for at most
//   5 min: a tracker quiet for longer was parked (the server's hoursGapCap)
//   a break   a pause in the driving of 30 min or more
//   rest      not working; the daily rest needs 11 h of it in one piece
//             within the 24 h duty window that starts with work
//
// Stops shorter than 3 min (traffic, a gate) are not listed, as in Playback.

import { spanWords } from './breachCopy';
import { hopMetres } from './vehicleDay';

const MIN = 60_000;
const GAP_CAP = 5 * MIN;
const BREAK_MS = 30 * MIN;
const STOP_MIN_MS = 3 * MIN;
const BRIEF_MS = MIN;            // a halt this long or more counts as a brief halt
const DRIVE_LIMIT_MS = 4.5 * 60 * MIN;
const WORK_LIMIT_MS = 8 * 60 * MIN;
const DRIVE_DAY_MS = 9 * 60 * MIN;
const DAILY_REST_MS = 11 * 60 * MIN;
const LIVE_MS = 10 * MIN;        // a last reading this recent is "now"
export const READINGS_KEPT_DAYS = 31;

export const TIMELINE_RULES = new Set(['no_break', 'working_hours_day', 'overtime_day', 'driving_time_day', 'daily_rest']);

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

/** ", covering 312 km" between `from` and `to`, counted as Distance today is; '' under 1 km. */
function coveringWords(pings, from, to) {
  let m = 0;
  for (let i = 1; i < pings.length; i++) {
    if (pings[i - 1].t >= from && pings[i].t <= to) m += hopMetres(pings[i - 1], pings[i]);
  }
  const km = m / 1000;
  return km < 1 ? '' : `, covering ${km.toLocaleString('en-GB', { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
}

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
  const covering = coveringWords(pings, start, end ? end.from : lastT);
  const lead = `Within ${spanWords(driven)} of driving ${span}${covering}, the driver`;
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

/** "4, 12 and 9 min" stops ("1 h 5 min and 40 min" once one is an hour), or a count and total past five. */
function stopsWords(spans, what) {
  const words = (list) => {
    if (list.every((x) => x < 60 * MIN)) return minutesList(list);
    const w = list.map(spanWords);
    return w.length > 1 ? `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` : w[0];
  };
  if (spans.length <= 5) return `${spans.length === 1 ? `1 ${what}` : `${spans.length} ${what}s`} of ${words(spans)}`;
  return `${spans.length} ${what}s, ${spanWords(spans.reduce((a, b) => a + b, 0))} in all`;
}

/** "3 stops of 4, 12 and 9 min" as "3 of 4, 12 and 9 min", after a label that names them. */
const bareCount = (words) => words.replace(/^(\d+) stops?(,| of)/, '$1$2');

/** The moments a run of time on reached each mark: `[{ at: ms, title }]` in, `[{ t, title }]` out. */
function marksIn(runs, marks) {
  const out = [];
  let sum = 0;
  let next = 0;
  for (const r of runs) {
    if (!r.on) continue;
    while (next < marks.length && sum + (r.to - r.from) >= marks[next].at) {
      out.push({ t: r.from + (marks[next].at - sum), title: marks[next].title });
      next++;
    }
    sum += r.to - r.from;
  }
  return out;
}

// The day rules on work: 8 h, and 12 h with overtime.
const WORK_RULES = {
  working_hours_day: { limit: WORK_LIMIT_MS, marks: [{ at: WORK_LIMIT_MS, title: 'Reached 8 h of work' }], words: 'the 8 h limit' },
  overtime_day: {
    limit: 12 * 60 * MIN,
    marks: [{ at: WORK_LIMIT_MS, title: 'Reached 8 h of work, overtime started' }, { at: 12 * 60 * MIN, title: 'Reached 12 h of work' }],
    words: 'the 12 h limit (overtime included)',
  },
};

/**
 * An Over 8 h (or, with `rule` overtime_day, Over 12 h) work breach: the
 * fleet day `day`, from the first work to now or the end of the last.
 *
 * @returns {{ items: object[], summary: string, short: boolean } | null}
 */
export function workDayTimeline(pings, day, { now = Date.now(), rule = 'working_hours_day' } = {}) {
  const spec = WORK_RULES[rule] ?? WORK_RULES.working_hours_day;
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
      t: r.from, kind: 'idle', title: `Idled ${spanWords(r.to - r.from)} (engine on)`,
      when: `${clock(r.from)} – ${clock(r.to)}`, pos: placeAt(inDay, r.from),
    });
  }
  for (const m of marksIn(work, spec.marks)) events.push({ ...m, kind: 'mark', pos: placeAt(inDay, m.t) });
  events.sort((a, b) => a.t - b.t || (b.kind === 'mark') - (a.kind === 'mark'));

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
  const over = worked - spec.limit;
  const when = `${fleetDayOf(now) === day ? 'so far today' : `on ${dayWords(first.from)}`}${coveringWords(inDay, first.from, lastWork.to)}`;
  const head = over >= MIN
    ? `Worked ${spanWords(worked)} ${when}, ${spanWords(over)} over ${spec.words}.`
    : `Worked ${spanWords(worked)} ${when}.`;
  const restWords = rests.length === 0 ? 'No rest with the engine off.' : `Rest taken: ${stopsWords(rests, 'stop')} with the engine off.`;

  return {
    items: events.map(({ t, when, ...e }) => ({ ...e, when: when ?? clock(t) })),
    summary: `${head} ${restWords}`,
    short: worked < spec.limit,
  };
}

/**
 * An Over 9 h driving breach: the fleet day `day`, from the first driving to
 * now or the end of the last, each stop with the engine as it was.
 *
 * @returns {{ items: object[], summary: string, short: boolean } | null}
 */
export function drivingDayTimeline(pings, day, { now = Date.now() } = {}) {
  const inDay = pings.filter((p) => fleetDayOf(p.t) === day);
  const drive = runsOf(inDay, isDriving);
  const first = drive.find((r) => r.on);
  if (!first) return null;
  const lastDrive = [...drive].reverse().find((r) => r.on);

  const events = [{ t: first.from, kind: 'start', title: 'Started driving', pos: placeAt(inDay, first.from) }];
  const stops = [];
  for (const r of drive) {
    if (r.on || r.from < first.from || r.to > lastDrive.to) continue;
    const len = r.to - r.from;
    if (len < STOP_MIN_MS) continue;
    stops.push(len);
    // The engine as the readings in the stop had it; none (a quiet tracker) is parked.
    const inside = inDay.filter((p) => p.t >= r.from && p.t < r.to);
    const on = inside.filter((p) => p.engineOn === true).length > inside.length / 2;
    events.push({
      t: r.from, kind: 'stop', title: `Stopped ${spanWords(len)} (engine ${on ? 'on' : 'off'})`,
      when: `${clock(r.from)} – ${clock(r.to)}`, pos: placeAt(inDay, r.from),
    });
  }
  for (const m of marksIn(drive, [{ at: DRIVE_DAY_MS, title: 'Reached 9 h of driving' }])) {
    events.push({ ...m, kind: 'mark', pos: placeAt(inDay, m.t) });
  }
  events.sort((a, b) => a.t - b.t || (b.kind === 'mark') - (a.kind === 'mark'));

  const lastT = inDay[inDay.length - 1].t;
  const live = fleetDayOf(now) === day && now - lastT <= LIVE_MS;
  if (live && isDriving(inDay[inDay.length - 1])) {
    events.push({ t: lastT, kind: 'now', title: 'Still driving', pos: placeAt(inDay, lastT) });
  } else if (live) {
    events.push({ t: lastDrive.to, kind: 'now', title: `Stopped since ${clock(lastDrive.to)}`, when: `${spanWords(lastT - lastDrive.to)} so far`, pos: placeAt(inDay, lastDrive.to) });
  } else {
    events.push({ t: lastDrive.to, kind: 'end', title: 'Finished driving', pos: placeAt(inDay, lastDrive.to) });
  }

  const driven = onOf(drive);
  const over = driven - DRIVE_DAY_MS;
  const when = `${fleetDayOf(now) === day ? 'so far today' : `on ${dayWords(first.from)}`}${coveringWords(inDay, first.from, lastDrive.to)}`;
  const head = over >= MIN
    ? `Drove ${spanWords(driven)} ${when}, ${spanWords(over)} over the 9 h limit.`
    : `Drove ${spanWords(driven)} ${when}.`;
  const stopWords = stops.length === 0 ? 'No stops of 3 min or more.' : `Stops: ${bareCount(stopsWords(stops, 'stop'))}.`;

  return {
    items: events.map(({ t, when, ...e }) => ({ ...e, when: when ?? clock(t) })),
    summary: `${head} ${stopWords}`,
    short: driven < DRIVE_DAY_MS,
  };
}

/**
 * A Daily rest too short breach: the 24 h duty window from `start` (the
 * breach's id), every rest in it, the longest one marked.
 *
 * @returns {{ items: object[], summary: string, short: boolean } | null}
 */
export function dailyRestTimeline(pings, start, { now = Date.now() } = {}) {
  const end = start + 24 * 3600_000;
  const inWin = pings.filter((p) => p.t >= start - GAP_CAP && p.t <= end);
  if (inWin.length < 2) return null;
  const rests = runsOf(inWin, isWorking)
    .filter((r) => !r.on && r.to > start && r.from < end)
    .map((r) => ({ from: Math.max(r.from, start), to: Math.min(r.to, end) }));
  const longest = rests.reduce((b, r) => (!b || r.to - r.from > b.to - b.from ? r : b), null);
  // Dated throughout: the window runs over two days.
  const span = (r) => `${at(r.from, '')} – ${fleetDayOf(r.to) === fleetDayOf(r.from) ? clock(r.to) : at(r.to, '')}`;

  const items = [{ kind: 'start', title: 'Duty started', when: at(start, ''), pos: placeAt(inWin, start) }];
  const others = [];
  for (const r of rests) {
    const len = r.to - r.from;
    if (r === longest && len >= MIN) {
      items.push({ kind: 'mark', title: `Longest rest: ${spanWords(len)} (engine off)`, when: span(r), pos: placeAt(inWin, r.from) });
    } else if (len >= STOP_MIN_MS) {
      others.push(len);
      items.push({ kind: 'stop', title: `Rested ${spanWords(len)} (engine off)`, when: span(r), pos: placeAt(inWin, r.from) });
    }
  }
  if (now >= end) {
    items.push({ kind: 'end', title: '24 h of duty ended', when: at(end, ''), pos: placeAt(inWin, end) });
  } else {
    items.push({ kind: 'now', title: `Duty window ends at ${clock(end)}`, when: clock(now), pos: placeAt(inWin, now) });
  }

  const best = longest ? longest.to - longest.from : 0;
  const lead = `In the 24 h from ${at(start, '')}${coveringWords(inWin, start, end)}`;
  const head = best < MIN
    ? `${lead}, the driver did not rest at all, short of the 11 h needed.`
    : best < DAILY_REST_MS
      ? `${lead}, the longest rest was ${spanWords(best)}, ${spanWords(DAILY_REST_MS - best)} short of the 11 h needed.`
      : `${lead}, the longest rest was ${spanWords(best)}.`;
  const rest = others.length ? ` Other rests: ${bareCount(stopsWords(others, 'stop'))}.` : '';
  return { items, summary: head + rest, short: best >= DAILY_REST_MS };
}

/** A breach's window start from its id ("…:20261209T080700", UTC): No break and Daily rest. */
export function stretchStartOf(id) {
  const m = /:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(id ?? '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

const DAY_RULES = new Set(['working_hours_day', 'overtime_day', 'driving_time_day']);

/** The fleet days from `from` to `to`. */
function daysBetween(from, to) {
  const days = [];
  for (let t = from; fleetDayOf(t) <= fleetDayOf(to); t += 86_400_000) days.push(fleetDayOf(t));
  if (days[days.length - 1] !== fleetDayOf(to)) days.push(fleetDayOf(to));
  return days;
}

/** The fleet days a breach's timeline reads, or null when it cannot be drawn. */
export function daysFor(alert, now = Date.now()) {
  const rule = alert?.hours?.rule;
  if (rule === 'no_break' || rule === 'daily_rest') {
    const s = stretchStartOf(alert.id);
    if (s == null) return null;
    return daysBetween(s, Math.min(now, s + (rule === 'no_break' ? 36 : 24) * 3600_000));
  }
  if (DAY_RULES.has(rule)) {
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
  const rule = alert.hours?.rule;
  if (rule === 'no_break' || rule === 'daily_rest') {
    const s = stretchStartOf(alert.id);
    if (s == null) return null;
    return rule === 'no_break' ? noBreakTimeline(pings, s, { now }) : dailyRestTimeline(pings, s, { now });
  }
  const day = daysFor(alert, now)?.[0];
  if (rule === 'driving_time_day') return drivingDayTimeline(pings, day, { now });
  if (rule === 'working_hours_day' || rule === 'overtime_day') return workDayTimeline(pings, day, { now, rule });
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
