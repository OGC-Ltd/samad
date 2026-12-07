/**
 * The Monthly report as A4 pages (operator, 2026-12-07: "the monthly report that is in raitrack
 * to Samad, same format"). Rai Track's executive design (its lib/execReport2Doc): a page per
 * theme, navy cards, bar charts and rings, and a "Key insight" closing every page, on Samad's
 * letterhead. The figures are the server's (GET /reports/monthly/figures, server/report_monthly.go).
 *
 * Samad's pages, in Rai Track's order: Executive summary, Safety performance, Policy breaches by unit
 * (every unit, where Rai Track lists its worst ten),
 * Driver hours (Samad's own), Fleet utilization, System health, The month in detail. No fuel and
 * no weighbridge: Samad has neither. Each breach is counted on its own, never as one total of
 * "policy breaches" across kinds on the summary cards.
 *
 * The server keeps 30 days of records, so a month that began before them is counted from the
 * first whole day kept, and every page that totals the month says so.
 *
 * Pure: figures in, HTML out. Every text from the data is escaped.
 */

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export const n0 = (x) => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-GB') : '–')
export const n1 = (x) => (Number.isFinite(x) ? x.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–')
export const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : '–')
const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many)

const EAT = 3 * 3_600_000
/** "8 Nov", "8 Nov 2026" in Nairobi. */
export function dayWords(ms, year = false) {
  if (!Number.isFinite(ms) || ms <= 0) return '–'
  return new Date(ms + EAT).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}
/** "8 Nov 14:05" in Nairobi. */
export function stampWords(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'Never'
  const d = new Date(ms + EAT)
  return `${dayWords(ms)} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}
/** A fleet day "2026-11-08" as "08/11", or the words for none. */
const dayKeyWords = (key, none) => (key ? `${key.slice(8, 10)}/${key.slice(5, 7)}` : none)

/** MR-SAMAD-20261207-1405, as the server numbers its reports. */
export function reportNumber(now = Date.now()) {
  const s = new Date(now + EAT).toISOString()
  return `MR-SAMAD-${s.slice(0, 4)}${s.slice(5, 7)}${s.slice(8, 10)}-${s.slice(11, 13)}${s.slice(14, 16)}`
}

/** Rai Track's palette (its 3 December 2026 design), on Samad's letterhead. */
const P = {
  navy: '#0b2545', ink: '#1a2233', mut: '#6b7a90', soft: '#8895a7',
  line: '#dde4ee', wash: '#f8fafd', rule: '#eef1f6',
  teal: '#0d7a6f', red: '#c0392b', amber: '#f59e0b', track: '#eef2f6',
}

/** Each breach kind's colour, the same on every page. */
const KIND_COLOUR = {
  overspeed: P.red, harsh_braking: '#7b2d26', harsh_acceleration: '#5a7c9e', no_seatbelt: P.amber, phone: '#7a6a9e',
}
/** What a sentence calls each kind. */
const KIND_WORDS = {
  overspeed: 'overspeeding', harsh_braking: 'harsh braking', harsh_acceleration: 'harsh acceleration',
  no_seatbelt: 'seatbelt non-compliance', phone: 'phone use at the wheel',
}

// ── Icons: Tabler's line style, inline so the PDF needs no font ─────────────

const ICONS = {
  truck: '<circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M5 17h-2v-11a1 1 0 0 1 1 -1h9v12m-4 0h6m4 0h2v-6h-8m0 -5h5l3 5"/>',
  road: '<path d="M4 19l4 -14"/><path d="M16 5l4 14"/><path d="M12 8v-2"/><path d="M12 13v-2"/><path d="M12 18v-2"/>',
  shield: '<path d="M12 3a12 12 0 0 0 8.5 3a12 12 0 0 1 -8.5 15a12 12 0 0 1 -8.5 -15a12 12 0 0 0 8.5 -3"/><path d="M12 11v2"/><path d="M12 17v.01"/>',
  gauge: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M13.41 10.59l2.59 -2.59"/><path d="M7 12a5 5 0 0 1 5 -5"/>',
  wheel: '<path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M12 12m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0"/><path d="M12 14l0 7"/><path d="M10 12l-6.75 -2"/><path d="M14 12l6.75 -2"/>',
  clock: '<path d="M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0"/><path d="M12 7v5l3 3"/>',
  warning: '<path d="M12 9v4"/><path d="M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0z"/><path d="M12 16h.01"/>',
  nosignal: '<path d="M2 2l20 20"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M5 13a10 10 0 0 1 5.17 -2.69"/><path d="M19 13a10 10 0 0 0 -2.007 -1.523"/><path d="M12 20h.01"/>',
  bell: '<path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6"/><path d="M9 17v1a3 3 0 0 0 6 0v-1"/>',
  bars: '<path d="M6 18l0 -3"/><path d="M10 18l0 -6"/><path d="M14 18l0 -9"/><path d="M18 18l0 -12"/>',
  user: '<path d="M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0"/><path d="M6 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2"/>',
  camera: '<path d="M5 7h1a2 2 0 0 0 2 -2a1 1 0 0 1 1 -1h6a1 1 0 0 1 1 1a2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-9a2 2 0 0 1 2 -2"/><path d="M9 13a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/>',
  check: '<path d="M5 12l5 5l10 -10"/>',
  list: '<path d="M9 6l11 0"/><path d="M9 12l11 0"/><path d="M9 18l11 0"/><path d="M5 6l0 .01"/><path d="M5 12l0 .01"/><path d="M5 18l0 .01"/>',
}
const icon = (name, size = 16, colour = 'currentColor') =>
  `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${colour}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ''}</svg>`

// ── The page ────────────────────────────────────────────────────────────────

const CSS = `
@page { size: A4 portrait; margin: 0 }
* { box-sizing:border-box; margin:0; padding:0 }
html, body { background:#fff; color:${P.ink}; font-family:Carlito, Calibri, "Segoe UI", Arial, sans-serif; font-size:9.2pt; line-height:1.4; font-variant-numeric:tabular-nums; -webkit-print-color-adjust:exact; print-color-adjust:exact }
@media screen { html { background:#8a8f96 } body { padding:18px 0 } .page { margin:0 auto 18px; box-shadow:0 2px 18px rgba(0,0,0,.35) } }
.page { width:210mm; height:297mm; display:flex; flex-direction:column; overflow:hidden; background:#fff; position:relative }
.lh { background:#212121; height:16mm; display:flex; align-items:center; justify-content:space-between; padding:0 11mm; flex:none; border-bottom:1mm solid #b5b5b5 }
.lh .own { height:11.5mm } .lh .ogc { height:7mm; opacity:.85 }
.lh .sec { color:#e8e8e8; font-family:Lora, Georgia, serif; font-size:10pt; letter-spacing:.08em; text-transform:uppercase }
.body { padding:5mm 10mm 3mm; flex:1; min-height:0; overflow:hidden; display:flex; flex-direction:column }
.kick { font-size:7pt; letter-spacing:.14em; text-transform:uppercase; color:${P.soft}; font-weight:700 }
h1 { font-size:24pt; font-weight:800; letter-spacing:-.4pt; color:${P.navy}; line-height:1.05 }
h1.sm { font-size:19pt; margin-bottom:3.5mm }
.meta { display:flex; gap:9mm; margin:1.6mm 0 3.5mm }
.meta div { font-size:7.6pt; color:${P.mut} } .meta strong { display:block; color:${P.navy}; font-size:9.6pt; font-weight:700; letter-spacing:.2pt }
.kpis { display:grid; grid-template-columns:repeat(var(--n,5), 1fr); gap:2.2mm; margin-bottom:3.5mm }
.kpi { border-radius:1.4mm; padding:2.6mm 2.8mm; background:${P.navy}; color:#fff; position:relative; min-height:19mm }
.kpi-ic { position:absolute; right:2.2mm; top:2.2mm; width:7mm; height:7mm; border-radius:50%; background:rgba(255,255,255,.13); display:flex; align-items:center; justify-content:center }
.kpi .lbl { font-size:6.6pt; letter-spacing:.08em; text-transform:uppercase; color:rgba(255,255,255,.82); font-weight:700; margin-bottom:1mm; padding-right:8mm }
.kpi .val { font-size:14pt; font-weight:800; color:#fff; white-space:nowrap }
.kpi .val span { font-size:9pt; color:rgba(255,255,255,.7); font-weight:500 }
.kpi .sub { font-size:7pt; color:rgba(255,255,255,.78); margin-top:.8mm; line-height:1.3 }
.sec-title { font-size:10.6pt; font-weight:700; color:${P.navy}; border-bottom:.8pt solid ${P.navy}; padding-bottom:1.2mm; margin:3.6mm 0 2.4mm; display:flex; justify-content:space-between; align-items:flex-end; gap:4mm }
.sec-title:first-child { margin-top:0 }
.sec-title small { font-weight:500; font-size:7.4pt; color:${P.soft}; text-align:right }
.narrative { font-size:8.8pt; line-height:1.5; color:#3a475c; margin-bottom:2.4mm }
.narrative b, .narrative .num { font-weight:800; color:${P.navy} }
.story-grid { display:grid; grid-template-columns:1fr; gap:2mm }
.story-card { min-width:0; background:#F3F4F5; border:1.5px solid #C0C8CB; border-radius:2px; padding:2.2mm 2.8mm }
.story-card .hd { font-family:"Space Grotesk","Segoe UI",Arial,sans-serif; font-size:8.8pt; font-weight:600; color:#003441; margin-bottom:.6mm }
.story-card .bd { font-size:8pt; color:#40484B; line-height:1.38 }
.story-card .bd b, .story-card .bd .num { font-weight:700; color:#191C1D }
table { width:100%; border-collapse:collapse; font-size:8.2pt }
th { background:#f4f6f9; color:${P.navy}; text-align:left; padding:1.5mm 1.6mm; font-weight:700; font-size:7pt; text-transform:uppercase; letter-spacing:.3pt; border-bottom:.8pt solid ${P.line} }
td { padding:1.4mm 1.6mm; border-bottom:.4pt solid ${P.rule} }
tr:nth-child(even) td { background:#fafbfc }
tr.all td { font-weight:700; background:#f4f6f9 }
.r { text-align:right }
.tag { display:inline-block; padding:.7mm 1.8mm; border-radius:2mm; font-size:7.1pt; font-weight:700; text-transform:uppercase; letter-spacing:.3pt; white-space:nowrap }
.chart { background:#fff; border:.5pt solid ${P.line}; border-radius:1.4mm; padding:2.6mm 3.2mm; margin-bottom:2.6mm }
.row { display:flex; align-items:center; margin-bottom:1.8mm; font-size:8.2pt }
.row:last-child { margin-bottom:0 }
.row .lb { width:40mm; font-weight:500; color:${P.ink}; flex:none; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; padding-right:2mm }
.row .tr { flex:1; background:${P.track}; height:3.8mm; border-radius:.8mm; overflow:hidden }
.row .fl { height:100%; border-radius:.8mm }
.row .vl { width:24mm; text-align:right; font-weight:700; color:${P.navy}; flex:none }
.rings { display:flex; justify-content:space-around; align-items:flex-start }
.pie { display:flex; align-items:center; gap:3mm }
.pie .legend { display:flex; flex-direction:column; gap:1mm }
.pie .pl { display:flex; align-items:center; gap:1.4mm; font-size:7.4pt; color:${P.mut}; font-weight:600; white-space:nowrap }
.pie .pl i { width:2.4mm; height:2.4mm; border-radius:.4mm; flex:none }
.pie .pl b { color:${P.navy}; margin-left:1mm }
.ring { text-align:center } .ring .rl { font-size:7.3pt; font-weight:700; color:${P.mut}; text-transform:uppercase; margin-top:1.2mm; line-height:1.35 }
.ring .rl span { font-weight:400; font-size:7.6pt; color:${P.soft}; text-transform:none }
.two { display:grid; grid-template-columns:1fr 1fr; gap:4mm; align-items:start }
.take { background:${P.wash}; border:.5pt solid ${P.line}; border-left:1mm solid ${P.teal}; padding:2.2mm 3mm; border-radius:0 1.2mm 1.2mm 0; margin-top:auto; flex:none }
.take .tt { font-size:7pt; letter-spacing:.1em; text-transform:uppercase; color:${P.teal}; font-weight:700; margin-bottom:.5mm }
.take p { font-size:8.4pt; line-height:1.45; color:#3a475c } .take b, .take .num { color:${P.navy}; font-weight:700 }
.foot { display:flex; justify-content:space-between; gap:6mm; color:${P.soft}; font-size:7.2pt; padding:2mm 11mm 3mm; border-top:.5pt solid ${P.line}; flex:none }
.none { color:${P.soft}; font-style:italic; padding:1mm 0; font-size:8.2pt }
.note { font-size:7.2pt; color:${P.soft}; margin-top:1mm }
.partial { font-size:7.6pt; color:#8a5a00; background:#fef9e7; border:.4pt solid #f7dc6f; border-radius:1mm; padding:1.2mm 2mm; margin-bottom:2.6mm }
.trend { font-size:7.3pt; font-weight:700; margin-top:1.2mm; text-align:right }
.trend-cards { display:grid; grid-template-columns:repeat(var(--n,4),minmax(0,1fr)); gap:1.6mm; margin-bottom:1.6mm }
.trend-card { min-width:0; background:#fff; border:1.5px solid #C0C8CB; border-radius:2px; padding:1.5mm 1.8mm }
.trend-card-title { display:flex; align-items:center; gap:1.2mm; min-width:0; font-size:6.8pt; font-weight:700; color:${P.navy}; margin-bottom:1mm; white-space:nowrap; overflow:hidden }
.trend-card-title i { width:2.2mm; height:2.2mm; flex:none }
.wkrow { display:flex; align-items:flex-end; gap:1.4mm; height:16mm }
.wk { flex:1; display:flex; flex-direction:column; justify-content:flex-end; align-items:center; height:100% }
.wkb { width:100%; border-radius:.6mm .6mm 0 0; min-height:.6mm }
.wkb.unknown { visibility:hidden }
.wk span { font-size:6pt; font-weight:700; color:${P.navy}; margin-top:.4mm }
.wk em { font-size:5.5pt; color:${P.soft}; font-style:normal }
tr.case td { border-bottom:0; padding-bottom:.3mm; padding-top:1.1mm }
tr.fb td { padding-top:0; padding-bottom:1.1mm; color:${P.mut}; font-size:7.3pt; white-space:normal; border-bottom:.4pt solid ${P.rule} }
tr.fb b { color:${P.ink}; font-weight:700 }
tr.fb i { color:${P.soft} }
tr.case td, tr.fb td { background:#fff }
.compact table { font-size:7.4pt } .compact th { padding:1.1mm 1.3mm; font-size:6.6pt } .compact td { padding:1.05mm 1.3mm }
`

const kpi = (label, value, sub = '', ic = null) => `<div class="kpi">${ic ? `<div class="kpi-ic">${icon(ic, 14, '#fff')}</div>` : ''}<div class="lbl">${esc(label)}</div><div class="val">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`
const secTitle = (title, note = '') => `<div class="sec-title"><span>${esc(title)}</span>${note ? `<small>${esc(note)}</small>` : ''}</div>`
const takeaway = (html) => `<div class="take"><div class="tt">Key insight</div><p>${html}</p></div>`
const num = (x) => `<span class="num">${x}</span>`

/** A table: cols [[heading, rightAligned]], rows of cells already escaped. */
function table(cols, list, all = null, empty = 'Nothing recorded this month.') {
  if (!list.length) return `<p class="none">${esc(empty)}</p>`
  const cell = (c, i) => `<td${cols[i]?.[1] ? ' class="r"' : ''}>${c ?? '–'}</td>`
  return `<table><thead><tr>${cols.map(([h, r]) => `<th${r ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${list.map((row) => `<tr>${row.map(cell).join('')}</tr>`).join('')}${all ? `<tr class="all">${all.map(cell).join('')}</tr>` : ''}</tbody></table>`
}

/**
 * Bar rows: a label, a track, a value. A row whose value is not known (a week before the kept
 * records) keeps its place and reads "–", never 0.
 */
function bars(items, { colour = P.navy, fmt = n0, max = null } = {}) {
  const known = items.filter((x) => Number.isFinite(x.value))
  if (!known.length) return '<p class="none">Nothing recorded this month.</p>'
  const top = max ?? (Math.max(...known.map((x) => x.value), 0) || 1)
  return items.map((x) => {
    const ok = Number.isFinite(x.value)
    const w = ok ? Math.max(x.value > 0 ? 1 : 0, (x.value / top) * 100) : 0
    return `<div class="row"><div class="lb">${esc(x.label)}</div><div class="tr"><div class="fl" style="width:${w.toFixed(1)}%;background:${x.colour ?? colour}"></div></div><div class="vl">${ok ? (x.text ?? fmt(x.value)) : '–'}</div></div>`
  }).join('')
}

/** A donut, drawn as SVG so it comes out the same in the PDF. */
function ring(share, colour, label, sub) {
  const r = 11; const circ = 2 * Math.PI * r
  const on = Number.isFinite(share) ? Math.max(0, Math.min(1, share)) : 0
  return `<div class="ring"><svg width="80" height="80" viewBox="0 0 30 30">
<circle cx="15" cy="15" r="${r}" fill="none" stroke="${P.track}" stroke-width="4"/>
${on > 0 ? `<circle cx="15" cy="15" r="${r}" fill="none" stroke="${colour}" stroke-width="4" stroke-dasharray="${(on * circ).toFixed(2)} ${circ.toFixed(2)}" transform="rotate(-90 15 15)"/>` : ''}
<text x="15" y="16.6" text-anchor="middle" font-size="6.4" font-weight="700" fill="${P.navy}">${pct(share)}</text></svg>
<div class="rl">${esc(label)}<br><span>${esc(sub)}</span></div></div>`
}

function pageHtml({ n, total, section, body, ctx }) {
  return `<div class="page">
<div class="lh"><img class="own" src="${esc(ctx.logos.own)}" alt="Samad Resources"><span class="sec">${esc(section)}</span><img class="ogc" src="${esc(ctx.logos.ogc)}" alt="OGC Monitoring"></div>
<div class="body">${body}</div>
<div class="foot"><span>${esc(ctx.companyName)} · ${esc(ctx.reportNo)}</span><span>Page ${n} of ${total}</span></div>
</div>`
}

const upper = (w) => w.charAt(0).toUpperCase() + w.slice(1)

/** "a", "a and b", "a, b and c". */
function listWords(list) {
  if (list.length <= 1) return list[0] ?? ''
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
}

/** A week's figure, or null when the week was not counted (before the kept records, or to come). */
const weekValue = (rep, values, i) => (rep.weeks[i]?.counted ? values[i] ?? 0 : null)

/** The period line: "1 – 30 November 2026", "(to date)", and from when it is counted. */
function periodWords(rep) {
  const p = rep.period
  const last = p.complete ? p.days : Number(new Date(p.to - 1 + EAT).getUTCDate())
  return `1 – ${last} ${p.label}${p.complete ? '' : ' (to date)'}`
}

/** The yellow line on a page that totals a month counted only in part. */
function partialNote(rep) {
  if (!rep.period.countedFrom) return ''
  return `<div class="partial">Counted from <b>${esc(dayWords(rep.period.countedFrom, true))}</b>: the server keeps the last 30 days of records, so the days before that are not in these figures.</div>`
}

const kindsOf = (rep) => rep.safety.kinds ?? []

// ── Page 1: Executive summary ───────────────────────────────────────────────

function overview(rep) {
  const u = rep.use; const s = rep.safety; const h = rep.hours; const hl = rep.health
  const out = []
  // 1 ── the fleet in service and the distance it covered
  out.push(`During the period, ${num(n0(u.reporting))} of the ${num(n0(u.units))} units on the platform sent data, `
    + `with ${num(n0(u.worked))} in active service (moved at least one day), covering ${num(`${n0(u.km)} km`)}`
    + `${Number.isFinite(u.kmPerWorkingDay) ? `, an average of ${num(`${n0(u.kmPerWorkingDay)} km`)} per unit on each day it worked` : ''}.`)

  // 2 ── the incidents, each by its share
  const ranked = kindsOf(rep).filter((k) => k.total > 0).sort((a, b) => b.total - a.total)
  const share = (k) => `${esc(KIND_WORDS[k.key] ?? k.label.toLowerCase())} at ${num(pct(k.total / s.total))}`
  out.push(s.total
    ? `${num(n0(s.total))} ${plural(s.total, 'incident')} ${s.total === 1 ? 'was' : 'were'} recorded across ${num(n0(s.units))} ${plural(s.units, 'unit')}`
      + `${Number.isFinite(s.per1000) ? `, ${num(n1(s.per1000))} for every 1,000 km driven` : ''}. `
      + `${upper(esc(KIND_WORDS[ranked[0].key] ?? ranked[0].label))} was the largest share at ${num(pct(ranked[0].total / s.total))}`
      + `${ranked.length > 1 ? `, followed by ${listWords(ranked.slice(1).map(share))}` : ''}.`
    : 'No incident was recorded during the period.')

  // 3 ── driver hours
  const rules = (h.byRule ?? []).filter((r) => r.count > 0).sort((a, b) => b.count - a.count)
  out.push(h.total
    ? `${num(n0(h.total))} driver-hours ${plural(h.total, 'breach', 'breaches')} ${h.total === 1 ? 'was' : 'were'} raised`
      + `${h.drivers ? ` against ${num(n0(h.drivers))} named ${plural(h.drivers, 'driver')}` : ''}. `
      + `The most common was ${esc(rules[0].label.toLowerCase())} (${num(n0(rules[0].count))}).`
    : 'No driver-hours rule was breached during the period.')

  // 4 ── trackers and cameras, as at the run
  out.push(`As at ${esc(stampWords(hl.at))}, ${num(n0(hl.online))} of the ${num(n0(hl.units))} units were reporting and ${num(n0(hl.offline))} ${hl.offline === 1 ? 'was' : 'were'} offline. `
    + `${hl.cameraCovered ? `Cameras were covered ${num(n0(hl.cameraCovered))} ${plural(hl.cameraCovered, 'time')} on ${num(n0(hl.cameraUnits))} ${plural(hl.cameraUnits, 'unit')} during the period.` : 'No camera was reported covered during the period.'}`
    + `${hl.untracked ? ` ${num(n0(hl.untracked))} roster ${plural(hl.untracked, 'truck')} ${hl.untracked === 1 ? 'is' : 'are'} not on the platform at all.` : ''}`)

  const heads = ['Overall', 'Incidents', 'Driver hours', 'Tracking system and hardware']
  return `<div class="story-grid">${out.map((html, i) => `<article class="story-card"><div class="hd">${esc(heads[i])}</div><div class="bd">${html}</div></article>`).join('')}</div>`
}

/** Rising, falling or steady between the first and the last counted week. */
export function direction(first, last) {
  if (!Number.isFinite(first) || !Number.isFinite(last) || !first) return null
  const d = (last - first) / first
  if (Math.abs(d) < 0.1) return { word: 'about the same as the first', down: null }
  return d > 0 ? { word: `up ${pct(d)} on the first`, down: false } : { word: `down ${pct(-d)} on the first`, down: true }
}

/** The month from its first counted week to its last, each breach on its own (Rai Track's). */
function trendAnalysis(rep) {
  const weeks = rep.weeks.map((w) => w.label)
  const series = kindsOf(rep).map((k) => ({
    label: k.label, name: KIND_WORDS[k.key] ?? k.label.toLowerCase(), colour: KIND_COLOUR[k.key] ?? P.navy,
    values: k.weeks.map((_, i) => weekValue(rep, k.weeks, i)),
  })).filter((x) => x.values.some((v) => Number.isFinite(v) && v > 0))
  if (!series.length) return '<p class="none">No incident was recorded in any week, so there is no trend to report.</p>'

  const steady = []; const movers = []
  let saidUp = false; let saidDown = false
  for (const x of series) {
    const read = x.values.filter(Number.isFinite)
    const first = read[0]; const last = read[read.length - 1]
    if (read.length < 2) continue
    const d = direction(first, last)
    if (!d) { if (last > 0) movers.push(`${x.name} from nil to ${n0(last)}`); continue }
    if (d.down == null) { steady.push(x.name); continue }
    const said = d.down ? saidDown : saidUp
    if (d.down) saidDown = true; else saidUp = true
    movers.push(`${x.name}${said ? '' : d.down ? ' declined' : ' increased'} by ${pct(Math.abs((last - first) / first))} (${n0(first)} to ${n0(last)})`)
  }
  const sentence = movers.length
    ? `Between the first and last counted weeks of the period, ${listWords(movers)}${steady.length ? `; ${listWords(steady)} remained broadly unchanged.` : '.'}`
    : steady.length
      ? `${upper(listWords(steady))} closed the period broadly where ${steady.length === 1 ? 'it' : 'they'} opened.`
      : 'Too few weeks were counted to show a trend.'

  const cards = series.map((x) => {
    const top = Math.max(...x.values.filter(Number.isFinite), 0) || 1
    const cells = x.values.map((value, i) => {
      const height = Number.isFinite(value) ? Math.max(value > 0 ? 6 : 1.5, (value / top) * 100) : 0
      return `<div class="wk"><div class="wkb${Number.isFinite(value) ? '' : ' unknown'}" style="height:${height.toFixed(0)}%;background:${x.colour}"></div><span>${Number.isFinite(value) ? n0(value) : '–'}</span><em>${esc(weeks[i])}</em></div>`
    }).join('')
    return `<article class="trend-card"><div class="trend-card-title"><i style="background:${x.colour}"></i>${esc(x.label)}</div><div class="wkrow">${cells}</div></article>`
  }).join('')
  return `<div class="trend-cards" style="--n:${series.length}">${cards}</div><p class="narrative">${esc(sentence)}</p>`
}

function p1(rep, ctx) {
  const u = rep.use; const s = rep.safety; const h = rep.hours; const hl = rep.health
  return `<div class="kick">Monthly fleet report</div><h1>${esc(rep.period.label)}</h1>
<div class="meta"><div><strong>${esc(ctx.companyName)}</strong></div><div><strong>${esc(periodWords(rep))}</strong>Reporting period</div><div><strong>${esc(ctx.reportNo)}</strong>Reference</div></div>
${partialNote(rep)}
<div class="kpis" style="--n:5">
${kpi('Units on platform', n0(u.units), `${n0(u.worked)} active · ${n0(rep.groups.length)} fleet ${plural(rep.groups.length, 'group')}`, 'truck')}
${kpi('Distance covered', `${n0(u.km)} <span>km</span>`, Number.isFinite(u.kmPerWorkingDay) ? `${n0(u.kmPerWorkingDay)} km per unit per working day` : 'No unit moved', 'road')}
${kpi('Incidents', n0(s.total), Number.isFinite(s.per1000) ? `${n1(s.per1000)} per 1,000 km · ${n0(s.units)} ${plural(s.units, 'unit')}` : `on ${n0(s.units)} ${plural(s.units, 'unit')}`, 'shield')}
${kpi('Driver hours breaches', n0(h.total), h.drivers ? `${n0(h.drivers)} named ${plural(h.drivers, 'driver')}` : 'no named driver', 'clock')}
${kpi('Trackers reporting', pct(hl.units ? hl.online / hl.units : null), `${n0(hl.online)} of ${n0(hl.units)} as at ${esc(dayWords(hl.at))}`, 'bars')}
</div>
${secTitle('Overview of the month')}
${overview(rep)}
${secTitle('Trend analysis', 'incidents by week of the month')}
${trendAnalysis(rep)}`
}

// ── Page 2: Safety performance ──────────────────────────────────────────────

function p2(rep) {
  const s = rep.safety; const rv = rep.reviews
  const kinds = kindsOf(rep)
  const groups = (s.byGroup ?? []).filter((g) => g.km > 0 || g.total > 0)
  const worst = (s.byUnit ?? []).find((u) => u.total > 0) ?? null
  const top = [...kinds].sort((a, b) => b.total - a.total)[0]
  return `<h1 class="sm">Safety and driver conduct</h1>
${partialNote(rep)}
<div class="kpis" style="--n:${kinds.length + 1}">
${kinds.map((k) => kpi(k.label, n0(k.total), `on ${n0(k.units)} ${plural(k.units, 'unit')}`, k.key === 'overspeed' ? 'gauge' : k.key === 'no_seatbelt' || k.key === 'phone' ? 'bell' : 'warning')).join('\n')}
${kpi('Reviewed', n0(rv.escalated + rv.dismissed), `${n0(rv.escalated)} escalated · ${n0(rv.dismissed)} dismissed`, 'check')}
</div>
${secTitle('By fleet group', Number.isFinite(s.per1000) ? `${n1(s.per1000)} incidents per 1,000 km across the fleet` : '')}
${table([['Group'], ['Distance, km', 1], ...kinds.map((k) => [k.label, 1]), ['Total', 1], ['Per 1,000 km', 1]],
    groups.map((g) => [esc(g.label), n0(g.km), ...kinds.map((k) => n0(g.counts?.[k.key] ?? 0)), `<b>${n0(g.total)}</b>`, g.km >= 1 ? n1((g.total / g.km) * 1000) : '–']),
    ['All groups', n0(rep.use.km), ...kinds.map((k) => n0(k.total)), n0(s.total), Number.isFinite(s.per1000) ? n1(s.per1000) : '–'])}
<div class="two"><div>${secTitle('Incidents by kind', s.total ? `${n0(s.total)} in all` : '')}
<div class="chart">${s.total ? bars(kinds.map((k) => ({ label: k.label, value: k.total, colour: KIND_COLOUR[k.key], text: `${n0(k.total)} · ${pct(k.total / s.total)}` }))) : '<p class="none">No incident was recorded this month.</p>'}</div></div>
<div>${secTitle('Incident reviews', `${n0(rv.incidents)} ${plural(rv.incidents, 'incident')}`)}
<div class="chart">${rv.incidents ? bars([
    { label: 'Escalated', value: rv.escalated, colour: P.red },
    { label: 'Dismissed', value: rv.dismissed, colour: P.teal },
    { label: 'Not reviewed', value: rv.unreviewed, colour: P.soft },
  ], { max: rv.incidents }) : '<p class="none">Nothing to review this month.</p>'}</div></div></div>
${takeaway(s.total === 0
    ? 'No incident was recorded on any unit during the period.'
    : worst && worst.total / s.total >= 0.3
      ? `Exposure is concentrated rather than general: <b>${esc(worst.plate)} accounts for ${pct(worst.total / s.total)} of all ${n0(s.total)} incidents</b>${worst.driver ? `, most of its distance driven by ${esc(worst.driver)}` : ''}.`
      : `Exposure is spread across <b>${n0(s.units)} ${plural(s.units, 'unit')}</b> rather than a few, and ${esc(KIND_WORDS[top.key] ?? top.label)} is the largest share at ${pct(top.total / s.total)}. A fleet-wide reminder on that will do more here than action on individual drivers.`)}`
}

// ── Page 3: Policy breaches by unit ─────────────────────────────────────────

/**
 * Every unit and its recorded breaches, most first, those with none last (operator, 2026-12-07:
 * "since the units are few … all units and their recorded policy breaches"). A unit with
 * breaches keeps Rai Track's line for what was done about it. The list runs on over as many
 * pages as it needs; the last closes with driving-hours compliance (operator, 2026-12-07: "no need
 * of top 10 drivers as they will be listed in the other table … insights on compliance in terms of
 * driving hours, we can use pies and charts").
 */
const UNIT_ROW_MM = 10     // a unit with breaches: its row and its action line
const CLEAN_ROW_MM = 5.2   // a unit with none: one row
const PAGE_ROWS_MM = 220   // a page of units alone
const LAST_ROWS_MM = 140   // the last page, which also carries the compliance charts and the insight

/** The units, cut into pages by the room their rows take. */
export function unitChunks(units) {
  const chunks = []
  let cur = []; let h = 0
  for (const u of units) {
    const hu = u.total > 0 ? UNIT_ROW_MM : CLEAN_ROW_MM
    if (h + hu > PAGE_ROWS_MM && cur.length) { chunks.push(cur); cur = []; h = 0 }
    cur.push(u); h += hu
  }
  // The last page must leave room for the compliance charts: when it does not, they get a page of their own.
  if (h > LAST_ROWS_MM) { chunks.push(cur); cur = [] }
  chunks.push(cur)
  return chunks
}

function unitsTable(rep, list) {
  if (!list.length) return ''
  const kinds = kindsOf(rep)
  const cols = ['Unit', 'Driver', 'Group', ...kinds.map((k) => k.label), 'Total']
  const span = cols.length - 1
  const row = (r) => `<tr class="case"><td>${esc(r.plate)}</td><td>${r.driver ? esc(r.driver) : 'Not recorded'}</td><td>${esc(r.group)}</td>`
    + kinds.map((k) => `<td class="r">${n0(r.counts?.[k.key] ?? 0)}</td>`).join('')
    + `<td class="r"><b>${n0(r.total)}</b></td></tr>`
    + (r.total > 0 ? `<tr class="fb"><td colspan="${span}"><b>Action taken:</b> <i>to be recorded</i></td><td class="r"></td></tr>` : '')
  return `<div class="compact"><table><thead><tr>${cols.map((c, i) => `<th${i > 2 ? ' class="r"' : ''}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>`
}

/** The driving-hours rules in four kinds, for the pie. */
const RULE_KINDS = [
  { label: 'Work hours', colour: P.navy, keys: ['working_hours_day', 'working_hours_week', 'overtime_day', 'overtime_week'] },
  { label: 'Driving time', colour: P.red, keys: ['driving_time_day', 'driving_time_week'] },
  { label: 'Breaks', colour: P.amber, keys: ['no_break'] },
  { label: 'Rest', colour: P.teal, keys: ['daily_rest', 'weekly_rest'] },
]

/** A pie (as a donut, SVG, so the PDF draws it the same), its legend beside it. parts: [{ label, value, colour }]. */
export function pie(parts, centre = '') {
  const total = parts.reduce((t, p) => t + (Number(p.value) || 0), 0)
  const r = 11; const circ = 2 * Math.PI * r
  let at = 0
  const segs = total ? parts.filter((p) => p.value > 0).map((p) => {
    const len = (p.value / total) * circ
    const seg = `<circle cx="15" cy="15" r="${r}" fill="none" stroke="${p.colour}" stroke-width="5" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}" transform="rotate(-90 15 15)"/>`
    at += len
    return seg
  }).join('') : ''
  const legend = parts.map((p) => `<div class="pl"><i style="background:${p.colour}"></i>${esc(p.label)}<b>${n0(p.value)}${total ? ` · ${pct(p.value / total)}` : ''}</b></div>`).join('')
  return `<div class="pie"><svg width="80" height="80" viewBox="0 0 30 30"><circle cx="15" cy="15" r="${r}" fill="none" stroke="${P.track}" stroke-width="5"/>${segs}
<text x="15" y="16.6" text-anchor="middle" font-size="6" font-weight="700" fill="${P.navy}">${esc(centre)}</text></svg><div class="legend">${legend}</div></div>`
}

/** Driving-hours compliance: who and which days kept to the rules, and what the breaches were. */
function hoursCompliance(rep) {
  const h = rep.hours
  const byRule = Object.fromEntries((h.byRule ?? []).map((r) => [r.key, r.count]))
  const kinds = RULE_KINDS.map((k) => ({ label: k.label, colour: k.colour, value: k.keys.reduce((t, key) => t + (byRule[key] ?? 0), 0) }))
  return `${secTitle('Driving hours compliance', h.total ? `${n0(h.total)} hours ${plural(h.total, 'breach', 'breaches')} this period` : '')}
<div class="chart"><div class="rings">
${ring(h.driversDriving ? h.driversCompliant / h.driversDriving : null, P.teal, 'Drivers within the rules', `${n0(h.driversCompliant)} of ${n0(h.driversDriving)} who drove`)}
${ring(h.driverDays ? h.daysCompliant / h.driverDays : null, P.navy, 'Driving days within the rules', `${n0(h.daysCompliant)} of ${n0(h.driverDays)} driver-days`)}
${h.total ? pie(kinds, n0(h.total)) : '<p class="none">No hours rule was breached.</p>'}
</div></div>
<p class="note">A driver counts once they drove at least 1 km on a day with their name on the truck; a day with no driver named is not counted. The rules are on the Driver hours page.</p>`
}

/** The compliance figures in one sentence, for the insight. */
function complianceWords(h) {
  if (!h.driversDriving) return h.total ? `${n0(h.total)} driving-hours ${plural(h.total, 'breach was', 'breaches were')} raised, but no named driver is on the day tallies to measure compliance against.` : ''
  const share = h.driversCompliant / h.driversDriving
  return `On driving hours, <b>${pct(share)} of the ${n0(h.driversDriving)} drivers</b> who drove kept within the rules all period, and ${pct(h.driverDays ? h.daysCompliant / h.driverDays : null)} of their driving days had no breach.`
}

/** One page body per chunk of units; the last closes with driving-hours compliance and the insight. */
function p3(rep) {
  const s = rep.safety
  const units = s.byUnit ?? []
  const withAny = units.filter((u) => u.total > 0)
  const chunks = unitChunks(units)
  return chunks.map((list, i) => {
    const last = i === chunks.length - 1
    const head = i === 0
      ? `<h1 class="sm">Policy breaches by unit</h1>`
      : `<h1 class="sm">Policy breaches by unit <span style="font-weight:500;font-size:11pt;color:${P.soft}">continued</span></h1>`
    if (!last) return `${head}${unitsTable(rep, list)}`
    const lead = withAny[0]
    return `${head}${!units.length ? '<p class="none">No unit is on the platform.</p>' : unitsTable(rep, list)}
${hoursCompliance(rep)}
${takeaway(`${lead
    ? `${num(n0(withAny.length))} of the ${num(n0(units.length))} units recorded at least one policy breach in the period; `
      + `${esc(lead.plate)} leads with ${num(n0(lead.total))}${s.total ? `, ${num(pct(lead.total / s.total))} of all ${n0(s.total)}` : ''}.`
    : 'No unit recorded a policy breach during the period.'} ${complianceWords(rep.hours)}`)}`
  })
}

// ── Page 4: Driver hours ────────────────────────────────────────────────────

function p4(rep) {
  const h = rep.hours
  const rules = (h.byRule ?? [])
  const top = h.top ?? []
  const most = [...rules].sort((a, b) => b.count - a.count)[0]
  const daily = rules.filter((r) => /day|daily|break/.test(r.key)).reduce((t, r) => t + r.count, 0)
  return `<h1 class="sm">Driver hours</h1>
${partialNote(rep)}
<div class="kpis" style="--n:4">
${kpi('Hours breaches', n0(h.total), 'raised during the period', 'clock')}
${kpi('Drivers involved', n0(h.drivers), 'named drivers', 'user')}
${kpi('Daily rules', n0(daily), 'work, driving, breaks, daily rest', 'list')}
${kpi('Weekly rules', n0(h.total - daily), 'work, driving, weekly rest', 'list')}
</div>
${secTitle('Breaches by rule', h.total ? `${n0(h.total)} in all` : '')}
<div class="chart">${h.total ? bars(rules.map((r) => ({ label: r.label, value: r.count })), { colour: P.navy }) : '<p class="none">No driver-hours rule was breached this month.</p>'}</div>
${secTitle('Drivers with most breaches')}
${table([['Driver'], ['Trucks'], ['Breaches', 1]],
    top.map((d) => [d.driver ? esc(d.driver) : '<i>No driver named</i>', esc((d.trucks ?? []).join(', ')), `<b>${n0(d.count)}</b>`]),
    null, 'No driver-hours rule was breached this month.')}
${takeaway(h.total
    ? `<b>${n0(h.total)} ${plural(h.total, 'breach', 'breaches')}</b> of the driving-hours rules ${h.total === 1 ? 'was' : 'were'} raised, the most common being ${esc(most.label.toLowerCase())} (${n0(most.count)}).`
      + `${top[0] ? ` ${top[0].driver ? esc(top[0].driver) : `The unnamed driver of ${esc(top[0].trucks?.[0] ?? '')}`} had the most, at ${n0(top[0].count)}.` : ''}`
    : 'No driver-hours rule was breached during the period.')}`
}

// ── Page 5: Fleet utilization ───────────────────────────────────────────────

function p5(rep) {
  const u = rep.use
  const seen = (g) => g.seen
  const shareOf = (g) => (seen(g) ? Math.min(1, g.worked / seen(g)) : null)
  const groups = [...(u.byGroup ?? [])].filter((g) => g.units > 0).sort((x, y) => (shareOf(y) ?? -1) - (shareOf(x) ?? -1))
  const avg = u.reporting ? u.worked / u.reporting : null
  const idle = (u.idle ?? []).slice(0, 8)
  const notWorking = (g) => Math.max(0, g.seen - g.worked)
  const worstGroup = [...groups].sort((a, b) => notWorking(b) - notWorking(a))[0]
  const b = u.dayBands ?? {}
  return `<h1 class="sm">Fleet utilization</h1>
${partialNote(rep)}
<div class="kpis" style="--n:5">
${kpi('Units on platform', n0(u.units), `${n0(rep.groups.length)} fleet ${plural(rep.groups.length, 'group')}`, 'truck')}
${kpi('Units in service', n0(u.worked), 'moved at least one day', 'wheel')}
${kpi('Share in service', pct(avg), 'of the units that sent data', 'bars')}
${kpi('Distance covered', `${n0(u.km)} <span>km</span>`, Number.isFinite(u.kmPerWorkingDay) ? `${n0(u.kmPerWorkingDay)} km per working unit a day` : '', 'road')}
${kpi('No data received', n0(u.noData), 'tracker silent for the period', 'nosignal')}
</div>
${secTitle('Active days by unit', 'days each unit moved')}
${table([['Activity'], ['25+ days', 1], ['21+ days', 1], ['15+ days', 1]], [['Units (moved days)', n0(b.twentyFivePlus), n0(b.twentyOnePlus), n0(b.fifteenPlus)]])}
<div class="two"><div>${secTitle('Share of each group that worked', avg != null ? `fleet average ${pct(avg)}` : '')}
<div class="chart">${bars(groups.map((g) => ({ label: g.label, value: shareOf(g), colour: avg != null && shareOf(g) < avg ? P.red : P.teal, text: seen(g) ? `${pct(shareOf(g))} of ${n0(seen(g))}` : 'no data' })), { max: 1 })}</div></div>
<div>${secTitle('Distance by group', 'km this month')}
<div class="chart">${bars(groups.map((g) => ({ label: g.label, value: g.km, text: `${n0(g.km)} km` })), { colour: P.navy })}</div></div></div>
${secTitle('Units that did not work', u.idleCount > idle.length ? `${n0(idle.length)} of ${n0(u.idleCount)}, longest idle first` : '')}
${table([['Unit'], ['Group'], ['Last moved'], ['Tracker']],
    idle.map((r) => [esc(r.plate), esc(r.group), esc(dayKeyWords(r.lastMoved, 'Not in the last 30 days')), r.silent ? 'Silent all period' : 'Reporting']),
    null, 'Every unit moved at least once this month.')}
${takeaway(avg == null
    ? 'No unit sent any data during the period.'
    : avg >= 0.6
      ? `<b>${n0(u.worked)} of the ${n0(u.reporting)} units with data worked this month (${pct(avg)})</b>${u.km > 0 ? `, covering ${n0(u.km)} km` : ''}.${worstGroup && notWorking(worstGroup) ? ` ${esc(worstGroup.label)} has the most standing, ${n0(notWorking(worstGroup))} of the ${n0(worstGroup.seen)} it reported on.` : ''}`
      : `<b>${n0(Math.max(0, u.reporting - u.worked))} of the ${n0(u.reporting)} units with data did not move at all this month</b>. The table above starts that list. Whether that is repair, no work, or something else is not something the trackers can say, and the ${n0(u.noData)} ${plural(u.noData, 'unit')} whose trackers sent nothing cannot be judged either way until the hardware is checked.`)}`
}

// ── Page 6: System health ───────────────────────────────────────────────────

function p6(rep) {
  const hl = rep.health; const u = rep.use
  const list = hl.offlineList ?? []
  return `<h1 class="sm">System health</h1>
<p class="note" style="margin:-2mm 0 2.6mm">Trackers as at <b>${esc(stampWords(hl.at))}</b>, when this report was run; the camera alarms are the period's.</p>
<div class="kpis" style="--n:4">
${kpi('Reporting now', n0(hl.online), `of ${n0(hl.units)} units`, 'bars')}
${kpi('Offline now', n0(hl.offline), 'tracker not reporting', 'nosignal')}
${kpi('Camera covered', n0(hl.cameraCovered), `on ${n0(hl.cameraUnits)} ${plural(hl.cameraUnits, 'unit')} this period`, 'camera')}
${kpi('Not on platform', n0(hl.untracked), 'roster trucks with no tracker', 'warning')}
</div>
${secTitle('Trackers')}
<div class="chart"><div class="rings">
${ring(hl.units ? hl.online / hl.units : null, P.teal, 'Reporting now', `${n0(hl.online)} units`)}
${ring(hl.units ? hl.offline / hl.units : null, P.red, 'Offline now', `${n0(hl.offline)} units`)}
${ring(u.units ? u.reporting / u.units : null, P.navy, 'Sent data this period', `${n0(u.reporting)} of ${n0(u.units)} units`)}
</div></div>
${secTitle('Offline the longest', hl.offline > list.length ? `${n0(list.length)} of ${n0(hl.offline)}` : '')}
${table([['Unit'], ['Group'], ['Last heard from']],
    list.map((r) => [esc(r.plate), esc(r.group), esc(r.last ? stampWords(r.last) : 'Never')]),
    null, 'Every unit was reporting when the report was run.')}
${takeaway(hl.offline === 0
    ? `Every unit was reporting when the report was run.${hl.cameraCovered ? ` Cameras were covered ${n0(hl.cameraCovered)} ${plural(hl.cameraCovered, 'time')} during the period; those minutes of driving were not watched.` : ''}`
    : `<b>${n0(hl.offline)} of ${n0(hl.units)} units were offline</b> when the report was run${list[0] ? `, ${esc(list[0].plate)} the longest (${list[0].last ? `last heard ${esc(stampWords(list[0].last))}` : 'never heard from'})` : ''}. An offline tracker raises no alarm, so nothing in this report covers those units while they are silent.`)}`
}

// ── Page 7: The month in detail ─────────────────────────────────────────────

function weekChart(title, items, colour, better = 'down') {
  const list = items.filter((x) => Number.isFinite(x.value))
  const dir = list.length >= 2 ? direction(list[0].value, list[list.length - 1].value) : null
  const good = dir && dir.down != null ? (better === 'down') === dir.down : null
  const tone = good == null ? P.mut : good ? P.teal : P.red
  const mark = good == null ? '' : dir.down ? '▼ ' : '▲ '
  return `<div>${secTitle(title)}<div class="chart">${bars(items, { colour })}
${dir ? `<div class="trend" style="color:${tone}">${mark}${esc(`last week ${dir.word}`)}</div>` : ''}</div></div>`
}

function p7(rep) {
  const u = rep.use; const s = rep.safety; const h = rep.hours
  const label = (i) => `Days ${rep.weeks[i].label}`
  const incWeeks = rep.weeks.map((_, i) => kindsOf(rep).reduce((t, k) => t + (k.weeks?.[i] ?? 0), 0))
  const charts = [
    weekChart('Distance covered', u.weeks.map((w, i) => ({ label: label(i), value: weekValue(rep, u.weeks.map((x) => x.km), i), text: `${n0(w.km)} km` })), P.navy, 'up'),
    weekChart('Units that moved', u.weeks.map((w, i) => ({ label: label(i), value: weekValue(rep, u.weeks.map((x) => x.moved), i) })), P.teal, 'up'),
    weekChart('Incidents', incWeeks.map((v, i) => ({ label: label(i), value: weekValue(rep, incWeeks, i) })), P.red, 'down'),
    weekChart('Driver hours breaches', (h.weeks ?? []).map((v, i) => ({ label: label(i), value: weekValue(rep, h.weeks, i) })), P.amber, 'down'),
  ]
  const intro = rep.period.countedFrom
    ? `The weeks run 1–7, 8–14, 15–21 and 22 to the month's end. A week that began before ${esc(dayWords(rep.period.countedFrom))} shows "–": the server keeps the last 30 days, so it cannot be counted. This is the first monthly report, so there is no earlier month to compare with.`
    : 'The weeks run 1–7, 8–14, 15–21 and 22 to the month\'s end, so a change inside the month is not lost in its total. There is no earlier month on record to compare with yet; this month sets the baseline.'
  return `<h1 class="sm">The month in detail</h1>
<p class="narrative">${intro}</p>
<div class="two">${charts[0]}${charts[1]}</div>
<div class="two">${charts[2]}${charts[3]}</div>
${secTitle('Each incident kind by week')}
${table([['Kind'], ...rep.weeks.map((w) => [`Days ${w.label}`, 1]), ['Month', 1]],
    kindsOf(rep).map((k) => [esc(k.label), ...rep.weeks.map((_, i) => n0(weekValue(rep, k.weeks, i))), `<b>${n0(k.total)}</b>`]),
    ['All incidents', ...rep.weeks.map((_, i) => n0(weekValue(rep, incWeeks, i))), n0(s.total)])}`
}

// ── The document ────────────────────────────────────────────────────────────

/**
 * @param {object} rep   the server's figures (server/report_monthly.go monthRep)
 * @param {{ companyName?: string, logos: { own: string, ogc: string }, now?: number }} o
 * @returns {{ html: string, filename: string, reportNo: string, pages: number }}
 */
export function monthlyReportHtml(rep, { companyName = 'Samad Resources', logos, now = Date.now() }) {
  const ctx = { companyName, logos, reportNo: reportNumber(now) }
  const main = [
    ['Executive summary', p1],
    ['Safety performance', p2],
    ['Policy breaches', p3],
    ['Driver hours', p4],
    ['Fleet utilization', p5],
    ['System health', p6],
    ['The month in detail', p7],
  ]
  // A builder gives one page body, or several (the units list runs on over pages).
  const bodies = main.flatMap(([section, build]) => [build(rep, ctx)].flat().map((body) => ({ section, body })))
  const pages = bodies.map(({ section, body }, i) => pageHtml({ n: i + 1, total: bodies.length, section, body, ctx }))
  return {
    reportNo: ctx.reportNo,
    pages: pages.length,
    filename: `Monthly-Report-SAMAD-${rep.period.key}.pdf`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Monthly report ${esc(companyName)} ${esc(rep.period.label)}</title><style>${CSS}</style></head><body>${pages.join('\n')}</body></html>`,
  }
}

/** The months the page offers: this one (to date) and the eleven before it, newest first. */
export function monthOptions(now = Date.now()) {
  const d = new Date(now + EAT)
  const out = []
  for (let i = 0; i < 12; i++) {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1))
    const key = t.toISOString().slice(0, 7)
    const label = t.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    out.push({ key, label: i === 0 ? `${label} (to date)` : label })
  }
  return out
}
