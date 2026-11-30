import { describe, it, expect } from "vitest";
import { cumulativeM, distanceAt, stopsOf, legsOf, legProgress, km } from "./playbackLegs";

// 0.01 degrees of latitude is ~1,112 m, whatever the longitude. Times are in
// minutes, so a 0.01 step in a minute is ~67 km/h.
const MIN = 60_000;
const p = (m, lat, extra = {}) => ({ t: m * MIN, lat, lng: 35, spd: 0, ...extra });
const STEP = 1112;

// Drives 2 steps (0-2 min), stands still (2-22), drives 3 steps (22-25).
// Every fix reports speed 0, like the units whose speed line is dead: legs
// must come from where the unit went, not from what it said its speed was.
const day = [
  p(0, 0), p(1, 0.01), p(2, 0.02),
  p(12, 0.02), p(22, 0.02),
  p(23, 0.03), p(24, 0.04), p(25, 0.05),
];

describe("cumulativeM / distanceAt", () => {
  it("measures along the track and interpolates between fixes", () => {
    const cum = cumulativeM(day);
    expect(cum[2]).toBeCloseTo(2 * STEP, -1);
    expect(distanceAt(day, cum, 0.5 * MIN)).toBeCloseTo(STEP / 2, -1);
    expect(distanceAt(day, cum, 999 * MIN)).toBe(cum[day.length - 1]);
    expect(distanceAt(day, cum, -5)).toBe(0);
  });

  it("counts nothing across a reporting silence", () => {
    const gappy = [p(0, 0), p(1, 0.01), p(20, 0.5, { gapBefore: true }), p(21, 0.51)];
    const cum = cumulativeM(gappy);
    expect(cum[3]).toBeCloseTo(2 * STEP, -1);
    expect(distanceAt(gappy, cum, 10 * MIN)).toBe(cum[1]);
  });
});

describe("stopsOf", () => {
  it("finds standing still by position, whatever the speed column says", () => {
    expect(stopsOf(day)).toEqual([{ from: 2 * MIN, to: 22 * MIN }]);
  });

  it("ignores a pause shorter than three minutes", () => {
    const brief = [p(0, 0), p(1, 0.01), p(3, 0.01), p(4, 0.02)];
    expect(stopsOf(brief)).toEqual([]);
  });

  it("counts a silence the unit came back from in the same place as a stop", () => {
    const parked = [p(0, 0), p(1, 0.01), p(60, 0.01, { gapBefore: true }), p(61, 0.02)];
    expect(stopsOf(parked)).toEqual([{ from: 1 * MIN, to: 60 * MIN }]);
  });
});

describe("legsOf", () => {
  it("splits the day at the stops, and the legs add up to the trip", () => {
    const legs = legsOf(day);
    expect(legs.map((l) => [l.from / MIN, l.to / MIN])).toEqual([[0, 2], [22, 25]]);
    expect(legs[0].distanceM).toBeCloseTo(2 * STEP, -1);
    expect(legs[1].distanceM).toBeCloseTo(3 * STEP, -1);
    const cum = cumulativeM(day);
    expect(legs[0].distanceM + legs[1].distanceM).toBeCloseTo(cum[day.length - 1], 6);
  });

  it("is one leg when the unit never stopped", () => {
    expect(legsOf([p(0, 0), p(1, 0.01), p(2, 0.02)])).toHaveLength(1);
  });

  it("does not number a yard shuffle between two stops as a leg", () => {
    const yard = [p(0, 0), p(10, 0), p(11, 0.001), p(21, 0.001), p(22, 0.02)];
    const legs = legsOf(yard);
    expect(legs).toHaveLength(1);
    expect(legs[0].from).toBe(21 * MIN);
  });
});

describe("legProgress", () => {
  const legs = legsOf(day);
  const cum = cumulativeM(day);

  it("reports the leg being driven and the trip so far", () => {
    const g = legProgress(day, cum, legs, 23.5 * MIN);
    expect(g.index).toBe(1);
    expect(g.count).toBe(2);
    expect(g.stopped).toBe(false);
    expect(g.legDoneM).toBeCloseTo(1.5 * STEP, -1);
    expect(g.doneM).toBeCloseTo(3.5 * STEP, -1);
    expect(g.tripM).toBeCloseTo(5 * STEP, -1);
  });

  it("keeps naming the finished leg while stopped", () => {
    const g = legProgress(day, cum, legs, 10 * MIN);
    expect(g).toMatchObject({ index: 0, stopped: true });
    expect(g.legDoneM).toBe(legs[0].distanceM);
  });

  it("has no leg before the first one starts", () => {
    const late = [p(0, 0), p(10, 0), p(11, 0.01)];
    const g = legProgress(late, cumulativeM(late), legsOf(late), 5 * MIN);
    expect(g.leg).toBeNull();
  });
});

it("prints kilometres to one decimal", () => {
  expect(km(12345)).toBe("12.3");
});

import { stopEvents, withStops, fenceAt, stopLength, engineDuring, STOP_EVENT_MIN_MS } from "./playbackLegs";

describe("stops on the replay's timeline", () => {
  // Drives (0-2 min), stands 4 min (2-6), drives (6-8), stands 72 min with the
  // engine off (8-80), drives (80-82), then stands with the engine on (82-122).
  const day = [
    p(0, 0.00, { eng: true }), p(1, 0.01, { eng: true }), p(2, 0.02, { eng: true }),
    p(4, 0.02, { eng: true }), p(6, 0.02, { eng: true }),
    p(7, 0.03, { eng: true }), p(8, 0.04, { eng: true }),
    ...[20, 40, 60, 80].map((m) => p(m, 0.04, { eng: false })),
    p(81, 0.05, { eng: true }), p(82, 0.06, { eng: true }),
    // idling: a running engine reports every couple of minutes
    ...Array.from({ length: 20 }, (_, i) => p(84 + 2 * i, 0.06, { eng: true })),
    p(122, 0.06, { eng: true }),
  ];

  it("lists stops of 5 minutes or more, with how long and the engine", () => {
    expect(STOP_EVENT_MIN_MS).toBe(5 * MIN);
    const ev = stopEvents(day);
    expect(ev).toHaveLength(2); // the 4-minute stop is left out
    expect(ev[0]).toMatchObject({ t: 8 * MIN, endT: 80 * MIN, kind: "stop", severity: "info",
      label: "Stopped", detail: "1 h 12 min · engine off" });
    expect(ev[1]).toMatchObject({ t: 82 * MIN, endT: 122 * MIN, detail: "40 min · engine on" });
  });

  it("says 'so far' only while the tracker is still reporting", () => {
    // Replaying today, last reading at 122 min, now 125 min: still reporting.
    expect(stopEvents(day, { until: 125 * MIN, now: 125 * MIN })[1].detail).toBe("40 min so far · engine on");
    expect(stopEvents(day, { until: 125 * MIN, now: 125 * MIN })[0].detail).toBe("1 h 12 min · engine off");
    // Now 3 h later and nothing since: offline. Not "so far" (operator, 2026-11-30).
    expect(stopEvents(day, { until: 300 * MIN, now: 300 * MIN })[1].detail).toBe("40 min · engine on · then no signal");
    // A past day whose readings run to its end: neither.
    expect(stopEvents(day, { until: 125 * MIN, now: 5000 * MIN })[1].detail).toBe("40 min · engine on");
  });

  it("judges the engine by time; a silence after 'off' is parked, after 'on' unknown", () => {
    // Engine on at 0, a 6 h silence, engine on again: the readings cover a
    // few minutes of a 6 h stop. Not "engine on" (operator: KDP445N 6 h 36 min).
    const quiet = [p(0, 0.00, { eng: true }), p(1, 0.00, { eng: true }), p(2, 0.00, { eng: true }),
      p(362, 0.00, { eng: true }), p(363, 0.00, { eng: true }), p(364, 0.01, { eng: true })];
    expect(stopEvents(quiet)[0].detail).toBe("6 h 03 min · engine unknown");
    expect(engineDuring(quiet, 0, 363 * MIN)).toBe("engine unknown");
    // Readings every 30 s for 25 min, ignition on: on (KDJ 847X, Port Reitz Yard).
    const idling = Array.from({ length: 51 }, (_, i) => p(i / 2, 0.00, { eng: true }));
    expect(engineDuring(idling, 0, 25 * MIN)).toBe("engine on");
    // Mostly off by time though more readings say on: off.
    const mixed = [p(0, 0, { eng: true }), p(1, 0, { eng: true }), p(2, 0, { eng: true }), p(3, 0, { eng: false }), p(7, 0, { eng: false }), p(11, 0, { eng: false })];
    expect(engineDuring(mixed, 0, 11 * MIN)).toBe("engine off");
    // Engine off, then the tracker sleeps for 2 h: parked, engine off.
    const asleep = [p(0, 0, { eng: false }), p(120, 0, { eng: false })];
    expect(engineDuring(asleep, 0, 120 * MIN)).toBe("engine off");
  });

  it("names the geofence drawn in Samad the stop is in, the smallest when they nest", () => {
    const sq = (name, d, areaHa) => ({ type: "Feature", properties: { name, areaHa, source: "samad" },
      geometry: { type: "Polygon", coordinates: [[[35 - d, 0.04 - d], [35 + d, 0.04 - d], [35 + d, 0.04 + d], [35 - d, 0.04 + d], [35 - d, 0.04 - d]]] } });
    const yard = { type: "Feature", properties: { name: "Mombasa Yard", radiusM: 50, source: "samad" },
      geometry: { type: "Point", coordinates: [35, 0.06] } };
    const ev = stopEvents(day, { fences: [sq("Depot", 0.005, 120), sq("Bay 2", 0.001, 4), yard] });
    expect(ev[0].label).toBe("Stopped · Bay 2");
    expect(ev[1].label).toBe("Stopped · Mombasa Yard");
    expect(fenceAt({ lat: 1, lng: 1 }, [yard])).toBe(null);
  });

  it("merges the stops with the server's alarms in time order", () => {
    const alarms = [{ t: 30 * MIN, kind: "alarm", label: "No Seatbelt" }, { t: 100 * MIN, kind: "alarm", label: "Phone Use" }];
    expect(withStops(alarms, day).map((e) => e.label)).toEqual(["Stopped", "No Seatbelt", "Stopped", "Phone Use"]);
    expect(withStops(alarms, [])).toBe(alarms);
    expect(withStops(undefined, [])).toEqual([]);
  });

  it("writes lengths in minutes and hours", () => {
    expect(stopLength(5 * MIN)).toBe("5 min");
    expect(stopLength(72 * MIN)).toBe("1 h 12 min");
    expect(stopLength(125 * MIN)).toBe("2 h 05 min");
  });
});
