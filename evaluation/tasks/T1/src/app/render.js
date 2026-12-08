import { formatText } from '../lib/text.js'
import { formatDate } from '../util/format.js'

export function renderReport(rows) {
  return rows.map(row => `${formatDate(row.at)}: ${formatText(row.value)}`).join('\n')
}
