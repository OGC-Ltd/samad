// An HTML report of fixed A4 pages (each a `.page`, lib/monthlyReportDoc) into a PDF or a
// JPEG, in the browser: the document is laid out in an off-screen frame and each page is
// drawn as one image. Rai Track's route for its Monthly report (its api/letterheadPdf), so the
// two come out alike. The server's letterhead reports (api/reportDocs) do not come this way.

const PDF_SCALE = 2.2
const JPEG_SCALE = 1.5
const JPEG_QUALITY = 0.88
/** Lets the browser paint between pages, so it stays responsive and the progress shows. */
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0))

/** The pages drawn to canvases. */
async function drawPages(html, { scale, onProgress }) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;height:1300px;border:0;'
  try {
    await new Promise((resolve, reject) => {
      frame.onload = resolve
      frame.onerror = () => reject(new Error('The report pages could not be laid out.'))
      frame.srcdoc = html
      document.body.appendChild(frame)
    })
    const doc = frame.contentDocument
    await Promise.all([...doc.images].map((img) => (img.complete ? null : img.decode().catch(() => null))))
    await doc.fonts?.ready
    const pages = [...doc.querySelectorAll('.page')]
    const { default: html2canvas } = await import('html2canvas')
    const out = []
    for (let i = 0; i < pages.length; i++) {
      onProgress?.(`Drawing page ${i + 1} of ${pages.length}`)
      await breathe()
      const own = pages[i]
      out.push(await html2canvas(own, {
        scale, backgroundColor: '#ffffff', useCORS: true, logging: false,
        // Only this page: copying every page for each one made a long report slow
        ignoreElements: (el) => el !== own && el.classList?.contains('page'),
      }))
    }
    return out
  } finally {
    frame.remove()
  }
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** The pages as an A4 portrait PDF, saved. */
export async function saveHtmlPdf(html, { filename, onProgress }) {
  const pages = await drawPages(html, { scale: PDF_SCALE, onProgress })
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  onProgress?.('Saving the PDF')
  for (let i = 0; i < pages.length; i++) {
    if (i > 0) pdf.addPage('a4', 'portrait')
    pdf.addImage(pages[i].toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297)
    pages[i].width = 0 // free each page once it is in the PDF
    await breathe()
  }
  pdf.save(filename)
}

/** Every page, one under the other, in one JPEG: for a WhatsApp group. */
export async function saveHtmlJpeg(html, { filename, onProgress }) {
  const pages = await drawPages(html, { scale: JPEG_SCALE, onProgress })
  if (!pages.length) return
  onProgress?.('Saving the JPEG')
  const gap = 12
  const width = Math.max(...pages.map((p) => p.width))
  const height = pages.reduce((h, p) => h + p.height, 0) + gap * (pages.length - 1)
  const sheet = document.createElement('canvas')
  sheet.width = width
  sheet.height = height
  const g = sheet.getContext('2d')
  g.fillStyle = '#8a8f96'
  g.fillRect(0, 0, width, height)
  let y = 0
  for (const p of pages) {
    g.drawImage(p, 0, y)
    y += p.height + gap
    p.width = 0
  }
  const blob = await new Promise((resolve, reject) => sheet.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be made.'))), 'image/jpeg', JPEG_QUALITY))
  sheet.width = 0
  saveBlob(blob, filename)
}
