import { useEffect, useRef, useState } from 'react'
import type { LibrarySnapshot, VaultInfo } from '@shared/types'
import { api } from './lib'
import { Icon } from './icons'
import { useDismiss } from './useDismiss'
import { WindowButtons } from './WindowButtons'

interface Props {
  onOpened(s: LibrarySnapshot): void
  /** The library that's currently open, if the picker was opened from inside one. */
  currentPath?: string
  /** Shown when opened over an open library ("Manage libraries…"). */
  onClose?(): void
}

/** Library picker, modelled on Obsidian's vault switcher: your libraries on the left, create / open on the right. */
export function VaultPicker({ onOpened, currentPath, onClose }: Props) {
  const [vaults, setVaults] = useState<VaultInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [parent, setParent] = useState('')
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useDismiss(menuFor !== null, [menuRef], () => setMenuFor(null))

  const refresh = (): void => void api().vaults.list().then(setVaults)
  useEffect(() => {
    refresh()
    void api().vaults.defaultParent().then(setParent)
  }, [])

  useEffect(() => {
    if (!onClose) return
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !creating && menuFor === null) onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose, creating, menuFor])

  const attempt = async (fn: () => Promise<LibrarySnapshot | null>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const snap = await fn()
      if (snap) onOpened(snap)
    } catch (err) {
      setError(String((err as Error).message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    } finally {
      setBusy(false)
    }
  }

  const open = (v: VaultInfo): void => {
    if (v.missing) return setError(`Can’t find “${v.name}”. It may have been moved or deleted.`)
    if (v.path === currentPath) return onClose?.()
    void attempt(() => api().vaults.open(v.path))
  }

  return (
    <div className="vp">
      {/* No title bar here: the top edge drags the window, and the window buttons sit in the right column. */}
      <div className="vp-drag" aria-hidden="true" />
      <div className="vp-card" role="dialog" aria-label="Libraries">
        <aside className="vp-list" aria-label="Your libraries">
          {vaults.length === 0 ? (
            <div className="vp-empty">Libraries you open will appear here.</div>
          ) : (
            vaults.map((v) => (
              <div key={v.path} className={'vp-item' + (v.path === currentPath ? ' current' : '') + (v.missing ? ' missing' : '')}>
                <button type="button" className="vp-open" disabled={busy} onClick={() => open(v)} title={v.path}>
                  <span className="vp-name">{v.name}</span>
                  <span className="vp-path">{v.missing ? 'Folder not found' : v.path}</span>
                </button>
                <div className="vp-more-wrap" ref={menuFor === v.path ? menuRef : undefined}>
                  <button type="button" className="vp-more" aria-label={`Options for ${v.name}`} aria-expanded={menuFor === v.path} onClick={() => setMenuFor(menuFor === v.path ? null : v.path)}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
                  </button>
                  {menuFor === v.path && (
                    <div className="menu vp-menu" role="menu">
                      {!v.missing && (
                        <button type="button" role="menuitem" onClick={() => { setMenuFor(null); void api().vaults.reveal(v.path).catch((e) => setError(String(e.message || e))) }}>
                          <span className="mi"><Icon name="folder" />{api().platform === 'mac' ? 'Reveal in Finder' : 'Show in Explorer'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        disabled={v.path === currentPath}
                        onClick={async () => {
                          setMenuFor(null)
                          setVaults(await api().vaults.forget(v.path))
                          refresh()
                        }}
                      >
                        <span className="mi"><Icon name="close" />Remove from list</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </aside>

        <section className="vp-main">
          <div className="vp-winbtns">
            <WindowButtons />
          </div>
          {onClose && (
            <button type="button" className="vp-back" onClick={onClose} title="Back to the open library (Esc)">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
              Back to library
            </button>
          )}
          <div className="vp-brand">
            <span className="vp-logo"><Icon name="library" size={30} /></span>
            <h1>eLibrary</h1>
          </div>

          {creating ? (
            <div className="vp-create">
              <h2>Create new library</h2>
              <label className="vp-field">
                <span>Library name</span>
                <input
                  autoFocus
                  value={name}
                  placeholder="e.g. My books"
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && name.trim() && parent) void attempt(() => api().vaults.create(parent, name))
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      setCreating(false)
                    }
                  }}
                />
              </label>
              <div className="vp-field">
                <span>Location</span>
                <div className="vp-loc">
                  <span className="vp-loc-path" title={parent}>{parent || 'Choose a location'}</span>
                  <button type="button" className="ghost vp-btn" onClick={async () => { const p = await api().vaults.pickFolder(); if (p) setParent(p) }}>Browse</button>
                </div>
              </div>
              <div className="vp-actions">
                <button type="button" className="ghost vp-btn" onClick={() => { setCreating(false); setError(null) }}>Back</button>
                <button type="button" className="primary vp-btn" disabled={busy || !name.trim() || !parent} onClick={() => attempt(() => api().vaults.create(parent, name))}>
                  {busy ? 'Creating…' : 'Create'}
                </button>
              </div>
            </div>
          ) : (
            <div className="vp-rows">
              <div className="vp-row">
                <div>
                  <div className="vp-row-title">Create new library</div>
                  <div className="vp-row-sub">Start an empty folder for your books.</div>
                </div>
                <button type="button" className="primary vp-btn" disabled={busy} onClick={() => { setCreating(true); setError(null) }}>Create</button>
              </div>
              <div className="vp-row">
                <div>
                  <div className="vp-row-title">Open folder as library</div>
                  <div className="vp-row-sub">Use a folder of EPUBs and PDFs you already have. Your book files are never changed.</div>
                </div>
                <button type="button" className="ghost vp-btn" disabled={busy} onClick={() => attempt(() => api().vaults.pickAndOpen())}>Open</button>
              </div>
            </div>
          )}
          {error && <p className="vp-error" role="alert">{error}</p>}
        </section>
      </div>
    </div>
  )
}
