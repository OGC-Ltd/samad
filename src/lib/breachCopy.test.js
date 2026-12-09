import { describe, it, expect, vi } from 'vitest';

vi.mock('../services/api', () => ({ apiFetch: vi.fn() }));

import { breachText, gatherBreach, nameWords, overLimitMs, pingNear, spanWords } from './breachCopy';

const AT = '2026-12-09T12:22:00Z'; // 15:22 in Nairobi
const at = Date.parse(AT);
const MIN = 60_000;

const speeding = (over = {}) => ({
  kind: 'speeding', id: 's1', orgId: 'samad', vehicleId: '7', plate: 'KDJ847X', vehicleName: 'KDJ847X',
  at: AT, unitOnline: true,
  speeding: { peakKmh: 86.4, limitKmh: 70, driverName: 'PEUS CHIRCHIR', lat: -3.9, lng: 37.1 },
  ...over,
});
const hours = (over = {}) => ({
  kind: 'hours', id: 'h1', orgId: 'samad', vehicleId: '8', plate: 'KCN 530E', at: AT, unitOnline: false,
  hours: {
    title: 'Over 9 h driving in a day', driverName: 'LUKA WANJALA KHAEMBA',
    copyTitle: 'Over 9 h Driving in a Day', copyDid: 'has driven for 9 h 44 min today, beyond the 9 h daily driving limit',
  },
  ...over,
});

describe('breachText', () => {
  it('writes an overspeed as the agreed report, labels in bold, operator blank', () => {
    expect(breachText(speeding(), { place: 'Iringa Road, Ikokoto', overMs: 3 * MIN })).toBe([
      '*Report:* Policy Breach ⚠️ – Overspeeding',
      '*Date:* 09/12/2026 at 15:22hrs',
      '*Plate No:* KDJ 847X',
      "*Driver's Name:* Peus Chirchir",
      '*Location:* Iringa Road, Ikokoto',
      '*Status:* Online',
      '*Alert:* Peus Chirchir was observed driving at 86 km/h at 15:22 for 3 min, above the 70 km/h speed limit, breaching the road safety policies.',
      '*Operator:*',
    ].join('\n'));
  });

  it('writes a driver-hours breach in the server\'s words', () => {
    expect(breachText(hours(), { place: 'Port Reitz Road, Mombasa' })).toBe([
      '*Report:* Policy Breach ⚠️ – Over 9 h Driving in a Day',
      '*Date:* 09/12/2026 at 15:22hrs',
      '*Plate No:* KCN 530E',
      "*Driver's Name:* Luka Wanjala Khaemba",
      '*Location:* Port Reitz Road, Mombasa',
      '*Status:* Offline',
      '*Alert:* Luka Wanjala Khaemba has driven for 9 h 44 min today, beyond the 9 h daily driving limit, breaching the driver hours policies.',
      '*Operator:*',
    ].join('\n'));
  });

  it('leaves out how long when it is not known, and says what is missing', () => {
    const t = breachText(speeding({ unitOnline: null, speeding: { peakKmh: 80, limitKmh: 70, driverName: 'Unassigned' } }));
    expect(t).toContain("*Driver's Name:* Not assigned");
    expect(t).toContain('*Location:* Not available');
    expect(t).toContain('*Status:* Not known');
    expect(t).toContain('*Alert:* The driver of KDJ 847X was observed driving at 80 km/h at 15:22, above the 70 km/h');
  });
});

describe('the pieces', () => {
  it('names people as words, not capitals', () => {
    expect(nameWords('PEUS CHIRCHIR')).toBe('Peus Chirchir');
    expect(nameWords("o'NEIL MWANGI-OTIENO")).toBe("O'Neil Mwangi-Otieno");
  });

  it('writes spans in hours and minutes', () => {
    expect(spanWords(20_000)).toBe('under a minute');
    expect(spanWords(3 * MIN)).toBe('3 min');
    expect(spanWords(65 * MIN)).toBe('1 h 5 min');
    expect(spanWords(120 * MIN)).toBe('2 h');
  });

  it('measures the run of readings over the limit around the alert', () => {
    const p = (m, speedKmh) => ({ t: at + m * MIN, speedKmh });
    const pings = [p(-6, 90), p(-4, 50), p(-2, 75), p(-1, 80), p(0, 86), p(1, 78), p(2, 60), p(3, 90)];
    expect(overLimitMs(pings, at, 70)).toBe(3 * MIN);       // -2 to +1
    expect(overLimitMs([p(0, 86), p(1, 40)], at, 70)).toBeNull(); // one reading: not known
    expect(overLimitMs([p(5, 86), p(6, 90)], at, 70)).toBeNull(); // none near the alert
    // a silence of more than two minutes ends the run
    expect(overLimitMs([p(-5, 90), p(0, 86), p(1, 80)], at, 70)).toBe(MIN);
  });

  it('finds where the unit was at the time, within 15 minutes', () => {
    const p = (m) => ({ t: at + m * MIN, lat: m, lng: 36 });
    expect(pingNear([p(-20), p(-3), p(4)], at).lat).toBe(-3);
    expect(pingNear([p(-20), p(30)], at)).toBeNull();
  });
});

describe('gatherBreach', () => {
  it('geocodes an overspeed where it happened and measures it from the day', async () => {
    const load = vi.fn(async () => ({ pings: [{ t: at - MIN, speedKmh: 80 }, { t: at, speedKmh: 86 }] }));
    const geocode = vi.fn(async () => 'Iringa Road, Ikokoto');
    expect(await gatherBreach(speeding(), { load, geocode })).toEqual({ place: 'Iringa Road, Ikokoto', overMs: MIN });
    expect(load).toHaveBeenCalledWith('samad', '7', '2026-12-09');
    expect(geocode).toHaveBeenCalledWith(-3.9, 37.1);
  });

  it('places a driver-hours breach from the reading nearest it', async () => {
    const load = async () => ({ pings: [{ t: at - 2 * MIN, lat: -4.05, lng: 39.6 }] });
    const geocode = vi.fn(async () => 'Port Reitz Road, Mombasa');
    expect(await gatherBreach(hours(), { load, geocode })).toEqual({ place: 'Port Reitz Road, Mombasa', overMs: null });
    expect(geocode).toHaveBeenCalledWith(-4.05, 39.6);
  });

  it('never fails: a day it cannot read leaves the place unknown', async () => {
    const load = async () => { throw new Error('400'); };
    const geocode = vi.fn();
    expect(await gatherBreach(hours(), { load, geocode })).toEqual({ place: null, overMs: null });
    expect(geocode).not.toHaveBeenCalled();
  });
});
