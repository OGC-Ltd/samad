import { describe, it, expect } from 'vitest'
import { monthlyReportHtml, monthOptions, reportNumber, direction, esc, unitChunks } from './monthlyReportDoc'

const DAY = 86_400_000
const nov1 = Date.parse('2026-11-01T00:00:00+03:00')
const kinds = [
  { key: 'overspeed', label: 'Overspeeding', total: 30, units: 4, weeks: [0, 10, 12, 8] },
  { key: 'harsh_acceleration', label: 'Harsh acceleration', total: 2, units: 1, weeks: [0, 1, 1, 0] },
  { key: 'harsh_braking', label: 'Harsh braking', total: 0, units: 0, weeks: [0, 0, 0, 0] },
  { key: 'no_seatbelt', label: 'No seatbelt', total: 8, units: 2, weeks: [0, 2, 2, 4] },
  { key: 'phone', label: 'On phone', total: 0, units: 0, weeks: [0, 0, 0, 0] },
]

/** November 2026 as the server sends it: counted from the 8th. */
function sample(over = {}) {
  return {
    period: { key: '2026-11', label: 'November 2026', from: nov1, to: nov1 + 30 * DAY, days: 30, complete: true, countedFrom: nov1 + 7 * DAY },
    weeks: [
      { label: '1–7', firstDay: 1, lastDay: 7, counted: false },
      { label: '8–14', firstDay: 8, lastDay: 14, counted: true },
      { label: '15–21', firstDay: 15, lastDay: 21, counted: true },
      { label: '22–30', firstDay: 22, lastDay: 30, counted: true },
    ],
    groups: ['Trailer', 'Truck'],
    use: {
      units: 12, reporting: 10, worked: 8, km: 45210, kmPerWorkingDay: 230, noData: 2,
      dayBands: { fifteenPlus: 5, twentyOnePlus: 3, twentyFivePlus: 0 },
      byGroup: [{ label: 'Trailer', units: 2, seen: 0, worked: 0, km: 0 }, { label: 'Truck', units: 10, seen: 10, worked: 8, km: 45210 }],
      idle: [{ plate: 'ZD <b>1</b>', group: 'Trailer', lastMoved: '', silent: true }, { plate: 'KDA 9', group: 'Truck', lastMoved: '2026-11-12', silent: false }],
      idleCount: 4,
      weeks: [{ km: 0, moved: 0 }, { km: 15000, moved: 8 }, { km: 16000, moved: 8 }, { km: 14210, moved: 7 }],
    },
    safety: {
      kinds, total: 40, units: 5, per1000: 40 / 45.21,
      byGroup: [{ label: 'Truck', km: 45210, units: 5, counts: { overspeed: 30, no_seatbelt: 8, harsh_acceleration: 2 }, total: 40 }],
      byUnit: [{ plate: 'KDA 1', driver: 'Jane Doe', group: 'Truck', km: 9000, counts: { overspeed: 20 }, total: 20 },
        { plate: 'KDA 2', driver: '', group: 'Truck', km: 100, counts: {}, total: 0 }],
      drivers: [{ driver: 'Jane Doe', trucks: ['KDA 1'], km: 9000, counts: { overspeed: 20 }, total: 20 }],
    },
    hours: {
      total: 6, drivers: 2,
      byRule: [{ key: 'working_hours_day', label: 'Over 8 h work in a day', count: 4 }, { key: 'daily_rest', label: 'Daily rest too short', count: 1 }, { key: 'weekly_rest', label: 'No 24 h weekly rest', count: 1 }],
      top: [{ driver: 'Jane Doe', trucks: ['KDA 1'], count: 4 }, { driver: '', trucks: ['KDA 2'], count: 2 }],
      weeks: [0, 2, 3, 1],
      driversDriving: 20, driversCompliant: 15, driverDays: 300, daysCompliant: 294,
    },
    reviews: { incidents: 40, escalated: 3, dismissed: 5, unreviewed: 32 },
    health: { at: Date.parse('2026-12-07T09:30:00+03:00'), units: 12, online: 9, offline: 3, offlineList: [{ plate: 'ZD 1', group: 'Trailer', last: 0 }], cameraCovered: 4, cameraUnits: 2, untracked: 1 },
    ...over,
  }
}
const logos = { own: 'https://x/samad.png', ogc: 'https://x/ogc.png' }

describe('the monthly report pages', () => {
  const doc = monthlyReportHtml(sample(), { logos, now: Date.parse('2026-12-07T09:30:00+03:00') })

  it('has Rai Track\'s pages, on Samad\'s letterhead, without fuel or weighbridge', () => {
    expect(doc.pages).toBe(7)
    expect((doc.html.match(/class="page"/g) ?? []).length).toBe(7)
    for (const s of ['Executive summary', 'Safety performance', 'Policy breaches', 'Driver hours', 'Fleet utilization', 'System health', 'The month in detail']) {
      expect(doc.html).toContain(`<span class="sec">${s}</span>`)
    }
    expect(doc.html).not.toMatch(/weighbridge|fuel theft|litres/i)
    expect(doc.html).toContain('alt="Samad Resources"')
    expect(doc.html).toContain('Page 7 of 7')
    // no "trackers online now" card on the summary: it read as the month's (operator, 2026-12-08)
    expect(doc.html).not.toContain('Trackers reporting')
    expect(doc.html).not.toContain('Tracking system and hardware')
    expect(doc.filename).toBe('Monthly-Report-SAMAD-2026-11.pdf')
    expect(doc.reportNo).toBe('MR-SAMAD-20261207-0930')
  })

  it('gives the days a month counted in part covers, without telling the client why', () => {
    expect(doc.html).toContain('<strong>8 – 30 November 2026</strong>Reporting period')
    // nothing about how long the server keeps its records
    expect(doc.html).not.toMatch(/Counted from|server keeps|30 days of records|cannot be counted/)
    // and a week before then reads "–", not 0
    expect(doc.html).toMatch(/Days 1–7<\/div><div class="tr"><div class="fl" style="width:0\.0%[^"]*"><\/div><\/div><div class="vl">–<\/div>/)
    const whole = monthlyReportHtml(sample({ period: { ...sample().period, countedFrom: 0 } }), { logos })
    expect(whole.html).toContain('<strong>1 – 30 November 2026</strong>Reporting period')
  })

  it('counts each incident kind on its own and writes the month in words', () => {
    expect(doc.html).toContain('Overspeeding was the largest share at <span class="num">75%</span>')
    expect(doc.html).toContain('<div class="lbl">No seatbelt</div><div class="val">8</div>')
    expect(doc.html).toContain('Over 8 h work in a day')
  })

  it('escapes what comes from the data', () => {
    expect(doc.html).not.toContain('ZD <b>1</b>')
    expect(doc.html).toContain('ZD &lt;b&gt;1&lt;/b&gt;')
    expect(esc(`<a href="x">'`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;')
  })

  it('reads a quiet month without breaking', () => {
    const quiet = sample({
      safety: { kinds: kinds.map((k) => ({ ...k, total: 0, units: 0, weeks: [0, 0, 0, 0] })), total: 0, units: 0, per1000: 0, byGroup: [], byUnit: [], drivers: [] },
      hours: { total: 0, drivers: 0, byRule: [], top: [], weeks: [0, 0, 0, 0] },
      reviews: { incidents: 0, escalated: 0, dismissed: 0, unreviewed: 0 },
      health: { ...sample().health, offline: 0, offlineList: [], cameraCovered: 0 },
    })
    const q = monthlyReportHtml(quiet, { logos })
    expect(q.pages).toBe(7)
    expect(q.html).toContain('No incident was recorded during the period.')
    expect(q.html).toContain('No driver-hours rule was breached during the period.')
    expect(q.html).not.toContain('NaN')
    expect(q.html).not.toContain('undefined')
  })

  it('lists every unit, an action line only where there were breaches', () => {
    expect(doc.html).toContain('<h1 class="sm">Policy breaches by unit</h1>')
    expect(doc.html).toContain('<td>KDA 2</td>')
    expect((doc.html.match(/Action taken:/g) ?? []).length).toBe(1)
    expect(doc.html).toContain('<span class="num">1</span> of the <span class="num">2</span> units recorded at least one policy breach')
  })

  it('closes the units with driving-hours compliance, as rings and a pie', () => {
    expect(doc.html).not.toContain('Top 10 drivers')
    expect(doc.html).toContain('Drivers within the rules')
    expect(doc.html).toContain('15 of 20 who drove')
    expect(doc.html).toContain('294 of 300 driver-days')
    // the pie: work hours 4 of 6, rest 2
    expect(doc.html).toContain('Work hours<b>4 · 67%</b>')
    expect(doc.html).toContain('Rest<b>2 · 33%</b>')
    expect(doc.html).toContain('<b>75% of the 20 drivers</b> who drove kept within the rules')
  })

  it('runs a long list of units on over more pages, the drivers closing the last', () => {
    const unit = (i, total) => ({ plate: `KDA ${i}`, driver: 'X', group: 'Truck', km: 10, counts: { overspeed: total }, total })
    const many = Array.from({ length: 60 }, (_, i) => unit(i, i < 40 ? 60 - i : 0))
    const r = sample()
    const big = monthlyReportHtml({ ...r, safety: { ...r.safety, byUnit: many } }, { logos })
    const chunks = unitChunks(many)
    expect(chunks.flat()).toHaveLength(60)
    expect(chunks.length).toBeGreaterThan(1)
    expect(big.pages).toBe(6 + chunks.length)
    expect((big.html.match(/Policy breaches by unit <span/g) ?? []).length).toBe(chunks.length - 1)
    expect((big.html.match(/Driving hours compliance/g) ?? []).length).toBe(1)
    expect(big.html).not.toContain('Top 10 drivers')
    expect(big.html).toContain(`Page ${big.pages} of ${big.pages}`)
    // a few units: one page
    expect(unitChunks(many.slice(0, 8))).toHaveLength(1)
  })

  it('never prints NaN or undefined', () => {
    expect(doc.html).not.toContain('NaN')
    expect(doc.html).not.toContain('undefined')
  })
})

describe('months and words', () => {
  it('offers this month to date and the eleven before it', () => {
    const m = monthOptions(Date.parse('2026-12-07T10:00:00+03:00'))
    expect(m).toHaveLength(12)
    expect(m[0]).toEqual({ key: '2026-12', label: 'December 2026 (to date)' })
    expect(m[1]).toEqual({ key: '2026-11', label: 'November 2026' })
    expect(m[11].key).toBe('2026-01')
    // 22:00 UTC on 31 Dec is already January in Nairobi
    expect(monthOptions(Date.parse('2026-12-31T22:00:00Z'))[0].key).toBe('2027-01')
  })

  it('numbers the report as the server numbers its own', () => {
    expect(reportNumber(Date.parse('2026-12-01T00:05:00+03:00'))).toBe('MR-SAMAD-20261201-0005')
  })

  it('reads the direction from the first week to the last', () => {
    expect(direction(10, 5)).toEqual({ word: 'down 50% on the first', down: true })
    expect(direction(10, 10.5).down).toBeNull()
    expect(direction(0, 4)).toBeNull()
  })
})
