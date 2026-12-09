// The Alerts page's copy button: an overspeed or a driver-hours breach as a
// policy-breach report to paste into WhatsApp (operator, 2026-12-09). The
// labels are wrapped in *…*, which WhatsApp shows in bold; the operator's
// number is left for the person sharing it to fill in.
//
//   *Report:* Policy Breach ⚠️ – Overspeeding
//   *Date:* 09/12/2026 at 15:22hrs
//   *Plate No:* KDJ 847X
//   *Driver's Name:* Peus Chirchir
//   *Location:* Iringa Road, Ikokoto
//   *Status:* Online
//   *Alert:* Peus Chirchir was observed driving at 86 km/h at 15:22 for 3 min,
//            above the 70 km/h speed limit, breaching the road safety policies.
//   *Operator:*
//
// Where it was and how long it was over the limit come from the unit's
// readings that day (lib/vehicleDay) and the server's place names; a
// driver-hours breach's words come from the server (server/hours_copy.go).

import { apiFetch } from '../services/api';
import { loadDay } from './vehicleDay';
import { plateIn } from './plate';

const EAT_MS = 3 * 3600_000;
const MIN = 60_000;

/** Nairobi time parts of an instant. */
function eat(ms) {
  const d = new Date(ms + EAT_MS);
  const p = (n) => String(n).padStart(2, '0');
  return {
    date: `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`,
    clock: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
    day: d.toISOString().slice(0, 10),
  };
}

/** "PEUS CHIRCHIR" → "Peus Chirchir". */
export function nameWords(name) {
  return String(name ?? '').trim().toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
}

/** "3 min", "1 h 5 min", "under a minute". */
export function spanWords(ms) {
  const m = Math.round(ms / MIN);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/**
 * How long the unit stayed over the limit around `at`: the run of readings
 * over it that holds the one nearest `at`, a gap of more than two minutes
 * ending it. Null with fewer than two readings over the limit there.
 */
export function overLimitMs(pings, at, limitKmh) {
  if (!pings?.length || !Number.isFinite(at)) return null;
  const over = (p) => (p.speedKmh ?? 0) > limitKmh;
  let best = -1;
  for (let i = 0; i < pings.length; i++) {
    if (over(pings[i]) && Math.abs(pings[i].t - at) <= 2 * MIN
      && (best < 0 || Math.abs(pings[i].t - at) < Math.abs(pings[best].t - at))) best = i;
  }
  if (best < 0) return null;
  let a = best;
  let b = best;
  while (a > 0 && over(pings[a - 1]) && pings[a].t - pings[a - 1].t <= 2 * MIN) a--;
  while (b < pings.length - 1 && over(pings[b + 1]) && pings[b + 1].t - pings[b].t <= 2 * MIN) b++;
  return b > a ? pings[b].t - pings[a].t : null;
}

/** The reading with a position nearest `at`, within 15 minutes. */
export function pingNear(pings, at) {
  let best = null;
  for (const p of pings ?? []) {
    if (p.lat == null || p.lng == null || Math.abs(p.t - at) > 15 * MIN) continue;
    if (!best || Math.abs(p.t - at) < Math.abs(best.t - at)) best = p;
  }
  return best;
}

async function placeAt(lat, lng) {
  try {
    const res = await apiFetch(`/api/v1/reverse-geocode?lat=${lat}&lng=${lng}`);
    return res?.data?.place ?? null;
  } catch {
    return null;
  }
}

/**
 * What the report needs beyond the alert itself: the place, and for an
 * overspeed how long it lasted. Never rejects; a part it cannot find is null.
 */
export async function gatherBreach(alert, { load = loadDay, geocode = placeAt } = {}) {
  const at = Date.parse(alert.at);
  let pings = null;
  try {
    pings = (await load(alert.orgId, alert.vehicleId, eat(at).day))?.pings ?? null;
  } catch {
    pings = null; // older than the readings kept, or the tracker's history not readable
  }
  let pos = null;
  if (alert.kind === 'speeding' && alert.speeding?.lat != null && alert.speeding?.lng != null) {
    pos = { lat: alert.speeding.lat, lng: alert.speeding.lng };
  } else {
    pos = pingNear(pings, at);
  }
  const place = pos ? await geocode(pos.lat, pos.lng) : null;
  const overMs = alert.kind === 'speeding' ? overLimitMs(pings, at, alert.speeding?.limitKmh ?? 70) : null;
  return { place, overMs };
}

/** The report's text. `extra` is gatherBreach's answer. */
export function breachText(alert, { place = null, overMs = null } = {}) {
  const at = Date.parse(alert.at);
  const t = eat(at);
  const raw = alert.kind === 'hours' ? alert.hours?.driverName : alert.speeding?.driverName;
  const driver = raw && !/^unassigned$/i.test(raw.trim()) ? nameWords(raw) : '';
  const plate = plateIn(alert.plate, alert.vehicleName) ?? alert.plate;
  const who = driver || `The driver of ${plate}`;

  let title;
  let said;
  if (alert.kind === 'hours') {
    title = alert.hours?.copyTitle || alert.hours?.title || 'Driver Hours';
    said = alert.hours?.copyDid
      ? `${who} ${alert.hours.copyDid}, breaching the driver hours policies.`
      : `${who} breached the driver hours policies (${alert.hours?.title ?? 'driver hours'}).`;
  } else {
    const s = alert.speeding ?? {};
    const lasted = overMs != null ? ` for ${spanWords(overMs)}` : '';
    title = 'Overspeeding';
    said = `${who} was observed driving at ${Math.round(s.peakKmh ?? 0)} km/h at ${t.clock}${lasted}, `
      + `above the ${Math.round(s.limitKmh ?? 70)} km/h speed limit, breaching the road safety policies.`;
  }
  const status = alert.unitOnline === true ? 'Online' : alert.unitOnline === false ? 'Offline' : 'Not known';

  return [
    `*Report:* Policy Breach ⚠️ – ${title}`,
    `*Date:* ${t.date} at ${t.clock}hrs`,
    `*Plate No:* ${plate}`,
    `*Driver's Name:* ${driver || 'Not assigned'}`,
    `*Location:* ${place || 'Not available'}`,
    `*Status:* ${status}`,
    `*Alert:* ${said}`,
    '*Operator:*',
  ].join('\n');
}
