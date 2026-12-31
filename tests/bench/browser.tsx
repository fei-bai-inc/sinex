import { useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Button, Text, View } from 'sinex'
import { mount } from 'sinex/web'

// Match Sinex's explicit, absolutely positioned boxes in the browser baseline.
const line: CSSProperties = {
  position: 'absolute',
  boxSizing: 'border-box',
  left: 0,
  top: 0,
  width: 390,
  height: 21,
  background: 'transparent',
  color: '#141b2a',
  border: '0 solid transparent',
  borderRadius: 0,
  fontSize: 15,
  fontWeight: 400,
  lineHeight: '21px',
  textAlign: 'left',
  padding: 0,
  margin: 0,
  display: 'block',
  whiteSpace: 'pre',
  overflow: 'hidden',
  fontKerning: 'normal',
  fontSynthesis: 'none',
  pointerEvents: 'none',
  fontFamily: 'inherit',
  appearance: 'none',
  touchAction: 'manipulation',
}
const buttonStyle: CSSProperties = {
  ...line,
  top: 21,
  height: 46,
  background: '#3058f4',
  borderRadius: 12,
  fontWeight: 700,
  color: 'white',
  textAlign: 'center',
  lineHeight: '46px',
  pointerEvents: 'auto',
  cursor: 'pointer',
}
const rows = Array.from({ length: 1000 }, (_, i) => i)
function Counter({ portable }: { portable: boolean }) {
  const [count, update] = useState(0)
  const increment = () => update((n) => n + 1)
  if (portable)
    return (
      <>
        <Text>{count}</Text>
        <Button onPress={increment}>Increment</Button>
      </>
    )
  return (
    <>
      <div style={line}>{count}</div>
      <button onClick={increment} style={buttonStyle}>
        Increment
      </button>
    </>
  )
}

function sample(portable: boolean, layout: boolean) {
  const container = document.createElement('div')
  container.style.cssText = 'width:390px;height:844px;position:relative;overflow:auto;'
  document.body.append(container)
  let dispose: () => void
  if (portable) {
    const host = mount(
      container,
      <View>
        <Counter portable />
        {rows.map((i) => (
          <Text key={i}>{i}</Text>
        ))}
      </View>,
    )
    dispose = host.unmount
  } else {
    const root = createRoot(container)
    flushSync(() =>
      root.render(
        <div
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            overflow: 'auto',
            overflowAnchor: 'none',
            isolation: 'isolate',
            fontFamily: 'SinexManrope,SinexFallback,Manrope,sans-serif',
            fontSynthesis: 'none',
          }}
        >
          <div style={{ position: 'relative', height: 21067 }}>
            <Counter portable={false} />
            {rows.map((i) => (
              <div key={i} style={{ ...line, top: 67 + i * 21 }}>
                {i}
              </div>
            ))}
          </div>
        </div>,
      ),
    )
    dispose = () => root.unmount()
  }
  const button = container.querySelector('button')!
  const value = button.previousElementSibling!
  const rect = value.getBoundingClientRect()
  if (rect.width !== 390 || rect.height !== 21 || value.parentElement?.children.length !== 1002)
    throw Error('Benchmark geometry mismatch')
  const action = portable ? () => button.click() : () => flushSync(() => button.click())
  let count = 0
  const results = []
  const chunk = 500
  for (let iteration = 0; iteration < 30; iteration++) {
    const start = performance.now()
    for (let i = 0; i < chunk; i++) {
      action()
      if (layout) value.getBoundingClientRect()
      count++
    }
    const us = ((performance.now() - start) * 1000) / chunk
    if (value.textContent !== String(count)) throw Error('Updates were skipped or batched')
    if (iteration >= 5) results.push(us)
  }
  dispose()
  container.remove()
  return results
}

Object.assign(globalThis, { sample })
