import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { Book, LibApi } from '@shared/types'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

declare global {
  interface Window {
    lib: LibApi
  }
}
export const api = (): LibApi => window.lib

// Preferences used to be stored under "elib." keys; move them to "lib." once.
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i)
    if (!k || !k.startsWith('elib.')) continue
    const nk = 'lib.' + k.slice(5)
    if (localStorage.getItem(nk) === null) localStorage.setItem(nk, localStorage.getItem(k) ?? '')
    localStorage.removeItem(k)
  }
} catch {
  /* storage unavailable */
}

/* ---------- Generated covers (books without cover art) ---------- */

export const PALETTES: [string, string, string][] = [
  ['#7A2E24', '#F1E6D3', '#C9A46A'], ['#2F3B33', '#E9E2D0', '#B8894B'], ['#C9B48A', '#2A2622', '#7A2E24'], ['#33414F', '#EDE5D6', '#C38B4A'],
  ['#E7DFCF', '#2A2622', '#8C3B2E'], ['#5A4636', '#F0E6D6', '#D1A863'], ['#1F1D1B', '#E9E1D2', '#B5793D'], ['#8E7A5A', '#F5EEE2', '#2E2A25'],
  ['#4A3A52', '#EFE6EE', '#C8A06A'], ['#A3542F', '#F7EDE0', '#2B211B'], ['#D8CDB6', '#3A2F27', '#6B7C5C'], ['#3E5245', '#EEE7D8', '#D2B07A']
]

function hashNum(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

export function coverStyleFor(book: Pick<Book, 'id'>): { palette: [string, string, string]; template: 0 | 1 | 2 | 3 } {
  const h = hashNum(book.id)
  return { palette: PALETTES[h % PALETTES.length], template: ((h >>> 8) % 4) as 0 | 1 | 2 | 3 }
}

export function initialOf(title: string): string {
  return title.replace(/^(the|a|an)\s+/i, '').charAt(0).toUpperCase() || '?'
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const test = line ? line + ' ' + w : w
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = w
    } else line = test
  }
  if (line) lines.push(line)
  return lines
}

/** Draws a simple typographic cover so it can be saved as a real image (and embedded on export). */
export async function drawCoverPng(book: Book): Promise<Uint8Array> {
  await document.fonts.ready
  const W = 600
  const H = 900
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const { palette } = coverStyleFor(book)
  const [bg, fg, accent] = palette
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = accent
  ctx.globalAlpha = 0.85
  ctx.beginPath()
  ctx.arc(W * 0.95, H * 0.62, W * 0.34, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.fillStyle = fg
  ctx.font = '400 64px "Newsreader Variable", Georgia, serif'
  const lines = wrap(ctx, book.title, W - 110).slice(0, 5)
  lines.forEach((l, i) => ctx.fillText(l, 54, 120 + i * 70))
  ctx.font = '500 26px "Inter Variable", sans-serif'
  ctx.globalAlpha = 0.85
  ctx.fillText(book.authors.join(', ').slice(0, 60), 54, H - 60)
  return canvasToPng(canvas)
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error('Could not create the image'))
      resolve(new Uint8Array(await blob.arrayBuffer()))
    }, 'image/png')
  )
}

/* ---------- PDF covers ---------- */

export async function renderPdfPage(id: string, pageNumber = 1, width = 600): Promise<{ png: Uint8Array; pages: number }> {
  const task = pdfjs.getDocument({ url: `lib://vault/book/${id}`, disableRange: true, disableStream: true })
  const doc = await task.promise
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageNumber), doc.numPages))
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: width / base.width })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, canvasContext: ctx, viewport }).promise
    return { png: await canvasToPng(canvas), pages: doc.numPages }
  } finally {
    await task.destroy()
  }
}

/* ---------- Colours (for colour sort and the ambient tint) ---------- */

const colourCache = new Map<string, string>()
try {
  const saved = JSON.parse(localStorage.getItem('lib.colours') || '{}') as Record<string, string>
  for (const [k, v] of Object.entries(saved)) colourCache.set(k, v)
} catch {
  /* ignore */
}
let saveTimer: number | undefined
function persistColours(): void {
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem('lib.colours', JSON.stringify(Object.fromEntries(colourCache)))
    } catch {
      /* ignore */
    }
  }, 1000)
}

export function knownColour(book: Book): string {
  if (book.coverUrl) {
    const c = colourCache.get(book.coverUrl)
    if (c) return c
  }
  return coverStyleFor(book).palette[0]
}

/** Average colour of a loaded cover image; cached by URL. */
export function learnColour(url: string, img: HTMLImageElement): string | null {
  if (colourCache.has(url)) return colourCache.get(url)!
  try {
    const c = document.createElement('canvas')
    c.width = 8
    c.height = 8
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(img, 0, 0, 8, 8)
    const d = ctx.getImageData(0, 0, 8, 8).data
    let r = 0, g = 0, b = 0
    for (let i = 0; i < d.length; i += 4) {
      r += d[i]
      g += d[i + 1]
      b += d[i + 2]
    }
    const n = d.length / 4
    const hex = '#' + [r / n, g / n, b / n].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
    colourCache.set(url, hex)
    persistColours()
    return hex
  } catch {
    return null
  }
}

export function hueKey(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2
  let h = 0
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6
    else if (mx === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0
  return s < 0.15 ? 400 + (1 - l) * 100 : h
}

export function rgba(hex: string, a: number): string {
  return `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`
}

/* ---------- Sorting and grouping ---------- */

export type SortKey = 'author' | 'title' | 'added' | 'colour'
export type GroupKey = 'none' | 'az' | 'folder'

export function authorKey(b: Book): string {
  const a = b.authors[0]
  if (!a) return '￿'
  if (a.includes(',')) return a.toLowerCase()
  const parts = a.split(/\s+/)
  const particles = ['le', 'de', 'van', 'von', 'da', 'del', 'du', 'la']
  let i = parts.length - 1
  while (i > 0 && particles.includes(parts[i - 1].toLowerCase())) i--
  return (parts.slice(i).join(' ') + ', ' + parts.slice(0, i).join(' ')).toLowerCase()
}

export function titleKey(t: string): string {
  return t.replace(/^(the|a|an)\s+/i, '').toLowerCase()
}

export function sortBooks(books: Book[], key: SortKey): Book[] {
  const out = [...books]
  if (key === 'title') out.sort((a, b) => titleKey(a.title).localeCompare(titleKey(b.title)))
  else if (key === 'added') out.sort((a, b) => b.addedAt - a.addedAt || authorKey(a).localeCompare(authorKey(b)) || titleKey(a.title).localeCompare(titleKey(b.title)))
  else if (key === 'colour') out.sort((a, b) => hueKey(knownColour(a)) - hueKey(knownColour(b)))
  else
    out.sort(
      (a, b) =>
        authorKey(a).localeCompare(authorKey(b)) ||
        (a.series || '').localeCompare(b.series || '') ||
        (a.seriesIndex ?? 0) - (b.seriesIndex ?? 0) ||
        titleKey(a.title).localeCompare(titleKey(b.title))
    )
  return out
}

export interface Section {
  key: string
  label: string
  books: Book[]
}

export function groupBooks(books: Book[], key: GroupKey): Section[] {
  if (key === 'none') return [{ key: 'all', label: '', books }]
  const map = new Map<string, Book[]>()
  for (const b of books) {
    const k = key === 'az' ? (b.authors[0] ? authorKey(b).charAt(0).toUpperCase() : '#') : b.folder || 'Library root'
    if (!map.has(k)) map.set(k, [])
    map.get(k)!.push(b)
  }
  const keys = [...map.keys()]
  if (key === 'folder') keys.sort((a, b) => (a === 'Library root' ? -1 : b === 'Library root' ? 1 : a.localeCompare(b)))
  return keys.map((k) => ({ key: k, label: k, books: map.get(k)! }))
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function joinAuthors(a: string[]): string {
  return a.join(' & ')
}

export function splitAuthors(s: string): string[] {
  return s
    .split(/\s*&\s*|\s*;\s*/)
    .map((x) => x.trim())
    .filter(Boolean)
}

/** View preferences (zoom, sort, theme…) are per-device conveniences, so localStorage is enough. */
export function loadPref<T>(key: string, initial: T): T {
  try {
    const raw = localStorage.getItem('lib.' + key)
    if (raw !== null) return JSON.parse(raw) as T
  } catch {
    /* ignore */
  }
  return initial
}

export function savePref<T>(key: string, value: T): void {
  try {
    localStorage.setItem('lib.' + key, JSON.stringify(value))
  } catch {
    /* ignore */
  }
}

export const TRASH_NAME = /Mac/i.test(navigator.userAgent) ? 'Trash' : 'Recycle Bin'

/** A glow colour with the cover's hue but a consistent brightness, so dark covers still show a tint. */
export function glowColour(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16) / 255, g = parseInt(hex.slice(3, 5), 16) / 255, b = parseInt(hex.slice(5, 7), 16) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let h = 0
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6
    else if (mx === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  const l0 = (mx + mn) / 2
  const s0 = d ? d / (1 - Math.abs(2 * l0 - 1)) : 0
  // Near-grey covers keep a soft warm neutral; coloured ones get a clear but gentle tint.
  const s = s0 < 0.08 ? 0.12 : Math.max(0.35, Math.min(0.7, s0))
  const hue = s0 < 0.08 ? 35 : h
  return `hsla(${hue.toFixed(0)}, ${(s * 100).toFixed(0)}%, 55%, ${alpha})`
}
