import { describe, it, expect } from 'vitest';
import { dayKept, daysFor, foldItems, noBreakTimeline, runsOf, stretchStartOf, timelineFor, workDayTimeline } from './hoursTimeline';

const MIN = 60_000;
// 9 Dec 2026, 11:07 in Nairobi
const S = Date.parse('2026-12-09T08:07:00Z');

/**
 * Readings every 30 s from `from`, following a plan of [minutes, state]:
 * 'd' driving, 'i' idling (engine on, still), 'o' engine off and still,
 * 'q' tracker quiet (no readings).
 */
function readings(from, plan) {
  const out = [];
  let t = from;
  let lat = -4;
  for (const [mins, st] of plan) {
    const end = t + mins * MIN;
    if (st === 'q') { t = end; continue; }
    for (; t < end; t += 30_000) {
      if (st === 'd') lat += 0.001;
      out.push({ t, lat, lng: 39, speedKmh: st === 'd' ? 60 : 0, engineOn: st !== 'o' });
    }
  }
  out.push({ t, lat, lng: 39, speedKmh: 0, engineOn: false });
  return out;
}

describe('runsOf', () => {
  it('counts a silence as the state before it for 5 min only', () => {
    const p = [{ t: 0, speedKmh: 50, engineOn: true }, { t: 20 * MIN, speedKmh: 50, engineOn: true }];
    expect(runsOf(p, (x) => x.engineOn)).toEqual([{ from: 0, to: 5 * MIN, on: true }, { from: 5 * MIN, to: 20 * MIN, on: false }]);
  });
});

describe('No break after 4.5 h', () => {
  it('lists the start, the short stops and where it stands now', () => {
    const p = readings(S, [[90, 'd'], [12, 'o'], [80, 'd'], [9, 'i'], [119, 'd']]);
    const now = p[p.length - 1].t + MIN;
    const tl = noBreakTimeline(p, S, { now });
    expect(tl.items.map((i) => i.title)).toEqual(['Started driving', 'Stopped for 12 min', 'Stopped for 9 min', 'Driving since 14:18']);
    expect(tl.items[0].when).toBe('11:07');
    expect(tl.items[1].when).toBe('12:37 – 12:49');
    expect(tl.items[3].kind).toBe('now');
    expect(tl.items.every((i) => i.pos)).toBe(true);
    expect(tl.summary).toBe('Within 4 h 49 min of driving since 11:07, the driver never took a full 30 min break, only 2 short stops of 12 and 9 min (21 min in all).');
    expect(tl.short).toBe(false);
  });

  it('says so when the driver never stopped', () => {
    const p = readings(S, [[290, 'd']]);
    const tl = noBreakTimeline(p, S, { now: p[p.length - 1].t });
    expect(tl.summary).toBe('Within 4 h 50 min of driving since 11:07, the driver did not stop at all.');
  });

  it('ends at the break that came later', () => {
    const p = readings(S, [[200, 'd'], [5, 'o'], [100, 'd'], [45, 'o'], [30, 'd']]);
    const tl = noBreakTimeline(p, S, { now: p[p.length - 1].t + 60 * MIN });
    expect(tl.items.map((i) => i.title)).toEqual(['Started driving', 'Stopped for 5 min', 'Took a 45 min break']);
    expect(tl.summary).toBe('Within 5 h of driving from 11:07 to 16:12, the driver never took a full 30 min break, only 1 short stop of 5 min.');
  });

  it('counts brief halts but does not list them', () => {
    const p = readings(S, [[150, 'd'], [2, 'o'], [140, 'd']]);
    const tl = noBreakTimeline(p, S, { now: p[p.length - 1].t });
    expect(tl.items.map((i) => i.kind)).toEqual(['start', 'now']);
    expect(tl.summary).toContain('only brief halts of under 3 min');
  });

  it('a long silence is a break, as the server counts it', () => {
    const p = readings(S, [[280, 'd'], [40, 'q'], [20, 'd']]);
    const tl = noBreakTimeline(p, S, { now: p[p.length - 1].t });
    expect(tl.items[tl.items.length - 1].title).toBe('Took a 36 min break'); // 5 min of the silence still counted as driving
  });

  it('a stop still going is where it stands now', () => {
    const p = readings(S, [[280, 'd'], [10, 'o']]);
    const tl = noBreakTimeline(p, S, { now: p[p.length - 1].t + 30_000 });
    const last = tl.items[tl.items.length - 1];
    expect(last).toMatchObject({ kind: 'now', title: 'Stopped since 15:47' });
  });

  it('old readings end at the last one, not "now"', () => {
    const p = readings(S, [[280, 'd']]);
    const tl = noBreakTimeline(p, S, { now: p[p.length - 1].t + 5 * 3600_000 });
    expect(tl.items[tl.items.length - 1]).toMatchObject({ kind: 'end', title: 'Last reading' });
  });

  it('flags readings that show less than the live count', () => {
    const p = readings(S, [[200, 'd']]);
    expect(noBreakTimeline(p, S, { now: S }).short).toBe(true);
    expect(noBreakTimeline(readings(S, [[30, 'o']]), S)).toBeNull();
  });
});

describe('Over 8 h work in a day', () => {
  const DAY_START = Date.parse('2026-12-09T02:10:00Z'); // 05:10 in Nairobi

  it('lists the start, rests, idling and the 8 h mark', () => {
    const p = readings(DAY_START, [[245, 'd'], [40, 'o'], [95, 'd'], [25, 'i'], [300, 'd']]);
    const tl = workDayTimeline(p, '2026-12-09', { now: Date.parse('2026-12-10T06:00:00Z') }); // the next morning
    expect(tl.items.map((i) => i.title)).toEqual([
      'Started work (engine on)', 'Rested 40 min (engine off)', 'Idled 25 min (engine on, counts as work)', 'Reached 8 h of work', 'Finished work',
    ]);
    expect(tl.items[0].when).toBe('05:10');
    expect(tl.items[1].when).toBe('09:15 – 09:55');
    expect(tl.summary).toBe('Worked 11 h 5 min on 9 Dec, 3 h 5 min over the 8 h limit. Rest taken: 1 stop of 40 min with the engine off.');
  });

  it('is "still working" while it goes on, and says when there was no rest', () => {
    const p = readings(DAY_START, [[500, 'd']]);
    p.pop(); // still going: the last reading is driving
    const now = p[p.length - 1].t + MIN;
    const tl = workDayTimeline(p, '2026-12-09', { now });
    expect(tl.items[tl.items.length - 1]).toMatchObject({ kind: 'now', title: 'Still working' });
    expect(tl.summary).toBe('Worked 8 h 20 min so far today, 20 min over the 8 h limit. No rest with the engine off.');
  });
});

describe('which readings', () => {
  it('reads the stretch start off a No break id', () => {
    expect(stretchStartOf('hours:no_break:7:20261209T080700')).toBe(S);
    expect(stretchStartOf('hours:no_break:7:junk')).toBeNull();
  });

  it('reads the stretch days, or the work day', () => {
    const now = Date.parse('2026-12-09T13:00:00Z');
    expect(daysFor({ id: 'hours:no_break:7:20261208T190000', hours: { rule: 'no_break' } }, now)).toEqual(['2026-12-08', '2026-12-09']);
    expect(daysFor({ id: 'hours:working_hours_day:7:2026-12-09', hours: { rule: 'working_hours_day' } }, now)).toEqual(['2026-12-09']);
    expect(daysFor({ id: 'x', hours: { rule: 'daily_rest' } }, now)).toBeNull();
  });

  it('knows when the readings are gone', () => {
    const now = Date.parse('2026-12-09T13:00:00Z');
    expect(dayKept('2026-11-20', now)).toBe(true);
    expect(dayKept('2026-11-01', now)).toBe(false);
  });

  it('picks the rule', () => {
    const p = readings(S, [[290, 'd']]);
    expect(timelineFor({ id: 'hours:no_break:7:20261209T080700', hours: { rule: 'no_break' } }, p, { now: p[p.length - 1].t }).items[0].title).toBe('Started driving');
    expect(timelineFor({ id: 'h', hours: { rule: 'daily_rest' } }, p)).toBeNull();
  });
});

describe('foldItems', () => {
  const it3 = (kind, n) => Array.from({ length: n }, (_, i) => ({ kind, title: `${kind}${i}` }));
  it('keeps a short list whole', () => {
    const items = [...it3('start', 1), ...it3('stop', 5), ...it3('now', 1)];
    expect(foldItems(items, false)).toBe(items);
  });
  it('folds the middle of a long one, keeping the 8 h mark', () => {
    const items = [...it3('start', 1), ...it3('stop', 10), { kind: 'mark', title: 'Reached 8 h of work' }, ...it3('stop', 10), ...it3('now', 1)];
    const out = foldItems(items, false);
    expect(out.map((x) => x.fold ?? x.title)).toEqual(['start0', 'stop0', 9, 'Reached 8 h of work', 7, 'stop7', 'stop8', 'stop9', 'now0']);
    expect(foldItems(items, true)).toBe(items);
  });
});
