import { useEffect, useState } from 'react'
import { Button, Text, TextInput, View, usePage, useRuntime } from 'sinex'
import { createRouteStack, RouteStack, type RouteController } from 'sinex/navigation'

const key = 'workflow.orders'
const order = /^\/order\/[1-9]\d*$/

function routes(checkpoint: string | null) {
  return createRouteStack<string>({
    scope: 'workshop.v1.operator',
    initial: '',
    checkpoint,
    origin: 'sinexwork://app',
    accept(path, state): state is string {
      return (
        typeof state === 'string' &&
        state.length <= 200 &&
        (['/', '/edit', '/review', '/confirm'].includes(path) || order.test(path.split('?')[0]!))
      )
    },
    resolve(path, query) {
      if (order.test(path)) return query.title ?? 'Order ' + path.slice(7)
    },
  })
}

export default function Workflow() {
  const runtime = useRuntime()
  const { query } = usePage()
  const [stack, show] = useState<RouteController<string>>()
  const [status, announce] = useState('Edit order')
  useEffect(() => {
    const request = new AbortController()
    let current: RouteController<string> | undefined
    runtime
      .invoke('storage.get', { key }, { signal: request.signal })
      .then((saved) => {
        if (request.signal.aborted) return
        current = routes(saved)
        if (typeof window !== 'undefined' && window.history) current.bindHistory(window)
        if (query.url) current.link(query.url)
        show(current)
      })
      .catch(() => {
        if (!request.signal.aborted) announce('Storage unavailable')
      })
    return () => {
      request.abort()
      current?.dispose()
    }
  }, [runtime, query])
  if (!stack) return <Text>{status === 'Storage unavailable' ? status : 'Opening workshop'}</Text>
  return (
    <RouteStack stack={stack}>
      {({ key: from, path, state }) => {
        const back = <Button onPress={() => stack.back(from)}>Back</Button>
        if (path === '/')
          return (
            <View>
              <Text>Orders</Text>
              <TextInput label="Filter" value={state} onChangeText={(s) => stack.update(from, s)} />
              <Button onPress={() => stack.open(from, '/order/42', 'Order 42')}>Open 42</Button>
            </View>
          )
        if (path === '/confirm')
          return (
            <View>
              <Text>Confirm submission</Text>
              {back}
            </View>
          )
        if (path === '/review')
          return (
            <View>
              <Text>Review draft</Text>
              <Text>{state}</Text>
              <Button onPress={() => stack.open(from, '/confirm', state, { modal: true })}>
                Confirm
              </Button>
              {back}
            </View>
          )
        if (path === '/edit')
          return (
            <View>
              <Text>{status}</Text>
              <TextInput
                label="Draft"
                value={state}
                onChangeText={(s) => {
                  announce('Edit order')
                  stack.update(from, s)
                }}
              />
              <Button onPress={() => stack.open(from, '/review', state, { modal: true })}>
                Review
              </Button>
              <Button
                onPress={() => {
                  const { signal } = stack
                  runtime
                    .invoke('storage.set', { key, value: stack.checkpoint() })
                    .then(() => {
                      if (!signal.aborted && stack.current().state === state) announce('Draft saved')
                    })
                    .catch(() => {
                      if (!signal.aborted) announce('Save failed')
                    })
                }}
              >
                Keep draft
              </Button>
              {back}
            </View>
          )
        return (
          <View>
            <Text>{state}</Text>
            <Button
              onPress={() => {
                announce('Edit order')
                stack.open(from, '/edit', '')
              }}
            >
              Edit
            </Button>
            {back}
          </View>
        )
      }}
    </RouteStack>
  )
}
