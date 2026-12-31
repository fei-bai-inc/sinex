import { useState, useEffect } from 'react'
import { Button, Stack, TextField, SinexProvider, useRuntime } from 'sinex/dom'
import { Check, Plus, Play, Pause, RotateCcw, X, Timer } from 'lucide-react'
import { useClock, useStudio, useText } from './state'

function Countdown() {
  const t = useText()
  const runtime = useRuntime()
  const minutes = useStudio((s) => s.config.minutes)
  const { deadline, remaining, reset, toggle } = useClock()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!deadline) return
    function tick() {
      const time = Date.now()
      setNow(time)
      if (time >= deadline!) {
        useClock.setState({ deadline: null, remaining: 0 })
        if (runtime.supports('haptics.tap')) void runtime.invoke('haptics.tap', {}).catch(() => {})
      }
    }
    tick()
    const timer = setInterval(tick, 250)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [deadline, runtime])
  const duration = minutes * 60
  const seconds = Math.max(
    0,
    Math.min(
      duration,
      Math.ceil(deadline ? (deadline - now) / 1000 : (remaining ?? duration * 1000) / 1000),
    ),
  )
  const digits = (value: number) => String(value).padStart(2, '0')
  return (
    <Stack className="mountains" align="center" justify="center">
      <span className="session">
        <Timer size={16} />
        {seconds === 0 ? t('Session complete', '专注完成') : t('Focus session', '专注时间')}
      </span>
      <div role="timer" className="digits">
        {digits(Math.floor(seconds / 60))}:{digits(seconds % 60)}
      </div>
      <Stack direction="row" gap={12}>
        <Button
          className="start"
          onClick={() => {
            setNow(Date.now())
            toggle(minutes)
          }}
        >
          {deadline ? <Pause fill="currentColor" size={16} /> : <Play fill="currentColor" size={16} />}
          {deadline
            ? t('Pause', '暂停')
            : remaining
              ? t('Resume', '继续')
              : t('Start focus', '开始专注')}
        </Button>
        <Button
          className="restart square"
          variant="ghost"
          aria-label={t('Reset timer', '重置计时')}
          onClick={reset}
        >
          <RotateCcw size={18} />
        </Button>
      </Stack>
    </Stack>
  )
}

function Tasks() {
  const t = useText()
  const tasks = useStudio((s) => s.tasks)
  const update = useStudio((s) => s.updateTasks)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const done = tasks.filter((task) => task.done).length
  return (
    <section className="tasks">
      <Stack direction="row" align="center" justify="space-between" gap={8}>
        <h3>
          {t("Today's tasks", '今日任务')}{' '}
          <small>
            {done}/{tasks.length}
          </small>
        </h3>
        <Button
          variant="ghost"
          className="add"
          disabled={tasks.length >= 100}
          onClick={() => setEditing(!editing)}
        >
          {editing ? <X size={17} /> : <Plus size={17} />}
          {editing ? t('Cancel', '取消') : t('Add task', '添加任务')}
        </Button>
      </Stack>
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!title.trim() || tasks.length >= 100) return
            update([...tasks, { title: title.trim(), done: false, id: Date.now() }])
            setTitle('')
            setEditing(false)
          }}
        >
          <TextField
            label={t('New task', '新任务')}
            autoFocus
            required
            maxLength={80}
            value={title}
            placeholder={t('What needs doing?', '要做点什么？')}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button type="submit" disabled={!title.trim()}>
            {t('Add', '添加')}
          </Button>
        </form>
      )}
      {tasks.length === 0 && <p>{t('Your list is clear.', '列表已清空。')}</p>}
      {tasks.map((task) => (
        <div key={task.id} className="task">
          <label>
            <input
              type="checkbox"
              checked={task.done}
              onChange={() =>
                update(tasks.map((row) => (row.id === task.id ? { ...row, done: !row.done } : row)))
              }
            />
            <span>{task.done && <Check size={13} strokeWidth={3} />}</span>
            <span>{task.title}</span>
          </label>
          <Button
            variant="ghost"
            className="remove square"
            aria-label={t('Remove ', '删除 ') + task.title}
            onClick={() => update(tasks.filter((row) => row.id !== task.id))}
          >
            <X size={16} />
          </Button>
        </div>
      ))}
    </section>
  )
}

export default function Focus() {
  const { theme, accent, radius, tasks } = useStudio((s) => s.config)
  return (
    <SinexProvider
      theme={theme}
      className="focus"
      tokens={{ accent, 'on-accent': 'white', radius: radius + 'px', font: 'Manrope, sans-serif' }}
    >
      <Countdown />
      {tasks && <Tasks />}
    </SinexProvider>
  )
}
