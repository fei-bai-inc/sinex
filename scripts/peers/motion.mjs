// Check visual progress independently of presentation timing. The card at a
// known absolute screen position determines one of the 330 commanded offsets.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { inspectList } from './screen.mjs'
import { names } from './stats.mjs'

const digest = (image) => createHash('sha256').update(image).digest('hex')
function readText(image, cards) {
  // Leave every glyph at its original resolution. Exclude system bars and
  // the spaces between cards so each OCR line corresponds to a complete row.
  const src = PNG.sync.read(image)
  const crop = new PNG({ width: src.width - 130, height: cards.length * 80 })
  crop.data.fill(255)
  for (const [i, card] of cards.entries()) {
    const center = Math.round((card.bottom + card.top) / 2)
    PNG.bitblt(src, crop, 65, center - 34, crop.width, 68, 0, i * 80 + 6)
  }
  // The same alphabet is used for all applications and all rows. No target
  // numbers, previous frames or expected step indices enter the OCR input.
  return execFileSync(
    'tesseract',
    ['stdin', 'stdout', '-l', 'eng', '--psm', '6', '-c', 'tessedit_char_whitelist=RecordID0123456789 '],
    {
      env: { ...process.env, OMP_THREAD_LIMIT: '1' },
      input: PNG.sync.write(crop),
      encoding: 'utf8',
      timeout: 60000,
    },
  )
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
}

export function locateFrame(cards, lines) {
  assert.ok(cards.length >= 13)
  assert.equal(lines.length, cards.length, 'Different numbers of OCR lines and complete cards')
  const votes = new Map()
  for (const [i, line] of lines.entries()) {
    const match = /^Record (\d+) ID (\d{6})$/.exec(line)
    if (!match || Number(match[1]) !== Number(match[2])) continue
    const first = Number(match[1]) - i
    votes.set(first, (votes.get(first) || 0) + 1)
  }
  const leader = [...votes].sort((a, b) => b[1] - a[1])[0]
  assert.ok(leader && leader[0] > 0 && leader[1] * 3 >= cards.length * 2, 'Cannot infer first full row')
  const [first] = leader
  const unmatched = []
  const top = (index) => 142 + (148 + (first + index - 1) * 52) * 2.625
  const step = Math.round((top(0) - cards[0].top) / 84)
  assert.ok(step >= 0 && step <= 329)
  let deltaPx = 0
  for (const [i, card] of cards.entries()) {
    const n = first + i
    if (lines[i] !== 'Record ' + n + ' ID ' + String(n).padStart(6, '0')) unmatched.push(n)
    const y = top(i) - 84 * step
    deltaPx = Math.max(deltaPx, Math.abs(y - card.top), Math.abs(y + 50 * 2.625 - card.bottom))
  }
  return { first, step, deltaPx, unmatched }
}

export function analyzeFrame(image, lines) {
  // Exclude bands touching either clipping edge as well as system bars.
  // If a band ends exactly at the viewport edge, its height is ambiguous.
  const { width, height, cards } = inspectList(image, 2.625, { topInset: 142 + 1, bottomInset: 63 + 1 })
  assert.deepEqual([width, height], [1080, 2424])
  const text = lines ?? readText(image, cards)
  return { cards, text, ...locateFrame(cards, text) }
}

export function summarizeMotion(records) {
  const samples = records.filter((r) => r.step > 0 && r.step < 329)
  const steps = samples.map((r) => r.step)
  assert.ok(steps.length > 0)
  return {
    total: records.length,
    interior: steps.length,
    distinct: new Set(steps).size,
    first: steps[0],
    last: steps.at(-1),
    reversals: records.filter((r, i) => i > 0 && r.step < records[i - 1].step).length,
    cards: samples.reduce((s, r) => s + r.cards.length, 0),
    unmatched: samples.reduce((s, r) => s + r.unmatched.length, 0),
    maxError: Math.max(...samples.map((r) => r.deltaPx)),
  }
}

export function auditMotion(folder, ocr = false) {
  const read = (name) => JSON.parse(readFileSync(join(folder, name + '.json')))
  const captured = read('capture')
  const baseline = JSON.parse(readFileSync('docs/results/peers/android.json'))
  assert.deepEqual(captured.apks, baseline.apks)
  assert.ok(Date.parse(captured.finished) > Date.parse(captured.started))
  assert.deepEqual(
    [captured.schema, captured.sdk, captured.density, captured.insetsTop],
    [1, 36, 2.625, 142],
  )
  const stored = existsSync(join(folder, 'audit.json')) ? read('audit') : undefined
  assert.ok(stored || ocr, 'Run once with --ocr to obtain independent text reads')
  const report = {
    ocr: stored?.ocr ?? execFileSync('tesseract', ['--version'], { encoding: 'utf8' }).split('\n')[0],
    runs: {},
  }
  for (const name of names) {
    const frames = captured.frames[name]
    const records = []
    for (const [i, { file, before, after, done, sha256 }] of frames.entries()) {
      assert.equal(file, name + '-' + String(i + 1).padStart(2, '0') + '.png')
      assert.ok(before > (frames[i - 1]?.after ?? 0) && after > before)
      assert.equal(done, i === frames.length - 1)
      const bytes = readFileSync(join(folder, file))
      assert.equal(digest(bytes), sha256)
      try {
        const screen = analyzeFrame(bytes, ocr ? undefined : stored.runs[name].records[i].text)
        records.push({ file, ...screen })
        if (ocr)
          console.log(file, screen.first, screen.step, screen.deltaPx, screen.unmatched.join(','))
      } catch (error) {
        error.message = file + ': ' + error.message
        throw error
      }
    }
    const summary = summarizeMotion(records)
    assert.equal(records.at(-1).step, 329)
    report.runs[name] = { summary, records }
    console.log(name, JSON.stringify(summary))
  }
  if (!stored) writeFileSync(join(folder, 'audit.json'), JSON.stringify(report) + '\n', { flag: 'wx' })
  else assert.deepEqual(report, stored)
  return report
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const supplied = process.argv.slice(2).filter((s) => !s.startsWith('--'))
  const folders = supplied.length
    ? supplied
    : ['docs/results/peers/motion/forward', 'docs/results/peers/motion/reverse']
  for (const folder of folders) auditMotion(folder, process.argv.includes('--ocr'))
}
