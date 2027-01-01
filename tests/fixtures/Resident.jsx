import { useState } from 'react'
import { Image, Text, TextInput, View } from 'sinex'

function Editor({ label, style }) {
  const [value, set] = useState(label)
  return <TextInput label={label} value={value} onChangeText={set} style={style} />
}

export function resident(keys, colors, depth) {
  let tree = keys.map((key) => {
    const label = '工单 ' + key
    const style = { height: 36, background: colors.get(key) ?? '#ffffff' }
    if (key % 4 === 0) return <Editor key={key} label={label} style={style} />
    if (key % 4 === 1) return <Image key={key} label={label} style={style} source="stamp" />
    return (
      <Text key={key} style={style}>
        {label}
      </Text>
    )
  })
  for (let i = 0; i < depth; i++) tree = <View>{tree}</View>
  return tree
}
