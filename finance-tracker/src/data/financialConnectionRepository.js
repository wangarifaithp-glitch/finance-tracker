import { apiRequest, isDemoMode } from './apiClient.js'

export const providerCatalog = [
  { id: 'mpesa', name: 'M-Pesa', category: 'Mobile Money', type: 'Mobile money', status: 'not_configured', currency: 'KES' },
  { id: 'equity', name: 'Equity Bank', category: 'Banks', type: 'Bank', status: 'not_configured', currency: 'KES' },
  { id: 'kcb', name: 'KCB Bank', category: 'Banks', type: 'Bank', status: 'not_configured', currency: 'KES' },
  { id: 'cooperative', name: 'Co-operative Bank', category: 'Banks', type: 'Bank', status: 'not_configured', currency: 'KES' },
  { id: 'visa', name: 'Visa', category: 'Cards', type: 'Card network', status: 'not_configured', currency: 'KES' },
  { id: 'mastercard', name: 'Mastercard', category: 'Cards', type: 'Card network', status: 'not_configured', currency: 'KES' },
  { id: 'paypal', name: 'PayPal', category: 'Digital Wallets', type: 'Digital wallet', status: 'not_configured', currency: 'USD' },
  { id: 'other', name: 'International provider', category: 'International', type: 'Financial provider', status: 'not_configured', currency: 'KES' },
]

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing financial connections.')
}

export async function getFinancialConnections(userId, signal) {
  if (isDemoMode) return []

  requireBackendUser(userId)
  const { data } = await apiRequest('/connections', { signal })
  return data || []
}

export async function getFinancialSyncEvents(userId, signal) {
  if (isDemoMode) return []

  requireBackendUser(userId)
  const { data } = await apiRequest('/connections/sync-events', { signal })
  return data || []
}

export async function getConnectedAccounts(userId, signal) {
  if (isDemoMode) return []

  requireBackendUser(userId)
  const { data } = await apiRequest('/connections/connected-accounts', { signal })
  return data || []
}

export async function disconnectFinancialConnection(connectionId, userId) {
  if (isDemoMode) throw new Error('Demo mode cannot disconnect a live provider.')
  requireBackendUser(userId)
  await apiRequest(`/connections/${connectionId}`, { method: 'DELETE' })
}

export async function synchronizeFinancialConnection(connectionId) {
  const { data } = await apiRequest(`/connections/${connectionId}/sync`, {
    method: 'POST',
  })
  return data
}
