import { useEffect, useState } from 'react'
import type { UpdateState } from '@shared/types'
import { api } from './lib'

/** Status-bar button that appears once an update is ready (or, for the portable exe, available). */
export function UpdateButton() {
  const [state, setState] = useState<UpdateState>({ status: 'idle' })

  useEffect(() => {
    void api().updates.state().then(setState)
    return api().updates.onState(setState)
  }, [])

  if (state.status === 'ready') {
    return (
      <button type="button" className="sb-update" onClick={() => api().updates.install()} title={`Lib ${state.version} is downloaded. Restart to install it.`}>
        <span className="sb-dot" aria-hidden="true" />
        Restart to update
      </button>
    )
  }
  if (state.status === 'available') {
    return (
      <button type="button" className="sb-update" onClick={() => api().updates.openReleasePage()} title="Open the download page">
        <span className="sb-dot" aria-hidden="true" />
        Lib {state.version} available
      </button>
    )
  }
  return null
}
