import {
  forwardRef,
  useId,
  useRef,
  useEffect,
  type ComponentPropsWithoutRef as Props,
  type CSSProperties,
  type ReactNode,
} from 'react'

const cls = (base: string, extra?: string) => (extra ? base + ' ' + extra : base)

export interface StackProps extends Props<'div'> {
  direction?: 'row' | 'column'
  gap?: CSSProperties['gap']
  align?: CSSProperties['alignItems']
  justify?: CSSProperties['justifyContent']
  wrap?: boolean
}
export const Stack = forwardRef<HTMLDivElement, StackProps>(function Stack(
  { direction = 'column', gap, align, justify, wrap, className, style, ...props },
  ref,
) {
  return (
    <div
      {...props}
      ref={ref}
      className={cls('sx-stack', className)}
      style={{
        flexDirection: direction,
        gap,
        alignItems: align,
        justifyContent: justify,
        flexWrap: wrap ? 'wrap' : undefined,
        ...style,
      }}
    />
  )
})

export const SafeArea = forwardRef<HTMLDivElement, Props<'div'>>(function SafeArea(
  { className, ...props },
  ref,
) {
  return <div {...props} ref={ref} className={cls('sx-safe', className)} />
})

export const ScrollView = forwardRef<HTMLDivElement, Props<'div'>>(function ScrollView(
  { className, ...props },
  ref,
) {
  return <div tabIndex={0} {...props} ref={ref} className={cls('sx-scroll', className)} />
})

export const Button = forwardRef<
  HTMLButtonElement,
  Props<'button'> & {
    variant?: 'primary' | 'secondary' | 'ghost'
    loading?: boolean
  }
>(function Button(
  { type = 'button', variant = 'primary', loading, disabled, className, children, ...props },
  ref,
) {
  return (
    <button
      {...props}
      type={type}
      ref={ref}
      disabled={disabled || loading}
      className={cls('sx-button', className)}
      aria-busy={loading || undefined}
      data-variant={variant}
    >
      {loading && <span className="sx-spinner" aria-hidden="true" />}
      {children}
    </button>
  )
})

export const TextField = forwardRef<
  HTMLInputElement,
  Omit<Props<'input'>, 'size'> & {
    label: ReactNode
    error?: ReactNode
  }
>(function TextField({ label, error, className, id, ...props }, ref) {
  const generated = useId()
  const inputId = id ?? generated
  const message = inputId + '-error'
  return (
    <div className={cls('sx-field', className)}>
      <label htmlFor={inputId}>{label}</label>
      <input
        {...props}
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={
          [props['aria-describedby'], error && message].filter(Boolean).join(' ') || undefined
        }
      />
      {error && (
        <span id={message} role="alert">
          {error}
        </span>
      )}
    </div>
  )
})

export const Switch = forwardRef<
  HTMLInputElement,
  Omit<Props<'input'>, 'type' | 'role' | 'children'> & { label: ReactNode }
>(function Switch({ label, className, ...props }, ref) {
  return (
    <label className={cls('sx-switch', className)}>
      <input {...props} ref={ref} type="checkbox" role="switch" />
      <span aria-hidden="true" />
      {label}
    </label>
  )
})

export function Dialog({
  open,
  onDismiss,
  className,
  onKeyDown,
  children,
  ...props
}: Omit<Props<'dialog'>, 'open' | 'onCancel'> & {
  open: boolean
  onDismiss: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = ref.current!
    if (!open) return
    node.showModal()
    return () => node.close()
  }, [open])
  return (
    <dialog
      {...props}
      ref={ref}
      className={cls('sx-dialog', className)}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        // WebKit can skip buttons entirely when full keyboard access is off.
        if (
          event.defaultPrevented ||
          event.key !== 'Tab' ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return
        const dialog = event.currentTarget
        const active = dialog.ownerDocument.activeElement
        if (active?.closest('dialog') !== dialog) return
        const controls = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'button, input, select, textarea, a[href], [tabindex], [contenteditable], summary, iframe',
          ),
        ).filter(
          (node) =>
            node.tabIndex >= 0 &&
            !node.matches(':disabled') &&
            !node.closest('[inert]') &&
            node.getClientRects().length &&
            getComputedStyle(node).visibility === 'visible',
        )
        const index = controls.findIndex((node) => node === active)
        if (
          index < 0 ||
          controls.some((node) => node.tabIndex > 0 || node.matches('input[type=radio]'))
        )
          return
        const step = event.shiftKey ? -1 : 1
        controls[(index + step + controls.length) % controls.length]!.focus()
        event.preventDefault()
      }}
      onCancel={(e) => {
        e.preventDefault()
        onDismiss()
      }}
    >
      {children}
    </dialog>
  )
}
