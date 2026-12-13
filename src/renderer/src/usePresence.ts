import { useEffect, useRef, useState } from 'react'

/**
 * Keeps a popover mounted for a moment after it closes so it can play an exit animation.
 * `closing` is true during that moment; render the element while `mounted` is true.
 */
export function usePresence(open: boolean, ms = 140): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)
  const wasOpen = useRef(open)

  useEffect(() => {
    if (open) {
      wasOpen.current = true
      setMounted(true)
      setClosing(false)
      return
    }
    if (!wasOpen.current) return
    wasOpen.current = false
    setClosing(true)
    const t = window.setTimeout(() => {
      setMounted(false)
      setClosing(false)
    }, ms)
    return () => window.clearTimeout(t)
  }, [open, ms])

  return { mounted: open || mounted, closing: !open && closing }
}

/** The last non-null value, so a closing popover can keep showing its content. */
export function useLast<T>(value: T | null): T | null {
  const last = useRef<T | null>(value)
  if (value !== null) last.current = value
  return value ?? last.current
}
