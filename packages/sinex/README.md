# sinex

Standard React components and a shared layout engine for native GPU hosts, browsers and mini-programs.

```tsx
import { useState } from 'react'
import { Button, Text, View } from 'sinex'

export default function App() {
  const [count, setCount] = useState(0)
  return (
    <View style={{ padding: 24, gap: 12 }}>
      <Text>{count}</Text>
      <Button onPress={() => setCount((n) => n + 1)}>Add one</Button>
    </View>
  )
}
```

Use `sinex/web` to mount in a sized HTML element. The CLI initializes `sinex/native` and `sinex/mini` for packaged apps. New hosts can use `sinex/renderer` and `sinex/binary`. Test an app with `render` from `sinex/testing`. React DOM components and their stylesheet are separately exported as `sinex/dom` and `sinex/styles.css`.

The portable API requires React 19.3. Keep browser-only components in a web entry. This is an experimental package.

Use `sinex/react-native` for an optional subset of React Native components, including View, Text, TextInput, Pressable, Image, StyleSheet and FlatList. The CLI's `create --react-native` template installs a local adapter under the `react-native` import name for compatible design systems. Native modules, imperative view refs and full Yoga layout are outside the subset. FlatList requires `getItemLayout`. For pre-indexed rows in a WindowList, use `createIndexedRowLayout(count, i => ({ offset, length }))` with contiguous immutable metrics starting at zero.

For a host that provides a 2D drawing context, use `mountCanvas` from `sinex/canvas`. The host supplies display size, image decoding, text editing, events and accessibility. Use `createFrameQueue` from `sinex/renderer` for an asynchronous receiver that reliably acknowledges complete frames. It folds pending visual changes into the latest state and preserves all React actions.

Use `WindowList` with `count` and `rowHeight` for fixed rows. For mixed heights, memoize `createRowLayout(count, index => height)` and pass it as `layout`. `Paragraph` shares line breaks across hosts and `TextInput` supports controlled single-line text. `useRuntime()` provides typed operations with cancellation and capability checks. New adapters can use `verifyAdapter` from `sinex/testing` to compare their retained scenes against a shared sequence of interactions.

`createRouteStack` and `RouteStack` from `sinex/navigation` support keyed instances, scoped checkpoints, browser history and mobile system navigation. Supply application permission checks and a private link resolver. `createMeasuredRows` corrects estimated heights by key. Use `createPager` for cancellable cursor reads and `createOutbox` for one pending durable write per storage key. The server must enforce idempotency on the submitted business ID.

## License

Sinex code uses the [MIT License](LICENSE). Dependencies retain their own terms. The bundled Manrope font is covered by the [SIL Open Font License 1.1](Manrope-OFL.txt).
