import { apiRequest, isDemoMode } from './apiClient.js'

const STORAGE_KEY = 'finance-tracker.budgets.v1'

const demoBudgets = [
  { id: 'demo-groceries', name: 'Groceries', amount: 15000, spent: 12300, warningPercentage: 85, periodMonth: '2026-11-01', categoryId: null },
  { id: 'demo-transport', name: 'Transport', amount: 8000, spent: 4800, warningPercentage: 85, periodMonth: '2026-11-01', categoryId: null },
]

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing budgets.')
}

export async function getBudgets(userId, periodMonth, signal) {
  if (isDemoMode) {
    try {
      return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null') || demoBudgets
    } catch {
      return demoBudgets
    }
  }
  requireBackendUser(userId)
  const { data } = await apiRequest(
    `/budgets?month=${encodeURIComponent(periodMonth)}`,
    { signal },
  )

  return (data || []).map((row) => {
    return {
      id: row.id,
      name: row.name,
      amount: Number(row.amount),
      spent: Number(row.spent),
      warningPercentage: row.warning_percentage,
      periodMonth: row.period_month,
      categoryId: row.category_id,
    }
  })
}

export async function getCategories(userId, signal) {
  if (isDemoMode) {
    return [
      { id: 'groceries', name: 'Food & Drinks', type: 'expense' },
      { id: 'transport', name: 'Transport', type: 'expense' },
      { id: 'bills', name: 'Bills', type: 'expense' },
      { id: 'shopping', name: 'Shopping', type: 'expense' },
    ]
  }
  requireBackendUser(userId)
  const { data } = await apiRequest('/categories?type=expense', { signal })
  return data || []
}

export async function saveBudget(budget, userId, previousBudget) {
  if (isDemoMode) {
    const budgets = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null') || demoBudgets
    const saved = {
      ...budget,
      id: previousBudget?.id || globalThis.crypto.randomUUID(),
    }
    const next = previousBudget
      ? budgets.map((item) => (item.id === previousBudget.id ? saved : item))
      : [saved, ...budgets]
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    return saved
  }
  requireBackendUser(userId)
  const { data } = await apiRequest(
    previousBudget ? `/budgets/${previousBudget.id}` : '/budgets',
    {
      method: previousBudget ? 'PUT' : 'POST',
      body: {
        name: budget.name,
        amount: budget.amount,
        periodMonth: budget.periodMonth,
        warningPercentage: budget.warningPercentage,
        categoryId: budget.categoryId || null,
      },
    },
  )
  return { ...budget, id: data.id }
}

export async function deleteBudget(budget, userId) {
  if (isDemoMode) {
    const budgets = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null') || demoBudgets
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(budgets.filter((item) => item.id !== budget.id)))
    return
  }
  requireBackendUser(userId)
  await apiRequest(`/budgets/${budget.id}`, { method: 'DELETE' })
}
