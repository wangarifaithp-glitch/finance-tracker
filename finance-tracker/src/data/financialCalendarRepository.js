import { sampleFinancialCalendarEvents } from './financialCalendarData.js'
import { apiRequest, isDemoMode } from './apiClient.js'

const storageKey = 'finance-tracker.financialCalendar.v1'
const eventTypeValues = [
  'bill',
  'rent',
  'payday',
  'subscription',
  'loan_payment',
  'savings_contribution',
  'recurring_expense',
  'reminder',
]
const recurrenceValues = ['none', 'daily', 'weekly', 'monthly', 'yearly']
const reminderValues = [null, 0, 1, 3, 7]

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing your financial calendar.')
}

function loadDemoEvents() {
  const saved = window.localStorage.getItem(storageKey)
  if (saved === null) return sampleFinancialCalendarEvents

  const parsed = JSON.parse(saved)
  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (event) =>
        event &&
        typeof event.id === 'string' &&
        typeof event.title === 'string' &&
        typeof event.eventDate === 'string' &&
        Array.isArray(event.completedDates),
    )
  ) {
    throw new Error('Saved calendar events have an unsupported format.')
  }
  return parsed
}

function saveDemoEvents(events) {
  window.localStorage.setItem(storageKey, JSON.stringify(events))
}

function mapEvent(row) {
  return {
    id: row.id,
    title: row.title,
    eventType: row.event_type,
    eventDate: row.event_date,
    amount: row.amount === null ? null : Number(row.amount),
    recurrence: row.recurrence,
    repeatUntil: row.repeat_until || '',
    remindBeforeDays:
      row.remind_before_days === null ? null : Number(row.remind_before_days),
    notes: row.notes || '',
    completedDates: row.completed_dates || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export async function getFinancialCalendarEvents({ userId, from, to, signal }) {
  if (!from || !to || from > to) {
    throw new Error('Choose a valid calendar date range.')
  }

  if (isDemoMode) {
    return loadDemoEvents()
      .filter(
        (event) =>
          event.eventDate <= to &&
          (event.recurrence !== 'none' || event.eventDate >= from) &&
          (!event.repeatUntil || event.repeatUntil >= from),
      )
      .sort((left, right) => left.eventDate.localeCompare(right.eventDate))
  }

  requireBackendUser(userId)
  const params = new URLSearchParams({ from, to })
  const { data } = await apiRequest(`/calendar-events?${params}`, { signal })
  return data.map(mapEvent)
}

export async function saveFinancialCalendarEvent(event, userId, previousEvent) {
  if (!event.title.trim()) throw new Error('Give this calendar event a title.')
  if (!event.eventDate) throw new Error('Choose a date for this event.')
  if (!eventTypeValues.includes(event.eventType)) {
    throw new Error('Choose a valid calendar event category.')
  }
  if (!recurrenceValues.includes(event.recurrence)) {
    throw new Error('Choose a valid recurrence option.')
  }
  if (!reminderValues.includes(event.remindBeforeDays)) {
    throw new Error('Choose a valid reminder option.')
  }
  if (
    event.amount !== null &&
    (!Number.isFinite(event.amount) || event.amount < 0)
  ) {
    throw new Error('Enter a valid event amount.')
  }
  if (event.repeatUntil && event.repeatUntil < event.eventDate) {
    throw new Error('The repeat-until date must be on or after the event date.')
  }

  if (isDemoMode) {
    const events = loadDemoEvents()
    const now = new Date().toISOString()
    const savedEvent = {
      ...event,
      id: previousEvent?.id || event.id || globalThis.crypto.randomUUID(),
      completedDates: previousEvent?.completedDates || [],
      createdAt: previousEvent?.createdAt || now,
      updatedAt: now,
    }
    const nextEvents = previousEvent
      ? events.map((item) => (item.id === previousEvent.id ? savedEvent : item))
      : [savedEvent, ...events]
    saveDemoEvents(nextEvents)
    return savedEvent
  }

  requireBackendUser(userId)
  const { data } = await apiRequest(
    previousEvent ? `/calendar-events/${previousEvent.id}` : '/calendar-events',
    {
      method: previousEvent ? 'PUT' : 'POST',
      body: {
        title: event.title.trim(),
        eventType: event.eventType,
        eventDate: event.eventDate,
        amount: event.amount,
        recurrence: event.recurrence,
        repeatUntil: event.repeatUntil || null,
        remindBeforeDays: event.remindBeforeDays,
        notes: event.notes.trim(),
      },
    },
  )
  return mapEvent(data)
}

export async function deleteFinancialCalendarEvent(event, userId) {
  if (isDemoMode) {
    saveDemoEvents(loadDemoEvents().filter((item) => item.id !== event.id))
    return
  }

  requireBackendUser(userId)
  await apiRequest(`/calendar-events/${event.id}`, { method: 'DELETE' })
}

export async function setFinancialCalendarOccurrencePaid(
  event,
  userId,
  occurrenceDate,
  isPaid,
) {
  if (isDemoMode) {
    const events = loadDemoEvents()
    const currentEvent = events.find((item) => item.id === event.id)
    if (!currentEvent) throw new Error('Calendar event not found.')
    const completedDates = new Set(currentEvent.completedDates)
    if (isPaid) completedDates.add(occurrenceDate)
    else completedDates.delete(occurrenceDate)
    saveDemoEvents(
      events.map((item) =>
        item.id === event.id
          ? {
              ...item,
              completedDates: Array.from(completedDates).sort(),
              updatedAt: new Date().toISOString(),
            }
          : item,
      ),
    )
    return
  }

  requireBackendUser(userId)
  await apiRequest(`/calendar-events/${event.id}/occurrences`, {
    method: 'PATCH',
    body: { date: occurrenceDate, isPaid },
  })
}
