const configuredApiUrl = import.meta.env.VITE_API_URL?.trim()
const productionApiUrl = 'https://finance-tracker-backend-j7n7.onrender.com'

export const apiBaseUrl =
  configuredApiUrl ||
  (import.meta.env.DEV ? 'http://localhost:4000' : productionApiUrl)
export const isBackendConfigured = Boolean(apiBaseUrl)
export const isDemoMode =
  import.meta.env.VITE_DEMO_MODE === 'true' ||
  (import.meta.env.DEV && !configuredApiUrl)
export const apiConfigError =
  'Set VITE_API_URL to the deployed Finance Tracker backend URL.'

export async function apiRequest(path, { method = 'GET', body, signal } = {}) {
  if (!apiBaseUrl) throw new Error(apiConfigError)

  const response = await fetch(`${apiBaseUrl.replace(/\/$/, '')}/api/v1${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  })

  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error('The backend returned an invalid response.')
  }
  if (!response.ok) {
    const error = new Error(
      payload?.error?.message || 'The request could not be completed.',
    )
    error.status = response.status
    throw error
  }
  return payload
}
