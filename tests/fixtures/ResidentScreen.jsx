import { useState } from 'react'
import { Button } from 'sinex'
import { resident } from './Resident.jsx'

const colors = new Map()
export default function ResidentScreen() {
  const [keys, setKeys] = useState(() => Array.from({ length: 10000 }, (_, i) => i))
  return (
    <>
      <Button onPress={() => setKeys(keys.slice().reverse())}>Reverse</Button>
      {resident(keys, colors, 32)}
    </>
  )
}
