import { createContext, useContext, useState } from 'react'
import { create } from 'zustand'
import {
  Button,
  Checkbox,
  Image,
  Paragraph,
  Row,
  Text,
  TextInput,
  View,
  WindowList,
  usePreference,
  useViewport,
  useTheme,
  ThemeProvider,
  lightTheme,
  type Theme,
} from 'sinex'

const dark: Theme = {
  ...lightTheme,
  background: '#121623',
  surface: '#202738',
  foreground: '#f1f5ff',
  muted: '#b5c1de',
  accent: '#416cf6',
}
const useCounter = create<{ count: number; increment: () => void; reset: () => void }>((set) => ({
  count: 0,
  increment: () => set((s) => ({ count: s.count + 1 })),
  reset: () => set({ count: 0 }),
}))

const Language = createContext(false)
function useText() {
  const zh = useContext(Language)
  return (english: string, chinese: string) => (zh ? chinese : english)
}

function Counter() {
  const t = useText()
  const theme = useTheme()
  const count = useCounter((s) => s.count)
  return (
    <View style={{ background: theme.accent, transitionMs: 160, radius: 22, padding: 24, gap: 8 }}>
      <Text style={{ fontSize: 14, weight: 'bold', color: '#d7e4ff' }}>
        {t('Shared React state', '共享 React 状态')}
      </Text>
      <Text style={{ height: 82, fontSize: 62, weight: 'bold', color: '#ffffff' }}>{count}</Text>
      <Row style={{ gap: 12 }}>
        <Button
          label={t('Increment', '加一')}
          onPress={useCounter.getState().increment}
          style={{ flex: 2, background: '#ffffff', color: '#234ee1' }}
        >
          {t('Add one', '加一')}
        </Button>
        <Button
          onPress={useCounter.getState().reset}
          style={{ background: '#2545bd', color: '#ffffff' }}
        >
          {t('Reset', '重置')}
        </Button>
      </Row>
    </View>
  )
}
function Checklist() {
  const t = useText()
  const [done, setDone] = useState([true, false, false])
  const [extra, setExtra] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  function add(value: string) {
    if (!value.trim()) return
    setExtra((tasks) => [...tasks, value.trim()])
    setDone((items) => [...items, false])
    setDraft('')
  }
  const theme = useTheme()
  return (
    <View style={{ padding: 20, radius: 20, background: theme.surface, gap: 6 }}>
      <Row>
        <Text style={{ fontSize: 18, weight: 'bold', flex: 2 }}>{t("Today's tasks", '今日任务')}</Text>
        <Text style={{ color: theme.muted, textAlign: 'end' }}>
          {done.filter(Boolean).length + ' / ' + done.length}
        </Text>
      </Row>
      {[
        t('Share a React component', '复用 React 组件'),
        t('Switch the theme', '切换主题'),
        t('Scroll 100,000 rows', '滚动十万行列表'),
        ...extra,
      ].map((text, i) => (
        <Checkbox
          key={i}
          label={text}
          checked={done[i]!}
          onChange={(value) => setDone((items) => items.map((v, index) => (index === i ? value : v)))}
        >
          <Paragraph
            label=""
            maxLines={3}
            lineHeight={21}
            style={{ flex: 1, color: done[i] ? theme.muted : theme.foreground }}
          >
            {text}
          </Paragraph>
        </Checkbox>
      ))}
      <Row style={{ gap: 10 }}>
        <TextInput
          label={t('New task', '新任务')}
          placeholder={t('New task', '新任务')}
          value={draft}
          autoCorrect={false}
          onChangeText={setDraft}
          onSubmitEditing={add}
          style={{ background: theme.background, borderWidth: 0 }}
        />
        <Button disabled={!draft.trim()} onPress={() => add(draft)} style={{ width: 72, height: 44 }}>
          {t('Add', '添加')}
        </Button>
      </Row>
    </View>
  )
}
function Screen({
  toggle,
  night,
  language,
}: {
  toggle: () => void
  night: boolean
  language: () => void
}) {
  const t = useText()
  const { height, width } = useViewport()
  const theme = useTheme()
  const [list, show] = useState(false)
  const pad = width < 380 ? 14 : 22
  return (
    <View
      style={{ background: theme.background, transitionMs: 160, align: 'center', minHeight: height }}
    >
      <View style={{ maxWidth: 920, padding: pad, gap: 18 }}>
        <Row style={{ height: 44, gap: 12 }}>
          <Image source="mark" style={{ width: 32, height: 32 }} />
          <Text style={{ fontSize: width < 365 ? 22 : 28, weight: 'bold' }}>Sinex</Text>
          <Button
            onPress={language}
            style={{ width: 64, height: 40, color: theme.foreground, background: theme.surface }}
          >
            {t('中文', 'EN')}
          </Button>
          <Button
            onPress={toggle}
            style={{ width: 78, height: 40, color: theme.foreground, background: theme.surface }}
          >
            {night ? t('Light', '浅色') : t('Dark', '深色')}
          </Button>
        </Row>
        {list ? (
          <>
            <Button onPress={() => show(false)}>{t('Back to overview', '返回首页')}</Button>
            <WindowList
              count={100000}
              rowHeight={52}
              renderRow={(i) => (
                <Row style={{ height: 50, paddingX: 14, background: theme.surface, radius: 8 }}>
                  <Text style={{ weight: 'bold' }}>{t('Record ', '记录 ') + (i + 1)}</Text>
                  <Text style={{ textAlign: 'end', color: theme.muted }}>
                    {'ID ' + String(i + 1).padStart(6, '0')}
                  </Text>
                </Row>
              )}
            />
          </>
        ) : (
          <>
            <View style={{ direction: width >= 720 ? 'row' : 'column', gap: 18 }}>
              <Counter />
              <Checklist />
            </View>
            <Button
              onPress={() => show(true)}
              style={{ background: theme.surface, color: theme.foreground }}
            >
              {t('Explore 100,000 rows', '浏览十万行列表')}
            </Button>
            <Text style={{ textAlign: 'center', fontSize: 13, color: theme.muted }}>
              React + Zustand / Sinex UI
            </Text>
          </>
        )}
      </View>
    </View>
  )
}

export default function App() {
  const [night, setNight] = useState(false)
  const { value, setValue } = usePreference('studio.language', 'en')
  return (
    <Language.Provider value={value === 'zh'}>
      <ThemeProvider value={night ? dark : lightTheme}>
        <Screen
          language={() => setValue(value === 'zh' ? 'en' : 'zh')}
          night={night}
          toggle={() => setNight((value) => !value)}
        />
      </ThemeProvider>
    </Language.Provider>
  )
}
