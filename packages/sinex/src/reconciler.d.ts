// Only the reconciler ABI used by Sinex. Keep the runtime version pinned and test all callbacks.
declare module 'react-reconciler' {
  import type { ReactNode } from 'react'
  type Root = object
  export default function makeRenderer(host: object): {
    injectIntoDevTools(): boolean
    createContainer(
      container: object,
      tag: number,
      callbacks: null,
      strict: boolean,
      override: null,
      prefix: string,
      fatal: (e: Error) => void,
      caught: (e: Error) => void,
      recoverable: (e: Error) => void,
      indicator: () => void,
    ): Root
    updateContainerSync(element: ReactNode, root: Root, parent: null, cb: null): void
    flushSyncWork(): void
    flushSyncFromReconciler(callback: () => void): void
  }
}
