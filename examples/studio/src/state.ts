import { create } from 'zustand'
import { createNavigation, createRuntime, type Theme } from 'sinex/dom'

export const runtime = createRuntime()
export const nav = createNavigation()
export const colors = ['#345bf4', '#8050da', '#ce3375', '#ce520d', '#148169', '#202433']
export const defaults = {
  theme: 'light' as Theme,
  accent: colors[0]!,
  radius: 18,
  minutes: 25,
  tasks: true,
}
export type Settings = typeof defaults
export type Task = { id: number; title: string; done: boolean }
const zh = navigator.language.startsWith('zh')
const initialTasks = (cn: boolean) =>
  (cn
    ? ['设计应用图标', '完善组件文档', '测试移动端布局']
    : ['Design app icon', 'Write component docs', 'Test mobile layouts']
  ).map((title, id) => ({ id, title, done: id === 0 }))

type Studio = {
  cn: boolean
  dark: boolean
  config: Settings
  tasks: Task[]
  loaded: boolean
  storage: 'loading' | 'saving' | 'saved' | 'memory'
  setConfig: (patch: Partial<Settings>) => void
  toggleLanguage: () => void
  updateTasks: (tasks: Task[]) => void
}
export const useStudio = create<Studio>((set) => ({
  cn: zh,
  dark: false,
  config: defaults,
  tasks: initialTasks(zh),
  loaded: false,
  storage: 'loading',
  setConfig: (patch) => set((s) => ({ config: { ...s.config, ...patch } })),
  toggleLanguage: () =>
    set((s) => ({
      cn: !s.cn,
      tasks: s.tasks.map((t) => (t.id < 3 ? { ...t, title: initialTasks(!s.cn)[t.id]!.title } : t)),
    })),
  updateTasks: (tasks) => set({ tasks }),
}))

function parse(value: string) {
  const { config, cn, tasks } = JSON.parse(value)
  if (
    typeof cn !== 'boolean' ||
    !config ||
    !colors.includes(config.accent) ||
    !Number.isInteger(config.radius) ||
    config.radius < 0 ||
    config.radius > 32 ||
    !Number.isInteger(config.minutes) ||
    config.minutes < 1 ||
    config.minutes > 90 ||
    typeof config.tasks !== 'boolean' ||
    !['light', 'dark', 'system'].includes(config.theme) ||
    !Array.isArray(tasks) ||
    tasks.length > 100 ||
    !tasks.every(
      (t) =>
        typeof t?.title === 'string' &&
        t.title.length <= 80 &&
        typeof t.done === 'boolean' &&
        Number.isSafeInteger(t.id),
    )
  )
    throw new Error('Invalid preferences')
  return { config, cn, tasks }
}

// Serialize saves so an older asynchronous write cannot overwrite newer state.
async function load() {
  const key = 'studio.v1'
  try {
    const value = await runtime.invoke('storage.get', { key }, { timeout: 2500 })
    useStudio.setState({ ...(value ? parse(value) : {}), loaded: true, storage: 'saved' })
  } catch {
    useStudio.setState({ loaded: true, storage: 'memory' })
    return
  }
  let pending: string | undefined
  let writing = false
  const save = async () => {
    writing = true
    while (pending !== undefined) {
      const value = pending
      pending = undefined
      useStudio.setState({ storage: 'saving' })
      try {
        await runtime.invoke('storage.set', { key, value })
        useStudio.setState({ storage: 'saved' })
      } catch {
        useStudio.setState({ storage: 'memory' })
      }
    }
    writing = false
  }
  const unsub = useStudio.subscribe(({ config, cn, tasks }, prev) => {
    if (config === prev.config && cn === prev.cn && tasks === prev.tasks) return
    pending = JSON.stringify({ config, cn, tasks })
    if (!writing) void save()
  })
  import.meta.hot?.dispose(unsub)
}
void load()
export const useText = () => {
  const cn = useStudio((s) => s.cn)
  return (en: string, chinese: string) => (cn ? chinese : en)
}

type Clock = {
  deadline: number | null
  remaining: number | null
  reset: () => void
  toggle: (minutes: number) => void
}
export const useClock = create<Clock>((set) => ({
  deadline: null,
  remaining: null,
  reset: () => set({ deadline: null, remaining: null }),
  toggle: (minutes) =>
    set(({ deadline, remaining }) =>
      deadline
        ? { deadline: null, remaining: Math.max(0, deadline - Date.now()) }
        : { deadline: Date.now() + (remaining || minutes * 60000), remaining: null },
    ),
}))
