import { lazy, Suspense, useState, useEffect, useRef, type CSSProperties } from 'react'
import { Button, Switch, Stack, useMedia, useRuntime } from 'sinex/dom'
import {
  ArrowUpRight,
  Check,
  CircleCheck,
  Code2,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Plus,
  Minus,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Tablet,
  X,
  Copy,
  Braces,
} from 'lucide-react'
import { colors, defaults, useClock, useStudio, useText, nav } from './state'
import Focus from './Focus'

const Code = lazy(async () => {
  const { default: source } = await import('./Focus.tsx?raw')
  return {
    default: () => {
      const runtime = useRuntime()
      const t = useText()
      const [message, setMessage] = useState('')
      return (
        <section className="code">
          <header>
            <Braces size={17} /> Focus.tsx
            <Button
              variant="ghost"
              onClick={async () => {
                try {
                  await runtime.invoke('clipboard.write', { text: source })
                  setMessage(t('Copied', '已复制'))
                } catch {
                  setMessage(t('Select text to copy', '请选中文字复制'))
                }
              }}
            >
              <Copy size={15} />
              {message || t('Copy', '复制')}
            </Button>
          </header>
          <pre tabIndex={0}>
            <code>{source}</code>
          </pre>
        </section>
      )
    },
  }
})
function Inspector() {
  const t = useText()
  const config = useStudio((s) => s.config)
  const set = useStudio((s) => s.setConfig)
  const reset = useClock((s) => s.reset)
  const status = useStudio((s) => s.storage)
  const shades = [
    t('Blue', '蓝色'),
    t('Violet', '紫色'),
    t('Rose', '玫红'),
    t('Orange', '橙色'),
    t('Teal', '青绿'),
    t('Graphite', '深灰'),
  ]
  const duration = (value: number) => {
    reset()
    set({ minutes: value })
  }
  return (
    <aside className="inspector panel">
      <div className="bar">
        <SlidersHorizontal size={18} />
        <h2>{t('Inspector', '属性')}</h2>
        <Button
          variant="ghost"
          className="reset"
          onClick={() => {
            reset()
            set(defaults)
          }}
        >
          <RotateCcw size={14} />
          {t('Reset', '重置')}
        </Button>
      </div>
      <div className="options">
        <h3>{t('Appearance', '外观')}</h3>
        <div className="segments appearance">
          {(
            [
              ['light', Sun, t('Light', '浅色')],
              ['dark', Moon, t('Dark', '深色')],
              ['system', Monitor, t('Auto', '自动')],
            ] as const
          ).map(([theme, Icon, label]) => (
            <button key={theme} aria-pressed={config.theme === theme} onClick={() => set({ theme })}>
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
        <h3>{t('Accent color', '强调色')}</h3>
        <div className="swatches">
          {colors.map((accent, i) => (
            <button
              key={accent}
              style={{ background: accent, color: accent }}
              aria-label={shades[i]}
              aria-pressed={config.accent === accent}
              onClick={() => set({ accent })}
            >
              {config.accent === accent && <Check size={17} color="#fff" strokeWidth={3} />}
            </button>
          ))}
        </div>
        <h3>
          <label htmlFor="radius">{t('Corner radius', '圆角半径')}</label>
          <output>{config.radius} px</output>
        </h3>
        <input
          id="radius"
          type="range"
          min={0}
          max={32}
          value={config.radius}
          style={{ '--fill': (config.radius / 32) * 100 + '%' } as CSSProperties}
          onChange={(e) => set({ radius: e.target.valueAsNumber })}
        />
      </div>
      <div className="options second">
        <h3>{t('Focus duration', '专注时长')}</h3>
        <div className="stepper">
          <button
            aria-label={t('Shorter', '缩短')}
            disabled={config.minutes === 1}
            onClick={() => duration(Math.max(1, config.minutes - 5))}
          >
            <Minus size={16} />
          </button>
          <strong>
            {config.minutes} {t('min', '分钟')}
          </strong>
          <button
            aria-label={t('Longer', '延长')}
            disabled={config.minutes === 90}
            onClick={() => duration(Math.min(90, config.minutes + 5))}
          >
            <Plus size={16} />
          </button>
        </div>
        <Switch
          label={t('Show task list', '显示任务列表')}
          checked={config.tasks}
          onChange={(e) => set({ tasks: e.target.checked })}
        />
      </div>
      <div className="save" role="status">
        <CircleCheck size={15} />
        {status === 'saved'
          ? t('Saved on this device', '已保存到此设备')
          : status === 'memory'
            ? t('In memory only', '仅保留在内存中')
            : t('Syncing locally…', '正在同步到本地…')}
      </div>
    </aside>
  )
}
const sizes = ['desktop', 'tablet', 'phone'] as const
type Size = (typeof sizes)[number]
function Preview({ source }: { source: boolean }) {
  const t = useText()
  const [size, setSize] = useState<Size>('desktop')
  const [expanded, expand] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)))
    if (ref.current) observer.observe(ref.current)
    return () => observer.disconnect()
  }, [source])
  useEffect(() => {
    if (!expanded) return
    const exit = (e: KeyboardEvent) => {
      if (e.key === 'Escape') expand(false)
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [expanded])
  const narrow = useMedia('(max-width: 680px)')
  return (
    <section className={'preview panel' + (expanded ? ' expanded' : '')}>
      <div className="bar">
        <h2>
          <i />
          {t('Live preview', '实时预览')}
        </h2>
        {!source && (
          <>
            <div className="segments devices">
              {[Monitor, Tablet, Smartphone].map((Icon, i) => {
                const label = [t('Desktop', '桌面'), t('Tablet', '平板'), t('Mobile', '手机')][i]!
                return (
                  <button
                    key={label}
                    title={label}
                    aria-label={label}
                    disabled={narrow}
                    aria-pressed={(narrow ? 'phone' : size) === sizes[i]}
                    onClick={() => setSize(sizes[i]!)}
                  >
                    <Icon size={17} />
                  </button>
                )
              })}
            </div>
            <div className="dims">{width} px</div>
            <Button
              variant="ghost"
              className="square"
              aria-label={expanded ? t('Exit fullscreen', '退出全屏') : t('Fullscreen', '全屏')}
              onClick={() => expand(!expanded)}
            >
              {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </Button>
          </>
        )}
      </div>
      {source ? (
        <Suspense fallback={<div className="loading">…</div>}>
          <Code />
        </Suspense>
      ) : (
        <div className="canvas">
          <div className={'viewport ' + size} ref={ref}>
            <Focus />
          </div>
        </div>
      )}
    </section>
  )
}

export function Playground() {
  const t = useText()
  const [source, showSource] = useState(false)
  return (
    <>
      <header className="page-title">
        <h1>{t('Playground', '交互预览')}</h1>
        <Stack direction="row" gap={10}>
          <Button variant="secondary" aria-pressed={source} onClick={() => showSource(!source)}>
            {source ? <X size={17} /> : <Code2 size={17} />}
            {source ? t('Close code', '关闭代码') : t('View code', '查看代码')}
          </Button>
          <Button onClick={() => nav.push('/focus')}>
            {t('Open app', '打开应用')}
            <ArrowUpRight size={17} />
          </Button>
        </Stack>
      </header>
      <div className="workbench">
        <Preview source={source} />
        <Inspector />
      </div>
    </>
  )
}
