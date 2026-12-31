import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement as h, useState } from 'react'
import { runInNewContext } from 'node:vm'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createIndexedRowLayout, createRowLayout } from 'sinex'
import { render } from 'sinex/testing'
import {
  View,
  Text,
  TextInput,
  FlatList,
  Image,
  Pressable,
  Button,
  StyleSheet,
  useWindowDimensions,
} from 'react-native'
import { bundleFor } from '../packages/cli/dist/portable.js'
import { validate } from '../packages/cli/dist/config.js'
import { compareStride } from './support/stride.mjs'

test('a read-through row index uses only boundary queries and matches a dense prefix table', () => {
  const count = 100000
  const dense = createRowLayout(count, (i) => (i % 2 ? 51.125 : 38.75))
  let reads = 0
  const sparse = createIndexedRowLayout(count, (i) => {
    reads++
    return { offset: dense.offsetAt(i), length: dense.heightAt(i) }
  })
  assert.equal(reads, 2)
  assert.equal(sparse.height, dense.height)
  let seed = 71
  for (let i = 0; i < 4096; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const n = seed % count
    const y = dense.offsetAt(n) + ((i % 3) - 1) / 64
    const start = reads
    assert.equal(sparse.indexAt(y), dense.indexAt(y))
    assert.ok(reads - start <= Math.ceil(Math.log2(count)))
    assert.equal(sparse.heightAt(n), dense.heightAt(n))
  }
  const zero = createIndexedRowLayout(0, () => assert.fail())
  assert.equal(zero.indexAt(0), -1)
  assert.equal(zero.offsetAt(0), 0)
  assert.throws(() => sparse.indexAt(Infinity))
  assert.throws(() => sparse.heightAt(count))
  assert.throws(() => sparse.offsetAt(-1))
  assert.throws(() => createIndexedRowLayout(2, () => ({ offset: 1, length: 10 })))
  assert.throws(() => createIndexedRowLayout(1, () => ({ offset: 0, length: 0.001 })))
  const hole = createIndexedRowLayout(5, (i) => ({ offset: i * 50, length: 49 }))
  assert.throws(() => hole.heightAt(0), /Non-contiguous/)
})

test('React Native FlatList virtualizes random jumps, respects extraData, list headers and empty data', () => {
  let accesses = 0
  const count = 100000
  const data = new Proxy(
    { length: count },
    {
      get(source, key) {
        if (typeof key !== 'string' || !/^\d+$/.test(key)) return Reflect.get(source, key)
        assert.ok(Number(key) >= 0 && Number(key) < count)
        accesses++
        return { id: key }
      },
    },
  )
  const getItemLayout = (_, i) => ({
    index: i,
    offset: Math.floor(i / 2) * 99.875 + (i % 2) * 42.5,
    length: i % 2 ? 57.375 : 42.5,
  })
  let prefix = 'ID '
  const renderItem = ({ item }) =>
    h(Text, { numberOfLines: 1, ellipsizeMode: 'clip' }, [prefix, item.id])
  const page = (items, extraData) =>
    h(FlatList, {
      data: items,
      getItemLayout,
      renderItem,
      extraData,
      ListHeaderComponent: h(View, { style: { height: 64 } }),
      ListEmptyComponent: () => h(Text, null, 'Empty'),
    })
  const app = render(page(data, 1))
  try {
    assert.ok(accesses < 120)
    for (const i of [309, 99949, 99990, 50000, 113, 0]) {
      const y = getItemLayout(null, i).offset + 64
      app.scroll(y)
      for (let n = i; n < count && getItemLayout(null, n).offset + 64 < y + 844; n++) {
        assert.equal(app.byLabel('ID ' + n).y, 64 + getItemLayout(null, n).offset)
      }
      assert.ok(app.display.size < 60)
    }
    prefix = 'Changed '
    app.render(page(data, 2))
    assert.ok(app.byLabel('Changed 0'))
    app.render(page([], 2))
    assert.ok(app.byLabel('Empty'))
    assert.equal(app.display.size, 1)
  } finally {
    app.unmount()
  }
})

test('React Native static styles, responsive dimensions, images, presses and controlled submissions', () => {
  const styles = StyleSheet.create({
    group: { paddingHorizontal: 10, paddingVertical: 12, gap: 4 },
    hint: { color: '#f47', fontWeight: 700, fontSize: 18 },
    disabled: { backgroundColor: 'transparent' },
  })
  assert.equal(StyleSheet.compose(null, styles.group), styles.group)
  assert.deepEqual(StyleSheet.flatten([styles.group, false, [undefined, { gap: 8 }]]), {
    ...styles.group,
    gap: 8,
  })
  assert.throws(() => View({ style: { position: 'absolute' } }), /Unsupported React Native style/)
  assert.throws(() => View({ style: { width: '100%' } }), /logical size/)
  assert.throws(() => Pressable({ style: () => ({}), accessibilityLabel: 'Action' }), /static style/)
  assert.throws(() => Image({ source: { uri: 'https://invalid.local' } }), /asset:/)
  let submit
  function Form() {
    const { width } = useWindowDimensions()
    const [name, set] = useState('Guest')
    return h(
      View,
      { style: [styles.group, { rowGap: 6 }] },
      h(Text, { style: styles.hint }, ['Width ', width]),
      h(Image, {
        source: { uri: 'asset://mark' },
        accessibilityLabel: 'Icon',
        style: { width: 30, height: 30 },
      }),
      h(TextInput, {
        value: name,
        placeholder: 'Name',
        onChangeText: set,
        onSubmitEditing: (e) => {
          submit = e.nativeEvent.text
        },
      }),
      h(Pressable, { onPress: () => set('Reset') }, h(Text, null, 'Reset name')),
      h(Button, { title: 'Lock', color: '#fff', onPress: () => set('locked'), disabled: true }),
      h(View, { style: { display: 'none' } }, h(Text, null, 'Hidden')),
    )
  }
  const app = render(h(Form))
  try {
    const hint = app.byLabel('Width 390')
    assert.deepEqual([hint.x, hint.y, hint.ink, hint.bold], [10, 12, '#ff4477', true])
    assert.equal(app.byLabel('Icon').source, 'mark')
    assert.equal(app.byLabel('Icon').y, hint.y + hint.h + 6)
    assert.throws(() => app.byLabel('Hidden'))
    const field = app.byLabel('Name')
    assert.equal(app.edit(field.id, 'Ada'), 'Ada')
    assert.ok(app.submit(field.id))
    assert.equal(submit, 'Ada')
    assert.ok(app.press(app.byLabel('Reset name', 'button').id))
    assert.equal(app.byLabel('Name').text, 'Reset')
    assert.equal(app.press(app.byLabel('Lock').id), false)
    app.resize({ width: 720, height: 844, scale: 2 })
    assert.ok(app.byLabel('Width 720'))
  } finally {
    app.unmount()
  }
})
test('Platform selects the actual build target and does not misclassify mini-programs as native', async (t) => {
  const root = await mkdtemp(resolve('tests/platform-case-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(
    join(root, 'main.ts'),
    "import {Platform} from 'react-native'; export default [Platform.OS,Platform.select({ios:'specific',native:'native',default:'other'})]",
  )
  const config = validate({ id: 'dev.target', name: 'Target', entry: 'main.ts' })
  for (const [os, kind] of [
    ['ios', 'specific'],
    ['macos', 'native'],
    ['wechat', 'other'],
    ['panel', 'other'],
  ]) {
    const code = await bundleFor(root, config, os)('globalThis.value=App')
    const vm = { console, setTimeout, clearTimeout }
    runInNewContext(Buffer.from(code).toString(), vm)
    assert.deepEqual([...vm.value], [os, kind])
  }
})
test('Shopify Restyle label subscriptions preserve all row, empty, search and responsive snapshots', async () => {
  const r = await compareStride()
  assert.equal(r.states, 18)
  assert.equal(r.label.reordered, false)
})
