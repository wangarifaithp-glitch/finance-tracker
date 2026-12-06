import { apiRequest, isDemoMode } from './apiClient.js'
import { loadNotifications as loadDemoNotifications } from './notificationStorage.js'

function requireBackendUser(userId) {
  if (!userId) throw new Error('Sign in before accessing notifications.')
}

export async function getNotifications(userId, signal) {
  if (isDemoMode) return loadDemoNotifications()
  requireBackendUser(userId)
  const { data } = await apiRequest('/notifications', { signal })
  return (data || []).map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    message: row.message,
    icon: row.icon,
    read: row.is_read,
    time: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      .format(new Date(row.created_at)),
  }))
}

export async function markNotificationRead(notificationId, userId) {
  if (isDemoMode) return
  requireBackendUser(userId)
  await apiRequest(`/notifications/${notificationId}/read`, { method: 'PATCH' })
}

export async function markAllNotificationsRead(userId) {
  if (isDemoMode) return
  requireBackendUser(userId)
  await apiRequest('/notifications/read-all', { method: 'PATCH' })
}

export async function deleteNotificationById(notificationId, userId) {
  if (isDemoMode) return
  requireBackendUser(userId)
  await apiRequest(`/notifications/${notificationId}`, { method: 'DELETE' })
}
