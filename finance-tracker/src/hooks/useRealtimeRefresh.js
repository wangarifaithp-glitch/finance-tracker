import { useEffect, useRef } from 'react'
import { isDemoMode } from '../data/apiClient.js'

export function useRealtimeRefresh(userId, tableNames, onChange) {
  const tableKey = Array.from(tableNames).sort().join('|')
  const changeRef = useRef(onChange)

  useEffect(() => {
    changeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    const tables = tableKey ? tableKey.split('|') : []
    if (isDemoMode || !userId || !tables.length) {
      return undefined
    }

    const intervalId = window.setInterval(() => changeRef.current(), 30000)
    return () => window.clearInterval(intervalId)
  }, [tableKey, userId])
}
