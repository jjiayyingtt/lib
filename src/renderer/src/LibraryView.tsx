import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import type { Book, LibrarySnapshot, ScanProgress } from '@shared/types'
import { Cover } from './Cover'
import { Dropdown } from './Dropdown'
import { Icon } from './icons'
import { FolderMenu, folderTree } from './FolderMenu'
import { WindowButtons } from './WindowButtons'
import { useDismiss } from './useDismiss'
import { useLast, usePresence } from './usePresence'
import { Panel, clampPanel } from './Panel'
import { Palette, type Command } from './Palette'
import { UpdateButton } from './UpdateButton'
import {
  api, glowColour, groupBooks, knownColour, loadPref, renderPdfPage, savePref, sortBooks, splitAuthors, TRASH_NAME,
  type GroupKey, type SortKey
} from './lib'

interface Props {
  snap: LibrarySnapshot
  dark: boolean
  onToggleTheme(): void
  onClosed(): void
  onSwitched(s: LibrarySnapshot): void
  onManage(): void
}

interface Toast {
  id: number
  text: string
  error?: boolean
  action?: { label: string; run(): void }
}

const MIN_ZOOM = 22
const MAX_ZOOM = 240
const clampZoom = (v: number): number => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v))
const SORT_LABEL: Record<SortKey, string> = { author: 'author', title: 'title', added: 'recently added', colour: 'colour' }

let toastSeq = 0

export function LibraryView({ snap, dark, onToggleTheme, onClosed, onSwitched, onManage }: Props) {
  const { books, folders, vault } = snap
  const allFolderPaths = useMemo(() => [...folders, ...books.map((b) => b.folder)], [folders, books])
  const folderKids = useMemo(() => folderTree(allFolderPaths).children, [allFolderPaths])
  const countIn = useCallback((f: string) => (f ? books.filter((b) => b.folder === f || b.folder.startsWith(f + '/')).length : books.length), [books])
  const [zoom, setZoomState] = useState<number>(() => loadPref('zoom', 150))
  const [sort, setSort] = useState<SortKey>(() => loadPref('sort', 'author'))
  const [group, setGroup] = useState<GroupKey>(() => loadPref('group', 'none'))
  const [folder, setFolder] = useState('')
  const [inbox, setInbox] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [panelWidth, setPanelWidth] = useState<number>(() => clampPanel(loadPref('panelWidth', 400)))
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [palOpen, setPalOpen] = useState(false)
  const [palSeed, setPalSeed] = useState('')
  useEffect(() => {
    if (palOpen) savePref('palUsed', true)
  }, [palOpen])
  const [toasts, setToasts] = useState<Toast[]>([])
  const [progress, setProgress] = useState<ScanProgress | null>(null)
  const [dragging, setDragging] = useState(false)
  const [recent, setRecent] = useState<Set<string>>(new Set())
  const [colourTick, setColourTick] = useState(0)
  const [vaultMenu, setVaultMenu] = useState<{ vaults: { path: string; name: string }[] } | null>(null)
  const [vaultSub, setVaultSub] = useState(false)
  useEffect(() => {
    if (!vaultMenu) setVaultSub(false)
  }, [vaultMenu])
  const vaultRef = useRef<HTMLDivElement>(null)
  useDismiss(!!vaultMenu, [vaultRef], () => setVaultMenu(null))
  const vaultPresence = usePresence(!!vaultMenu)
  const shownVaultMenu = useLast(vaultMenu)
  const [bulkMode, setBulkMode] = useState<null | 'tag' | 'author' | 'series'>(null)
  const [bulkDraft, setBulkDraft] = useState('')
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)

  const appRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const zoomRef = useRef(zoom)
  const prevRects = useRef<Map<string, DOMRect> | null>(null)
  const anchor = useRef<{ id: string; top: number } | null>(null)
  const hoverId = useRef<string | null>(null)
  const tiltEl = useRef<HTMLElement | null>(null)
  const lastClicked = useRef<string | null>(null)
  const booksRef = useRef(books)
  booksRef.current = books
  zoomRef.current = zoom

  /* ---------- helpers ---------- */

  const notify = useCallback((text: string, opts: { error?: boolean; action?: Toast['action'] } = {}) => {
    const id = ++toastSeq
    setToasts((t) => [...t.slice(-2), { id, text, ...opts }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), opts.error ? 9000 : 6000)
  }, [])

  const fail = useCallback((err: unknown) => notify(String((err as Error)?.message || err), { error: true }), [notify])

  /** Record where every book is, so the next render can glide them to their new places. */
  const captureRects = useCallback(() => {
    const m = new Map<string, DOMRect>()
    mainRef.current?.querySelectorAll<HTMLElement>('[data-book]').forEach((n) => m.set(n.dataset.book!, n.getBoundingClientRect()))
    prevRects.current = m
  }, [])

  const withFlip = useCallback(<T,>(fn: () => T): T => {
    captureRects()
    return fn()
  }, [captureRects])
  const goFolder = useCallback((f: string) => withFlip(() => { setFolder(f); setInbox(false) }), [withFlip])

  const setZoom = useCallback((v: number, at?: { x: number; y: number }) => {
    const next = clampZoom(v)
    if (at) {
      const hit = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-book]')
      anchor.current = hit ? { id: hit.dataset.book!, top: hit.getBoundingClientRect().top } : null
    }
    captureRects()
    zoomRef.current = next
    setZoomState(next)
  }, [captureRects])

  useEffect(() => {
    const t = window.setTimeout(() => savePref('zoom', zoom), 300)
    return () => window.clearTimeout(t)
  }, [zoom])

  useLayoutEffect(() => {
    const main = mainRef.current
    if (!main) return
    const a = anchor.current
    anchor.current = null
    if (a) {
      const el = main.querySelector<HTMLElement>(`[data-book="${a.id}"]`)
      if (el) main.scrollTop += el.getBoundingClientRect().top - a.top
    }
    const prev = prevRects.current
    prevRects.current = null
    if (!prev) return
    const vh = window.innerHeight
    main.querySelectorAll<HTMLElement>('[data-book]').forEach((n) => {
      const p = prev.get(n.dataset.book!)
      if (!p) return
      const r = n.getBoundingClientRect()
      if (r.bottom < -300 || r.top > vh + 300) return
      const dx = p.left - r.left
      const dy = p.top - r.top
      const s = r.width ? p.width / r.width : 1
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(s - 1) < 0.01) return
      if (Math.abs(dx) > 2400 || Math.abs(dy) > 2400) return
      n.animate(
        [
          { transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${s})` },
          { transformOrigin: '0 0', transform: 'none' }
        ],
        { duration: 380, easing: 'cubic-bezier(.2,.7,.2,1)' }
      )
    })
  })

  /* ---------- derived lists ---------- */

  const inFolder = useMemo(
    () => (folder ? books.filter((b) => b.folder === folder || b.folder.startsWith(folder + '/')) : books),
    [books, folder]
  )
  const issueBooks = useMemo(() => inFolder.filter((b) => b.issues.length > 0), [inFolder])
  const visible = inbox ? issueBooks : inFolder
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => sortBooks(visible, sort), [visible, sort, colourTick])
  const sections = useMemo(() => {
    const recentBooks = inbox ? [] : sorted.filter((b) => recent.has(b.id))
    const rest = recentBooks.length ? sorted.filter((b) => !recent.has(b.id)) : sorted
    const groups = groupBooks(rest, sort === 'colour' ? 'none' : group)
    return recentBooks.length ? [{ key: '__recent', label: 'Recently added', books: recentBooks }, ...groups] : groups
  }, [sorted, recent, group, sort, inbox])
  const order = useMemo(() => sections.flatMap((s) => s.books.map((b) => b.id)), [sections])
  const openBook = books.find((b) => b.id === openId) ?? null
  const authorsCount = useMemo(() => new Set(books.flatMap((b) => b.authors)).size, [books])

  useEffect(() => {
    if (openId && !books.some((b) => b.id === openId)) setOpenId(null)
    setPicked((p) => {
      const keep = new Set([...p].filter((id) => books.some((b) => b.id === id)))
      return keep.size === p.size ? p : keep
    })
  }, [books, openId])

  /* ---------- library events ---------- */

  useEffect(() => api().library.onProgress(setProgress), [])

  // Render the first page of PDFs without a cover, one at a time in the background.
  const pdfTried = useRef(new Set<string>())
  useEffect(() => {
    let cancelled = false
    const queue = books.filter((b) => b.format === 'pdf' && b.coverSource === 'none' && !pdfTried.current.has(b.id))
    ;(async () => {
      for (const b of queue) {
        if (cancelled) return
        pdfTried.current.add(b.id)
        try {
          const { png } = await renderPdfPage(b.id, 1, 480)
          await api().books.cachePdfCover(b.id, png)
        } catch {
          /* Unreadable or protected PDF: it keeps its generated cover. */
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [books])

  const colourTimer = useRef<number | undefined>(undefined)
  const onColour = useCallback(() => {
    if (sort !== 'colour') return
    window.clearTimeout(colourTimer.current)
    colourTimer.current = window.setTimeout(() => setColourTick((t) => t + 1), 900)
  }, [sort])

  /* ---------- actions ---------- */

  const importPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return
      try {
        const res = await api().importer.importPaths(paths, folder || undefined)
        if (res.imported.length) {
          setRecent((r) => new Set([...r, ...res.imported]))
          const flagged = res.imported.filter((id) => booksRef.current.find((b) => b.id === id)?.issues.length).length
          notify(
            `Added ${res.imported.length} book${res.imported.length === 1 ? '' : 's'} to ${folder || vault.name}` + (flagged ? ` · ${flagged} need${flagged === 1 ? 's' : ''} attention` : ''),
            flagged ? { action: { label: 'Open Inbox', run: () => withFlip(() => setInbox(true)) } } : {}
          )
        }
        if (res.skipped.length) {
          const reasons = [...new Set(res.skipped.map((s) => s.reason))].join('; ')
          notify(`Skipped ${res.skipped.length} file${res.skipped.length === 1 ? '' : 's'}: ${reasons}`, { error: !res.imported.length })
        }
      } catch (err) {
        fail(err)
      }
    },
    [folder, vault.name, notify, fail, withFlip]
  )

  const pickAndImport = useCallback(async () => importPaths(await api().importer.pickFiles()), [importPaths])

  const exportBooks = useCallback(
    async (ids: string[]) => {
      try {
        const res = await api().books.exportToDisk(ids)
        if (!res) return
        if (res.written.length) {
          notify(`Saved ${res.written.length} cop${res.written.length === 1 ? 'y' : 'ies'} with your edits` + (res.notes.length ? '. ' + res.notes.join(' ') : ''), {
            action: { label: 'Open folder', run: () => void api().books.openLastExportFolder() }
          })
        }
        if (res.failed.length) notify(`Couldn’t save ${res.failed.map((f) => `“${f.title}” (${f.reason})`).join(', ')}`, { error: true })
      } catch (err) {
        fail(err)
      }
    },
    [notify, fail]
  )

  const trash = useCallback(
    async (ids: string[]) => {
      if (!ids.length) return
      if (ids.length > 1 && !window.confirm(`Move ${ids.length} books to the ${TRASH_NAME}?`)) return
      try {
        await api().books.trash(ids)
        setPicked(new Set())
        notify(`Moved ${ids.length} book${ids.length === 1 ? '' : 's'} to the ${TRASH_NAME}. You can restore ${ids.length === 1 ? 'it' : 'them'} from there.`)
      } catch (err) {
        fail(err)
      }
    },
    [withFlip, notify, fail]
  )

  const openDetails = useCallback((id: string | null) => withFlip(() => setOpenId(id)), [withFlip])

  const onTileClick = useCallback(
    (e: React.MouseEvent, id: string) => {
      if (e.ctrlKey || e.metaKey) {
        setPicked((p) => {
          const n = new Set(p)
          if (n.has(id)) n.delete(id)
          else n.add(id)
          return n
        })
      } else if (e.shiftKey && lastClicked.current) {
        const a = order.indexOf(lastClicked.current)
        const b = order.indexOf(id)
        if (a >= 0 && b >= 0) {
          const [from, to] = a < b ? [a, b] : [b, a]
          setPicked((p) => new Set([...p, ...order.slice(from, to + 1)]))
        }
      } else {
        setPicked(new Set())
        if (openId !== id) {
          if (openId) setOpenId(id)
          else openDetails(id)
        }
      }
      lastClicked.current = id
    },
    [order, openId, openDetails]
  )

  const nextIssue = useCallback(() => {
    const ids = sections.flatMap((s) => s.books).filter((b) => b.issues.length).map((b) => b.id)
    if (!ids.length) return
    const i = openId ? ids.indexOf(openId) : -1
    setOpenId(ids[(i + 1) % ids.length])
  }, [sections, openId])

  const applyBulk = useCallback(async () => {
    const ids = [...picked]
    const v = bulkDraft.trim()
    if (!ids.length || !bulkMode) return
    try {
      if (bulkMode === 'tag') {
        if (!v) return
        await api().books.addTags(ids, v.split(',').map((t) => t.trim()).filter(Boolean))
      } else if (bulkMode === 'author') {
        await api().books.update(ids, { authors: splitAuthors(v) })
      } else {
        await api().books.update(ids, { series: v })
      }
      notify(`Updated ${ids.length} book${ids.length === 1 ? '' : 's'}`)
      setBulkMode(null)
      setBulkDraft('')
    } catch (err) {
      fail(err)
    }
  }, [picked, bulkDraft, bulkMode, notify, fail])

  const showVaultMenu = useCallback(async () => {
    if (vaultMenu) return setVaultMenu(null)
    setVaultMenu({ vaults: await api().vaults.list() })
  }, [vaultMenu])

  const switchTo = useCallback(
    async (fn: () => Promise<LibrarySnapshot | null>) => {
      setVaultMenu(null)
      try {
        const s = await fn()
        if (s) {
          setOpenId(null)
          setPicked(new Set())
          setRecent(new Set())
          setFolder('')
          setInbox(false)
          onSwitched(s)
        }
      } catch (err) {
        fail(err)
      }
    },
    [onSwitched, fail]
  )

  // Bottom fade only while there's more below; recheck when the list or window size changes.
  useEffect(() => {
    const el = mainRef.current
    if (!el) return
    const update = (): void => {
      el.classList.toggle('fade-top', el.scrollTop > 4)
      el.classList.toggle('fade-bottom', el.scrollTop + el.clientHeight < el.scrollHeight - 4)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => ro.disconnect()
  }, [sections, zoom])

  useEffect(() => {
    // Keep reminding (up to 5 launches) until the palette has actually been used, or the tip is dismissed.
    if (loadPref('palUsed', false)) return
    const shown = loadPref('hintCount', 0)
    if (shown >= 5) return
    savePref('hintCount', shown + 1)
    const key = api().platform === 'mac' ? '⌘K' : 'Ctrl K'
    const t = window.setTimeout(
      () =>
        notify(`Tip: start typing anywhere to search, or press ${key} for every command.`, {
          action: { label: 'Got it', run: () => savePref('palUsed', true) }
        }),
      1200
    )
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------- gestures: pinch / Ctrl+scroll zoom ---------- */

  useEffect(() => {
    const main = mainRef.current
    if (!main) return
    let pinch: { d: number; z: number } | null = null
    let gz = 0
    const dist = (t: TouchList): number => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const wheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setZoom(zoomRef.current * Math.exp(-e.deltaY * 0.01), { x: e.clientX, y: e.clientY })
    }
    const ts = (e: TouchEvent): void => {
      if (e.touches.length === 2) pinch = { d: dist(e.touches), z: zoomRef.current }
    }
    const tm = (e: TouchEvent): void => {
      if (e.touches.length !== 2 || !pinch) return
      e.preventDefault()
      setZoom((pinch.z * dist(e.touches)) / pinch.d, {
        x: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        y: (e.touches[0].clientY + e.touches[1].clientY) / 2
      })
    }
    const te = (e: TouchEvent): void => {
      if (e.touches.length < 2) pinch = null
    }
    const gs = (e: Event): void => {
      e.preventDefault()
      gz = zoomRef.current
    }
    const gc = (e: Event): void => {
      e.preventDefault()
      const g = e as Event & { scale: number; clientX: number; clientY: number }
      setZoom(gz * g.scale, { x: g.clientX, y: g.clientY })
    }
    const o = { passive: false } as const
    main.addEventListener('wheel', wheel, o)
    main.addEventListener('touchstart', ts, o)
    main.addEventListener('touchmove', tm, o)
    main.addEventListener('touchend', te, o)
    main.addEventListener('gesturestart', gs, o)
    main.addEventListener('gesturechange', gc, o)
    return () => {
      main.removeEventListener('wheel', wheel)
      main.removeEventListener('touchstart', ts)
      main.removeEventListener('touchmove', tm)
      main.removeEventListener('touchend', te)
      main.removeEventListener('gesturestart', gs)
      main.removeEventListener('gesturechange', gc)
    }
  }, [setZoom])

  /* ---------- hover tilt and ambient colour ---------- */

  const colourOf = useCallback((id: string | null) => {
    const b = id ? booksRef.current.find((x) => x.id === id) : null
    return b ? knownColour(b) : null
  }, [])

  const setAmbient = useCallback(
    (hex: string | null) => appRef.current?.style.setProperty('--amb', hex ? glowColour(hex, dark ? 0.3 : 0.32) : 'rgba(0,0,0,0)'),
    [dark]
  )

  useEffect(() => {
    if (!hoverId.current) setAmbient(colourOf(openId))
  }, [openId, setAmbient, colourOf])

  const onPointerMove = (e: RPointerEvent<HTMLElement>): void => {
    const target = e.target as HTMLElement
    const tile = target.closest<HTMLElement>('[data-book]')
    const id = tile?.dataset.book ?? null
    if (id !== hoverId.current) {
      hoverId.current = id
      setAmbient(colourOf(id ?? openId))
    }
    const cv = zoom >= 80 ? target.closest<HTMLElement>('.bk .cv') : null
    if (tiltEl.current && tiltEl.current !== cv) {
      tiltEl.current.style.setProperty('--rx', '0deg')
      tiltEl.current.style.setProperty('--ry', '0deg')
    }
    tiltEl.current = cv
    if (cv && tile) {
      const r = cv.getBoundingClientRect()
      cv.style.setProperty('--ry', (((e.clientX - r.left) / r.width - 0.5) * 10).toFixed(2) + 'deg')
      cv.style.setProperty('--rx', (-((e.clientY - r.top) / r.height - 0.5) * 8).toFixed(2) + 'deg')
      const b = booksRef.current.find((x) => x.id === id)
      const th = Math.max(2, Math.min(9, (b?.pages ?? 300) / 120))
      cv.style.setProperty(
        '--edge',
        `${(th * 0.55).toFixed(1)}px ${(th * 0.35).toFixed(1)}px 0 -1px #EFE8DA, ${th.toFixed(1)}px ${(th * 0.6).toFixed(1)}px 0 -1px #D3C9B6, ${(th + 1.5).toFixed(1)}px ${(th * 0.6 + 1.5).toFixed(1)}px 0 -1px rgba(0,0,0,0.3), 0 30px 50px -14px var(--shadow)`
      )
    }
  }

  const onPointerLeave = (): void => {
    hoverId.current = null
    setAmbient(colourOf(openId))
    if (tiltEl.current) {
      tiltEl.current.style.setProperty('--rx', '0deg')
      tiltEl.current.style.setProperty('--ry', '0deg')
      tiltEl.current = null
    }
  }

  /* ---------- lasso (drag on empty space) ---------- */

  const lasso = useRef<{ x: number; y: number; base: Set<string>; moved: boolean } | null>(null)
  const toContent = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const m = mainRef.current!
    const r = m.getBoundingClientRect()
    return { x: e.clientX - r.left + m.scrollLeft, y: e.clientY - r.top + m.scrollTop }
  }
  const onPointerDown = (e: RPointerEvent<HTMLElement>): void => {
    const t = e.target as HTMLElement
    if (e.button !== 0 || t.closest('[data-book],button,input,select,textarea,a')) return
    const p = toContent(e)
    lasso.current = { ...p, base: e.ctrlKey || e.metaKey || e.shiftKey ? new Set(picked) : new Set(), moved: false }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already released */
    }
  }
  const onLassoMove = (e: RPointerEvent<HTMLElement>): void => {
    const l = lasso.current
    if (!l) return
    const p = toContent(e)
    const x = Math.min(l.x, p.x)
    const y = Math.min(l.y, p.y)
    const w = Math.abs(p.x - l.x)
    const h = Math.abs(p.y - l.y)
    if (!l.moved && w < 5 && h < 5) return
    l.moved = true
    setMarquee({ x, y, w, h })
    const m = mainRef.current!
    const mr = m.getBoundingClientRect()
    const hit = new Set(l.base)
    m.querySelectorAll<HTMLElement>('[data-book]').forEach((n) => {
      const r = n.getBoundingClientRect()
      const nx = r.left - mr.left + m.scrollLeft
      const ny = r.top - mr.top + m.scrollTop
      if (nx < x + w && nx + r.width > x && ny < y + h && ny + r.height > y) hit.add(n.dataset.book!)
    })
    setPicked(hit)
  }
  const onPointerUp = (): void => {
    const l = lasso.current
    lasso.current = null
    setMarquee(null)
    if (l && !l.moved) setPicked(l.base)
  }

  /* ---------- keyboard ---------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]')
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalSeed('')
        setPalOpen(true)
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void pickAndImport()
      } else if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault()
        setZoom(zoomRef.current * 1.25)
      } else if (mod && e.key === '-') {
        e.preventDefault()
        setZoom(zoomRef.current / 1.25)
      } else if (mod && e.key === '0') {
        e.preventDefault()
        setZoom(150)
      } else if (typing) {
        return
      } else if (!mod && !e.altKey && e.key.length === 1 && /\S/.test(e.key) && !palOpen) {
        // Start typing anywhere to search.
        e.preventDefault()
        setPalSeed(e.key)
        setPalOpen(true)
      } else if (e.key === 'Escape') {
        if (vaultMenu) setVaultMenu(null)
        else if (bulkMode) setBulkMode(null)
        else if (picked.size) setPicked(new Set())
        else if (openId) openDetails(null)
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setPicked(new Set(order))
      } else if (e.key === 'Delete' && picked.size) {
        void trash([...picked])
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setZoom, vaultMenu, bulkMode, picked, openId, openDetails, order, trash, pickAndImport, palOpen])

  /* ---------- drag and drop ---------- */

  const dragDepth = useRef(0)
  const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files')

  /* ---------- commands ---------- */

  const commands: Command[] = useMemo(() => {
    const sorts: SortKey[] = ['author', 'title', 'added', 'colour']
    return [
      { label: 'Add books…', hint: 'Ctrl O', icon: 'add', run: () => void pickAndImport() },
      { label: inbox ? 'Show the whole library' : 'Show Inbox', hint: `${issueBooks.length} need attention`, icon: inbox ? 'library' : 'inbox', run: () => withFlip(() => setInbox(!inbox)) },
      ...sorts.filter((s) => s !== sort).map((s) => ({ label: `Sort by ${SORT_LABEL[s]}`, hint: 'Sort', icon: 'sort' as const, run: () => withFlip(() => { setSort(s); savePref('sort', s) }) })),
      ...(['none', 'az', 'folder'] as GroupKey[]).filter((g) => g !== group).map((g) => ({
        label: g === 'none' ? 'Turn off grouping' : g === 'az' ? 'Group A–Z by author' : 'Group by folder',
        hint: 'Layout',
        icon: (g === 'none' ? 'ungroup' : 'group') as 'ungroup' | 'group',
        run: () => withFlip(() => { setGroup(g); savePref('group', g) })
      })),
      { label: 'Zoom to whole library', hint: 'Mosaic', icon: 'mosaic', run: () => setZoom(30) },
      { label: 'Zoom to covers', hint: 'Covers and titles', icon: 'covers', run: () => setZoom(140) },
      { label: 'Zoom to details', hint: 'Full captions', icon: 'details', run: () => setZoom(210) },
      { label: 'Select all', hint: 'Ctrl A', icon: 'selectAll', run: () => setPicked(new Set(order)) },
      ...(picked.size ? [{ label: `Save ${picked.size} selected to disk…`, hint: 'With your edits', icon: 'save' as const, run: () => void exportBooks([...picked]) }] : []),
      { label: dark ? 'Switch to light mode' : 'Switch to dark mode', hint: 'Appearance', icon: dark ? 'sun' : 'moon', run: onToggleTheme },
      { label: 'Rescan library folder', hint: vault.name, icon: 'rescan', run: () => void api().library.rescan() },
      { label: 'Open another library…', hint: 'Choose a folder', icon: 'folder', run: () => void switchTo(() => api().vaults.pickAndOpen()) },
      { label: 'Close library', hint: 'Back to the library list', icon: 'close', run: () => void api().vaults.close().then(onClosed) }
    ]
  }, [inbox, issueBooks.length, sort, group, order, picked, dark, vault.name, pickAndImport, withFlip, setZoom, exportBooks, onToggleTheme, switchTo, onClosed])

  /* ---------- render ---------- */

  const mosaic = zoom < 44
  const showTitle = zoom >= 110
  const showAuthor = zoom >= 135
  const showMeta = zoom >= 175
  const center = zoom >= 110 && zoom < 175
  const gapX = mosaic ? 5 : zoom < 110 ? 26 : 40
  const gapY = mosaic ? 5 : zoom < 110 ? 30 : 48
  const levelName = mosaic ? 'Whole library' : zoom < 110 ? 'Covers' : zoom < 135 ? 'Titles' : zoom < 175 ? 'Titles + authors' : 'Details'
  const stats = progress?.scanning
    ? `Reading ${progress.done} of ${progress.total} books…`
    : inbox
      ? `${issueBooks.length} need attention`
      : `${inFolder.length} book${inFolder.length === 1 ? '' : 's'}${folder ? ` in ${folder.split('/').pop()}` : ''} · ${authorsCount} authors`

  return (
    <div
      ref={appRef}
      className={'app ' + (dark ? 't-dark' : 't-light')}
      onDragEnter={(e) => {
        if (!hasFiles(e)) return
        dragDepth.current++
        setDragging(true)
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        const overCover = !!(e.target as HTMLElement).closest?.('[data-cover-drop]')
        if (overCover === dragging) setDragging(!overCover)
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (!dragDepth.current) setDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        const paths = Array.from(e.dataTransfer.files).map((f) => api().importer.pathForFile(f)).filter(Boolean)
        void importPaths(paths)
      }}
    >

      <div className="titlebar">
        <button type="button" className="tb-add" onClick={() => void pickAndImport()} aria-label="Add books" title="Add books · Ctrl O, or drop files anywhere">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <div className="tb-left" ref={vaultRef}>
            <button type="button" className="tb-vault" onClick={showVaultMenu} aria-haspopup="menu" aria-expanded={!!vaultMenu} title="Switch library">
              {vault.name}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
            </button>
            {vaultPresence.mounted && shownVaultMenu && (
              <div className={'menu tb-menu' + (vaultPresence.closing ? ' closing' : '')} role="menu">
                <div className="mi-subwrap" onMouseEnter={() => setVaultSub(true)} onMouseLeave={() => setVaultSub(false)}>
                  <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={vaultSub}
                    className={vaultSub ? 'on' : ''}
                    onClick={() => setVaultSub((o) => !o)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight') {
                        e.preventDefault()
                        setVaultSub(true)
                      }
                    }}
                  >
                    <span className="mi"><Icon name="switch" />Switch library</span>
                    <Icon name="chevronRight" size={14} />
                  </button>
                  {vaultSub && (
                    <div className="menu tb-submenu" role="menu" onKeyDown={(e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); setVaultSub(false) } }}>
                      <div className="menu-head">Your libraries</div>
                      {shownVaultMenu.vaults.map((v) => (
                        <button type="button" role="menuitem" key={v.path} onClick={() => (v.path === vault.path ? setVaultMenu(null) : void switchTo(() => api().vaults.open(v.path)))}>
                          <span className="mi mi-vault">
                            <Icon name="library" />
                            <span className="mi-text">
                              <span className="mi-name">{v.name}{v.path === vault.path && <span className="mi-check"><Icon name="check" size={14} /></span>}</span>
                              <span className="mi-path" title={v.path}>{v.path}</span>
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <hr />
                <button type="button" role="menuitem" onClick={() => void switchTo(() => api().vaults.pickAndOpen())}><span className="mi"><Icon name="folder" />Open another folder…</span></button>
                <button type="button" role="menuitem" onClick={() => { setVaultMenu(null); onManage() }}><span className="mi"><Icon name="library" />Manage libraries…</span></button>
                <button type="button" role="menuitem" onClick={() => { setVaultMenu(null); void api().library.rescan() }}><span className="mi"><Icon name="rescan" />Rescan this library</span></button>
                <button type="button" role="menuitem" onClick={() => { setVaultMenu(null); onToggleTheme() }}><span className="mi"><Icon name={dark ? 'sun' : 'moon'} />{dark ? 'Switch to light mode' : 'Switch to dark mode'}</span></button>
                <button type="button" role="menuitem" onClick={() => { setVaultMenu(null); void api().vaults.close().then(onClosed) }}><span className="mi"><Icon name="close" />Close library</span></button>
              </div>
            )}
          </div>
        <span className="tb-spacer" />
        <button
          type="button"
          className="tb-cmd"
          onClick={() => {
            setPalSeed('')
            setPalOpen(true)
          }}
          title="Command palette · search books and run commands"
          aria-label="Open command palette"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
          <kbd>{api().platform === 'mac' ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        <WindowButtons />
      </div>
      <div className="workspace">
        <div className="amb" />

        <div className="content">
          <main
            ref={mainRef}
            className={'main' + (mosaic ? ' mosaic' : zoom < 110 ? ' small' : '')}
            onPointerMove={(e) => {
              onPointerMove(e)
              onLassoMove(e)
            }}
            onPointerLeave={onPointerLeave}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          onScroll={(e) => {
            // Fade the edges only where there is more to scroll to.
            const el = e.currentTarget
            el.classList.toggle('fade-top', el.scrollTop > 4)
            el.classList.toggle('fade-bottom', el.scrollTop + el.clientHeight < el.scrollHeight - 4)
          }}
          >
            <h1 className="sr">{inbox ? 'Inbox' : vault.name}</h1>
            <nav className="crumbs" aria-label="Location">
              {(['', ...(folder ? folder.split('/').map((_, i, all) => all.slice(0, i + 1).join('/')) : [])] as string[]).map((path, i) => {
                const last = path === folder && !inbox
                const label = path ? path.split('/').pop() : 'Root'
                return (
                  <span key={path || '__root'} className="crumb">
                    {i > 0 && <Icon name="chevronRight" size={12} />}
                    <span className="crumb-seg">
                      <button
                        type="button"
                        className={'crumb-btn' + (last ? ' here' : '')}
                        aria-current={last ? 'location' : undefined}
                        title={path ? undefined : vault.path}
                        onClick={() => goFolder(path)}
                      >
                        {i === 0 && <Icon name="library" size={14} />}
                        {label}
                      </button>
                      {folderKids.has(path) && (
                        <FolderMenu
                          folders={allFolderPaths}
                          count={countIn}
                          value={folder}
                          startAt={path}
                          libraryName="Root"
                          onPick={goFolder}
                          trigger={(open, toggle) => (
                            <button type="button" className={'crumb-more' + (open ? ' open' : '')} aria-label={`Folders in ${label}`} title={`Folders in ${label}`} aria-expanded={open} onClick={toggle}>
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                            </button>
                          )}
                        />
                      )}
                    </span>
                  </span>
                )
              })}
              {inbox && (
                <span className="crumb">
                  <Icon name="chevronRight" size={12} />
                  <span className="here inbox">Inbox</span>
                </span>
              )}
            </nav>

            {inbox && issueBooks.length > 0 && (
              <div className="banner">
                <span>These books are missing a cover, author, title or series number. Open one to fix it.</span>
                <button type="button" className="small-btn" style={{ height: 38, padding: '0 16px' }} onClick={() => (openId ? nextIssue() : openDetails(order[0]))}>
                  Review one by one
                </button>
              </div>
            )}

            {books.length === 0 && !progress?.scanning && (
              <div className="empty">
                <h2>This library is empty</h2>
                <p>
                  Drop EPUB or PDF files anywhere in this window, or add them from your computer. They’ll be copied into <strong>{vault.name}</strong>. Books you put in that folder yourself show up here too.
                </p>
                <button type="button" className="primary" onClick={() => void pickAndImport()}>Add books</button>
              </div>
            )}
            {inbox && issueBooks.length === 0 && books.length > 0 && (
              <div className="empty">
                <h2>Nothing needs attention</h2>
                <p>Every book has a cover, an author and a proper title.</p>
                <button type="button" className="primary" onClick={() => withFlip(() => setInbox(false))}>Back to the library</button>
              </div>
            )}

            {sections.map((sec) => {
              const side = mosaic && group !== 'none' && sort !== 'colour' && sec.key !== '__recent'
              const head = sec.key === '__recent' || (group !== 'none' && sort !== 'colour')
              return (
                <section className={'section' + (side ? ' side' : '')} key={sec.key}>
                  {head && (
                    <h2 className="section-head">
                      {sec.label}
                      {!side && <small>{sec.books.length}</small>}
                    </h2>
                  )}
                  <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${zoom}px, 1fr))`, gap: `${gapY}px ${gapX}px` }}>
                    {sec.books.map((b) => (
                      <Tile
                        key={b.id + b.path}
                        book={b}
                        open={b.id === openId}
                        picked={picked.has(b.id)}
                        isNew={sec.key === '__recent'}
                        showFlag={b.issues.length > 0 && (inbox || zoom >= 80)}
                        showTitle={showTitle}
                        showAuthor={showAuthor}
                        showMeta={showMeta}
                        center={center}
                        onClick={onTileClick}
                        onColour={onColour}
                      />
                    ))}
                  </div>
                </section>
              )
            })}
            {marquee && <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
          </main>

          {openBook && (
            <Panel
              width={panelWidth}
              onResize={(w, done) => {
                setPanelWidth(w)
                if (done) savePref('panelWidth', w)
              }}
              book={openBook}
              books={books}
              inboxMode={inbox}
              onOpenBook={(id) => setOpenId(id)}
              onClose={() => openDetails(null)}
              onNext={nextIssue}
              onExport={exportBooks}
              onTrash={trash}
              notify={notify}
            />
          )}
        </div>
        <div className="dock" style={openBook ? { left: `calc(50% - ${panelWidth / 2}px)`, maxWidth: `calc(100% - ${panelWidth + 56}px)` } : undefined}>
          {toasts.map((t) => (
            <div key={t.id} className={'toast' + (t.error ? ' err' : '')} role="status">
              <span>{t.text}</span>
              {t.action && (
                <button type="button" onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)) }}>{t.action.label}</button>
              )}
            </div>
          ))}
          {picked.size > 0 && (
            <div className="bulk" role="toolbar" aria-label="Selected books">
              <span className="bulk-count"><b>{picked.size}</b>selected</span>
              {bulkMode ? (
                <>
                  <label className="sr" htmlFor="bulkin">{bulkMode === 'tag' ? 'Tags to add' : bulkMode === 'author' ? 'Author' : 'Series'}</label>
                  <input
                    id="bulkin"
                    autoFocus
                    value={bulkDraft}
                    placeholder={bulkMode === 'tag' ? 'Tags, separated by commas' : bulkMode === 'author' ? 'Author (use & for several)' : 'Series name (empty clears it)'}
                    onChange={(e) => setBulkDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void applyBulk()
                      if (e.key === 'Escape') {
                        e.stopPropagation()
                        setBulkMode(null)
                      }
                    }}
                  />
                  <button type="button" onClick={() => void applyBulk()}>Apply</button>
                  <button type="button" onClick={() => setBulkMode(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button type="button" onClick={() => { setBulkDraft(''); setBulkMode('tag') }}>Add tag</button>
                  <button type="button" onClick={() => { setBulkDraft(''); setBulkMode('author') }}>Set author</button>
                  <button type="button" onClick={() => { setBulkDraft(''); setBulkMode('series') }}>Set series</button>
                  <button type="button" onClick={() => void exportBooks([...picked])}>Save to disk</button>
                  <button type="button" className="danger" onClick={() => void trash([...picked])}>Move to {TRASH_NAME}</button>
                  <button type="button" aria-label="Clear selection" onClick={() => setPicked(new Set())} style={{ width: 34, padding: 0 }}>✕</button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <footer className="statusbar">
        <div className="sb-left">
          {(issueBooks.length > 0 || inbox) && (
            <button
              type="button"
              className={'sb-inbox' + (inbox ? ' on' : '')}
              onClick={() => withFlip(() => setInbox(!inbox))}
              aria-pressed={inbox}
              title={inbox ? 'Back to the whole library' : 'Show the books that need attention'}
            >
              <span className="sb-dot" aria-hidden="true" />
              {inbox ? 'Back to library' : `${issueBooks.length} to fix`}
            </button>
          )}
          <span className="sb-stats" role="status">{stats}</span>
        </div>
        <div className="sb-right">
          <UpdateButton />
                <Dropdown<SortKey>
                  compact
                  placement="up"
                  align="right"
                  name="Sort"
                    hideHeading
                  heading="Sort books by"
                  value={sort}
                  options={[
                    { value: 'author', label: 'Author', hint: 'Last name, then series order' },
                    { value: 'title', label: 'Title', hint: 'Ignoring “The” and “A”' },
                    { value: 'added', label: 'Recently added', hint: 'Newest first' },
                    { value: 'colour', label: 'Colour', hint: 'By cover colour' }
                  ]}
                  onChange={(v) => withFlip(() => { setSort(v); savePref('sort', v) })}
                />
                <Dropdown<GroupKey>
                  compact
                  placement="up"
                  name="Group"
                    hideHeading
                  heading="Group books"
                  value={group}
                  align="right"
                  options={[
                    { value: 'none', label: 'None', hint: 'One continuous grid' },
                    { value: 'az', label: 'A–Z by author', hint: 'Letter headings' },
                    { value: 'folder', label: 'Folder', hint: 'One section per folder' }
                  ]}
                  onChange={(v) => withFlip(() => { setGroup(v); savePref('group', v) })}
                />
          <span className="sb-sep" aria-hidden="true" />
            <div className="sb-zoom">
              <button type="button" className="sb-btn" aria-label="Zoom out" onClick={() => setZoom(zoom / 1.25)}>−</button>
              <label className="sb-range">
                <span className="sr">Zoom</span>
                <input type="range" min={MIN_ZOOM} max={MAX_ZOOM} value={Math.round(zoom)} onChange={(e) => setZoom(Number(e.target.value))} />
              </label>
              <button type="button" className="sb-btn" aria-label="Zoom in" onClick={() => setZoom(zoom * 1.25)}>+</button>
              <span className="sb-level">{levelName}</span>
            </div>
        </div>
      </footer>

      {palOpen && <Palette initialQuery={palSeed} commands={commands} books={books} onOpenBook={(id) => (openId ? setOpenId(id) : openDetails(id))} onClose={() => setPalOpen(false)} />}
      {dragging && <div className="dropzone">Drop to add to {folder || vault.name}</div>}
    </div>
  )
}

interface TileProps {
  book: Book
  open: boolean
  picked: boolean
  isNew: boolean
  showFlag: boolean
  showTitle: boolean
  showAuthor: boolean
  showMeta: boolean
  center: boolean
  onClick(e: React.MouseEvent, id: string): void
  onColour(id: string, hex: string): void
}

function Tile({ book: b, open, picked, isNew, showFlag, showTitle, showAuthor, showMeta, center, onClick, onColour }: TileProps) {
  const cls = ['bk', center && 'center', open && 'open', picked && 'picked', isNew && 'newbk'].filter(Boolean).join(' ')
  const meta = [b.format.toUpperCase(), b.pages ? `${b.pages.toLocaleString()} pp` : null, b.series ? `${b.series}${b.seriesIndex !== undefined ? ' #' + b.seriesIndex : ''}` : null]
    .filter(Boolean)
    .join(' · ')
  return (
    <button type="button" className={cls} data-book={b.id} title={showAuthor ? undefined : `${b.title} — ${b.authors.join(', ') || 'Unknown author'}`} onClick={(e) => onClick(e, b.id)} aria-pressed={picked}>
      <Cover book={b} showFlag={showFlag} onColour={onColour} />
      {showTitle && (
        <div className="caption">
          <div className={'t' + (showMeta ? ' two' : '')}>{b.title}</div>
          {showAuthor && <div className="a">{b.authors.join(', ') || 'Unknown author'}</div>}
          {showMeta && <div className="m">{meta}</div>}
          {showMeta && b.issues.length > 0 && <div className="i">{b.issues[0]}</div>}
        </div>
      )}
    </button>
  )
}
