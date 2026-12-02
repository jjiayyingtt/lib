import { useEffect, useState } from 'react'
import type { LibrarySnapshot, VaultInfo } from '@shared/types'
import { api } from './lib'

export function VaultPicker({ onOpened }: { onOpened(s: LibrarySnapshot): void }) {
  const [vaults, setVaults] = useState<VaultInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api().vaults.list().then(setVaults)
  }, [])

  const attempt = async (fn: () => Promise<LibrarySnapshot | null>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const snap = await fn()
      if (snap) onOpened(snap)
    } catch (err) {
      setError(String((err as Error).message || err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="picker">
      <div className="picker-card">
        <h1>eLibrary</h1>
        <p>
          Choose a folder to use as your library. Your books stay as ordinary files you can move and organise however you like. eLibrary keeps your edits in a hidden <code>.elibrary</code> folder inside it and never changes the book files.
        </p>
        <button type="button" className="primary" disabled={busy} onClick={() => attempt(() => api().vaults.pickAndOpen())}>
          {busy ? 'Opening…' : 'Open a folder as a library'}
        </button>
        {error && <p style={{ color: 'var(--danger)', margin: '16px 0 0' }}>{error}</p>}
        {vaults.length > 0 && (
          <div className="recent">
            <div className="kicker" style={{ margin: '0 0 6px 12px' }}>Recent libraries</div>
            {vaults.map((v) => (
              <div className="r" key={v.path}>
                <button type="button" className="open" disabled={busy} onClick={() => attempt(() => api().vaults.open(v.path))}>
                  <span className="serif" style={{ fontSize: 18 }}>{v.name}</span>
                  <span>{v.path}</span>
                </button>
                <button type="button" className="ghost" aria-label={`Remove ${v.name} from this list`} onClick={async () => setVaults(await api().vaults.forget(v.path))}>
                  Forget
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
