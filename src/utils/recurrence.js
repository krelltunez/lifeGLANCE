// Expand an annual recurrence into per-year Date instances.
// Returns an array of Date objects from baseDate's year to endYear (clamped to base+99).
// Dates are stored as midnight UTC, so the year is read and set in UTC: in local
// time a January 1 series got an extra year west of UTC, and one near a clock
// change could land a day early in some years.
export function expandAnnualDates(baseDate, requestedEndYear) {
  const base    = baseDate instanceof Date ? baseDate : new Date(baseDate)
  const baseYear = base.getUTCFullYear()
  const endYear  = Math.max(baseYear, Math.min(requestedEndYear, baseYear + 99))
  const dates    = []
  for (let y = baseYear; y <= endYear; y++) {
    const d = new Date(base)
    d.setUTCFullYear(y)
    dates.push(d)
  }
  return dates
}
