import { StrictMode, lazy, Suspense, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { SafeArea, SinexProvider, Button, useAppState, usePath } from 'sinex/dom'
import { BookOpen, Sun, Moon, ArrowLeft, PanelsTopLeft, Boxes, Gauge, WifiOff } from 'lucide-react'
import { runtime, useStudio, useText, nav } from './state'
import Focus from './Focus'
import { Playground } from './Playground'
import 'sinex/styles.css'
import './studio.css'

const Components = lazy(() => import('./Panels').then((m) => ({ default: m.Components })))
const Performance = lazy(() => import('./Panels').then((m) => ({ default: m.Performance })))
const Docs = lazy(() => import('./Panels').then((m) => ({ default: m.Docs })))
const labels: Record<string, string> = {
  web: 'Web',
  ios: 'iOS',
  android: 'Android',
  windows: 'Windows',
  linux: 'Linux',
  macos: 'macOS',
}

function Studio() {
  const path = usePath(nav)
  const dark = useStudio((s) => s.dark)
  const loaded = useStudio((s) => s.loaded)
  const cn = useStudio((s) => s.cn)
  const t = useText()
  const { online } = useAppState()
  const active = ['/components', '/performance', '/docs', '/focus'].includes(path) ? path : '/'
  useEffect(() => {
    document.documentElement.lang = cn ? 'zh-CN' : 'en'
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [cn, dark])
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path])
  const links = [
    ['/', PanelsTopLeft, t('Playground', '工作台')],
    ['/components', Boxes, t('Components', '组件')],
    ['/performance', Gauge, t('Performance', '性能')],
    ['/docs', BookOpen, t('Docs', '文档')],
  ] as const
  return (
    <SinexProvider runtime={runtime} theme={dark ? 'dark' : 'light'} className="studio">
      <SafeArea className="shell">
        {active === '/focus' ? (
          <main className="standalone">
            <Button variant="ghost" onClick={() => nav.replace('/')}>
              <ArrowLeft size={17} />
              {t('Playground', '返回工作台')}
            </Button>
            <Focus />
          </main>
        ) : (
          <>
            <header className="site-header">
              <div className="width">
                <a className="brand" href="#/">
                  <img
                    width="32"
                    height="32"
                    src={import.meta.env.BASE_URL + 'sinex-icon.svg'}
                    alt=""
                  />
                  Sinex
                </a>
                <span className="version">v0.1.0</span>
                <nav>
                  {links.map(([href, Icon, title]) => (
                    <a key={href} href={'#' + href} aria-current={active === href ? 'page' : undefined}>
                      <Icon size={17} />
                      {title}
                    </a>
                  ))}
                </nav>
                <div className="tools">
                  <a className="portable-link" href={import.meta.env.BASE_URL + 'app.html'}>
                    {t('Universal app', '跨端示例')} ↗
                  </a>
                  <span className="platform">
                    {!online && <WifiOff size={15} />}
                    {labels[runtime.platform] ?? runtime.platform}
                  </span>
                  <Button
                    variant="ghost"
                    className="square"
                    aria-label={t('中文', 'English')}
                    onClick={useStudio.getState().toggleLanguage}
                  >
                    {cn ? 'EN' : '中'}
                  </Button>
                  <Button
                    variant="ghost"
                    className="square"
                    aria-label={t('Toggle studio theme', '切换工作台主题')}
                    onClick={() => useStudio.setState({ dark: !dark })}
                  >
                    {dark ? <Sun size={18} /> : <Moon size={18} />}
                  </Button>
                </div>
              </div>
            </header>
            <main className="width">
              <Suspense fallback={<div className="loading">…</div>}>
                {!loaded ? (
                  <div className="loading">…</div>
                ) : active === '/components' ? (
                  <Components />
                ) : active === '/performance' ? (
                  <Performance />
                ) : active === '/docs' ? (
                  <Docs />
                ) : (
                  <Playground />
                )}
              </Suspense>
            </main>
          </>
        )}
      </SafeArea>
    </SinexProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Studio />
  </StrictMode>,
)
