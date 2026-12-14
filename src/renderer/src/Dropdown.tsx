import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useDismiss } from './useDismiss'
import { usePresence } from './usePresence'

export interface DropdownOption<T extends string> {
  value: T
  label: string
  hint?: string
  depth?: number
  count?: number
  icon?: ReactNode
}

interface Props<T extends string> {
  /** Short name shown before the value, e.g. "Sort". */
  name: string
  heading: string
  value: T
  options: DropdownOption<T>[]
  onChange(value: T): void
  /** Text for the button when it differs from the selected option's label. */
  display?: string
  align?: 'left' | 'right'
  /** Small text-style trigger (for the status bar). */
  compact?: boolean
  placement?: 'down' | 'up'
  /** Keep the heading for screen readers only. */
  hideHeading?: boolean
}

/** A themed replacement for <select>: a pill button that opens a small panel of choices. */
export function Dropdown<T extends string>({ name, heading, value, options, onChange, display, align = 'left', compact = false, placement = 'down', hideHeading = false }: Props<T>) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (open) setActive(Math.max(0, options.findIndex((o) => o.value === value)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useDismiss(open, [root], () => setOpen(false))
  const presence = usePresence(open)

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.focus()
  }, [open, active])

  const choose = (v: T): void => {
    setOpen(false)
    if (v !== value) onChange(v)
  }

  return (
    <div className={'dd' + (compact ? ' compact' : '')} ref={root}>
      <button
        type="button"
        className={'dd-btn' + (open ? ' open' : '')}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span className="dd-name">{name}</span>
        <span className="dd-value">{display ?? current?.label}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {presence.mounted && (
        <div
          className={'dd-panel' + (align === 'right' ? ' right' : '') + (placement === 'up' ? ' up' : '') + (presence.closing ? ' closing' : '')}
          role="listbox"
          aria-label={heading}
          ref={list}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((i) => Math.min(options.length - 1, i + 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((i) => Math.max(0, i - 1))
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
              root.current?.querySelector<HTMLElement>('.dd-btn')?.focus()
            } else if (e.key === 'Tab') {
              setOpen(false)
            }
          }}
        >
          {!hideHeading && <div className="dd-head">{heading}</div>}
          <div className="dd-list">
            {options.map((o, i) => (
              <button
                type="button"
                key={o.value}
                role="option"
                aria-selected={o.value === value}
                data-i={i}
                tabIndex={i === active ? 0 : -1}
                className={'dd-opt' + (o.value === value ? ' sel' : '')}
                style={o.depth ? { paddingLeft: 12 + o.depth * 16 } : undefined}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o.value)}
              >
                {o.icon && <span className="dd-icon">{o.icon}</span>}
                <span className="dd-text">
                  <span className="dd-label">{o.label}</span>
                  {o.hint && <span className="dd-hint">{o.hint}</span>}
                </span>
                {o.count !== undefined && <span className="dd-count">{o.count}</span>}
                <svg className="dd-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
