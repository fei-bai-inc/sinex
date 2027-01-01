import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { SinexProvider, useAppState, useRuntime } from 'sinex/dom'
import { createNavigation, usePath } from 'sinex/navigation'
import './orders.css'

declare const __ORDERS_V1__: boolean
type Order = { id: string; title: string }
type State = { orders: Order[]; pending: Order | null; newest: boolean; draft: string }
const initial: State = { orders: [], pending: null, newest: true, draft: '' }
const key = 'dispatch.orders'
const api = new URL('/api/orders', location.origin).href
const navigation = createNavigation()

function Dispatch() {
  const runtime = useRuntime()
  const { online, active } = useAppState()
  const [state, setState] = useState<State>()
  const current = useRef(initial)
  const path = usePath(navigation)
  const id = /^\/orders\/([a-f0-9-]{36})$/i.exec(path)?.[1]
  const selected = id ? state?.orders.find((order) => order.id === id) : undefined
  const [message, announce] = useState('Opening workshop…')
  const [busy, setBusy] = useState(false)
  const [attempt, retry] = useState(0)
  const detail = useRef<HTMLHeadingElement>(null)
  const opener = useRef<string | null>(null)
  function change(patch: Partial<State>) {
    const next = { ...current.current, ...patch }
    current.current = next
    setState(next)
    return runtime.invoke('storage.set', {
      key,
      value: JSON.stringify(__ORDERS_V1__ ? next : { schema: 2, data: next }),
    })
  }
  useEffect(() => {
    void runtime
      .invoke('storage.get', { key })
      .then((raw) => {
        const saved = raw ? JSON.parse(raw) : initial
        return change(saved.schema === 2 ? saved.data : saved)
      })
      .catch(() => announce('Storage unavailable. Check site permissions.'))
  }, [runtime])
  useEffect(() => {
    if (selected) detail.current?.focus()
    else if (opener.current) document.getElementById(opener.current)?.focus()
  }, [selected])
  const ready = !!state
  useEffect(() => {
    // A frozen document can resume without a visible-state transition.
    const resume = () => retry((n) => n + 1)
    document.addEventListener('resume', resume)
    return () => document.removeEventListener('resume', resume)
  }, [])
  useEffect(() => {
    if (!ready) return
    if (!online || !active) {
      setBusy(false)
      announce(
        current.current.pending ? 'Saved locally. Waiting to send.' : 'Offline · showing saved orders',
      )
      return
    }
    const controller = new AbortController()
    const options = { signal: controller.signal, timeout: 8000 }
    async function sync() {
      setBusy(true)
      const order = current.current.pending
      announce(order ? 'Sending order…' : 'Refreshing orders…')
      try {
        if (order) {
          const response = await runtime.invoke(
            'http.request',
            {
              url: api + '/' + order.id,
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(order),
            },
            options,
          )
          if (response.status !== 200 || JSON.parse(response.body).id !== order.id) throw Error()
          if (controller.signal.aborted) return
          await change({
            pending: null,
            orders: [order, ...current.current.orders.filter((item) => item.id !== order.id)],
          })
        }
        const response = await runtime.invoke('http.request', { url: api }, options)
        if (response.status !== 200) throw Error()
        if (controller.signal.aborted) return
        await change({ orders: JSON.parse(response.body) })
        announce(order ? 'Order confirmed' : 'Up to date')
      } catch {
        if (!controller.signal.aborted) announce('Sync failed. Retry when connected.')
      } finally {
        if (!controller.signal.aborted) setBusy(false)
      }
    }
    void sync()
    return () => controller.abort()
  }, [ready, active, online, attempt, runtime])
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const title = current.current.draft.trim()
    if (!title || current.current.pending || busy) return
    try {
      await change({ pending: { id: crypto.randomUUID(), title }, draft: '' })
      retry((n) => n + 1)
    } catch {
      await change({ pending: null, draft: title }).catch(() => {})
      announce('Could not save. Free storage before sending.')
    }
  }
  const remember = (patch: Partial<State>) =>
    void change(patch).catch(() => announce('Could not save locally.'))
  return (
    <main>
      <header>
        FIELDWORK <span>WORKSHOP / {__ORDERS_V1__ ? '1.0' : '1.1'}</span>
      </header>
      <h1>Dispatch</h1>
      <p role="status">{message}</p>
      {state && (
        <>
          {selected ? (
            <section>
              <h2 tabIndex={-1} ref={detail}>
                {selected.title}
              </h2>
              <p>Confirmed · {selected.id}</p>
              <button
                onClick={() =>
                  opener.current === selected.id ? navigation.back() : navigation.replace('/')
                }
              >
                Back to orders
              </button>
            </section>
          ) : (
            <>
              <form onSubmit={submit}>
                <label htmlFor="job">New work order</label>
                <input
                  id="job"
                  required
                  maxLength={100}
                  value={state.draft}
                  onChange={(e) => remember({ draft: e.target.value })}
                />
                <button disabled={busy || !!state.pending || !state.draft.trim()}>Send order</button>
              </form>
              {state.pending && <p>Pending · {state.pending.title}</p>}
              <div>
                <h2>Confirmed orders</h2>
                <button onClick={() => remember({ newest: !state.newest })}>
                  {state.newest ? 'Newest first' : 'Oldest first'}
                </button>
              </div>
              <ol>
                {(state.newest ? state.orders : [...state.orders].reverse()).map((order) => (
                  <li key={order.id}>
                    <button
                      id={order.id}
                      onClick={() => {
                        opener.current = order.id
                        navigation.push('/orders/' + order.id)
                      }}
                    >
                      {order.title}
                    </button>
                  </li>
                ))}
              </ol>
              {!state.orders.length && <p>No confirmed orders yet.</p>}
              <button disabled={busy || !online} onClick={() => retry((n) => n + 1)}>
                Retry sync
              </button>
            </>
          )}
        </>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <SinexProvider>
    <Dispatch />
  </SinexProvider>,
)
