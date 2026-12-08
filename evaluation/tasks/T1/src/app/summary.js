import { daysBetween } from '../lib/date.js'

export function summarize(period) {
  return `${period.from} ~ ${period.to}: ${daysBetween(period.from, period.to)} days`
}
