import { toLocalNoon } from './dates'

// "On this day": milestones from today's month and day, most recent first. A
// month-precision one counts all month; a year-precision one never does.
//
// Read the dates through toLocalNoon. They are stored as midnight UTC, which
// in the Americas is still the evening before, so plain getDate() / getMonth()
// / getFullYear() listed tomorrow's milestones and missed today's. The widgets
// follow the same rule (isOnThisDay in WidgetData.kt and WidgetModel.swift).
export function onThisDayMilestones(milestones, now = new Date()) {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return milestones.filter(m => {
    if (m.date_precision === 'year') return false
    const date = toLocalNoon(m.date)
    if (date >= tomorrow || date.getMonth() !== now.getMonth()) return false
    return m.date_precision === 'month' || date.getDate() === now.getDate()
  }).sort((a, b) => new Date(b.date) - new Date(a.date))
}

// Calendar years between a milestone's year and this one.
export function yearsAgo(dateStr, now = new Date()) {
  return now.getFullYear() - toLocalNoon(dateStr).getFullYear()
}
