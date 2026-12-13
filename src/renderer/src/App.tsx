import { useEffect, useState } from 'react'
import type { LibrarySnapshot } from '@shared/types'
import { LibraryView } from './LibraryView'
import { VaultPicker } from './VaultPicker'
import { WindowButtons } from './WindowButtons'
import { Tooltips } from './Tooltips'
import { api, loadPref, savePref } from './lib'

type ThemeChoice = 'light' | 'dark' | null

function useTheme(): [boolean, () => void] {
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const [choice, setChoice] = useState<ThemeChoice>(() => loadPref<ThemeChoice>('theme', null))
  const [systemDark, setSystemDark] = useState(media.matches)
  useEffect(() => {
    const on = (e: MediaQueryListEvent): void => setSystemDark(e.matches)
    media.addEventListener('change', on)
    return () => media.removeEventListener('change', on)
  }, [media])
  const dark = choice ? choice === 'dark' : systemDark
  const toggle = (): void => {
    const next = dark ? 'light' : 'dark'
    setChoice(next)
    savePref('theme', next)
  }
  return [dark, toggle]
}

export function App() {
  const [snap, setSnap] = useState<LibrarySnapshot | null | undefined>(undefined)
  const [dark, toggleTheme] = useTheme()
  useEffect(() => {
    api().window.setTheme(dark)
    document.documentElement.className = 'os-' + api().platform
  }, [dark])

  useEffect(() => {
    let alive = true
    void api()
      .library.snapshot()
      .then((s) => alive && setSnap(s))
    const off = api().library.onChanged((s) => {
      if (s) setSnap(s)
    })
    return () => {
      alive = false
      off()
    }
  }, [])

  if (snap === undefined) return <div className={'app ' + (dark ? 't-dark' : 't-light')} />
  if (snap === null) {
    return (
      <div className={'app ' + (dark ? 't-dark' : 't-light')}>
        <div className="titlebar">
          <div className="tb-left" />
          <WindowButtons />
        </div>
        <VaultPicker onOpened={setSnap} />
        <Tooltips />
      </div>
    )
  }
  return (
    <>
      <LibraryView
        key={snap.vault.path}
        snap={snap}
        dark={dark}
        onToggleTheme={toggleTheme}
        onClosed={() => setSnap(null)}
        onSwitched={setSnap}
      />
      <Tooltips />
    </>
  )
}
