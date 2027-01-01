// Every update is driven by a host event, including controlled form edits.
import { useState } from 'react'
import { Button, Text, TextInput } from 'sinex'
import { mount } from 'sinex/web'
import { create } from 'zustand'
import { atom, useAtom } from 'jotai'
import { Provider, useSelector, useDispatch } from 'react-redux'
import { legacy_createStore as createStore } from 'redux'
import { observable } from 'mobx'
import { observer } from 'mobx-react-lite'
import { proxy, useSnapshot } from 'valtio'
import { assign, createMachine } from 'xstate'
import { useMachine } from '@xstate/react'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import useSWR from 'swr'
import { useCounter } from 'react-use'
import { useRequest } from 'ahooks'
import { useCounter as useHookCounter } from 'usehooks-ts'
import { useImmer } from 'use-immer'
import { useController, useForm } from 'react-hook-form'
import { useFormik } from 'formik'
import { Form, Field } from 'react-final-form'
import { useForm as useTanStackForm } from '@tanstack/react-form'
import i18next from 'i18next'
import { initReactI18next, useTranslation } from 'react-i18next'
import { IntlProvider, FormattedMessage } from 'react-intl'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { Router, useLocation as useWouter } from 'wouter'
import { memoryLocation } from 'wouter/memory-location'
import { createTheme, createText, ThemeProvider } from '@shopify/restyle'

const store = create((set) => ({ count: 0, add: () => set((s) => ({ count: s.count + 1 })) }))
const countAtom = atom(0)
const redux = createStore((n = 0, { type }) => (type === 'add' ? n + 1 : n))
const mobx = observable({
  count: 0,
  add() {
    this.count++
  },
})
const state = proxy({ count: 0 })
const machine = createMachine({
  context: { count: 0 },
  on: { add: { actions: assign({ count: ({ context }) => context.count + 1 }) } },
})
const client = new QueryClient()
const queryKey = ['orders']
const location = memoryLocation()
const theme = createTheme({
  colors: { main: '#143456' },
  spacing: {},
  textVariants: { defaults: { color: 'main' } },
})
const Message = createText()
function counter(n, add) {
  return (
    <>
      <Text>{'Orders ' + n}</Text>
      <Button onPress={add}>Add</Button>
    </>
  )
}
function field(value, update) {
  return (
    <>
      <TextInput label="Draft" value={value} onChangeText={update} />
      <Text>{'Draft ' + (value || 'empty')}</Text>
    </>
  )
}
function route(path, navigate) {
  return (
    <>
      <Text>{path}</Text>
      <Button onPress={() => navigate(path === '/' ? '/orders/42' : '/')}>Navigate</Button>
    </>
  )
}
function Redux() {
  const value = useSelector((s) => s)
  const dispatch = useDispatch()
  return counter(value, () => dispatch({ type: 'add' }))
}
function Query() {
  const cache = useQueryClient()
  const { data } = useQuery({ queryKey, queryFn: async () => 0, staleTime: Infinity })
  return counter(data, () => cache.setQueryData(queryKey, (n) => n + 1))
}
function RouterScreen() {
  return route(useLocation().pathname, useNavigate())
}
function WouterScreen() {
  return route(...useWouter())
}
const probes = {
  zustand() {
    const { count, add } = store()
    return counter(count, add)
  },
  jotai() {
    const [n, set] = useAtom(countAtom)
    return counter(n, () => set((v) => v + 1))
  },
  'react-redux': () => (
    <Provider store={redux}>
      <Redux />
    </Provider>
  ),
  'mobx-react-lite': observer(() => counter(mobx.count, () => mobx.add())),
  valtio() {
    return counter(useSnapshot(state).count, () => state.count++)
  },
  '@xstate/react'() {
    const [snapshot, send] = useMachine(machine)
    return counter(snapshot.context.count, () => send({ type: 'add' }))
  },
  '@tanstack/react-query': () => (
    <QueryClientProvider client={client}>
      <Query />
    </QueryClientProvider>
  ),
  swr() {
    const { data, mutate } = useSWR('orders', async () => 0)
    return counter(data, () => mutate((v) => v + 1, { revalidate: false }))
  },
  'react-use'() {
    const [n, { inc }] = useCounter(0)
    return counter(n, () => inc())
  },
  ahooks() {
    const { data, run } = useRequest(async (n = 0) => n)
    return counter(data, () => run(data + 1))
  },
  'usehooks-ts'() {
    const { count, increment } = useHookCounter(0)
    return counter(count, increment)
  },
  'use-immer'() {
    const [order, set] = useImmer({ count: 0 })
    return counter(order.count, () =>
      set((draft) => {
        draft.count++
      }),
    )
  },
  'react-hook-form'() {
    const { control } = useForm({ defaultValues: { title: '' } })
    const { field: input } = useController({ control, name: 'title' })
    return field(input.value, input.onChange)
  },
  formik() {
    const form = useFormik({ initialValues: { title: '' }, onSubmit: (values) => values.title })
    return field(form.values.title, (v) => form.setFieldValue('title', v))
  },
  'react-final-form': () => (
    <Form
      onSubmit={(values) => values.title}
      render={() => <Field name="title">{({ input }) => field(input.value, input.onChange)}</Field>}
    />
  ),
  '@tanstack/react-form'() {
    const form = useTanStackForm({ defaultValues: { title: '' } })
    return (
      <form.Field name="title">{(input) => field(input.state.value, input.handleChange)}</form.Field>
    )
  },
  'react-i18next'() {
    const { t, i18n } = useTranslation()
    return (
      <>
        <Text>{t('title')}</Text>
        <Button onPress={() => i18n.changeLanguage(i18n.language === 'en' ? 'zh' : 'en')}>
          Translate
        </Button>
      </>
    )
  },
  'react-intl'() {
    const [locale, set] = useState('en')
    return (
      <IntlProvider locale={locale} messages={{ title: locale === 'en' ? 'Orders' : '工单' }}>
        <FormattedMessage id="title">{(chunks) => <Text>{chunks.join('')}</Text>}</FormattedMessage>
        <Button onPress={() => set(locale === 'en' ? 'zh' : 'en')}>Translate</Button>
      </IntlProvider>
    )
  },
  'react-router': () => (
    <MemoryRouter>
      <RouterScreen />
    </MemoryRouter>
  ),
  wouter: () => (
    <Router hook={location.hook}>
      <WouterScreen />
    </Router>
  ),
  '@shopify/restyle'() {
    const [n, set] = useState(0)
    return (
      <ThemeProvider theme={theme}>
        <Message>{'Orders ' + n}</Message>
        <Button onPress={() => set(n + 1)}>Add</Button>
      </ThemeProvider>
    )
  },
}

export async function start(name, root) {
  if (name === 'react-i18next')
    await i18next
      .use(initReactI18next)
      .init({
        lng: 'en',
        resources: { en: { translation: { title: 'Orders' } }, zh: { translation: { title: '工单' } } },
      })
  const Probe = probes[name]
  return mount(root, <Probe />)
}
