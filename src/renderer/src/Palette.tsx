import { useEffect, useMemo, useRef, useState } from 'react'
import type { Book } from '@shared/types'
import { Icon, type IconName } from './icons'

export interface Command {
  label: string
  hint?: string
  icon?: IconName
  run(): void
}

interface Props {
  initialQuery?: string
  commands: Command[]
  books: Book[]
  onOpenBook(id: string): void
  onClose(): void
}

export function Palette({ initialQuery = '', commands, books, onOpenBook, onClose }: Props) {
  const [q, setQ] = useState(initialQuery)
  const [idx, setIdx] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])

  const items = useMemo(() => {
    const query = q.trim().toLowerCase()
    const cmds = (query ? commands.filter((c) => c.label.toLowerCase().includes(query)) : commands).map((c) => ({
      kind: 'Action',
      icon: c.icon,
      label: c.label,
      hint: c.hint ?? '',
      run: c.run
    }))
    const hits = query
      ? books
          .filter((b) => (b.title + ' ' + b.authors.join(' ') + ' ' + b.tags.join(' ') + ' ' + (b.series ?? '')).toLowerCase().includes(query))
          .slice(0, 8)
          .map((b) => ({ kind: 'Book', icon: undefined as IconName | undefined, label: b.title, hint: b.authors[0] ?? '', run: () => onOpenBook(b.id) }))
      : []
    return [...hits, ...cmds].slice(0, 14)
  }, [q, commands, books, onOpenBook])

  const pick = (i: number): void => {
    const it = items[i]
    if (!it) return
    onClose()
    it.run()
  }

  return (
    <div className="overlay">
      <button type="button" className="scrim" aria-label="Close command palette" onClick={onClose} />
      <div className="pal" role="dialog" aria-label="Command palette">
        <label>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
          <span className="sr">Search books or commands</span>
          <input
            ref={input}
            value={q}
            placeholder="Search books or type a command"
            onChange={(e) => {
              setQ(e.target.value)
              setIdx(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIdx((i) => Math.min(items.length - 1, i + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIdx((i) => Math.max(0, i - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                pick(idx)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                onClose()
              }
            }}
          />
        </label>
        <div className="list" role="listbox">
          {items.map((it, i) => (
            <button type="button" key={it.kind + it.label + i} className={'item' + (i === idx ? ' on' : '')} onMouseEnter={() => setIdx(i)} onClick={() => pick(i)}>
              {it.kind === 'Book' ? <span className="kind">Book</span> : <span className="kind pico">{it.icon && <Icon name={it.icon} />}</span>}
              <span className="label">{it.label}</span>
              <span className="hintx">{it.hint}</span>
            </button>
          ))}
          {items.length === 0 && <div style={{ padding: 20, textAlign: 'center', fontSize: 14, color: 'var(--muted)' }}>No books or commands match</div>}
        </div>
        <div className="foot"><span>↑↓ move</span><span>↵ run</span><span>Esc close</span></div>
      </div>
    </div>
  )
}
