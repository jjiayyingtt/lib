import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from './lib'

interface Step {
  /** CSS selector of the control to point at; none, or not on screen, shows the card in the middle. */
  target?: string
  title: string
  body: string
}

const mod = (): string => (api().platform === 'mac' ? '⌘' : 'Ctrl ')

function steps(): Step[] {
  return [
    {
      title: 'Welcome to Lib',
      body: 'A library is just a folder of EPUBs and PDFs. Organise it however you like in Explorer or Finder: Lib follows along, and never changes your book files.'
    },
    {
      target: '.tb-add',
      title: 'Add books',
      body: `Click here, press ${mod()}O, or drop files anywhere in the window. They are copied into the folder you are viewing.`
    },
    {
      target: '.tb-cmd',
      title: 'Search and commands',
      body: `Start typing anywhere to find a book, or press ${mod()}K for every command: sorting, zoom, themes, switching libraries.`
    },
    {
      target: '.main .bk',
      title: 'Edit any book',
      body: 'Click a cover to open its details. Fix the title, authors, series, tags or cover. Your edits live in a hidden .lib folder; "Save to disk" writes copies with them built in.'
    },
    {
      target: '.statusbar .sb-right',
      title: 'Sort, group and zoom',
      body: `Arrange the shelf here. Zoom out to see the whole library at once: pinch, or hold ${mod().trim()} and scroll.`
    },
    {
      target: '.tb-vault',
      title: 'More than one library',
      body: 'Open several folders as libraries and switch between them from this name.'
    }
  ]
}

const GAP = 12
const CARD_W = 320

/** A short guided tour: dims the window, rings one control per step and explains it. */
export function Tour({ onDone }: { onDone: () => void }) {
  const list = useRef(steps()).current
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const step = list[i]
  const last = i === list.length - 1

  // Find the step's control, and follow it if the window resizes.
  useLayoutEffect(() => {
    const measure = (): void => {
      const el = step.target ? document.querySelector<HTMLElement>(step.target) : null
      const r = el?.getBoundingClientRect()
      setRect(r && r.width > 0 && r.height > 0 ? r : null)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [step])

  // Place the card beside the control: below it if there is room, else above; kept inside the window.
  useLayoutEffect(() => {
    const el = card.current
    if (!el) return
    const h = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    if (!rect) return setPos({ left: (vw - CARD_W) / 2, top: (vh - h) / 2 })
    const below = rect.bottom + GAP + h < vh - 8
    const top = below ? rect.bottom + GAP : Math.max(8, rect.top - GAP - h)
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - CARD_W / 2), vw - CARD_W - 8)
    setPos({ left, top })
  }, [rect, i])

  const next = (): void => (last ? onDone() : setI(i + 1))
  const back = (): void => setI(Math.max(0, i - 1))

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      e.stopPropagation()
      if (e.key === 'Escape') onDone()
      else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault()
        next()
      } else if (e.key === 'ArrowLeft') back()
    }
    // Capture, so typing-to-search and other shortcuts stay quiet while the tour is open.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  // The ring sits 6px outside the control, but never past the window's edge (the title bar and status bar touch it).
  const pad = 6
  const ring = rect && {
    left: Math.max(2, rect.left - pad),
    top: Math.max(2, rect.top - pad),
    right: Math.min(window.innerWidth - 2, rect.right + pad),
    bottom: Math.min(window.innerHeight - 2, rect.bottom + pad)
  }
  const host = (document.querySelector('.app') as HTMLElement | null) ?? document.body
  return createPortal(
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {ring ? (
        <div className="tour-ring" style={{ left: ring.left, top: ring.top, width: ring.right - ring.left, height: ring.bottom - ring.top }} />
      ) : (
        <div className="tour-scrim" />
      )}
      <div ref={card} className="tour-card" style={{ width: CARD_W, left: pos?.left ?? -9999, top: pos?.top ?? 0 }}>
        <div className="tour-count">
          {i + 1} of {list.length}
        </div>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.body}</p>
        <div className="tour-actions">
          <button type="button" className="tour-skip" onClick={onDone}>
            {last ? 'Close' : 'Skip tour'}
          </button>
          <div className="tour-nav">
            {i > 0 && (
              <button type="button" onClick={back}>
                Back
              </button>
            )}
            <button type="button" className="tour-next" onClick={next} autoFocus>
              {last ? 'Start reading' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    host
  )
}
