import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  apiBaseUrl,
  apiRequest,
  isBackendConfigured,
  isDemoMode,
} from '../data/apiClient.js'
import { AuthContext } from './authContext.js'

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [isLoading, setIsLoading] = useState(isBackendConfigured && !isDemoMode)
  const [sessionError, setSessionError] = useState('')

  useEffect(() => {
    if (!isBackendConfigured || isDemoMode) return undefined

    let active = true
    apiRequest('/auth/session')
      .then(({ data }) => {
        if (active) setSession(data?.user ? { user: data.user } : null)
      })
      .catch((error) => {
        if (!active) return
        if (error.status !== 401) {
          console.error('Unable to restore the Finance Tracker session.', error)
          setSessionError(error.message || 'Your session could not be restored.')
        }
        setSession(null)
      })
      .finally(() => {
        if (active) setIsLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  const signIn = useCallback(async (email, password) => {
    try {
      const { data } = await apiRequest('/auth/login', {
        method: 'POST',
        body: { email, password },
      })
      setSession(data.session)
      return { data, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }, [])

  const signUp = useCallback(async (email, password, metadata = {}) => {
    try {
      const { data } = await apiRequest('/auth/signup', {
        method: 'POST',
        body: { email, password, fullName: metadata.full_name || '' },
      })
      setSession(data.session)
      return { data, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }, [])

  const signOut = useCallback(async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: {} })
      setSession(null)
      return { error: null }
    } catch (error) {
      return { error }
    }
  }, [])

  const signInWithOAuth = useCallback(async (provider) => {
    if (!['google', 'apple'].includes(provider)) {
      return { error: new Error('Authentication provider is not supported.') }
    }
    if (!apiBaseUrl) return { error: new Error('The backend URL is not configured.') }
    window.location.assign(
      `${apiBaseUrl.replace(/\/$/, '')}/api/v1/auth/oauth/${provider}`,
    )
    return { error: null }
  }, [])

  const resetPasswordForEmail = useCallback(async (email) => {
    try {
      const result = await apiRequest('/auth/password/forgot', {
        method: 'POST',
        body: { email },
      })
      return { data: result.data, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }, [])

  const updatePassword = useCallback(async (password, resetToken = '') => {
    try {
      const result = await apiRequest(
        resetToken ? '/auth/password/reset' : '/auth/password/update',
        {
          method: 'POST',
          body: resetToken ? { password, token: resetToken } : { password },
        },
      )
      return { data: result.data, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }, [])

  const updateProfile = useCallback(async ({ fullName, email, avatarUrl }) => {
    try {
      const { data } = await apiRequest('/profile', {
        method: 'PUT',
        body: { fullName, email, avatarUrl },
      })
      if (data.user) setSession((current) => ({ ...current, user: data.user }))
      return { data, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }, [])

  const value = useMemo(
    () => ({
      isDemoMode,
      isLoading,
      isBackendConfigured,
      session,
      sessionError,
      signIn,
      signInWithOAuth,
      signOut,
      signUp,
      resetPasswordForEmail,
      updatePassword,
      updateProfile,
      user: session?.user || null,
    }),
    [
      isLoading,
      session,
      sessionError,
      signIn,
      signInWithOAuth,
      signOut,
      signUp,
      resetPasswordForEmail,
      updatePassword,
      updateProfile,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
