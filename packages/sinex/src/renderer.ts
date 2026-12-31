import { createElement, createContext, type ReactNode } from 'react'
import { createRuntime } from './runtime.js'
import reconciler from 'react-reconciler'
import { ScreenContext, type HostProps } from './portable/components.js'
import { Scene, Item, viewport, singleLine } from './portable/scene.js'
import type { Viewport, Adapter, Surface } from './portable/protocol.js'
export type { Viewport, Adapter, Surface, Paint, Frame, ScrollRange } from './portable/protocol.js'

const noop = () => {}
const no = () => false
const nil = () => null
const host = {}
function remove(parent: Item, node: Item) {
  const index = parent.children.indexOf(node)
  if (index >= 0) {
    parent.children.splice(index, 1)
    node.parent = undefined
  }
  parent.invalidate()
}
function insert(parent: Item, node: Item, before?: Item) {
  remove(parent, node)
  node.parent = parent
  const index = before ? parent.children.indexOf(before) : -1
  if (index === -1) parent.children.push(node)
  else parent.children.splice(index, 0, node)
}
function hidden(node: Item, value: boolean) {
  node.hidden = value
  node.parent?.invalidate()
}
const report = (e: Error) => console.error(e.stack ?? String(e))
let priority = 0
const renderer = reconciler({
  rendererVersion: '0.1.0',
  rendererPackageName: 'sinex',
  isPrimaryRenderer: false,
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  supportsMicrotasks: true,
  scheduleMicrotask: (f: () => void) => Promise.resolve().then(f),
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  getCurrentUpdatePriority: () => priority,
  setCurrentUpdatePriority: (n: number) => {
    priority = n
  },
  resolveUpdatePriority: () => priority || 32,
  resolveEventType: nil,
  resolveEventTimeStamp: () => -1,
  trackSchedulerEvent: noop,
  shouldAttemptEagerTransition: no,
  maySuspendCommit: no,
  maySuspendCommitOnUpdate: no,
  maySuspendCommitInSyncRender: no,
  preloadInstance: () => true,
  startSuspendingCommit: noop,
  suspendInstance: noop,
  suspendOnActiveViewTransition: noop,
  waitForCommitToBeReady: nil,
  getSuspendedCommitReason: nil,
  NotPendingTransition: null,
  HostTransitionContext: createContext(null),
  getRootHostContext: () => host,
  getChildHostContext: () => host,
  prepareForCommit: nil,
  resetAfterCommit: (scene: Scene) => scene.commit(),
  getPublicInstance: (node: Item) => ({ id: node.id }),
  createInstance(type: string, props: HostProps, scene: Scene) {
    if (!['sx-view', 'sx-text', 'sx-input', 'sx-button', 'sx-checkbox', 'sx-image'].includes(type))
      throw new Error('Unsupported host tag ' + type + '. Use sinex/dom for HTML.')
    return new Item(scene, type, props)
  },
  shouldSetTextContent: no,
  createTextInstance: (text: string, scene: Scene) => new Item(scene, 'sx-text', { text }),
  appendInitialChild: (parent: Item, node: Item) => {
    node.parent = parent
    parent.children.push(node)
  },
  appendChild: insert,
  appendChildToContainer: (scene: Scene, node: Item) => insert(scene.root, node),
  insertBefore: insert,
  insertInContainerBefore: (scene: Scene, node: Item, before: Item) => insert(scene.root, node, before),
  removeChild: remove,
  removeChildFromContainer: (scene: Scene, node: Item) => remove(scene.root, node),
  finalizeInitialChildren: no,
  commitMount: noop,
  detachDeletedInstance: noop,
  hideInstance: (node: Item) => hidden(node, true),
  hideTextInstance: (node: Item) => hidden(node, true),
  unhideInstance: (node: Item) => hidden(node, false),
  unhideTextInstance: (node: Item) => hidden(node, false),
  commitUpdate: (node: Item, _type: string, _old: HostProps, next: HostProps) => node.update(next),
  commitTextUpdate: (node: Item, _old: string, text: string) => node.update({ text }),
  clearContainer(scene: Scene) {
    scene.root.children.length = 0
    scene.root.invalidate()
  },
  resetTextContent: noop,
  preparePortalMount: noop,
  getInstanceFromNode: nil,
  resetFormInstance: noop,
})

// The Vite React Refresh runtime installs the same hook as React DevTools.
// Register the custom renderer so component edits can retain Hooks and state.
if (typeof globalThis === 'object' && '__REACT_DEVTOOLS_GLOBAL_HOOK__' in globalThis)
  renderer.injectIntoDevTools()

export function createSurface(adapter: Adapter, size: Viewport): Surface {
  let content: ReactNode = null,
    closed = false,
    offset = 0
  let fatal: Error | undefined
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((fn) => fn())
  const scene = new Scene(adapter, viewport(size), notify)
  const owned = adapter.runtime
    ? undefined
    : createRuntime(
        adapter.platform === 'web'
          ? undefined
          : {
              platform: adapter.platform,
              supports: () => false,
              send: async () => {
                throw new Error('No transport')
              },
            },
      )
  const runtime = adapter.runtime ?? owned!
  const context = () => ({
    runtime,
    page: adapter.page,
    viewport: scene.size,
    platform: adapter.platform,
    getScroll: () => offset,
    subscribeScroll: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  })
  let value = context()
  const root = renderer.createContainer(
    scene,
    1,
    null,
    false,
    null,
    'sx',
    (e) => {
      fatal = e
      report(e)
    },
    report,
    report,
    noop,
  )
  const flush = (element: ReactNode) => {
    renderer.updateContainerSync(element, root, null, null)
    renderer.flushSyncWork()
    if (fatal) {
      const error = fatal
      fatal = undefined
      throw error
    }
  }
  function render(element: ReactNode) {
    if (closed) throw new Error('Surface is unmounted')
    content = element
    flush(createElement(ScreenContext.Provider, { value }, content))
    if (scene.layoutDirty) scene.commit()
  }
  return {
    render,
    resize(next) {
      if (closed) return
      if (
        next.width === scene.size.width &&
        next.height === scene.size.height &&
        next.scale === scene.size.scale &&
        (next.bottomInset ?? 0) === (scene.size.bottomInset ?? 0)
      )
        return
      scene.size = viewport(next)
      scene.layoutDirty = true
      value = context()
      render(content)
    },
    press(id) {
      if (closed) return false
      const props = scene.live.get(id)?.props
      if (!props?.onPress || props.disabled) return false
      renderer.flushSyncFromReconciler(props.onPress)
      return true
    },
    edit(id, text, sequence) {
      const item = scene.live.get(id)
      if (closed || !item || item.role !== 'input' || item.props.disabled || typeof text !== 'string')
        return
      const next = sequence ?? item.editSequence + 1
      if (!Number.isInteger(next) || next <= item.editSequence || next > 0x7fffffff) return
      // Echo a sequence even if React rejects an edit. An asynchronous OS host must
      // never replace a newer local keystroke with an older controlled value.
      item.editSequence = next
      scene.dirty.add(item)
      renderer.flushSyncFromReconciler(() => item.props.onChangeText?.(singleLine(text)))
      if (scene.dirty.has(item)) scene.commit()
      if (scene.live.has(id)) return singleLine(item.props.text ?? '')
    },
    submit(id) {
      const item = scene.live.get(id)
      if (
        closed ||
        !item ||
        item.role !== 'input' ||
        item.props.disabled ||
        !item.props.onSubmitEditing
      )
        return false
      renderer.flushSyncFromReconciler(() =>
        item.props.onSubmitEditing?.(singleLine(item.props.text ?? '')),
      )
      return true
    },
    scroll(next) {
      if (closed || !Number.isFinite(next) || next === offset) return
      offset = Math.max(0, next)
      const range = scene.scrollRange
      if (range && offset >= range.start && (range.end === null || offset < range.end)) return
      if (listeners.size) renderer.flushSyncFromReconciler(notify)
    },
    unmount() {
      if (closed) return
      closed = true
      try {
        flush(null)
      } finally {
        content = null
        listeners.clear()
        owned?.dispose()
        adapter.dispose?.()
      }
    },
  }
}
export { DisplayList } from './display-list.js'
export { createFrameQueue } from './frame-queue.js'
