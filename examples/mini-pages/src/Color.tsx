import { useState } from 'react'
import { Button, Text, View, usePage, useRuntime, useViewport } from 'sinex'
import { colors, detail, ink, notice, paper } from './palette'

export default function ColorPage() {
  const { query } = usePage()
  const runtime = useRuntime()
  const { height } = useViewport()
  const [error, setError] = useState('')
  const [copyText, setCopyText] = useState('复制色值')
  const id = Number(query.id)
  const i = Number.isInteger(id) && id >= 0 && id < colors.length ? id : 0
  const [name, en, hex, dark] = colors[i]!
  const color = dark ? paper : ink
  const failed = (e: unknown) => setError(notice(e))
  const canCopy = runtime.supports('clipboard.write')
  const copy = () =>
    runtime.invoke('clipboard.write', { text: hex }).then(
      () => setCopyText('已复制'),
      (e) => {
        if (notice(e)) setCopyText('再次复制')
      },
    )
  const next = () =>
    runtime
      .invoke('page.replace', { path: detail, query: { id: String((i + 1) % colors.length) } })
      .catch(failed)
  const back = () =>
    runtime.invoke('page.back', {}).catch((e) => {
      if (notice(e)) runtime.invoke('page.replace', { path: '/pages/home/index' }).catch(failed)
    })
  return (
    <View style={{ background: hex, minHeight: height, padding: 24, justify: 'between', gap: 26 }}>
      <Text style={{ fontSize: 15, color }}>
        {String(i + 1).padStart(2, '0') + ' / ' + colors.length}
      </Text>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 52, weight: 'bold', color }}>{name}</Text>
        <Text style={{ fontSize: 26, color }}>{en}</Text>
        <View style={{ direction: 'row', align: 'center', gap: 8 }}>
          <Text style={{ fontSize: 18, color, width: 106 }}>{hex}</Text>
          {canCopy && (
            <Button
              onPress={copy}
              style={{
                height: 44,
                width: 106,
                fontSize: 14,
                borderWidth: 1,
                borderColor: color,
                radius: 22,
                background: hex,
                color,
              }}
            >
              {copyText}
            </Button>
          )}
        </View>
      </View>
      <View style={{ gap: 10 }}>
        {error && <Text style={{ color }}>{error}</Text>}
        <Button style={{ background: color, color: hex, radius: 24 }} onPress={next}>
          下一色
        </Button>
        <Button
          style={{ background: hex, color, radius: 24, borderColor: color, borderWidth: 1 }}
          onPress={back}
        >
          返回色谱
        </Button>
      </View>
    </View>
  )
}
