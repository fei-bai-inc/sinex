import { useEffect, useState, type ReactNode } from 'react'
import {
  MemoryRouter,
  Routes,
  Route,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router'
import { Text } from 'sinex'

function Home({ visited, children }: { visited: boolean; children?: ReactNode }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => {
    if (!visited)
      navigate('/items/42?title=' + encodeURIComponent('你好 🌍'), { state: { from: pathname } })
  }, [navigate, visited, pathname])
  return visited ? (children ?? <Text>Router ready</Text>) : <Text>Home</Text>
}

function Item({ visit }: { visit: () => void }) {
  const { id } = useParams()
  const [query] = useSearchParams()
  const { state } = useLocation()
  const navigate = useNavigate()
  const valid = id === '42' && query.get('title') === '你好 🌍' && state?.from === '/'
  useEffect(() => {
    if (valid) {
      visit()
      navigate(-1)
    }
  }, [valid, navigate, visit])
  return <Text>{valid ? 'Item 42' : 'Router failed'}</Text>
}

export default function App({ children }: { children?: ReactNode }) {
  const [visited, setVisited] = useState(false)
  return (
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<Home visited={visited}>{children}</Home>} />
        <Route path="/items/:id" element={<Item visit={() => setVisited(true)} />} />
      </Routes>
    </MemoryRouter>
  )
}
