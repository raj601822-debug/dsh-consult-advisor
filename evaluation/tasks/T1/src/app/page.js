import { renderReport } from './render.js'

export function renderPage(rows) {
  return `<section>\n${renderReport(rows)}\n</section>`
}
