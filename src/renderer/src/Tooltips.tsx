import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

interface Tip {
  text: string
  x: number
  y: number
  below: boolean
}

const DELAY = 450
const WARM_DELAY = 60
const WARM_WINDOW = 400

/**
 * Replaces the browser's native tooltips app-wide. Any element with a `title`
 * gets a themed tooltip instead: the title is moved to `data-tip` on first
 * hover so the native one never appears.
 */
export function Tooltips() {
  const [tip, setTip] = useState<Tip | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const current = useRef<HTMLElement | null>(null)
  const lastHide = useRef(0)

  useEffect(() => {
    const hide = (): void => {
      window.clearTimeout(timer.current)
      if (current.current) lastHide.current = Date.now()
      current.current = null
      setTip(null)
    }

    const show = (el: HTMLElement): void => {
      const text = el.dataset.tip
      if (!text || !el.isConnected) return
      const r = el.getBoundingClientRect()
      const below = r.bottom + 44 < window.innerHeight
      setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below })
    }

    const onOver = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null
      const el = target?.closest?.<HTMLElement>('[title], [data-tip]') ?? null
      if (el === current.current) return
      hide()
      if (!el) return
      const title = el.getAttribute('title')
      if (title) {
        el.dataset.tip = title
        el.removeAttribute('title')
      }
      if (!el.dataset.tip) return
      current.current = el
      const warm = Date.now() - lastHide.current < WARM_WINDOW
      timer.current = window.setTimeout(() => show(el), warm ? WARM_DELAY : DELAY)
    }

    const onOut = (e: MouseEvent): void => {
      const to = e.relatedTarget as Node | null
      if (current.current && to && current.current.contains(to)) return
      if (current.current && e.target instanceof Node && current.current.contains(e.target)) hide()
    }

    document.addEventListener('mouseover', onOver)
    document.addEventListener('mouseout', onOut)
    document.addEventListener('mousedown', hide, true)
    document.addEventListener('keydown', hide, true)
    document.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    return () => {
      document.removeEventListener('mouseover', onOver)
      document.removeEventListener('mouseout', onOut)
      document.removeEventListener('mousedown', hide, true)
      document.removeEventListener('keydown', hide, true)
      document.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
      window.clearTimeout(timer.current)
    }
  }, [])

  // Keep the bubble on screen horizontally.
  const bubble = useRef<HTMLDivElement>(null)
  const [shift, setShift] = useState(0)
  // Measured before paint, and from the unshifted position: the bubble is still drawn with the previous tip's shift.
  useLayoutEffect(() => {
    const el = bubble.current
    if (!el || !tip) return setShift(0)
    const r = el.getBoundingClientRect()
    const left = r.left - shift
    const right = r.right - shift
    const pad = 8
    if (left < pad) setShift(pad - left)
    else if (right > window.innerWidth - pad) setShift(window.innerWidth - pad - right)
    else setShift(0)
  }, [tip])

  if (!tip) return null
  const host = (document.querySelector('.app') as HTMLElement | null) ?? document.body
  return createPortal(
    <div
      ref={bubble}
      role="tooltip"
      className={'tip' + (tip.below ? ' below' : ' above')}
      style={{ left: tip.x + shift, top: tip.y, '--arrow': `${-shift}px` } as React.CSSProperties}
    >
      {tip.text}
    </div>,
    host
  )
}
