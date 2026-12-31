import { useEffect, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  TextField,
  Stack,
  Switch,
  VirtualList,
  useRuntime,
  type Method,
} from 'sinex/dom'
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronRight,
  Play,
  Layers,
  MousePointer2,
  Check,
} from 'lucide-react'
import { useText } from './state'

export function Components() {
  const t = useText()
  const runtime = useRuntime()
  const [value, setValue] = useState('Hello from Sinex')
  const [result, setResult] = useState('')
  const [on, setOn] = useState(true)
  const [open, setOpen] = useState(false)
  const actions = [
    ['clipboard.write', t('Copy text', '复制文字')],
    ['share.text', t('Share', '调用分享')],
    ['haptics.tap', t('Haptic tap', '触感反馈')],
  ] as const
  const act = async (method: Method) => {
    try {
      await runtime.invoke(method, { text: value })
      setResult(method + ' ✓')
    } catch {
      setResult(t('Action failed or cancelled', '操作失败或已取消'))
    }
  }
  return (
    <>
      <div className="page-title">
        <h1>{t('Components', '组件')}</h1>
      </div>
      <div className="columns">
        <section className="panel">
          <div className="bar">
            <Layers size={18} />
            <h2>{t('Controls', '交互控件')}</h2>
          </div>
          <Stack className="sample" gap={18}>
            <TextField
              label={t('Message', '文字')}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              error={value.trim() ? '' : t('Enter some text', '请输入文字')}
            />
            <Switch
              label={t('Enable dialog', '启用对话框')}
              checked={on}
              onChange={(e) => setOn(e.target.checked)}
            />
            <Stack direction="row" gap={12} wrap>
              <Button onClick={() => setOpen(true)} disabled={!on || !value.trim()}>
                {t('Open dialog', '打开对话框')}
              </Button>
              <Button variant="secondary" onClick={() => setValue('')}>
                {t('Clear', '清空')}
              </Button>
            </Stack>
            <Dialog open={open} aria-labelledby="dialog-title" onDismiss={() => setOpen(false)}>
              <Stack gap={20}>
                <h2 id="dialog-title">{t('Your message', '消息预览')}</h2>
                <div style={{ overflowWrap: 'anywhere' }}>{value}</div>
                <Button onClick={() => setOpen(false)}>
                  <Check size={18} />
                  {t('Done', '完成')}
                </Button>
              </Stack>
            </Dialog>
          </Stack>
        </section>
        <section className="panel">
          <div className="bar">
            <MousePointer2 size={18} />
            <h2>
              {t('Host capabilities', '宿主能力')} · {runtime.platform}
            </h2>
          </div>
          <Stack className="sample" gap={16}>
            {actions.map(([method, label]) => (
              <Stack key={method} direction="row" gap={8} align="center" justify="space-between" wrap>
                <code>{method}</code>
                <Button
                  variant="secondary"
                  disabled={!runtime.supports(method) || !value.trim()}
                  onClick={() => void act(method)}
                >
                  {runtime.supports(method) ? label : t('Unavailable', '不支持')}
                </Button>
              </Stack>
            ))}
            <div role="status">{result}</div>
          </Stack>
        </section>
      </div>
    </>
  )
}

export function Performance() {
  const t = useText()
  const list = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const [count, setCount] = useState(0)
  const [running, setRunning] = useState(false)
  const [ms, setMs] = useState<number | null>(null)
  const rows = 100000
  const jump = (offset: number) => {
    list.current!.querySelector('[role=list]')!.scrollTop = offset
  }
  useEffect(() => {
    const node = list.current!
    const measure = () => setCount(node.querySelectorAll('[data-sx-row]').length)
    const observer = new MutationObserver(measure)
    observer.observe(node, { childList: true, subtree: true })
    measure()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame.current)
    }
  }, [])
  function run() {
    setRunning(true)
    setMs(null)
    const samples: number[] = []
    let last = 0
    function tick(now: number) {
      if (last) samples.push(now - last)
      last = now
      jump(samples.length * 128)
      if (samples.length < 90) {
        frame.current = requestAnimationFrame(tick)
        return
      }
      samples.sort((a, b) => a - b)
      setMs(samples[Math.ceil(samples.length * 0.95) - 1]!)
      setRunning(false)
    }
    frame.current = requestAnimationFrame(tick)
  }
  return (
    <>
      <div className="page-title">
        <h1>{t('Performance', '性能测试')}</h1>
        <Button loading={running} onClick={run}>
          {!running && <Play size={16} />}
          {running ? t('Sampling…', '测量中…') : t('Run benchmark', '运行测试')}
        </Button>
      </div>
      <div className="panel">
        <div className="metrics">
          <div>
            {t('Total rows', '总行数')}
            <strong>100,000</strong>
          </div>
          <div>
            {t('Mounted rows', '已挂载行数')}
            <strong data-testid="mounted">{count}</strong>
          </div>
          <div>
            {t('P95 frame interval', 'P95 帧间隔')}
            <strong data-testid="frame">{ms === null ? '—' : ms.toFixed(1) + ' ms'}</strong>
          </div>
        </div>
        <div className="bar">
          <Button variant="ghost" disabled={running} onClick={() => jump(0)}>
            <ArrowUpToLine size={15} />
            {t('Top', '顶部')}
          </Button>
          <Button variant="ghost" disabled={running} onClick={() => jump(rows * 48)}>
            <ArrowDownToLine size={15} />
            {t('Bottom', '底部')}
          </Button>
        </div>
        <div ref={list}>
          <VirtualList
            aria-label={t('Virtual list', '虚拟列表')}
            count={rows}
            rowHeight={48}
            height={384}
            renderRow={(i) => (
              <div className="record">
                <code>#{String(i + 1).padStart(6, '0')}</code>
                {t('Virtual row', '虚拟行')} {i + 1}
              </div>
            )}
          />
        </div>
      </div>
      <p className="note">
        {t(
          '90 animation frame intervals during a scripted scroll. Results depend on the display and browser load.',
          '自动滚动过程中采集 90 个动画帧间隔，结果受屏幕刷新率和浏览器负载影响。',
        )}
      </p>
    </>
  )
}

export function Docs() {
  const t = useText()
  return (
    <>
      <div className="page-title">
        <h1>{t('Quick start', '快速开始')}</h1>
      </div>
      <article className="panel guide">
        <h2>{t('Create a project', '创建项目')}</h2>
        <p>
          {t(
            'Run from the Sinex repository. Local mode bundles the SDK and CLI with your project.',
            '从 Sinex 仓库根目录运行，离线模板会随项目携带 SDK 与 CLI 包。',
          )}
        </p>
        <pre>
          <code>
            {'npm ci\nnpm run create -- ../my-app --local\ncd ../my-app\nnpm install\nnpm run dev'}
          </code>
        </pre>
        <h2>{t('One React entry for every host', '共用一个 React 入口')}</h2>
        <p>
          {t(
            'Edit App.tsx. Native apps use the GPU renderer. Web and mini-program adapters consume the same layout.',
            '修改 App.tsx。原生端使用 GPU 自绘，Web 和小程序端使用同一份布局结果。',
          )}
        </p>
        <pre>
          <code>{`import { useState } from 'react'
import { Button, Text, View } from 'sinex'

export default function App() {
  const [n, set] = useState(0)
  return (
    <View style={{ padding: 24, gap: 12 }}>
      <Text>{n}</Text>
      <Button onPress={() => set(n + 1)}>Add one</Button>
    </View>
  )
}`}</code>
        </pre>
        <h2>{t('Use React DOM on the web', 'Web 端复用 React DOM')}</h2>
        <pre>
          <code>{`import { SinexProvider, Button } from 'sinex/dom'
import 'sinex/styles.css'

export function App() {
  return (
    <SinexProvider theme="system">
      <Button onClick={() => console.log('Hello')}>Hello</Button>
    </SinexProvider>
  )
}`}</code>
        </pre>
        <p>
          {t(
            'Keep components that require HTML or browser APIs in the web entry.',
            '将需要 HTML 或浏览器 API 的组件保留在 Web 入口。',
          )}
        </p>
        <h2>{t('Build targets', '构建目标')}</h2>
        <p>
          {t(
            'Set your bundle ID in sinex.config.ts. Native builds need their platform toolchains.',
            '在 sinex.config.ts 设置应用标识。原生包依赖对应平台的工具链。',
          )}
        </p>
        {[
          'web',
          'ios',
          'android',
          'macos',
          'windows',
          'linux',
          'wechat',
          'douyin',
          'alipay',
          'baidu',
          'kuaishou',
        ].map((target) => (
          <div key={target}>
            <ChevronRight size={15} />
            <code>npm run sinex -- build {target}</code>
          </div>
        ))}
      </article>
    </>
  )
}
