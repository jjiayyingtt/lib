import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useDismiss } from './useDismiss'
import { useLast, usePresence } from './usePresence'
import type { Book, BookEdits } from '@shared/types'
import { Icon } from './icons'
import { Cover } from './Cover'
import { api, coverStyleFor, drawCoverPng, formatSize, joinAuthors, renderPdfPage, splitAuthors, TRASH_NAME } from './lib'

export const PANEL_MIN = 320
export const PANEL_MAX = 520
export const clampPanel = (w: number): number =>
  Math.round(Math.max(PANEL_MIN, Math.min(PANEL_MAX, w, window.innerWidth - 460)))

interface Props {
  width: number
  onResize(width: number, done: boolean): void
  book: Book
  books: Book[]
  inboxMode: boolean
  onClose(): void
  onNext?: () => void
  onOpenBook(id: string): void
  onExport(ids: string[]): void
  onTrash(ids: string[]): void
  notify(text: string, opts?: { error?: boolean }): void
}

/** Text that looks finished until you click it; then it becomes an input in the same place and style. */
function Editable(props: {
  value: string
  onSave(v: string): void
  label: string
  className: string
  placeholder?: string
  multiline?: boolean
  allowEmpty?: boolean
  empty?: ReactNode
  startEditing?: number
  /** Keep to one line; if it doesn't fit, scroll it back and forth slowly. */
  marquee?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(props.value)
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const boxRef = useRef<HTMLButtonElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const [overflow, setOverflow] = useState(0)

  useEffect(() => {
    if (!props.marquee || editing) return
    const box = boxRef.current
    const text = textRef.current
    if (!box || !text) return
    const measure = (): void => {
      const pad = parseFloat(getComputedStyle(box).paddingLeft) + parseFloat(getComputedStyle(box).paddingRight)
      setOverflow(Math.max(0, Math.ceil(text.scrollWidth - (box.clientWidth - pad))))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    void document.fonts.ready.then(measure)
    return () => ro.disconnect()
  }, [props.marquee, props.value, editing])

  useEffect(() => {
    if (props.startEditing) begin()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.startEditing])

  function begin(): void {
    setDraft(props.value)
    setEditing(true)
    setTimeout(() => {
      ref.current?.focus()
      ref.current?.select()
    }, 0)
  }
  function save(): void {
    setEditing(false)
    const v = props.multiline ? draft.trim() : draft.replace(/\s+/g, ' ').trim()
    if (v === props.value) return
    if (!v && !props.allowEmpty) return
    props.onSave(v)
  }
  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.stopPropagation()
      setEditing(false)
    } else if (e.key === 'Enter' && (!props.multiline || e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      save()
    }
  }

  if (editing) {
    return props.multiline ? (
      <textarea ref={ref} className={props.className + ' editing'} aria-label={props.label} value={draft} rows={6} placeholder={props.placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={onKey} />
    ) : (
      <input ref={ref} className={props.className + ' editing'} aria-label={props.label} value={draft} placeholder={props.placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={onKey} />
    )
  }
  if (!props.value && props.empty) return <span onClick={begin}>{props.empty}</span>
  return (
    <button
      ref={boxRef}
      type="button"
      className={props.className + ' ed' + (props.marquee ? ' oneline' : '') + (overflow > 0 ? ' scrolling' : '')}
      onClick={begin}
      title={props.marquee ? props.value : `Click to edit ${props.label.toLowerCase()}`}
    >
      {props.marquee && props.value ? (
        <span
          ref={textRef}
          className="marq"
          style={overflow > 0 ? ({ '--dist': `${overflow}px`, '--dur': `${Math.max(7, overflow / 22 + 4)}s` } as React.CSSProperties) : undefined}
        >
          {props.value}
        </span>
      ) : (
        props.value || <span className="ph">{props.placeholder}</span>
      )}
    </button>
  )
}

export function Panel({ width, onResize, book, books, inboxMode, onClose, onNext, onOpenBook, onExport, onTrash, notify }: Props) {
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState(false)
  const barRef = useRef<HTMLDivElement>(null)
  useDismiss(menu, [barRef], () => setMenu(false))
  const menuPresence = usePresence(menu)
  const [more, setMore] = useState(false)
  const [tagDraft, setTagDraft] = useState('')
  const [tagEditing, setTagEditing] = useState(false)
  const [tagSug, setTagSug] = useState(-1)
  const [pageDraft, setPageDraft] = useState<string | null>(null)
  const [editSeries, setEditSeries] = useState(false)
  const [seriesDraft, setSeriesDraft] = useState({ name: book.series ?? '', num: book.seriesIndex !== undefined ? String(book.seriesIndex) : '' })
  const [coverDrag, setCoverDrag] = useState(false)
  const [gapDrop, setGapDrop] = useState<string | null>(null)
  const [gapPick, setGapPick] = useState<number | null>(null)
  const [gapQuery, setGapQuery] = useState('')
  const stripRef = useRef<HTMLElement>(null)
  const [replaceId, setReplaceId] = useState<string | null>(null)
  const [slotMenu, setSlotMenu] = useState<{ id: string; n: number | null; x: number; y: number; up: boolean } | null>(null)
  const [numDraft, setNumDraft] = useState<string | null>(null)
  const slotPresence = usePresence(!!slotMenu)
  const shownSlot = useLast(slotMenu)
  const [gapPos, setGapPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxH: number; up: boolean } | null>(null)
  const gapPresence = usePresence(gapPick !== null)
  const shownGapPick = useLast(gapPick)
  const shownGapPos = useLast(gapPos)

  // The picker floats above everything (including the footer), placed under the strip, or above it if there's no room.
  useLayoutEffect(() => {
    if (gapPick === null) return setGapPos(null)
    const place = (): void => {
      const el = stripRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const below = window.innerHeight - r.bottom - 16
      const above = r.top - 80 // stay below the floating top bar
      const up = below < 300 && above > below
      setGapPos({
        left: r.left - 10,
        width: r.width + 20,
        top: up ? undefined : r.bottom + 10,
        bottom: up ? window.innerHeight - r.top + 10 : undefined,
        maxH: Math.max(160, Math.min(440, up ? above - 10 : below - 10)),
        up
      })
    }
    place()
    const scroller = stripRef.current?.closest('.p2-scroll')
    scroller?.addEventListener('scroll', place)
    window.addEventListener('resize', place)
    return () => {
      scroller?.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
    }
  }, [gapPick])
  const [focusAuthor, setFocusAuthor] = useState(0)
  const [focusTitle, setFocusTitle] = useState(0)
  // Hero cover that collapses into a sticky mini header as the panel scrolls.
  const scrollRef = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  const [sug, setSug] = useState<{ open: boolean; i: number }>({ open: false, i: -1 })
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = 0
    el.style.setProperty('--p', '0')
    setCompact(false)
  }, [book.id])
  const [descLong, setDescLong] = useState(false)
  const descRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = descRef.current?.firstElementChild as HTMLElement | null
    if (el && !more) setDescLong(el.scrollHeight > el.clientHeight + 2)
  }, [book.description, more])

  // The panel stays mounted while you switch books (so it doesn't slide in again); reset per-book UI state instead.
  useEffect(() => {
    setMenu(false)
    setMore(false)
    setPageDraft(null)
    setEditSeries(false)
    setTagDraft('')
    setCoverDrag(false)
    setGapPick(null)
    setSlotMenu(null)
    setReplaceId(null)
  }, [book.id])

  const save = async (patch: BookEdits): Promise<void> => {
    try {
      await api().books.update([book.id], patch)
    } catch (err) {
      notify(String((err as Error).message || err), { error: true })
    }
  }
  const run = async (fn: () => Promise<unknown>, done?: string): Promise<void> => {
    setBusy(true)
    try {
      await fn()
      if (done) notify(done)
    } catch (err) {
      notify(String((err as Error).message || err), { error: true })
    } finally {
      setBusy(false)
    }
  }

  const generateCover = (): Promise<void> => run(async () => api().books.setCover(book.id, { png: await drawCoverPng(book) }), 'Cover created')
  const chooseCover = (): Promise<void> =>
    run(async () => {
      const file = await api().books.pickCoverImage()
      if (file) await api().books.setCover(book.id, { filePath: file })
    })
  const usePage = (): Promise<void> =>
    run(async () => {
      const n = Number(pageDraft)
      if (!n || n < 1) throw new Error('Enter a page number')
      const { png } = await renderPdfPage(book.id, n)
      await api().books.setCover(book.id, { png })
      setPageDraft(null)
    }, 'Cover updated')

  const saveSeries = (): void => {
    setEditSeries(false)
    const name = seriesDraft.name.trim()
    const numRaw = seriesDraft.num.trim()
    const num = numRaw === '' ? null : Number(numRaw)
    const patch: BookEdits = {}
    if (name !== (book.series ?? '')) patch.series = name
    if (!name) {
      if (book.series || book.seriesIndex !== undefined) void save({ series: '', seriesIndex: null })
      return
    }
    if (num === null || !Number.isNaN(num)) {
      if ((num ?? undefined) !== book.seriesIndex) patch.seriesIndex = num
    }
    if (Object.keys(patch).length) void save(patch)
  }
  const startSeriesEdit = (): void => {
    setSeriesDraft({ name: book.series ?? '', num: book.seriesIndex !== undefined ? String(book.seriesIndex) : '' })
    setEditSeries(true)
    setMenu(false)
  }

  // Close the gap picker when clicking anywhere else.
  useEffect(() => {
    if (gapPick === null) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement
      if (!t.closest('.gappick') && !t.closest('.mini.gap')) setGapPick(null)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [gapPick])

  /** Library books that could fill a gap: not already in this series; same author first. */
  const gapMatches = useMemo(() => {
    if (gapPick === null) return []
    const q = gapQuery.trim().toLowerCase()
    const sameSeries = (b: Book): boolean => !!b.series && b.series.toLowerCase() === (book.series ?? '').toLowerCase()
    const mainAuthor = (book.authors[0] ?? '').toLowerCase()
    return books
      .filter((b) => !sameSeries(b))
      .filter((b) => !q || (b.title + ' ' + b.authors.join(' ')).toLowerCase().includes(q))
      .sort((a, b) => {
        const aa = (a.authors[0] ?? '').toLowerCase() === mainAuthor ? 0 : 1
        const bb = (b.authors[0] ?? '').toLowerCase() === mainAuthor ? 0 : 1
        return aa - bb || a.title.localeCompare(b.title)
      })
      .slice(0, 8)
  }, [gapPick, gapQuery, books, book.series, book.authors])

  const assignToSeries = (id: string, n: number): Promise<void> =>
    run(async () => {
      setGapPick(null)
      const old = replaceId
      setReplaceId(null)
      if (old && old !== id) await api().books.update([old], { series: '', seriesIndex: null })
      await api().books.update([id], { series: book.series, seriesIndex: n })
      notify(`${books.find((b) => b.id === id)?.title ?? 'That book'} is now book ${n} of ${book.series}`)
    })

  /** Fill a gap in the series: pick (or drop) a file, add it next to this book, and number it. */
  const addToSeries = (n: number, droppedPath?: string): Promise<void> =>
    run(async () => {
      const paths = droppedPath ? [droppedPath] : (await api().importer.pickFiles()).slice(0, 1)
      if (!paths.length) return
      const res = await api().importer.importPaths(paths, book.folder || undefined)
      const id = res.imported[0] ?? res.skipped.find((x) => x.existingId)?.existingId
      if (!id) throw new Error(res.skipped[0]?.reason || 'That file couldn’t be added')
      const old = replaceId
      setReplaceId(null)
      if (old && old !== id) await api().books.update([old], { series: '', seriesIndex: null })
      await api().books.update([id], { series: book.series, seriesIndex: n })
      notify(res.imported.length ? `Added as book ${n} of ${book.series}` : `That book was already in your library. It’s now book ${n} of ${book.series}.`)
    })

  const openSlotMenu = (e: React.MouseEvent<HTMLButtonElement>, id: string, n: number | null): void => {
    e.stopPropagation()
    if (slotMenu?.id === id) return setSlotMenu(null)
    const r = e.currentTarget.getBoundingClientRect()
    const up = window.innerHeight - r.bottom < 220
    setNumDraft(null)
    setGapPick(null)
    setSlotMenu({ id, n, x: Math.min(r.left, window.innerWidth - 236), y: up ? r.top - 8 : r.bottom + 8, up })
  }
  const removeFromSeries = (id: string): Promise<void> =>
    run(async () => {
      setSlotMenu(null)
      const t = books.find((b) => b.id === id)?.title ?? 'That book'
      await api().books.update([id], { series: '', seriesIndex: null })
      notify(`${t} was removed from ${book.series}. The file is unchanged.`)
    })
  const renumber = (id: string): Promise<void> =>
    run(async () => {
      const n = Number(numDraft)
      if (numDraft === null || numDraft.trim() === '' || Number.isNaN(n) || n <= 0) throw new Error('Enter a number greater than 0')
      setSlotMenu(null)
      setNumDraft(null)
      await api().books.update([id], { seriesIndex: n })
    })
  const startReplace = (id: string, n: number | null): void => {
    setSlotMenu(null)
    setReplaceId(id)
    setGapQuery('')
    setGapPick(n ?? 1)
  }

  // Close the slot menu on outside click or when the panel scrolls.
  useEffect(() => {
    if (!slotMenu) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement
      if (!t.closest('.slotmenu') && !t.closest('.mini-more')) setSlotMenu(null)
    }
    const onScroll = (): void => setSlotMenu(null)
    document.addEventListener('pointerdown', onDown, true)
    const scroller = stripRef.current?.closest('.p2-scroll')
    scroller?.addEventListener('scroll', onScroll)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      scroller?.removeEventListener('scroll', onScroll)
    }
  }, [slotMenu])

  const addTags = (values: string[]): void => {
    setTagDraft('')
    setTagSug(-1)
    const next = [...book.tags]
    for (const v of values) {
      const t = v.trim()
      if (t && !next.some((x) => x.toLowerCase() === t.toLowerCase())) next.push(t)
    }
    if (next.length !== book.tags.length) void save({ tags: next })
  }
  const addTag = (value = tagDraft): void => addTags([value])
  // Tags already used in this library (with counts), for suggestions.
  const tagCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of books) for (const t of b.tags) m.set(t, (m.get(t) ?? 0) + 1)
    return m
  }, [books])
  const tagQuery = tagDraft.trim().toLowerCase()
  const tagSuggestions = [...tagCounts.entries()]
    .filter(([t]) => !book.tags.some((x) => x.toLowerCase() === t.toLowerCase()) && (!tagQuery || t.toLowerCase().includes(tagQuery)))
    .sort(([a, ca], [b, cb]) => {
      const as = a.toLowerCase().startsWith(tagQuery) ? 0 : 1
      const bs = b.toLowerCase().startsWith(tagQuery) ? 0 : 1
      return as - bs || cb - ca || a.localeCompare(b)
    })
    .slice(0, 6)
  useEffect(() => {
    setTagEditing(false)
    setTagDraft('')
  }, [book.id])

  /* Series strip: other books in the same series, with gaps for numbers you don't have. */
  const strip = useMemo(() => {
    if (!book.series) return null
    const same = books.filter((b) => b.series && b.series.toLowerCase() === book.series!.toLowerCase())
    const numbered = same.filter((b) => b.seriesIndex !== undefined).sort((a, b) => a.seriesIndex! - b.seriesIndex!)
    const unnumbered = same.filter((b) => b.seriesIndex === undefined)
    const maxN = Math.floor(Math.max(0, ...numbered.map((b) => b.seriesIndex!)))
    const slots: ({ kind: 'book'; book: Book; label: string } | { kind: 'gap'; label: string })[] = []
    for (let n = 1; n <= Math.min(maxN, 30); n++) {
      const hits = numbered.filter((b) => Math.floor(b.seriesIndex!) === n)
      if (hits.length) hits.forEach((b) => slots.push({ kind: 'book', book: b, label: String(b.seriesIndex) }))
      else slots.push({ kind: 'gap', label: String(n) })
    }
    unnumbered.forEach((b) => slots.push({ kind: 'book', book: b, label: '?' }))
    const owned = slots.filter((s) => s.kind === 'book').length
    const gaps = slots.length - owned
    if (owned < 2 && gaps === 0) return null
    return { slots, owned, gaps }
  }, [book.series, books])

  const { palette } = coverStyleFor(book)
  const issues = new Set(book.issues)
  const languageName = (code?: string): string | undefined => {
    if (!code) return undefined
    try {
      return new Intl.DisplayNames(undefined, { type: 'language' }).of(code) ?? code
    } catch {
      return code
    }
  }
  const facts: [string, string | undefined, boolean?][] = [
    ['Format', book.format.toUpperCase()],
    ['Pages', book.pages ? book.pages.toLocaleString() : undefined],
    ['Size', formatSize(book.size)],
    ['Added', new Date(book.addedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })],
    ['Published', book.date?.slice(0, 4)],
    ['Language', languageName(book.language)],
    ['Folder', book.folder ? book.folder.split('/').join(' › ') : undefined, true],
    ['Publisher', book.publisher, true],
    ['ISBN', book.isbn, true]
  ]

  const fixes: { key: string; label: string; action: string; run: () => void }[] = []
  if (issues.has('No cover')) fixes.push({ key: 'cover', label: 'No cover', action: book.format === 'epub' ? 'Generate' : 'Choose image', run: () => void (book.format === 'epub' ? generateCover() : chooseCover()) })
  if (issues.has('No author')) fixes.push({ key: 'author', label: 'No author', action: 'Add', run: () => setFocusAuthor((n) => n + 1) })
  if (issues.has('Title from file name')) fixes.push({ key: 'title', label: 'Title guessed from the file name', action: 'Edit', run: () => setFocusTitle((n) => n + 1) })
  if (issues.has('No series number')) fixes.push({ key: 'num', label: 'No number in series', action: 'Add', run: startSeriesEdit })
  if (issues.has('Duplicate file')) fixes.push({ key: 'dup', label: 'Same file appears twice', action: 'Show', run: () => void api().books.showInFolder(book.id) })

  // Existing series, with how many books each has and the highest number used.
  const seriesInfo = new Map<string, { count: number; max: number }>()
  for (const b of books) {
    if (!b.series) continue
    const info = seriesInfo.get(b.series) ?? { count: 0, max: 0 }
    info.count++
    if (b.seriesIndex !== undefined && b.seriesIndex > info.max) info.max = b.seriesIndex
    seriesInfo.set(b.series, info)
  }
  const sugQuery = seriesDraft.name.trim().toLowerCase()
  const suggestions = [...seriesInfo.entries()]
    .filter(([n]) => n.toLowerCase() !== sugQuery && (!sugQuery || n.toLowerCase().includes(sugQuery)))
    .sort(([a], [b]) => {
      const as = a.toLowerCase().startsWith(sugQuery) ? 0 : 1
      const bs = b.toLowerCase().startsWith(sugQuery) ? 0 : 1
      return as - bs || a.localeCompare(b)
    })
    .slice(0, 8)
  const isNewSeries = !!sugQuery && ![...seriesInfo.keys()].some((n) => n.toLowerCase() === sugQuery)
  const pickSeries = (name: string): void => {
    const info = seriesInfo.get(name)
    const ownIndex = book.series === name ? book.seriesIndex : undefined
    setSeriesDraft({ name, num: seriesDraft.num || (ownIndex !== undefined ? String(ownIndex) : String((info?.max ?? 0) + 1)) })
    setSug({ open: false, i: -1 })
  }
  const seriesKeys = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') saveSeries()
    if (e.key === 'Escape') {
      e.stopPropagation()
      setEditSeries(false)
    }
  }
  const nameKeys = (e: React.KeyboardEvent): void => {
    const list = sug.open ? suggestions : []
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSug((x) => ({ open: true, i: Math.min(suggestions.length - 1, x.open ? x.i + 1 : 0) }))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSug((x) => ({ open: true, i: Math.max(-1, x.i - 1) }))
    } else if (e.key === 'Enter' && list.length && sug.i >= 0) {
      e.preventDefault()
      pickSeries(list[sug.i][0])
    } else if (e.key === 'Escape' && sug.open) {
      e.stopPropagation()
      setSug({ open: false, i: -1 })
    } else seriesKeys(e)
  }
  const seriesForm = (
    <div className="seriesedit2">
      <div className="se-fields">
        <div className="se-name">
          <label htmlFor="se-name-input">Series</label>
          <input
            id="se-name-input"
            role="combobox"
            aria-expanded={sug.open && (suggestions.length > 0 || isNewSeries)}
            aria-controls="se-sug"
            aria-autocomplete="list"
            autoComplete="off"
            placeholder="Type or pick a series"
            value={seriesDraft.name}
            autoFocus
            onFocus={() => setSug({ open: true, i: -1 })}
            onBlur={() => setTimeout(() => setSug({ open: false, i: -1 }), 120)}
            onChange={(e) => {
              setSeriesDraft({ ...seriesDraft, name: e.target.value })
              setSug({ open: true, i: -1 })
            }}
            onKeyDown={nameKeys}
          />
          {sug.open && (suggestions.length > 0 || isNewSeries) && (
            <div className="se-sug" id="se-sug" role="listbox">
              {suggestions.map(([name, info], i) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={i === sug.i}
                  key={name}
                  className={'se-sug-opt' + (i === sug.i ? ' on' : '')}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setSug({ open: true, i })}
                  onClick={() => pickSeries(name)}
                >
                  <span className="se-sug-name">{name}</span>
                  <span className="se-sug-meta">
                    {info.count} {info.count === 1 ? 'book' : 'books'}
                    {book.series !== name ? ` · next #${info.max + 1}` : ''}
                  </span>
                </button>
              ))}
              {isNewSeries && (
                <div className="se-sug-new">
                  <Icon name="add" size={13} />
                  New series “{seriesDraft.name.trim()}”
                </div>
              )}
            </div>
          )}
        </div>
        <label className="se-num">
          <span>Book #</span>
          <input placeholder="1" inputMode="decimal" value={seriesDraft.num} onChange={(e) => setSeriesDraft({ ...seriesDraft, num: e.target.value })} onKeyDown={seriesKeys} />
        </label>
      </div>
      <div className="se-actions">
        {book.series && (
          <button type="button" className="se-remove" onClick={() => { setEditSeries(false); void save({ series: '', seriesIndex: null }) }}>
            Remove from series
          </button>
        )}
        <span className="se-spacer" />
        <button type="button" className="ghost se-btn" onClick={() => setEditSeries(false)}>Cancel</button>
        <button type="button" className="primary se-btn" onClick={saveSeries}>Save</button>
      </div>
    </div>
  )

  return (
    <aside className="panel2" aria-label="Book details" style={{ width }}>
      <div
        className="p2-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize details panel"
        aria-valuemin={PANEL_MIN}
        aria-valuemax={PANEL_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title="Drag to resize · double-click to reset"
        onDoubleClick={() => onResize(400, true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') onResize(clampPanel(width + 20), true)
          if (e.key === 'ArrowRight') onResize(clampPanel(width - 20), true)
        }}
        onPointerDown={(e) => {
          e.preventDefault()
          const el = e.currentTarget
          try {
            el.setPointerCapture(e.pointerId)
          } catch {
            /* pointer already released */
          }
          el.classList.add('dragging')
          const startX = e.clientX
          const startW = width
          let last = startW
          const move = (ev: PointerEvent): void => {
            last = clampPanel(startW + (startX - ev.clientX))
            onResize(last, false)
          }
          const up = (): void => {
            el.classList.remove('dragging')
            el.removeEventListener('pointermove', move)
            el.removeEventListener('pointerup', up)
            el.removeEventListener('pointercancel', up)
            onResize(last, true)
          }
          el.addEventListener('pointermove', move)
          el.addEventListener('pointerup', up)
          el.addEventListener('pointercancel', up)
        }}
      />
      <div className="p2">
        <div
          className="p2-scroll"
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget
            el.style.setProperty('--p', Math.min(1, el.scrollTop / 240).toFixed(3))
            setCompact(el.scrollTop > 250)
          }}
        >
          <div className={'p2-mini' + (compact ? ' on' : '')} aria-hidden={!compact}>
            <button
              type="button"
              className="p2-mini-main"
              tabIndex={compact ? 0 : -1}
              title="Back to top"
              onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            >
              <span className="p2-mini-cover">
                <Cover book={book} />
              </span>
              <span className="p2-mini-text">
                <span className="p2-mini-title">{book.title}</span>
                <span className="p2-mini-author">{joinAuthors(book.authors) || 'No author'}</span>
              </span>
            </button>
            <button type="button" className="p2-mini-close" tabIndex={compact ? 0 : -1} onClick={onClose} aria-label="Close details">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div className="hero">
            <div className="hero-wash" aria-hidden="true" key={'wash' + book.id}>
              {book.coverUrl ? (
                <img src={book.coverUrl} alt="" crossOrigin="anonymous" />
              ) : (
                <div style={{ position: 'absolute', inset: 0, background: `radial-gradient(45% 55% at 50% 40%, ${palette[0]}, transparent 75%), radial-gradient(30% 40% at 66% 62%, ${palette[2]}, transparent 75%)` }} />
              )}
            </div>
            <div className="hero-fade" aria-hidden="true" />
            {inboxMode && onNext && (
              <button type="button" className="glassbtn" style={{ left: 14, width: 'auto', padding: '0 12px', borderRadius: 999, fontSize: 12 }} onClick={onNext}>
                Next issue →
              </button>
            )}
            <button type="button" className="glassbtn" style={{ right: 14 }} onClick={onClose} aria-label="Close details">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>

            <div
              key={'cover' + book.id}
              className={'pcover' + (coverDrag ? ' dropping' : '')}
              data-cover-drop
              onDragOver={(e) => {
                if (Array.from(e.dataTransfer.types).includes('Files')) {
                  e.preventDefault()
                  setCoverDrag(true)
                }
              }}
              onDragLeave={() => setCoverDrag(false)}
              onDrop={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setCoverDrag(false)
                const f = e.dataTransfer.files[0]
                if (!f) return
                if (!/^image\//.test(f.type)) return notify('Drop a JPG, PNG or WebP image to use it as the cover', { error: true })
                void run(() => api().books.setCover(book.id, { filePath: api().importer.pathForFile(f) }), 'Cover updated')
              }}
            >
              <Cover book={book} />
              {book.coverSource === 'none' && book.format === 'epub' ? (
                <div className="nocover">
                  <span>No cover</span>
                  <button type="button" className="small-btn" disabled={busy} onClick={generateCover}>Generate</button>
                  <button type="button" className="linkbtn" disabled={busy} onClick={chooseCover}>Choose image</button>
                </div>
              ) : (
                <div className="pov">
                  <button type="button" className="pov-main" disabled={busy} onClick={chooseCover}>Change cover</button>
                  <div className="pov-row">
                    {book.format === 'pdf' && <button type="button" disabled={busy} onClick={() => setPageDraft('1')}>Use a page</button>}
                    {book.coverSource === 'custom' ? (
                      <button type="button" disabled={busy} onClick={() => run(() => api().books.clearCover(book.id))}>Remove</button>
                    ) : (
                      <button type="button" disabled={busy} onClick={generateCover}>Generate</button>
                    )}
                  </div>
                  <span className="pov-hint">or drop an image here</span>
                </div>
              )}
              {coverDrag && <div className="dropcover">Drop to use as cover</div>}
            </div>
            {pageDraft !== null && (
              <div className="pagepick">
                <label htmlFor="pageno">Page</label>
                <input id="pageno" type="number" min={1} value={pageDraft} autoFocus onChange={(e) => setPageDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void usePage(); if (e.key === 'Escape') { e.stopPropagation(); setPageDraft(null) } }} />
                <button type="button" className="small-btn" disabled={busy} onClick={usePage}>Use page</button>
                <button type="button" className="linkbtn" onClick={() => setPageDraft(null)}>Cancel</button>
              </div>
            )}
          </div>

          <div className="p2-body" key={book.id}>
            {fixes.length > 0 && (
              <div className="p2-fix" role="note">
                <span className="p2-fix-head">To fix</span>
                <div className="p2-fix-items">
                  {fixes.map((f) => (
                    <button type="button" key={f.key} className="p2-fix-item" disabled={busy} onClick={f.run}>
                      <span className="p2-fix-label">{f.label}</span>
                      <span className="p2-fix-act">{f.action}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {book.edited && (
              <span className="p2-chip" title="Saved in this library. The book file is unchanged.">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
                Edited
              </span>
            )}
            <Editable className="p2-title" marquee label="Title" value={book.title} onSave={(v) => void save({ title: v })} startEditing={focusTitle} />
            <Editable
              className="p2-author"
              label="Authors"
              value={joinAuthors(book.authors)}
              placeholder="Separate several authors with &"
              allowEmpty
              onSave={(v) => void save({ authors: splitAuthors(v) })}
              startEditing={focusAuthor}
              empty={<button type="button" className="accentpill" onClick={() => setFocusAuthor((n) => n + 1)}>+ Add author</button>}
            />

            <section className="p2-sec p2-about">
            <div className="desc">
              {book.description ? (
                <>
                  <div ref={descRef}>
                    <Editable className={'p2-desc' + (more ? ' open' : '')} label="Description" value={book.description} multiline allowEmpty onSave={(v) => void save({ description: v })} />
                  </div>
                  {(descLong || more) && (
                    <button type="button" className="linkbtn" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Read more'}</button>
                  )}
                </>
              ) : (
                <Editable className="p2-desc" label="Description" value="" placeholder="Add a description…" multiline allowEmpty onSave={(v) => void save({ description: v })} />
              )}
            </div>

            <div className={'tags2' + (book.tags.length ? '' : ' none')}>
              {book.tags.map((t) => (
                <span className="tag2" key={t}>
                  <span className="tag2-text">{t}</span>
                  <button type="button" aria-label={`Remove tag ${t}`} title="Remove tag" onClick={() => void save({ tags: book.tags.filter((x) => x !== t) })}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                  </button>
                </span>
              ))}
              {tagEditing ? (
                <span className="tagedit">
                  <input
                    className="tagadd"
                    autoFocus
                    placeholder={book.tags.length ? 'Add tag' : 'e.g. fiction, to-read'}
                    aria-label="Add a tag"
                    role="combobox"
                    aria-expanded={tagSuggestions.length > 0}
                    aria-autocomplete="list"
                    value={tagDraft}
                    size={Math.max(8, tagDraft.length + 1)}
                    onChange={(e) => {
                      // Typing a comma adds what came before it.
                      const v = e.target.value
                      if (v.includes(',')) {
                        const parts = v.split(',')
                        addTags(parts.slice(0, -1))
                        setTagDraft(parts[parts.length - 1])
                      } else {
                        setTagDraft(v)
                        setTagSug(-1)
                      }
                    }}
                    onBlur={() => {
                      addTag()
                      setTagEditing(false)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown' && tagSuggestions.length) {
                        e.preventDefault()
                        setTagSug((i) => Math.min(tagSuggestions.length - 1, i + 1))
                      } else if (e.key === 'ArrowUp' && tagSuggestions.length) {
                        e.preventDefault()
                        setTagSug((i) => Math.max(-1, i - 1))
                      } else if (e.key === 'Enter') {
                        e.preventDefault()
                        if (tagSug >= 0 && tagSuggestions[tagSug]) addTag(tagSuggestions[tagSug][0])
                        else if (tagDraft.trim()) addTag()
                        else setTagEditing(false)
                      } else if (e.key === 'Backspace' && !tagDraft && book.tags.length) {
                        void save({ tags: book.tags.slice(0, -1) })
                      } else if (e.key === 'Escape') {
                        e.stopPropagation()
                        setTagDraft('')
                        setTagEditing(false)
                      }
                    }}
                  />
                  {tagSuggestions.length > 0 && (
                    <span className="tag-sug" role="listbox">
                      {tagSuggestions.map(([t, n], i) => (
                        <button
                          type="button"
                          role="option"
                          aria-selected={i === tagSug}
                          key={t}
                          className={'tag-sug-opt' + (i === tagSug ? ' on' : '')}
                          onMouseDown={(e) => e.preventDefault()}
                          onMouseEnter={() => setTagSug(i)}
                          onClick={() => addTag(t)}
                        >
                          <span>{t}</span>
                          <span className="tag-sug-n">{n}</span>
                        </button>
                      ))}
                    </span>
                  )}
                </span>
              ) : (
                <button type="button" className="addpill" onClick={() => setTagEditing(true)}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                  {book.tags.length ? 'Tag' : 'Add tags'}
                </button>
              )}
              {!book.series && !editSeries && !tagEditing && (
                <button type="button" className="addpill" onClick={startSeriesEdit}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                  Series
                </button>
              )}
            </div>
            </section>

            {!book.series && editSeries && <div className="strip-edit">{seriesForm}</div>}

            {strip && (
              <section className="strip" ref={stripRef} aria-label="Books in this series">
                {editSeries ? (
                  <div className="strip-edit">{seriesForm}</div>
                ) : (
                  <div className="strip-head">
                    <button type="button" className="ed strip-name" onClick={startSeriesEdit} title={`${book.series} · click to edit series`}>
                      <span className="sn-name">{book.series}</span>
                      {book.seriesIndex !== undefined && <span className="sn-num">· Book {book.seriesIndex}</span>}
                    </button>
                    {issues.has('No series number') ? (
                      <button type="button" className="accentpill" onClick={startSeriesEdit}>+ Add number</button>
                    ) : strip.gaps ? (
                      <span>{strip.gaps} missing</span>
                    ) : null}
                  </div>
                )}
                <div
                  className="strip-row"
                  ref={(el) => {
                    // Bring the current book into view when the strip first appears.
                    if (el && el.dataset.for !== book.id) {
                      el.dataset.for = book.id
                      el.querySelector<HTMLElement>('.mini.cur')?.scrollIntoView({ block: 'nearest', inline: 'center' })
                    }
                  }}
                  onWheel={(e) => {
                    // Let a normal mouse wheel scroll the strip sideways.
                    const el = e.currentTarget
                    if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                      const before = el.scrollLeft
                      el.scrollLeft += e.deltaY
                      if (el.scrollLeft !== before) e.stopPropagation()
                    }
                  }}
                  onScroll={() => {
                    setSlotMenu(null)
                    setGapPick(null)
                  }}
                >
                  {strip.slots.map((s, i) =>
                    s.kind === 'book' ? (
                      <div className="minibox" key={s.book.id + i}>
                        <button type="button" className={'mini' + (s.book.id === book.id ? ' cur' : '')} onClick={() => onOpenBook(s.book.id)} title={s.book.title} aria-label={`${s.book.title}, book ${s.label}`}>
                          <Cover book={s.book} />
                          <span>{s.label}</span>
                        </button>
                        <button
                          type="button"
                          className="mini-more"
                          aria-label={`Options for ${s.book.title}`}
                          aria-haspopup="menu"
                          aria-expanded={slotMenu?.id === s.book.id}
                          onClick={(e) => openSlotMenu(e, s.book.id, s.book.seriesIndex ?? null)}
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        key={'gap' + i}
                        className={'mini gap' + (gapDrop === s.label ? ' dropping' : '')}
                        disabled={busy}
                        title={`Add book ${s.label} of ${book.series} · or drop a file here`}
                        aria-label={`Add book ${s.label} of ${book.series}`}
                        onClick={() => {
                          setGapQuery('')
                          setGapPick(gapPick === Number(s.label) ? null : Number(s.label))
                        }}
                        aria-expanded={gapPick === Number(s.label)}
                        onDragOver={(e) => {
                          if (!Array.from(e.dataTransfer.types).includes('Files')) return
                          e.preventDefault()
                          e.stopPropagation()
                          setGapDrop(s.label)
                        }}
                        onDragLeave={() => setGapDrop(null)}
                        onDrop={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setGapDrop(null)
                          const f = e.dataTransfer.files[0]
                          if (f) void addToSeries(Number(s.label), api().importer.pathForFile(f))
                        }}
                        data-cover-drop
                      >
                        <div className="gapbox"><span className="gap-missing">missing</span><span className="gap-add">+ Add</span></div>
                        <span>{s.label}</span>
                      </button>
                    )
                  )}
                </div>
                {gapPresence.mounted && shownGapPos && shownGapPick !== null && createPortal(
                  <div
                    className={'gappick floating' + (shownGapPos.up ? ' up' : '') + (gapPresence.closing ? ' closing' : '')}
                    role="dialog"
                    aria-label={`Choose book ${shownGapPick} of ${book.series}`}
                    style={{
                      '--caret': `${((strip.slots.findIndex((x) => Number(x.label) === shownGapPick) + 0.5) / 6) * 100}%`,
                      left: shownGapPos.left,
                      width: shownGapPos.width,
                      top: shownGapPos.top,
                      bottom: shownGapPos.bottom,
                      maxHeight: shownGapPos.maxH
                    } as React.CSSProperties}
                  >
                    <div className="gappick-head">
                      <span className="gp-title" title={book.series}>
                        <span className="sn-num">{replaceId ? `Replace book ${shownGapPick} of` : `Book ${shownGapPick} of`}</span>
                        <span className="sn-name">{book.series}</span>
                      </span>
                      <button type="button" className="linkbtn" onClick={() => { setGapPick(null); setReplaceId(null) }}>Cancel</button>
                    </div>
                    <input
                      autoFocus
                      placeholder="Find a book in your library"
                      aria-label="Find a book in your library"
                      value={gapQuery}
                      onChange={(e) => setGapQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation()
                          setGapPick(null)
                        }
                        if (e.key === 'Enter' && gapMatches[0]) void assignToSeries(gapMatches[0].id, shownGapPick)
                      }}
                    />
                    <div className="gappick-list">
                      {gapMatches.map((b) => (
                        <button type="button" key={b.id} className="gappick-item" onClick={() => void assignToSeries(b.id, shownGapPick)}>
                          <span className="gappick-cover"><Cover book={b} /></span>
                          <span className="gappick-text">
                            <span className="gappick-title">{b.title}</span>
                            <span className="gappick-sub">{[b.authors[0] || 'Unknown author', b.series ? `${b.series}${b.seriesIndex !== undefined ? ' #' + b.seriesIndex : ''}` : null].filter(Boolean).join(' · ')}</span>
                          </span>
                        </button>
                      ))}
                      {gapMatches.length === 0 && !gapPresence.closing && <div className="gappick-empty">No other books match</div>}
                    </div>
                    <button type="button" className="gappick-file" disabled={busy} onClick={() => { const n = shownGapPick; setGapPick(null); void addToSeries(n) }}>
                      Add a file from your computer…
                    </button>
                  </div>,
                  (document.querySelector('.app') as HTMLElement) ?? document.body
                )}
              </section>
            )}
            {strip && slotPresence.mounted && shownSlot && createPortal(
              <div
                className={'menu slotmenu' + (shownSlot.up ? ' up' : '') + (slotPresence.closing ? ' closing' : '')}
                role="menu"
                style={{ position: 'fixed', left: shownSlot.x, top: shownSlot.up ? undefined : shownSlot.y, bottom: shownSlot.up ? window.innerHeight - shownSlot.y : undefined }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setSlotMenu(null)
                  }
                }}
              >
                <div className="slotmenu-title">{books.find((b) => b.id === shownSlot.id)?.title}</div>
                {shownSlot.id !== book.id && (
                  <button type="button" role="menuitem" onClick={() => { const id = shownSlot.id; setSlotMenu(null); onOpenBook(id) }}>Show details</button>
                )}
                {numDraft === null ? (
                  <button type="button" role="menuitem" onClick={() => setNumDraft(shownSlot.n !== null ? String(shownSlot.n) : '')}>
                    Change number<span className="sub">{shownSlot.n !== null ? `#${shownSlot.n}` : 'none'}</span>
                  </button>
                ) : (
                  <div className="slotmenu-num">
                    <label className="sr" htmlFor="slotnum">Number in series</label>
                    <input id="slotnum" autoFocus inputMode="decimal" value={numDraft} onChange={(e) => setNumDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void renumber(shownSlot.id) }} />
                    <button type="button" className="small-btn" onClick={() => void renumber(shownSlot.id)}>Save</button>
                  </div>
                )}
                <button type="button" role="menuitem" onClick={() => startReplace(shownSlot.id, shownSlot.n)}>Replace with another book…</button>
                <hr />
                <button type="button" role="menuitem" style={{ color: 'var(--danger)' }} onClick={() => void removeFromSeries(shownSlot.id)}>Remove from series</button>
              </div>,
              (document.querySelector('.app') as HTMLElement) ?? document.body
            )}

            <section className="facts2 p2-sec" aria-label="Details">
              <dl className="factgrid">
                {facts
                  .filter(([, v]) => v)
                  .map(([k, v, wide]) => (
                    <div key={k} className={wide ? 'wide' : undefined}>
                      <dt>{k}</dt>
                      <dd title={v}>{v}</dd>
                    </div>
                  ))}
              </dl>
              <div className="pathrow">
                <span title={book.path}>{book.path}</span>
                <button
                  type="button"
                  aria-label="Copy file path"
                  onClick={() => void navigator.clipboard.writeText(book.path).then(() => notify('File path copied'))}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>
                </button>
              </div>
            </section>
            {book.edited && (
              <div className="p2-note p2-note-end" role="status">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></svg>
                <span>
                  <strong>Edited</strong> · saved in this library. The book file is unchanged.
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="p2-bar" ref={barRef}>
          <button type="button" className="primary" style={{ flex: 1, height: 44 }} onClick={() => api().books.openExternal(book.id).catch((e) => notify(String(e.message || e), { error: true }))}>Open</button>
          <button type="button" className="ghost" style={{ flex: 1, height: 44, borderRadius: 12, fontSize: 14 }} onClick={() => onExport([book.id])}>Save to disk</button>
          <button type="button" className="ghost" style={{ width: 44, height: 44, borderRadius: 12, fontSize: 18, padding: 0 }} aria-label="More actions" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
          {menuPresence.mounted && (
            <div className={'menu p2-menu' + (menuPresence.closing ? ' closing' : '')} role="menu">
              <button type="button" role="menuitem" onClick={() => { setMenu(false); void api().books.showInFolder(book.id) }}>Show in folder</button>
              {!book.series && <button type="button" role="menuitem" onClick={startSeriesEdit}>Add to a series…</button>}
              {book.edited && (
                <button type="button" role="menuitem" onClick={() => { setMenu(false); void run(() => api().books.resetEdits(book.id), 'Restored the details from the file') }}>Undo my edits</button>
              )}
              <hr />
              <button type="button" role="menuitem" style={{ color: 'var(--danger)' }} onClick={() => { setMenu(false); onTrash([book.id]) }}>Move to {TRASH_NAME}</button>
            </div>
          )}
        </div>
      </div>
    </aside>
  )
}
