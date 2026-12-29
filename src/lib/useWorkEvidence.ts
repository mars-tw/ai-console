import { useCallback, useEffect, useRef, useState } from 'react'
import { isWorkStateFresh, readWorkStateOnce, type WorkState } from './workState'

/** Replace the legacy status polling in Console and Office. Only a visible,
 * current observation may animate a task or enable a history control. */
export function useWorkEvidence() {
  const [snapshot, setSnapshot] = useState<WorkState | null>(null)
  const [fresh, setFresh] = useState(false)
  const refreshRef = useRef<() => void>(() => {})
  const refresh = useCallback(() => refreshRef.current(), [])
  useEffect(() => {
    let active: AbortController | null = null
    let expiry: ReturnType<typeof setTimeout> | undefined
    let next: ReturnType<typeof setTimeout> | undefined
    function stop() {
      clearTimeout(next)
      clearTimeout(expiry)
      active?.abort()
      active = null
    }
    function read() {
      if (document.hidden || active) return
      clearTimeout(next)
      const request = new AbortController()
      active = request
      void readWorkStateOnce(request.signal).then(data => {
        if (active !== request || document.hidden || !isWorkStateFresh(data)) return
        clearTimeout(expiry)
        setSnapshot(data)
        setFresh(true)
        expiry = setTimeout(() => setFresh(false), Math.max(0, Date.parse(data.checkedAt) + data.validForMs - Date.now()))
      }).catch(() => { if (active === request) setFresh(false) }).finally(() => {
        if (active === request) {
          active = null
          next = setTimeout(read, 10000)
        }
      })
    }
    const visible = () => {
      stop()
      setFresh(false)
      if (!document.hidden) read()
    }
    refreshRef.current = visible
    document.addEventListener('visibilitychange', visible)
    read()
    return () => {
      stop()
      refreshRef.current = () => {}
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  return { snapshot, fresh, refresh }
}
