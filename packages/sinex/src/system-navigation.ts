import { createContext, useContext, useLayoutEffect } from 'react'

export interface SystemNavigation {
  back(): void
  link(url: string): void
  canBack(): boolean
  subscribe(update: () => void): () => void
}

export const NavigationHost = createContext<((owner: SystemNavigation) => () => void) | null>(null)

/** Mount one owner in the active navigation domain. Other routers can implement this directly. */
export function useSystemNavigation(owner: SystemNavigation) {
  const attach = useContext(NavigationHost)
  useLayoutEffect(() => attach?.(owner), [attach, owner])
}
