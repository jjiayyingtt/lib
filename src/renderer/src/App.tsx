import { useEffect, useState } from 'react'
import type { LibrarySnapshot } from '@shared/types'
import { LibraryView } from './LibraryView'
import { VaultPicker } from './VaultPicker'
import { WindowButtons } from './WindowButtons'
import { Tooltips } from './Tooltips'
import { Intro } from './Intro'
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
  const [managing, setManaging] = useState(false)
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

  // The introduction: once on the first launch, and again from "Show the introduction" in the command palette.
  const [intro, setIntro] = useState(() => !loadPref('introDone', false))
  useEffect(() => {
    const open = (): void => setIntro(true)
    window.addEventListener('lib:intro', open)
    return () => window.removeEventListener('lib:intro', open)
  }, [])
  const endIntro = (): void => {
    setIntro(false)
    savePref('introDone', true)
  }

  // The window shrinks to the picker whenever it's showing, and goes back to normal for a library.
  const picking = snap === null || managing
  useEffect(() => {
    if (snap !== undefined) api().window.setPickerMode(picking)
  }, [picking, snap])

  if (snap === undefined) return <div className={'app ' + (dark ? 't-dark' : 't-light')} />
  if (picking) {
    return (
      <div className={'app app-picker ' + (dark ? 't-dark' : 't-light')}>
        <VaultPicker
          currentPath={snap?.vault.path}
          onClose={snap ? () => setManaging(false) : undefined}
          onOpened={(s) => {
            setManaging(false)
            setSnap(s)
          }}
        />
        <Tooltips />
        {intro && <Intro onDone={endIntro} />}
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
        onManage={() => setManaging(true)}
      />
      <Tooltips />
      {intro && <Intro onDone={endIntro} />}
    </>
  )
}
