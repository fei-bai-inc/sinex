import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Dialog, createNavigation, usePath } from 'sinex/dom'
import { Button, Image, Row, Text, View, WindowList, createRowLayout, useRuntime } from 'sinex'
import { mount } from 'sinex/web'
import { tree } from './nodes.mjs'

const root = document.getElementById('root')
const params = new URLSearchParams(location.search)
const nav = createNavigation()
if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
  window.longTasks = []
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) window.longTasks.push([entry.startTime, entry.duration])
  }).observe({ type: 'longtask', buffered: true })
}

function History() {
  const path = usePath(nav)
  const route = new URL(path, location.origin)
  const valid = /^\/orders\/[1-9]\d*$/.test(route.pathname)
  const [authorized, login] = useState(!params.has('anonymous'))
  const [visits, count] = useState(0)
  useEffect(() => {
    if (authorized && valid) count((n) => n + 1)
  }, [path, authorized, valid])
  return (
    <main>
      <h1>{!valid ? 'Orders' : authorized ? route.searchParams.get('title') : 'Sign in'}</h1>
      <output>{visits}</output>
      {!authorized && <button onClick={() => login(true)}>Continue</button>}
      <a href={'#' + path}>Redeliver</a>
      <button onClick={() => nav.push('/orders/1?title=One')}>Open</button>
      <button onClick={() => nav.push('/orders/2?title=Two')}>Next</button>
      <button onClick={() => nav.replace('/orders/3?title=Three')}>Replace</button>
      <button onClick={nav.back}>Back</button>
    </main>
  )
}

function Layers() {
  const [depth, set] = useState(0)
  const [hits, touch] = useState(0)
  return (
    <main>
      <button onClick={() => touch(hits + 1)}>Bottom {hits}</button>
      <button onClick={() => set(1)}>Edit</button>
      <Dialog open={depth > 0} aria-label="Order" onDismiss={() => set(0)}>
        <input aria-label="Draft" />
        <button onClick={() => set(2)}>Review</button>
      </Dialog>
      <Dialog open={depth > 1} aria-label="Confirm" onDismiss={() => set(1)}>
        <p>Send this work order?</p>
        <button onClick={() => set(1)}>Cancel</button>
        <button onClick={() => set(0)}>Send</button>
      </Dialog>
    </main>
  )
}

// The application pages explicitly through Sinex HTTP. Keep the first batch active while the next is pending.
function Inbox() {
  const runtime = useRuntime()
  const [attempt, retry] = useState(0)
  const [state, update] = useState('Loading')
  const [orders, set] = useState([])
  const [choice, select] = useState('None')
  const [closed, back] = useState(false)
  useEffect(() => {
    if (closed) return
    const ctrl = new AbortController()
    async function load() {
      const items = []
      update('Loading')
      try {
        let cursor = 0
        do {
          const url = `${location.origin}/api/batch?cursor=${cursor}&attempt=${attempt}&mode=${params.get('mode')}`
          const timeout = params.get('mode') === 'timeout' && !attempt ? 100 : 8000
          const response = await runtime.invoke(
            'http.request',
            { url },
            { signal: ctrl.signal, timeout },
          )
          if (response.status !== 200) throw Error('request')
          const batch = JSON.parse(response.body)
          if (ctrl.signal.aborted) return
          items.push(...batch.rows)
          cursor = batch.next
          set([...items])
          update(cursor ? 'First batch' : items.length ? 'Complete' : 'Empty')
        } while (cursor)
      } catch (error) {
        if (!ctrl.signal.aborted) update('Error ' + error.code)
      }
    }
    load()
    return () => ctrl.abort()
  }, [attempt, closed, runtime])
  if (closed) return <Text>Home</Text>
  return (
    <View>
      <Button onPress={() => back(true)}>Back</Button>
      <Text>{state + ' ' + orders.length}</Text>
      <Text>{choice}</Text>
      {state.startsWith('Error') && <Button onPress={() => retry(attempt + 1)}>Retry</Button>}
      <WindowList
        count={orders.length}
        rowHeight={44}
        renderRow={(i) => (
          <Button style={{ height: 44 }} onPress={() => select('Selected ' + orders[i])}>
            {'Order ' + orders[i]}
          </Button>
        )}
      />
    </View>
  )
}

function WindowOrders() {
  const [selected, select] = useState(null)
  return (
    <WindowList
      count={100000}
      rowHeight={48}
      blockSize={6}
      overscan={6}
      renderRow={(i) => (
        <Button style={{ height: 48 }} onPress={() => select(i)}>
          {(selected === i ? 'Selected ' : 'Order ') + i}
        </Button>
      )}
    />
  )
}

function Columns() {
  const [loaded, show] = useState(false)
  const layout = createRowLayout(1000, (i) => (loaded && i === 99 ? 128 : 40))
  return (
    <Row>
      {['left', 'right'].map((name) => (
        <WindowList
          key={name}
          layout={layout}
          renderRow={(i) => {
            if (i === 99 && loaded)
              return <Image label={name + i} source="stamp" style={{ height: 128 }} />
            if (i === 100)
              return (
                <Button style={{ height: 40 }} onPress={() => show(true)}>
                  {name + i}
                </Button>
              )
            return <Text style={{ height: 40, fontSize: loaded ? 20 : 14 }}>{name + i}</Text>
          }}
        />
      ))}
    </Row>
  )
}

switch (params.get('test')) {
  case 'window':
    mount(root, <WindowOrders />)
    break
  case 'columns':
    mount(root, <Columns />)
    break
  case 'layers':
    createRoot(root).render(<Layers />)
    break
  case 'inbox':
    mount(root, <Inbox />)
    break
  case 'resident':
    mount(
      root,
      tree(
        Array.from({ length: Number(params.get('n')) }, (_, i) => i),
        new Map(),
        32,
      ),
    )
    break
  default:
    createRoot(root).render(<History />)
}
