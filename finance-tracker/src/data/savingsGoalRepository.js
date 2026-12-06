import { sampleSavingsGoals } from './savingsGoalData.js'
import { apiRequest, isDemoMode } from './apiClient.js'

const storageKey = 'finance-tracker.savingsGoals.v1'
const historyPageSize = 20

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing savings goals.')
}

function isGoalList(value) {
  return (
    Array.isArray(value) &&
    value.every(
      (goal) =>
        goal &&
        typeof goal.id === 'string' &&
        typeof goal.title === 'string' &&
        typeof goal.targetAmount === 'number' &&
        typeof goal.savedAmount === 'number' &&
        Array.isArray(goal.history),
    )
  )
}

function loadDemoGoals() {
  const saved = window.localStorage.getItem(storageKey)
  if (saved === null) return sampleSavingsGoals

  const parsed = JSON.parse(saved)
  if (!isGoalList(parsed)) {
    throw new Error('Saved savings goals have an unsupported format.')
  }
  return parsed
}

function saveDemoGoals(goals) {
  window.localStorage.setItem(storageKey, JSON.stringify(goals))
}

function mapGoal(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    targetAmount: Number(row.target_amount),
    savedAmount: Number(row.saved_amount),
    deadline: row.deadline || '',
    icon: row.icon,
    color: row.color,
    history: [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapHistoryRow(row) {
  return {
    id: row.id,
    movement: row.movement,
    amount: Number(row.amount),
    note: row.note,
    createdAt: row.created_at,
  }
}

export async function getSavingsGoals(userId, signal) {
  if (isDemoMode) return loadDemoGoals()

  requireBackendUser(userId)
  const { data } = await apiRequest('/savings-goals', { signal })
  return (data || []).map(mapGoal)
}

export async function saveSavingsGoal(goal, userId, previousGoal) {
  if (isDemoMode) {
    const goals = loadDemoGoals()
    const savedGoal = {
      ...goal,
      id: previousGoal?.id || goal.id || globalThis.crypto.randomUUID(),
      savedAmount: previousGoal?.savedAmount || 0,
      history: previousGoal?.history || [],
    }
    const nextGoals = previousGoal
      ? goals.map((item) => (item.id === previousGoal.id ? savedGoal : item))
      : [savedGoal, ...goals]
    saveDemoGoals(nextGoals)
    return savedGoal
  }

  requireBackendUser(userId)
  const { data } = await apiRequest(
    previousGoal ? `/savings-goals/${previousGoal.id}` : '/savings-goals',
    {
      method: previousGoal ? 'PUT' : 'POST',
      body: {
        title: goal.title,
        category: goal.category,
        targetAmount: goal.targetAmount,
        deadline: goal.deadline || null,
        icon: goal.icon,
        color: goal.color,
      },
    },
  )
  return mapGoal(data)
}

export async function deleteSavingsGoal(goal, userId) {
  if (isDemoMode) {
    saveDemoGoals(loadDemoGoals().filter((item) => item.id !== goal.id))
    return
  }

  requireBackendUser(userId)
  await apiRequest(`/savings-goals/${goal.id}`, { method: 'DELETE' })
}

export async function recordSavingsGoalMovement(
  goal,
  userId,
  movement,
  amount,
  note,
) {
  if (!['contribution', 'withdrawal'].includes(movement)) {
    throw new Error('Choose a valid savings goal action.')
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Enter an amount greater than zero.')
  }

  if (isDemoMode) {
    const goals = loadDemoGoals()
    const currentGoal = goals.find((item) => item.id === goal.id)
    if (!currentGoal) throw new Error('Savings goal not found.')
    if (movement === 'withdrawal' && amount > currentGoal.savedAmount) {
      throw new Error('You cannot withdraw more than the amount saved.')
    }

    const updatedGoal = {
      ...currentGoal,
      savedAmount:
        currentGoal.savedAmount + (movement === 'contribution' ? amount : -amount),
      history: [
        {
          id: globalThis.crypto.randomUUID(),
          movement,
          amount,
          note,
          createdAt: new Date().toISOString(),
        },
        ...currentGoal.history,
      ],
    }
    saveDemoGoals(goals.map((item) => (item.id === goal.id ? updatedGoal : item)))
    return {
      completedNow:
        movement === 'contribution' &&
        currentGoal.savedAmount < currentGoal.targetAmount &&
        updatedGoal.savedAmount >= currentGoal.targetAmount,
    }
  }

  requireBackendUser(userId)
  const { data } = await apiRequest(`/savings-goals/${goal.id}/movements`, {
    method: 'POST',
    body: { movement, amount, note },
  })
  return { completedNow: Boolean(data.completedNow) }
}

export async function getSavingsGoalHistory(
  goal,
  userId,
  page = 1,
  signal,
) {
  if (isDemoMode) {
    const start = (page - 1) * historyPageSize
    const history = [...goal.history].sort((left, right) =>
      right.createdAt.localeCompare(left.createdAt),
    )
    return {
      entries: history.slice(start, start + historyPageSize),
      totalCount: history.length,
      hasNext: start + historyPageSize < history.length,
    }
  }

  requireBackendUser(userId)
  const { data } = await apiRequest(
    `/savings-goals/${goal.id}/history?page=${page}`,
    { signal },
  )
  return {
    entries: data.entries.map(mapHistoryRow),
    totalCount: data.totalCount,
    hasNext: data.hasNext,
  }
}
