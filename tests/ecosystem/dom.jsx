// Browser integrations are deliberately scoped to sinex/dom.
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, SinexProvider } from 'sinex/dom'
import { MemoryRouter, useNavigate, useLocation } from 'react-router-dom'
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  createMemoryHistory,
  useLocation as useTanStackLocation,
  useRouter,
} from '@tanstack/react-router'
import * as Location from 'react-location'
import {
  NavigationContainer,
  createNavigatorFactory,
  StackRouter,
  useNavigationBuilder,
} from '@react-navigation/native'
import { Plus, Minus } from 'lucide-react'
import * as Dialog from '@radix-ui/react-dialog'
import { Switch } from '@headlessui/react'
import { List } from 'react-window'
import { List as VirtualList } from 'react-virtualized'

function route(path, navigate) {
  return (
    <>
      <output>{path}</output>
      <Button onClick={() => navigate(path === '/' ? '/orders/42' : '/')}>Navigate</Button>
    </>
  )
}
function RouterScreen() {
  return route(useLocation().pathname, useNavigate())
}
function TanStackScreen() {
  const router = useRouter()
  const path = useTanStackLocation({ select: (location) => location.pathname })
  return route(path, (to) => router.navigate({ to }))
}
function TanStack() {
  const [router] = useState(() => {
    const root = createRootRoute()
    const children = ['/', '/orders/$id'].map((path) =>
      createRoute({ getParentRoute: () => root, path, component: TanStackScreen }),
    )
    return createRouter({
      routeTree: root.addChildren(children),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
  })
  return <RouterProvider router={router} />
}
function LocationScreen() {
  const navigate = Location.useNavigate()
  return route(Location.useLocation().current.pathname, (to) => navigate({ to }))
}
function LocationRouter() {
  const [location] = useState(
    () => new Location.ReactLocation({ history: Location.createMemoryHistory() }),
  )
  useEffect(() => () => location.destroy(), [location])
  return (
    <Location.Router
      location={location}
      routes={['/', 'orders/:id'].map((path) => ({ path, element: <LocationScreen /> }))}
    />
  )
}
function Navigator(props) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, props)
  return <NavigationContent>{descriptors[state.routes[state.index].key].render()}</NavigationContent>
}
const Stack = createNavigatorFactory(Navigator)()
function NativeScreen({ route: screen, navigation }) {
  return route(screen.name === 'Orders' ? '/' : '/orders/' + screen.params.id, (to) =>
    to === '/' ? navigation.goBack() : navigation.navigate('Detail', { id: 42 }),
  )
}
function Shelf({ virtual }) {
  const [choice, set] = useState('None')
  const row = ({ index, style, key }) => (
    <div key={key ?? index} style={style}>
      <Button onClick={() => set('Selected ' + index)}>{'Order ' + index}</Button>
    </div>
  )
  return (
    <>
      <output>{choice}</output>
      {virtual ? (
        <VirtualList width={320} height={160} rowCount={1000} rowHeight={40} rowRenderer={row} />
      ) : (
        <List style={{ height: 160 }} rowCount={1000} rowHeight={40} rowComponent={row} rowProps={{}} />
      )}
    </>
  )
}
const probes = {
  'react-router-dom': () => (
    <MemoryRouter>
      <RouterScreen />
    </MemoryRouter>
  ),
  '@tanstack/react-router': TanStack,
  'react-location': LocationRouter,
  '@react-navigation/native': () => (
    <NavigationContainer>
      <Stack.Navigator>
        <Stack.Screen name="Orders" component={NativeScreen} />
        <Stack.Screen name="Detail" component={NativeScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  ),
  'lucide-react'() {
    const [expanded, toggle] = useState(false)
    return (
      <Button onClick={() => toggle(!expanded)}>
        {expanded ? <Minus aria-label="Collapse" /> : <Plus aria-label="Expand" />}
      </Button>
    )
  },
  '@radix-ui/react-dialog': () => (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button>Review</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content>
          <Dialog.Title>Order 42</Dialog.Title>
          <Dialog.Description>Save changes?</Dialog.Description>
          <Dialog.Close asChild>
            <Button>Cancel</Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  ),
  '@headlessui/react'() {
    const [active, toggle] = useState(false)
    return (
      <Switch as={Button} checked={active} onChange={toggle}>
        Track order
      </Switch>
    )
  },
  'react-window': () => <Shelf />,
  'react-virtualized': () => <Shelf virtual />,
}
export function start(name, element) {
  const Probe = probes[name]
  const root = createRoot(element)
  root.render(
    <SinexProvider>
      <Probe />
    </SinexProvider>,
  )
  return root
}
