import { useCallback, useEffect, useRef, useState } from 'react'
import { useRuntime } from './components.js'
import type { Runtime } from '../runtime.js'

interface Preference {
  runtime: Runtime
  key: string
  value: string | null
  error?: unknown
}

/**
 * Optimistic, per-component string preference. A late read cannot overwrite a user's
 * newer choice. Missing capabilities keep the state local to this mounted component.
 */
export function usePreference(key: string, fallback: string) {
  const runtime = useRuntime()
  const [record, update] = useState<Preference>()
  const version = useRef(0)
  const current = record?.runtime === runtime && record.key === key ? record : undefined
  const supported = runtime.supports('storage.get') && runtime.supports('storage.set')
  useEffect(() => {
    if (!supported) return
    let alive = true
    const token = version.current
    function apply(value: string | null, error?: unknown) {
      if (alive && token === version.current) update({ key, runtime, value, error })
    }
    runtime.invoke('storage.get', { key }).then(
      (v) => apply(v),
      (error) => apply(null, error),
    )
    return () => {
      alive = false
    }
  }, [key, runtime, supported])
  const setValue = useCallback(
    (value: string) => {
      const next = { key, runtime, value }
      version.current++
      update(next)
      if (supported)
        runtime.invoke('storage.set', { key, value }).catch((error) => {
          update((prev) => (prev === next ? { ...next, error } : prev))
        })
    },
    [runtime, key, supported],
  )
  return {
    value: current?.value ?? fallback,
    setValue,
    ready: !!current || !supported,
    error: current?.error,
  }
}
