// The Monthly report's figures (server/report_monthly.go). The page lays them
// out (lib/monthlyReportDoc) and makes the PDF and JPEG itself (utils/letterheadPdf).

import { apiFetch } from '../services/api'

const ORG = 'samad'

/**
 * One month's figures.
 * @param {{ month: string, signal?: AbortSignal }} o  month "YYYY-MM"
 */
export async function loadMonthFigures({ month, signal }) {
  const q = new URLSearchParams({ org: ORG, month })
  const res = await apiFetch(`/api/v1/reports/monthly/figures?${q}`, signal ? { signal } : undefined)
  return res?.data ?? null
}
