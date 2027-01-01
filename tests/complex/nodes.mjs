import { createElement as h, useState } from 'react'
import { View, Image, Text, TextInput } from 'sinex'

function Editor({ label, style }) {
  const [text, set] = useState(label)
  return h(TextInput, { label, value: text, onChangeText: set, style })
}

// Fixed heights give the driver a full independent layout oracle after each permutation.
export function tree(keys, colors, depth) {
  let result = keys.map((key) => {
    const label = '工单 ' + key
    const style = { height: 36, background: colors.get(key) ?? '#ffffff' }
    if (key % 4 === 0) return h(Editor, { key, label, style })
    if (key % 4 === 1) return h(Image, { key, label, style, source: 'stamp' })
    return h(Text, { key, style }, label)
  })
  for (let level = 0; level < depth; level++) result = h(View, null, result)
  return result
}
