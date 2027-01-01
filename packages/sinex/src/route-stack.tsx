import {
  Activity,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { RouteViewport, useSystemNavigation, type SystemNavigation } from './system-navigation.js'

export interface RouteEntry<State> {
  readonly key: number
  readonly path: string
  readonly state: State
  readonly modal: boolean
}

export interface RouteController<State, Result = never> extends SystemNavigation {
  current(): RouteEntry<State>
  getSnapshot(): readonly RouteEntry<State>[]
  readonly signal: AbortSignal
  open(
    from: number,
    path: string,
    state: State,
    options?: { modal?: boolean; replace?: boolean; onResult?: (result: Result) => void },
  ): boolean
  update(from: number, state: State): boolean
  link(url: string): boolean
  back(from?: number, result?: Result): boolean
  bindHistory(target: Window): () => void
  checkpoint(): string
  dispose(): void
}

interface Options<State> {
  /** Include the account and application schema version in this value. */
  scope: string
  initial: State
  /** Validate application data and permissions again when restoring an untrusted checkpoint. */
  accept(path: string, state: unknown): state is State
  checkpoint?: string | null
  /** Only URLs under this exact scheme and authority may enter from the system. */
  origin?: string
  resolve?(path: string, query: Readonly<Record<string, string>>): State | undefined
  beforeBack?(entry: RouteEntry<State>): boolean
}

function parse(path: string) {
  if (!/^\/(?:[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*)?(?:\?[^#\\\x00-\x1f]*)?$/.test(path))
    throw new TypeError('Expected a local route')
  const at = path.indexOf('?')
  const query: Record<string, string> = Object.create(null)
  if (at >= 0) {
    for (const pair of path.slice(at + 1).split('&')) {
      const eq = pair.indexOf('=')
      if (eq <= 0) throw new TypeError('Invalid route query')
      const key = decodeURIComponent(pair.slice(0, eq))
      if (key in query) throw new TypeError('Duplicate route parameter')
      query[key] = decodeURIComponent(pair.slice(eq + 1))
    }
  }
  return { path: at < 0 ? path : path.slice(0, at), query }
}

/** An instance stack for one surface or tab. Multiple entries may share a URL. */
export function createRouteStack<State, Result = never>(
  options: Options<State>,
): RouteController<State, Result> {
  type Entry = RouteEntry<State>
  const { scope, origin, accept } = options
  if (!scope || (origin !== undefined && !/^[a-z][a-z0-9+.-]*:\/\/[a-z0-9.-]+$/.test(origin)))
    throw new TypeError('Invalid route scope or origin')
  const listeners = new Set<() => void>()
  const results = new Map<number, (result: Result) => void>()
  let serial = 1
  let stack: readonly Entry[] = [{ key: 1, path: '/', state: options.initial, modal: false }]
  const current = () => stack[stack.length - 1]!
  const notify = () => listeners.forEach((fn) => fn())
  let browser: Window | undefined
  let detach: (() => void) | undefined
  let closed = false
  let pending: { key: number; result?: Result } | undefined
  let active = new AbortController()
  // Restore only complete, ordered, validated stacks. Continuations are process-local.
  if (options.checkpoint) {
    try {
      const saved = JSON.parse(options.checkpoint)
      let previous = 0
      if (
        saved.version === 1 &&
        saved.scope === scope &&
        Array.isArray(saved.stack) &&
        saved.stack.length &&
        !saved.stack[0].modal &&
        saved.stack.every((item: Entry) => {
          if (
            !Number.isSafeInteger(item.key) ||
            item.key <= previous ||
            item.key >= Number.MAX_SAFE_INTEGER ||
            typeof item.modal !== 'boolean' ||
            typeof item.path !== 'string' ||
            !accept(item.path, item.state)
          )
            return false
          parse(item.path)
          previous = item.key
          return true
        })
      ) {
        stack = saved.stack
        serial = previous
      }
    } catch {
      // A rejected or corrupt checkpoint leaves the application at its safe root.
    }
  }
  const entries = [...stack]
  function move(next: readonly Entry[], result?: Result) {
    const top = current()
    const done = results.get(top.key)
    for (let i = next.length; i < stack.length; i++) results.delete(stack[i]!.key)
    const previous = active
    stack = next
    active = new AbortController()
    pending = undefined
    previous.abort()
    notify()
    if (!closed && result !== undefined && current().key === next[next.length - 1]!.key) done?.(result)
  }
  function open(
    from: number,
    path: string,
    state: State,
    {
      modal = false,
      replace = false,
      onResult,
    }: {
      modal?: boolean
      replace?: boolean
      onResult?: (result: Result) => void
    } = {},
  ) {
    if (closed || pending || current().key !== from) return false
    parse(path)
    if (!accept(path, state) || (replace && modal && stack.length === 1)) return false
    const next = { key: serial + 1, path, state, modal }
    const index = stack.length - Number(replace)
    // A rejected History write leaves the in-memory stack untouched.
    if (browser) {
      const history = browser.history
      const data = { ...history.state, sinex: { scope, key: next.key } }
      try {
        if (replace) history.replaceState(data, '', '#' + path)
        else history.pushState(data, '', '#' + path)
      } catch {
        return false
      }
    }
    serial++
    if (replace) results.delete(from)
    if (onResult) results.set(next.key, onResult)
    entries.length = index
    entries.push(next)
    move(entries.slice())
    return true
  }
  function link(url: string) {
    if (closed || !origin || !url.startsWith(origin + '/')) return false
    return local(url.slice(origin.length))
  }
  function local(path: string) {
    if (closed || pending || !options.resolve || current().path === path) return false
    let route: { path: string; query: Record<string, string> }
    try {
      route = parse(path)
    } catch {
      return false
    }
    const state = options.resolve(route.path, route.query)
    return state !== undefined && open(current().key, path, state)
  }
  function back(from = current().key, result?: Result) {
    if (
      closed ||
      pending ||
      stack.length === 1 ||
      from !== current().key ||
      options.beforeBack?.(current()) === false
    )
      return false
    if (browser) {
      pending = { key: from, result }
      try {
        browser.history.back()
      } catch {
        pending = undefined
        return false
      }
    } else {
      entries.length = stack.length - 1
      move(entries.slice(), result)
    }
    return true
  }
  function bindHistory(target: Window) {
    if (closed) throw new Error('Route stack is closed')
    if (browser) throw new Error('Route history is already attached')
    const { history, location } = target
    const initial = location.hash.slice(1)
    if (history.state?.sinex?.scope !== scope || history.state.sinex.key !== current().key) {
      for (const [i, entry] of stack.entries()) {
        const data = { ...history.state, sinex: { scope, key: entry.key } }
        if (i) history.pushState(data, '', '#' + entry.path)
        else history.replaceState(data, '', '#' + entry.path)
      }
    }
    browser = target
    if (initial && initial !== '/') local(initial)
    function pop() {
      const state = history.state?.sinex
      const index = state?.scope === scope ? entries.findIndex((e) => e.key === state.key) : -1
      if (index < 0) {
        pending = undefined
        const path = location.hash.slice(1)
        // A manual hash change already created a history entry.
        browser = undefined
        try {
          local(path)
        } finally {
          if (!closed) {
            browser = target
            history.replaceState(
              { ...history.state, sinex: { scope, key: current().key } },
              '',
              '#' + current().path,
            )
          }
        }
        return
      }
      const steps = index + 1 - stack.length
      if (!steps) {
        pending = undefined
        return
      }
      if (
        (!pending && steps < 0 && options.beforeBack?.(current()) === false) ||
        (steps > 0 && !entries.slice(stack.length, index + 1).every((e) => accept(e.path, e.state)))
      ) {
        history.go(-steps)
        return
      }
      const result = steps === -1 && pending?.key === current().key ? pending.result : undefined
      move(entries.slice(0, index + 1), result)
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key === 'Escape' &&
        !event.repeat &&
        !event.defaultPrevented &&
        !event.isComposing &&
        back()
      )
        event.preventDefault()
    }
    target.addEventListener('popstate', pop)
    target.addEventListener('keydown', escape)
    detach = () => {
      if (browser !== target) return
      target.removeEventListener('popstate', pop)
      target.removeEventListener('keydown', escape)
      browser = undefined
      pending = undefined
      detach = undefined
    }
    return detach
  }
  return {
    open,
    back,
    current,
    link,
    bindHistory,
    canBack: () => !closed && stack.length > 1,
    getSnapshot: () => stack,
    subscribe(listener: () => void) {
      if (closed) throw new Error('Route stack is closed')
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get signal() {
      return active.signal
    },
    update(from: number, state: State) {
      if (closed || current().key !== from || pending || !accept(current().path, state)) return false
      entries[stack.length - 1] = { ...current(), state }
      stack = entries.slice(0, stack.length)
      notify()
      return true
    },
    checkpoint: () => JSON.stringify({ version: 1, scope, stack }),
    dispose() {
      if (closed) return
      closed = true
      detach?.()
      notify()
      listeners.clear()
      results.clear()
      active.abort()
    },
  }
}

function RouteLayer({ modal, children }: { modal: boolean; children: ReactNode }) {
  const host = useContext(RouteViewport)
  const restore = useRef<(() => void) | undefined>(undefined)
  useLayoutEffect(() => {
    if (!host) return
    if (restore.current) restore.current()
    else host.enter(modal)
    return () => {
      restore.current = host.capture()
    }
  }, [host, modal])
  return children
}

/** React hides inactive subtrees from the host, including hit testing and accessibility. */
export function RouteStack<State, Result>({
  stack,
  keepAlive = true,
  children,
}: {
  stack: RouteController<State, Result>
  keepAlive?: boolean
  children: (entry: RouteEntry<State>) => ReactNode
}) {
  useSystemNavigation(stack)
  const entries = useSyncExternalStore(stack.subscribe, stack.getSnapshot, stack.getSnapshot)
  // After a cold restore the lower pages have state, but no mounted React trees to retain.
  // Let the first visit mount them in order instead of racing a background Activity render.
  const top = entries.length - 1
  const [first, setFirst] = useState(top)
  if (top < first) setFirst(top)
  return entries.map((entry, i) => {
    const visible = i === top
    return visible || (keepAlive && i >= first) ? (
      <Activity key={entry.key} mode={visible ? 'visible' : 'hidden'}>
        <RouteLayer modal={entry.modal}>{children(entry)}</RouteLayer>
      </Activity>
    ) : null
  })
}
