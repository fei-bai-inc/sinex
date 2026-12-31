import { watch, watchFile, unwatchFile, type FSWatcher, type Stats } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises'
import { resolve, join, dirname, relative, sep } from 'node:path'
import { readConfig } from './config.js'
import { portable } from './portable.js'
import { nativeTargets } from './index.js'

async function existsAndMatches(source: string, output: string) {
  try {
    return (await readFile(source)).equals(await readFile(output))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}

// Vendors watch dist too. Keep their directory handle valid and leave other
// files (e.g. local IDE preferences) alone. Publish the entry JS last.
async function publish(stage: string, out: string, previous: Set<string>) {
  const next = new Set<string>()
  const files = await readdir(stage, { recursive: true, withFileTypes: true })
  for (const f of files) if (f.isFile()) next.add(relative(stage, join(f.parentPath, f.name)))
  const ordered = [...next].sort((a, b) => Number(a.endsWith('.js')) - Number(b.endsWith('.js')))
  let count = 0
  for (const file of ordered) {
    const src = join(stage, file),
      dest = join(out, file)
    if (await existsAndMatches(src, dest)) continue
    await mkdir(dirname(dest), { recursive: true })
    await rename(src, dest)
    count++
  }
  for (const file of previous)
    if (!next.has(file)) {
      await rm(join(out, file), { force: true })
      count++
    }
  return { files: next, count }
}

export async function watchTarget(root: string, target: string) {
  const base = join(root, '.sinex', 'watch')
  await mkdir(base, { recursive: true })
  const out = join(root, 'dist', target)
  const native = nativeTargets.some((t) => t === target)
  const dirs = new Map<string, FSWatcher>()
  const polled = new Set<string>()
  let polling = false
  let outputs = new Set<string>()
  let inputs = new Set<string>()
  let closed = false,
    building = false,
    dirty = false,
    failed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function close() {
    closed = true
    clearTimeout(timer)
    for (const watcher of dirs.values()) watcher.close()
    for (const path of polled) unwatchFile(path, polledChange)
    process.off('SIGINT', close)
    process.off('SIGTERM', close)
  }
  function schedule() {
    if (closed) return
    dirty = true
    if (building) return
    clearTimeout(timer)
    timer = setTimeout(rebuild, 75)
  }
  function polledChange(current: Stats, previous: Stats) {
    // watchFile emits an initial ENOENT callback for uncreated overrides.
    // Ignore that callback while still detecting creation, deletion and edits.
    if (current.nlink || previous.nlink) schedule()
  }
  function poll(path: string) {
    if (closed || polled.has(path) || path.split(sep).includes('node_modules')) return
    polled.add(path)
    watchFile(path, { interval: 250 }, polledChange)
  }
  function unavailable(error: NodeJS.ErrnoException) {
    if (polling || closed) return
    console.warn('Sinex · ' + error.message + ' · polling source files')
    polling = true
    for (const watcher of dirs.values()) watcher.close()
    dirs.clear()
    for (const file of inputs) poll(file)
  }
  function listen(path: string) {
    const absolute = resolve(root, path)
    if (absolute.split(sep).includes('node_modules')) return
    inputs.add(absolute)
    const parent = dirname(absolute)
    if (closed || dirs.has(parent)) return
    if (polling) return poll(absolute)
    try {
      const watcher = watch(parent, (_event, file) => {
        if (
          file === null ||
          inputs.has(join(parent, file)) ||
          (failed && /\.(?:[cm]?[jt]sx?|json|png|ttf)$/.test(file))
        )
          schedule()
      })
      watcher.on('error', unavailable)
      dirs.set(parent, watcher)
    } catch (error) {
      unavailable(error as NodeJS.ErrnoException)
    }
  }
  async function rebuild() {
    if (closed) return
    dirty = false
    building = true
    const before = inputs
    inputs = new Set(before)
    const next = new Set<string>()
    const track = (file: string) => {
      const path = resolve(root, file)
      next.add(path)
      listen(path)
    }
    const start = performance.now()
    let stage: string | undefined
    try {
      stage = await mkdtemp(join(base, target + '-'))
      const config = await readConfig(root, true, track)
      await portable(root, config, target, false, true, { out: stage, watch: track })
      if (closed) return
      const result = await publish(stage, out, outputs)
      outputs = result.files
      const active = new Set([...next].map((path) => dirname(path)))
      for (const [parent, watcher] of dirs)
        if (!active.has(parent)) {
          watcher.close()
          dirs.delete(parent)
        }
      for (const path of polled)
        if (!next.has(path)) {
          unwatchFile(path, polledChange)
          polled.delete(path)
        }
      inputs = next
      failed = false
      console.log(
        'Sinex · ' +
          target +
          (native ? ' (bundle only)' : '') +
          ' → ' +
          out +
          ' · ' +
          result.count +
          ' changed · ' +
          Math.round(performance.now() - start) +
          'ms',
      )
    } catch (error) {
      failed = true
      console.error(
        'Sinex · rebuild failed · ' + (error instanceof Error ? error.message : String(error)),
      )
    } finally {
      if (stage) await rm(stage, { force: true, recursive: true })
      building = false
      if (dirty) schedule()
    }
  }
  process.on('SIGINT', close)
  process.on('SIGTERM', close)
  await rebuild()
  if (!dirs.size && !polled.size && !closed) {
    close()
    throw new Error('No input directories to watch')
  }
}
