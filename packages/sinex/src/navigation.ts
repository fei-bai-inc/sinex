import { useSyncExternalStore } from 'react'
export { createRouteStack, RouteStack, type RouteController, type RouteEntry } from './route-stack.js'
export { useSystemNavigation, type SystemNavigation } from './system-navigation.js'

export interface Navigation {
  getSnapshot(): string
  getServerSnapshot(): string
  subscribe(notify: () => void): () => void
  push(path: string): void
  replace(path: string): void
  back(): void
}

function check(path: string) {
  if (!path.startsWith('/') || path.startsWith('//') || /[#\\\x00-\x1f]/.test(path)) {
    throw new TypeError('Expected a local path starting with a single /')
  }
  return path
}

export function createNavigation({
  initial = '/',
  mode = 'hash',
}: {
  initial?: string
  mode?: 'hash' | 'memory'
} = {}): Navigation {
  check(initial)
  const target = mode === 'hash' && typeof window !== 'undefined' ? window : null
  const stack = [initial]
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((fn) => fn())
  const getSnapshot = () => {
    if (!target) return stack[stack.length - 1]!
    const path = target.location.hash.slice(1)
    try {
      return check(path)
    } catch {
      return initial
    }
  }
  function navigate(path: string, replace: boolean) {
    if (check(path) === getSnapshot() && replace) return
    if (target) {
      const url = '#' + path
      if (replace) target.history.replaceState(target.history.state, '', url)
      else target.history.pushState(null, '', url)
    } else if (replace) stack[stack.length - 1] = path
    else stack.push(path)
    notify()
  }
  return {
    getSnapshot,
    getServerSnapshot: () => initial,
    subscribe(listener) {
      if (!listeners.size) {
        target?.addEventListener('hashchange', notify)
        target?.addEventListener('popstate', notify)
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          target?.removeEventListener('hashchange', notify)
          target?.removeEventListener('popstate', notify)
        }
      }
    },
    push: (path) => navigate(path, false),
    replace: (path) => navigate(path, true),
    back() {
      if (target) target.history.back()
      else if (stack.length > 1) {
        stack.pop()
        notify()
      }
    },
  }
}

export function usePath(navigation: Navigation) {
  return useSyncExternalStore(
    navigation.subscribe,
    navigation.getSnapshot,
    navigation.getServerSnapshot,
  )
}
