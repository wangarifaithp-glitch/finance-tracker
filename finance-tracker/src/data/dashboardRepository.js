import { apiRequest, isDemoMode } from './apiClient.js'
import {
  monthlyBudget,
  savingsGoals,
  spendingByRange,
  summaryCards,
  transactions,
} from './dashboardData.js'

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing dashboard data.')
}

export async function getDashboardData(userId, signal) {
  if (isDemoMode) {
    return {
      summaryCards,
      spendingByRange,
      monthlyBudget,
      savingsGoals,
      transactions,
    }
  }
  requireBackendUser(userId)
  const { data } = await apiRequest('/dashboard', { signal })
  return data
}
