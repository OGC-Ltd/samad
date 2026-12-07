// Reports › Monthly Report (operator, 2026-12-07: "the monthly report that is in raitrack to
// Samad, same format"): Rai Track's executive monthly report, on Samad's letterhead, from the
// server's figures (api/monthlyReport). The pages are lib/monthlyReportDoc's HTML, shown here
// in a frame; the PDF and the JPEG are drawn from that same HTML (utils/letterheadPdf), so what
// is on screen is what the file holds.
//
// Never run on opening, only on Run report (as in Rai Track): a month is a lot to read.

import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { loadMonthFigures } from '../../api/monthlyReport'
import { monthlyReportHtml, monthOptions } from '../../lib/monthlyReportDoc'
import { saveHtmlPdf, saveHtmlJpeg } from '../../utils/letterheadPdf'
import EmptyNote from '../shared/EmptyNote'
import samadLogo from '../../assets/samad-logo-letterhead.png'
import ogcLogo from '../../assets/ogc-monitoring-logo.png'

/** The logos as absolute URLs: the frame's document has no base of its own. */
const logos = () => ({
  own: new URL(samadLogo, window.location.href).href,
  ogc: new URL(ogcLogo, window.location.href).href,
})

export default function MonthlyReport({ onLiveMap }) {
  const months = useMemo(() => monthOptions(), [])
  // The last finished month first, as Rai Track's does; this month (to date) is offered too.
  const [month, setMonth] = useState(months[1].key)
  const [run, setRun] = useState(null) // { month, at } once Run report is pressed
  const [busy, setBusy] = useState(null) // 'pdf' | 'jpeg' | null
  const [progress, setProgress] = useState('')
  const [saveError, setSaveError] = useState(null)

  const q = useQuery({
    queryKey: ['reports', 'monthly', run?.month, run?.at],
    queryFn: ({ signal }) => loadMonthFigures({ month: run.month, signal }),
    enabled: Boolean(run),
    retry: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })

  const doc = useMemo(() => (q.data ? monthlyReportHtml(q.data, { logos: logos(), now: run?.at }) : null), [q.data, run])
  const stale = Boolean(doc && run && q.data?.period?.key !== month)

  const save = async (format) => {
    if (!doc || busy) return
    setBusy(format); setSaveError(null); setProgress('')
    try {
      if (format === 'pdf') await saveHtmlPdf(doc.html, { filename: doc.filename, onProgress: setProgress })
      else await saveHtmlJpeg(doc.html, { filename: doc.filename.replace(/\.pdf$/, '.jpg'), onProgress: setProgress })
    } catch (e) {
      setSaveError(e?.message || 'The file could not be made.')
    } finally {
      setBusy(null); setProgress('')
    }
  }

  const p = q.data?.period
  return (
    <>
      <header className="rpt-head" data-tour="page-toolbar">
        <div className="rpt-pick">
          <label className="rpt-field">
            <span>Month</span>
            <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
          </label>
          <button type="button" className="rpt-btn rpt-btn--primary" disabled={q.isFetching}
                  onClick={() => setRun({ month, at: Date.now() })} aria-busy={q.isFetching}>
            <i className="ti ti-player-play" aria-hidden="true" /> {q.isFetching ? 'Running…' : 'Run report'}
          </button>
          <button type="button" className="rpt-btn rpt-btn--quiet rpt-away" onClick={onLiveMap}>
            <i className="ti ti-map-2" aria-hidden="true" /> Live Map
          </button>
        </div>

        {doc && <div className="rpt-bar">
          <div className="rpt-status" aria-live="polite">
            <span className="rpt-period">{p.label}{p.complete ? '' : ' (to date)'}</span>
            <dl className="rpt-figs">
              <div className="rpt-fig"><dt>Km</dt><dd>{Math.round(q.data.use.km).toLocaleString('en-GB')}</dd></div>
              <div className="rpt-fig"><dt>Incidents</dt><dd>{q.data.safety.total}</dd></div>
              <div className="rpt-fig"><dt>Hours breaches</dt><dd>{q.data.hours.total}</dd></div>
              <div className="rpt-fig"><dt>Units</dt><dd>{q.data.use.units}</dd></div>
            </dl>
            {p.countedFrom > 0 && <span className="rpt-quiet">Counted from {new Date(p.countedFrom + 3 * 3600e3).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</span>}
            {stale && <span className="rpt-edited">Another month is picked: Run report to show it</span>}
          </div>
          <div className="rpt-actions">
            <div className="rpt-save" role="group" aria-label="Download">
              <button type="button" className="rpt-btn rpt-btn--primary" onClick={() => save('pdf')} disabled={Boolean(busy)} aria-busy={busy === 'pdf'}>
                <i className="ti ti-file-type-pdf" aria-hidden="true" /> {busy === 'pdf' ? 'Making PDF…' : 'PDF'}
              </button>
              <button type="button" className="rpt-btn" onClick={() => save('jpeg')} disabled={Boolean(busy)} aria-busy={busy === 'jpeg'}
                      title="Every page in one image, for a WhatsApp group">
                <i className="ti ti-photo" aria-hidden="true" /> {busy === 'jpeg' ? 'Making JPEG…' : 'JPEG'}
              </button>
            </div>
          </div>
        </div>}
      </header>

      {saveError && <div className="rpt-error" role="alert">{saveError}</div>}
      {busy && progress && <div className="rpt-progress" role="status">{progress}…</div>}

      {!run ? (
        <EmptyNote icon="ti-calendar-stats" tone="info" title="Pick a Month and Run the Report">
          The monthly report for senior readers: incidents, driver hours, fleet use and system health. The server keeps the last 30 days of records, so an earlier month is counted from the first day still kept.
        </EmptyNote>
      ) : q.isError && !doc && /^No records are kept/.test(q.error?.message ?? '') ? (
        // Not a fault: the month is older than what the server keeps.
        <EmptyNote icon="ti-calendar-off" tone="info" title="Nothing Kept for That Month"
                   action={run.month !== months[0].key ? { label: `Run ${months[0].label}`, onClick: () => { setMonth(months[0].key); setRun({ month: months[0].key, at: Date.now() }) } } : null}>
          {q.error.message}
        </EmptyNote>
      ) : q.isError && !doc ? (
        <EmptyNote icon="ti-alert-triangle" tone="error" title="The Report Could Not Be Made"
                   action={{ label: 'Try again', onClick: () => q.refetch() }}>
          {q.error?.message ?? 'The server did not answer.'}
        </EmptyNote>
      ) : !doc ? (
        <EmptyNote icon="ti-loader-2" tone="busy" title="Making the Report">
          Reading the month&apos;s incidents, distances and driver hours.
        </EmptyNote>
      ) : (
        <div className="rpt-work">
          <iframe className={`mrp-frame${q.isFetching ? ' mrp-frame--stale' : ''}`} title={`Monthly report, ${p.label}`}
                  srcDoc={doc.html} sandbox="allow-same-origin" />
        </div>
      )}
    </>
  )
}
