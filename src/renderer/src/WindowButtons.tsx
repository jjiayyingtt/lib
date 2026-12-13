import { useEffect, useState } from 'react'
import { api } from './lib'

/**
 * Custom window buttons for Windows and Linux: three soft pebbles that grow and reveal
 * their icons when you hover the group. macOS keeps its native traffic lights.
 */
export function WindowButtons() {
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    void api().window.isMaximized().then(setMaximized)
    return api().window.onMaximized(setMaximized)
  }, [])

  if (api().platform === 'mac') return null

  return (
    <div className="pebbles" role="group" aria-label="Window">
      <button type="button" className="pebble" aria-label="Minimise" title="Minimise" onClick={() => api().window.minimize()}>
        <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M2.5 6h7" /></svg>
      </button>
      <button
        type="button"
        className="pebble"
        aria-label={maximized ? 'Restore' : 'Maximise'}
        title={maximized ? 'Restore' : 'Maximise'}
        onClick={() => api().window.toggleMaximize()}
      >
        {maximized ? (
          <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><rect x="1.6" y="3.8" width="6.6" height="6.6" rx="1.8" /><path d="M4.2 1.6h4.2a2 2 0 0 1 2 2v4.2" /></svg>
        ) : (
          <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><rect x="2.4" y="2.4" width="7.2" height="7.2" rx="2" /></svg>
        )}
      </button>
      <button type="button" className="pebble close" aria-label="Close" title="Close" onClick={() => api().window.close()}>
        <svg width="9" height="9" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" /></svg>
      </button>
    </div>
  )
}
