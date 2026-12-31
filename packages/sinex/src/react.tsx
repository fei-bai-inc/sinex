import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
  type CSSProperties,
} from 'react'
import { createRuntime, type Runtime } from './runtime.js'

const RuntimeContext = createContext<Runtime | null>(null)
let browserRuntime: Runtime | undefined
function defaultRuntime() {
  if (typeof window === 'undefined') return createRuntime()
  return (browserRuntime ??= createRuntime())
}

export type Theme = 'light' | 'dark' | 'system'
export type Tokens = Partial<
  Record<
    | 'accent'
    | 'on-accent'
    | 'surface'
    | 'text'
    | 'muted'
    | 'line'
    | 'radius'
    | 'font'
    | 'control-height',
    string
  >
>
export interface ProviderProps {
  runtime?: Runtime
  theme?: Theme
  tokens?: Tokens
  children?: ReactNode
  className?: string
  dir?: 'ltr' | 'rtl' | 'auto'
}

export function SinexProvider({
  runtime,
  theme = 'system',
  tokens,
  children,
  className = '',
  dir,
}: ProviderProps) {
  const value = useMemo(() => runtime ?? defaultRuntime(), [runtime])
  const style = useMemo(
    () =>
      tokens &&
      (Object.fromEntries(
        Object.entries(tokens).map(([key, v]) => ['--sx-' + key, v]),
      ) as CSSProperties),
    [tokens],
  )
  return (
    <RuntimeContext.Provider value={value}>
      <div className={'sx-root ' + className} dir={dir} data-sx-theme={theme} style={style}>
        {children}
      </div>
    </RuntimeContext.Provider>
  )
}

export function useRuntime(): Runtime {
  const runtime = useContext(RuntimeContext)
  return useMemo(() => runtime ?? defaultRuntime(), [runtime])
}

const emptySubscribe = () => () => {}
export function useMedia(query: string, serverValue = false) {
  const media = useMemo(
    () => (typeof window === 'undefined' ? undefined : window.matchMedia?.(query)),
    [query],
  )
  const subscribe = useMemo(
    () =>
      media
        ? (notify: () => void) => {
            media.addEventListener('change', notify)
            return () => media.removeEventListener('change', notify)
          }
        : emptySubscribe,
    [media],
  )
  return useSyncExternalStore(
    subscribe,
    () => media?.matches ?? serverValue,
    () => serverValue,
  )
}

const subscribeState = (notify: () => void) => {
  document.addEventListener('visibilitychange', notify)
  window.addEventListener('online', notify)
  window.addEventListener('offline', notify)
  return () => {
    document.removeEventListener('visibilitychange', notify)
    window.removeEventListener('online', notify)
    window.removeEventListener('offline', notify)
  }
}

export function useAppState() {
  const flags = useSyncExternalStore(
    subscribeState,
    () => (document.hidden ? 0 : 1) | (navigator.onLine ? 2 : 0),
    () => 3,
  )
  return useMemo(() => ({ active: !!(flags & 1), online: !!(flags & 2) }), [flags])
}
