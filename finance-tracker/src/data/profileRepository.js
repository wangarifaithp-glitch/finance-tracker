import { apiRequest, isDemoMode } from './apiClient.js'

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing your profile.')
}

export async function getProfile(userId) {
  if (isDemoMode) {
    try {
      return JSON.parse(window.localStorage.getItem('finance-tracker.profile.v1') || 'null')
    } catch {
      return null
    }
  }
  requireBackendUser(userId)
  const { data } = await apiRequest('/profile')
  return data
}

export async function saveProfile(userId, profile) {
  if (isDemoMode) {
    window.localStorage.setItem('finance-tracker.profile.v1', JSON.stringify(profile))
    return profile
  }
  requireBackendUser(userId)
  const { data } = await apiRequest('/profile', {
    method: 'PUT',
    body: {
      fullName: profile.fullName,
      avatarUrl: profile.avatarUrl || null,
      currency: profile.currency,
      dateFormat: profile.dateFormat,
      theme: profile.theme,
    },
  })
  return data.profile
}
