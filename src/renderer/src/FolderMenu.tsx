import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useDismiss } from './useDismiss'
import { usePresence } from './usePresence'
import { Icon } from './icons'

/** Every folder in the library, including parents that only hold subfolders. */
export function folderTree(paths: string[]): { all: string[]; children: Map<string, string[]> } {
  const set = new Set<string>()
  for (const p of paths) {
    if (!p) continue
    const parts = p.split('/')
    for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join('/'))
  }
  const all = [...set].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
  const children = new Map<string, string[]>()
  for (const f of all) {
    const parent = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent)!.push(f)
  }
  return { all, children }
}

const leaf = (p: string): string => p.split('/').pop() || p
const parentOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

interface Props {
  /** Folder paths that hold books (relative, '/'-separated). */
  folders: string[]
  /** Number of books in a folder and everything below it ('' = whole library). */
  count(path: string): number
  /** The folder currently shown ('' = whole library). */
  value: string
  onPick(path: string): void
  libraryName: string
  /** The trigger; receives the open state. */
  trigger(open: boolean, toggle: () => void): ReactNode
  /** Level the menu opens at. Defaults to the current folder (or its parent if it has no subfolders). */
  startAt?: string
  placement?: 'down' | 'up'
  align?: 'left' | 'right'
  className?: string
}

/** A drill-down folder picker: one level at a time, with search across every folder. */
export function FolderMenu({ folders, count, value, onPick, libraryName, trigger, startAt, placement = 'down', align = 'left', className }: Props) {
  const [open, setOpen] = useState(false)
  const [level, setLevel] = useState('')
  const [query, setQuery] = useState('')
  const [dir, setDir] = useState<'in' | 'out' | ''>('')
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const tree = useMemo(() => folderTree(folders), [folders])

  useDismiss(open, [root], () => setOpen(false))
  const presence = usePresence(open)

  useEffect(() => {
    if (!open) return
    const start = startAt ?? (tree.children.has(value) || !value ? value : parentOf(value))
    setLevel(start)
    setQuery('')
    setDir('')
    requestAnimationFrame(() => search.current?.focus())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const pick = (p: string): void => {
    setOpen(false)
    if (p !== value) onPick(p)
  }
  const go = (p: string, d: 'in' | 'out'): void => {
    setDir(d)
    setLevel(p)
    search.current?.focus()
  }

  const q = query.trim().toLowerCase()
  const matches = q ? tree.all.filter((f) => f.toLowerCase().includes(q)).slice(0, 40) : []
  const kids = tree.children.get(level) ?? []
  const levelName = level ? leaf(level) : libraryName

  const row = (p: string, label: ReactNode, opts: { drill?: boolean; sub?: string } = {}): ReactNode => (
    <div key={p + (opts.drill ? '>' : '')} className={'fm-row' + (p === value ? ' sel' : '')}>
      <button type="button" className="fm-pick" onClick={() => pick(p)} title={opts.sub ? `${libraryName} › ${p.split('/').join(' › ')}` : undefined}>
        <Icon name="folder" size={14} />
        <span className="fm-text">
          <span className="fm-label">{label}</span>
          {opts.sub && <span className="fm-sub">{opts.sub}</span>}
        </span>
        <span className="fm-count">{count(p)}</span>
        {p === value && (
          <span className="fm-check">
            <Icon name="check" size={13} />
          </span>
        )}
      </button>
      {opts.drill && (
        <button type="button" className="fm-drill" aria-label={`Show folders in ${leaf(p)}`} title={`Folders in ${leaf(p)}`} onClick={() => go(p, 'in')}>
          <Icon name="chevronRight" size={14} />
        </button>
      )}
    </div>
  )

  return (
    <div className={'fm' + (className ? ' ' + className : '')} ref={root}>
      {trigger(open, () => setOpen((o) => !o))}
      {presence.mounted && (
        <div
          className={'fm-panel' + (placement === 'up' ? ' up' : '') + (align === 'right' ? ' right' : '') + (presence.closing ? ' closing' : '')}
          role="dialog"
          aria-label="Choose a folder"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
            } else if (e.key === 'Backspace' && !query && level) {
              e.preventDefault()
              go(parentOf(level), 'out')
            }
          }}
        >
          <label className="fm-search">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
            <input
              ref={search}
              value={query}
              placeholder="Find a folder…"
              aria-label="Find a folder"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches[0]) pick(matches[0])
              }}
            />
          </label>

          {q ? (
            <div className="fm-list">
              {matches.length === 0 && <div className="fm-empty">No folder called “{query.trim()}”</div>}
              {matches.map((f) => row(f, leaf(f), { sub: parentOf(f) ? parentOf(f).split('/').join(' › ') : libraryName }))}
            </div>
          ) : (
            <div className={'fm-list' + (dir ? ' slide-' + dir : '')} key={level}>
              {level && (
                <button type="button" className="fm-back" onClick={() => go(parentOf(level), 'out')}>
                  <span className="fm-back-icon">
                    <Icon name="chevronRight" size={14} />
                  </span>
                  {parentOf(level) ? leaf(parentOf(level)) : libraryName}
                </button>
              )}
              {row(level, level ? `All of ${levelName}` : 'All folders')}
              {kids.length > 0 && <div className="fm-sep" />}
              {kids.map((k) => row(k, leaf(k), { drill: tree.children.has(k) }))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
