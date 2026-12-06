import { sampleMoneyJournalEntries } from './moneyJournalData.js'
import { apiRequest, isDemoMode } from './apiClient.js'

const storageKey = 'finance-tracker.moneyJournal.v1'
export const JOURNAL_PAGE_SIZE = 10

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing your money journal.')
}

function isJournalEntryList(value) {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        entry &&
        typeof entry.id === 'string' &&
        typeof entry.title === 'string' &&
        typeof entry.entryDate === 'string' &&
        typeof entry.reflection === 'string' &&
        typeof entry.financialWin === 'string' &&
        typeof entry.lesson === 'string' &&
        Array.isArray(entry.tags),
    )
  )
}

function loadDemoEntries() {
  const saved = window.localStorage.getItem(storageKey)
  if (saved === null) return sampleMoneyJournalEntries

  const parsed = JSON.parse(saved)
  if (!isJournalEntryList(parsed)) {
    throw new Error('Saved journal entries have an unsupported format.')
  }
  return parsed
}

function saveDemoEntries(entries) {
  window.localStorage.setItem(storageKey, JSON.stringify(entries))
}

function mapEntry(row) {
  return {
    id: row.id,
    title: row.title,
    entryDate: row.entry_date,
    reflection: row.reflection || '',
    financialWin: row.financial_win || '',
    lesson: row.lesson || '',
    tags: row.tags || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function matchesSearch(entry, query) {
  if (!query) return true
  const searchableText = [
    entry.title,
    entry.reflection,
    entry.financialWin,
    entry.lesson,
    ...entry.tags,
  ]
    .join(' ')
    .toLocaleLowerCase()
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => searchableText.includes(term))
}

export async function getMoneyJournalEntries({
  userId,
  search = '',
  from = '',
  to = '',
  page = 1,
  signal,
}) {
  if (!Number.isInteger(page) || page < 1) {
    throw new Error('Choose a valid journal page.')
  }
  if (from && to && from > to) {
    throw new Error('The start date must be on or before the end date.')
  }

  if (isDemoMode) {
    const query = search.trim()
    const entries = loadDemoEntries()
      .filter((entry) => (!from || entry.entryDate >= from) && (!to || entry.entryDate <= to))
      .filter((entry) => matchesSearch(entry, query))
      .sort((left, right) =>
        right.entryDate.localeCompare(left.entryDate) ||
        right.createdAt.localeCompare(left.createdAt),
      )
    const start = (page - 1) * JOURNAL_PAGE_SIZE
    return {
      entries: entries.slice(start, start + JOURNAL_PAGE_SIZE),
      totalCount: entries.length,
      hasNext: start + JOURNAL_PAGE_SIZE < entries.length,
    }
  }

  requireBackendUser(userId)
  const params = new URLSearchParams({
    search: search.trim(),
    page: String(page),
  })
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const { data } = await apiRequest(`/money-journal?${params}`, { signal })
  return {
    entries: data.entries.map(mapEntry),
    totalCount: data.totalCount,
    hasNext: data.hasNext,
  }
}

export async function saveMoneyJournalEntry(entry, userId, previousEntry) {
  if (isDemoMode) {
    const entries = loadDemoEntries()
    const now = new Date().toISOString()
    const savedEntry = {
      ...entry,
      id: previousEntry?.id || entry.id || globalThis.crypto.randomUUID(),
      createdAt: previousEntry?.createdAt || now,
      updatedAt: now,
    }
    const nextEntries = previousEntry
      ? entries.map((item) => (item.id === previousEntry.id ? savedEntry : item))
      : [savedEntry, ...entries]
    saveDemoEntries(nextEntries)
    return savedEntry
  }

  requireBackendUser(userId)
  const { data } = await apiRequest(
    previousEntry ? `/money-journal/${previousEntry.id}` : '/money-journal',
    {
      method: previousEntry ? 'PUT' : 'POST',
      body: {
        title: entry.title.trim(),
        entryDate: entry.entryDate,
        reflection: entry.reflection.trim(),
        financialWin: entry.financialWin.trim(),
        lesson: entry.lesson.trim(),
        tags: entry.tags,
      },
    },
  )
  return mapEntry(data)
}

export async function deleteMoneyJournalEntry(entry, userId) {
  if (isDemoMode) {
    saveDemoEntries(loadDemoEntries().filter((item) => item.id !== entry.id))
    return
  }

  requireBackendUser(userId)
  await apiRequest(`/money-journal/${entry.id}`, { method: 'DELETE' })
}
