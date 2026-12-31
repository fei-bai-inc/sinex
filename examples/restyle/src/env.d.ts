interface ImportMeta {
  hot?: { dispose(cleanup: () => void): void }
}

// Restyle 2.4.5 references the bare "types" module in context.d.ts and
// hooks/useTheme.d.ts. Resolve only the missing type inside this example.
declare module 'types' {
  export type { BaseTheme } from '@shopify/restyle'
}
