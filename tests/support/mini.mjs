import { columns } from 'sinex/mini-schema'
import { strict as assert } from 'node:assert'

// Simulate only the setData path grammar emitted by Sinex. Clone every
// message to catch implementations that rely on object reference sharing.
export function pageState() {
  const data = { order: [], nodes: [], styles: [], height: 0 }
  function setData(patch) {
    for (const [key, value] of Object.entries(structuredClone(patch))) {
      assert.match(
        key,
        /^(?:safeBar|safePage|height|order|nodes|styles)(?:\[\d+\])?(?:\.\w+|\[\d+\])?$/,
      )
      const path = key.match(/\w+/g)
      const last = path.pop()
      const parent = path.reduce((p, k) => p[k], data)
      parent[last] = value
    }
  }
  function read() {
    return data.order.map((slot) => {
      const tuple = data.nodes[slot]
      if (!Array.isArray(tuple)) return tuple
      const node = Object.fromEntries(Object.entries(columns).map(([key, i]) => [key, tuple[i]]))
      const css = data.styles[node.style]
      assert.equal(typeof css, 'string')
      return {
        ...node,
        css: css + 'top:' + node.y + 'px;',
        placeholder: node.role === 'input' ? node.extra : undefined,
        source: node.role === 'image' ? node.extra : undefined,
      }
    })
  }
  return { data, setData, read }
}
