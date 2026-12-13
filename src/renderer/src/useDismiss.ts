import { useEffect, type RefObject } from 'react'

/**
 * Close a popover when the user clicks or taps anywhere outside it (or its trigger),
 * presses Escape, or switches away from the window.
 */
export function useDismiss(open: boolean, refs: RefObject<HTMLElement | null>[], close: () => void): void {
  useEffect(() => {
    if (!open) return
    const body = document.body
    body.dataset.popovers = String(Number(body.dataset.popovers || 0) + 1)
    const inside = (t: EventTarget | null): boolean => refs.some((r) => !!r.current && t instanceof Node && r.current.contains(t))
    const onDown = (e: PointerEvent): void => {
      if (!inside(e.target)) close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    // Capture phase so other handlers (e.g. lasso, which captures the pointer) can't swallow it.
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('blur', close)
    return () => {
      const n = Number(body.dataset.popovers || 1) - 1
      if (n > 0) body.dataset.popovers = String(n)
      else delete body.dataset.popovers
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', close)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
}
