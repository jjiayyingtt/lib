import { createHash } from 'node:crypto'
import { promises as fs, watch, type FSWatcher } from 'node:fs'
import path from 'node:path'
import { readEpub, writeEpub } from './epub'
import { readPdf, writePdf } from './pdf'
import type {
  Book,
  BookEdits,
  BookFormat,
  BookRecord,
  CoverSource,
  ExportResult,
  FileMeta,
  ImportResult,
  Issue,
  ScanProgress
} from '@shared/types'

/**
 * A vault is a plain folder. Book files are the source of truth and are never modified.
 * Everything the app adds lives in <vault>/.elibrary/:
 *   library.json      the user's edits and when each book was added (like Calibre's metadata.db)
 *   covers/           custom covers chosen by the user
 *   cache/index.json  scan results, rebuildable at any time
 *   cache/covers/     covers extracted from files or rendered from PDF pages, rebuildable
 */
export const DATA_DIR = '.elibrary'
const FORMATS: Record<string, BookFormat> = { '.epub': 'epub', '.pdf': 'pdf' }
const HASH_CHUNK = 64 * 1024

interface IndexEntry {
  id: string
  size: number
  mtimeMs: number
  meta: FileMeta
  pdfCover?: boolean
  error?: string
}

interface IndexFile {
  version: 1
  files: Record<string, IndexEntry>
}

interface StoreFile {
  version: 1
  books: Record<string, BookRecord>
}

export interface LibraryEvents {
  changed(): void
  progress(p: ScanProgress): void
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 1), 'utf8')
  await fs.rename(tmp, file)
}

/** Fast content id: size plus the first and last 64 KB. Stable across renames and moves. */
export async function fileId(abs: string): Promise<string> {
  const fh = await fs.open(abs, 'r')
  try {
    const { size } = await fh.stat()
    const hash = createHash('sha1')
    hash.update(String(size))
    const head = Buffer.alloc(Math.min(HASH_CHUNK, size))
    await fh.read(head, 0, head.length, 0)
    hash.update(head)
    if (size > HASH_CHUNK) {
      const tailLen = Math.min(HASH_CHUNK, size - HASH_CHUNK)
      const tail = Buffer.alloc(tailLen)
      await fh.read(tail, 0, tailLen, size - tailLen)
      hash.update(tail)
    }
    return hash.digest('hex').slice(0, 20)
  } finally {
    await fh.close()
  }
}

/** "Author - Title.epub" → { author, title }; otherwise the cleaned file name as title. */
export function guessFromFileName(fileName: string): { title: string; author?: string } {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim()
  const m = base.match(/^(.+?)\s+-\s+(.+)$/)
  if (m) return { author: m[1].trim(), title: m[2].trim() }
  return { title: base }
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/')
}

function safeName(s: string): string {
  return s.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled'
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function uniquePath(dir: string, fileName: string): Promise<string> {
  const ext = path.extname(fileName)
  const stem = fileName.slice(0, fileName.length - ext.length)
  let candidate = path.join(dir, fileName)
  for (let n = 1; await exists(candidate); n++) candidate = path.join(dir, `${stem} (${n})${ext}`)
  return candidate
}

async function pool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++])
  })
  await Promise.all(workers)
}

export class Library {
  readonly root: string
  private dataDir: string
  private index: IndexFile = { version: 1, files: {} }
  private store: StoreFile = { version: 1, books: {} }
  private watcher: FSWatcher | null = null
  private rescanTimer: NodeJS.Timeout | null = null
  private scanning: Promise<void> | null = null
  private rescanQueued = false
  private storeWrite: Promise<void> = Promise.resolve()
  private closed = false
  private retries = 0

  constructor(root: string, private events: LibraryEvents) {
    this.root = path.resolve(root)
    this.dataDir = path.join(this.root, DATA_DIR)
  }

  private p(...parts: string[]): string {
    return path.join(this.dataDir, ...parts)
  }

  async open(): Promise<void> {
    await fs.mkdir(this.p('covers'), { recursive: true })
    await fs.mkdir(this.p('cache', 'covers'), { recursive: true })
    this.index = await readJson<IndexFile>(this.p('cache', 'index.json'), { version: 1, files: {} })
    this.store = await readJson<StoreFile>(this.p('library.json'), { version: 1, books: {} })
    await this.scan()
    this.startWatching()
  }

  close(): void {
    this.closed = true
    this.watcher?.close()
    this.watcher = null
    if (this.rescanTimer) clearTimeout(this.rescanTimer)
  }

  private startWatching(): void {
    try {
      this.watcher = watch(this.root, { recursive: true }, (_evt, name) => {
        const rel = name ? toPosix(String(name)) : ''
        if (rel === DATA_DIR || rel.startsWith(DATA_DIR + '/')) return
        this.scheduleRescan()
      })
      this.watcher.on('error', () => {})
    } catch {
      // Recursive watching is unavailable on some file systems; manual rescans still work.
    }
  }

  scheduleRescan(delay = 500): void {
    if (this.closed) return
    if (this.rescanTimer) clearTimeout(this.rescanTimer)
    this.rescanTimer = setTimeout(() => void this.scan(), delay)
  }

  /** Walk the folder and refresh the index. Unchanged files (same size and mtime) are not re-read. */
  scan(): Promise<void> {
    if (this.scanning) {
      this.rescanQueued = true
      return this.scanning
    }
    this.scanning = this.doScan().finally(() => {
      this.scanning = null
      if (this.rescanQueued) {
        this.rescanQueued = false
        void this.scan()
      }
    })
    return this.scanning
  }

  private async walk(dir: string, out: string[]): Promise<void> {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const abs = path.join(dir, e.name)
      if (e.isDirectory()) await this.walk(abs, out)
      else if (e.isFile() && FORMATS[path.extname(e.name).toLowerCase()]) out.push(abs)
    }
  }

  private async doScan(): Promise<void> {
    const files: string[] = []
    await this.walk(this.root, files)
    const next: Record<string, IndexEntry> = {}
    let done = 0
    let storeDirty = false
    let unsettled = 0
    this.events.progress({ done, total: files.length, scanning: true })

    await pool(files, 4, async (abs) => {
      const rel = toPosix(path.relative(this.root, abs))
      try {
        const st = await fs.stat(abs)
        const prev = this.index.files[rel]
        if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs && !prev.error) {
          next[rel] = prev
        } else {
          next[rel] = await this.readFile(abs, st.size, st.mtimeMs)
          if (next[rel].error) unsettled++
        }
        const id = next[rel].id
        if (!this.store.books[id]) {
          // "Added" means the first time eLibrary saw this book, not the file's creation date
          // (which Windows keeps when a file is moved, so moved-in books would look old).
          this.store.books[id] = { addedAt: Date.now(), edits: {} }
          storeDirty = true
        }
      } catch {
        // Locked (e.g. OneDrive still syncing, or still being copied) or vanished mid-scan.
        // Keep what we knew about it so it doesn't flicker out of the list, and retry shortly.
        const prev = this.index.files[rel]
        if (prev) next[rel] = prev
        unsettled++
      }
      done++
      if (done % 10 === 0 || done === files.length) this.events.progress({ done, total: files.length, scanning: true })
    })

    this.index = { version: 1, files: next }
    await writeJsonAtomic(this.p('cache', 'index.json'), this.index)
    if (storeDirty) await this.saveStore()
    this.events.progress({ done: files.length, total: files.length, scanning: false })
    this.events.changed()

    // Files that couldn't be read yet usually settle within seconds (sync or copy finishing),
    // and no further change event may arrive, so check again with a growing delay.
    if (unsettled && this.retries < 6) {
      this.retries++
      this.scheduleRescan(1500 * 2 ** (this.retries - 1))
    } else if (!unsettled) {
      this.retries = 0
    }
  }

  private async readFile(abs: string, size: number, mtimeMs: number): Promise<IndexEntry> {
    const id = await fileId(abs)
    const format = FORMATS[path.extname(abs).toLowerCase()]
    const entry: IndexEntry = { id, size, mtimeMs, meta: { authors: [], tags: [] } }
    try {
      const data = new Uint8Array(await fs.readFile(abs))
      if (format === 'epub') {
        const { meta, cover } = await readEpub(data)
        entry.meta = meta
        if (cover) await fs.writeFile(this.p('cache', 'covers', `${id}.${cover.ext}`), cover.data)
      } else {
        entry.meta = await readPdf(data)
        entry.pdfCover = await exists(this.p('cache', 'covers', `${id}.png`))
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      // Locked or gone: not a broken book, just not readable yet.
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' || code === 'EAGAIN' || code === 'ENOENT') throw err
      entry.error = err instanceof Error ? err.message : String(err)
    }
    return entry
  }

  private saveStore(): Promise<void> {
    this.storeWrite = this.storeWrite.then(() => writeJsonAtomic(this.p('library.json'), this.store)).catch(() => {})
    return this.storeWrite
  }

  private findPath(id: string): string | null {
    for (const [rel, e] of Object.entries(this.index.files)) if (e.id === id) return rel
    return null
  }

  private absFor(id: string): string {
    const rel = this.findPath(id)
    if (!rel) throw new Error('Book not found in this library')
    return path.join(this.root, rel)
  }

  folders(): string[] {
    const set = new Set<string>()
    for (const rel of Object.keys(this.index.files)) {
      const parts = rel.split('/').slice(0, -1)
      for (let i = 1; i <= parts.length; i++) set.add(parts.slice(0, i).join('/'))
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }

  books(): Book[] {
    const counts = new Map<string, number>()
    for (const e of Object.values(this.index.files)) counts.set(e.id, (counts.get(e.id) || 0) + 1)
    const out: Book[] = []
    for (const [rel, e] of Object.entries(this.index.files)) {
      out.push(this.toBook(rel, e, (counts.get(e.id) || 0) > 1))
    }
    return out
  }

  private toBook(rel: string, e: IndexEntry, duplicate: boolean): Book {
    const rec = this.store.books[e.id] || { addedAt: e.mtimeMs, edits: {} }
    const ed = rec.edits
    const m = e.meta
    const fileName = rel.split('/').pop() || rel
    const guess = guessFromFileName(fileName)
    const title = ed.title ?? m.title ?? guess.title
    const authors = ed.authors ?? (m.authors.length ? m.authors : guess.author ? [guess.author] : [])
    const series = ed.series !== undefined ? ed.series || undefined : m.series
    const seriesIndex = ed.seriesIndex !== undefined ? ed.seriesIndex ?? undefined : m.seriesIndex
    const format = FORMATS[path.extname(fileName).toLowerCase()]

    let coverSource: CoverSource = 'none'
    let coverUrl: string | null = null
    if (ed.customCover) {
      coverSource = 'custom'
      coverUrl = `elib://vault/custom/${encodeURIComponent(ed.customCover)}`
    } else if (m.embeddedCover) {
      coverSource = 'embedded'
      coverUrl = `elib://vault/cache/${e.id}.${m.embeddedCover}`
    } else if (e.pdfCover) {
      coverSource = 'pdf-page'
      coverUrl = `elib://vault/cache/${e.id}.png`
    }

    const issues: Issue[] = []
    if (coverSource === 'none' && format === 'epub') issues.push('No cover')
    if (!authors.length) issues.push('No author')
    if (ed.title === undefined && !m.title) issues.push('Title from file name')
    if (series && seriesIndex === undefined) issues.push('No series number')
    if (duplicate) issues.push('Duplicate file')

    const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
    return {
      id: e.id,
      path: rel,
      folder,
      fileName,
      format,
      size: e.size,
      addedAt: rec.addedAt,
      title,
      authors,
      series,
      seriesIndex,
      tags: ed.tags ?? m.tags,
      description: ed.description ?? m.description,
      publisher: m.publisher,
      language: m.language,
      date: m.date,
      isbn: m.isbn,
      pages: m.pages,
      coverUrl,
      coverSource,
      issues,
      edited: Object.keys(ed).length > 0
    }
  }

  private record(id: string): BookRecord {
    if (!this.store.books[id]) this.store.books[id] = { addedAt: Date.now(), edits: {} }
    return this.store.books[id]
  }

  async update(ids: string[], patch: BookEdits): Promise<void> {
    for (const id of ids) {
      const ed = this.record(id).edits
      for (const [k, v] of Object.entries(patch) as [keyof BookEdits, unknown][]) {
        ;(ed as Record<string, unknown>)[k] = v
      }
    }
    await this.saveStore()
    this.events.changed()
  }

  async addTags(ids: string[], tags: string[]): Promise<void> {
    const byId = new Map(this.books().map((b) => [b.id, b]))
    for (const id of ids) {
      const current = byId.get(id)?.tags ?? []
      const merged = [...current]
      for (const t of tags) if (!merged.some((x) => x.toLowerCase() === t.toLowerCase())) merged.push(t)
      this.record(id).edits.tags = merged
    }
    await this.saveStore()
    this.events.changed()
  }

  async resetEdits(id: string): Promise<void> {
    const rec = this.record(id)
    if (rec.edits.customCover) await fs.rm(this.p('covers', rec.edits.customCover), { force: true })
    rec.edits = {}
    await this.saveStore()
    this.events.changed()
  }

  async setCover(id: string, input: { filePath: string } | { png: Uint8Array }): Promise<void> {
    const rec = this.record(id)
    let ext = 'png'
    let data: Uint8Array
    if ('filePath' in input) {
      ext = path.extname(input.filePath).slice(1).toLowerCase().replace('jpeg', 'jpg') || 'jpg'
      if (!['jpg', 'png', 'webp', 'gif'].includes(ext)) throw new Error('Covers must be JPG, PNG, WebP or GIF images')
      data = new Uint8Array(await fs.readFile(input.filePath))
    } else {
      data = input.png
    }
    if (rec.edits.customCover) await fs.rm(this.p('covers', rec.edits.customCover), { force: true })
    const name = `${id}-${Date.now().toString(36)}.${ext}`
    await fs.writeFile(this.p('covers', name), data)
    rec.edits.customCover = name
    await this.saveStore()
    this.events.changed()
  }

  async clearCover(id: string): Promise<void> {
    const rec = this.record(id)
    if (rec.edits.customCover) await fs.rm(this.p('covers', rec.edits.customCover), { force: true })
    delete rec.edits.customCover
    await this.saveStore()
    this.events.changed()
  }

  async cachePdfCover(id: string, png: Uint8Array): Promise<void> {
    await fs.writeFile(this.p('cache', 'covers', `${id}.png`), png)
    for (const e of Object.values(this.index.files)) if (e.id === id) e.pdfCover = true
    await writeJsonAtomic(this.p('cache', 'index.json'), this.index)
    this.events.changed()
  }

  /** Resolve an elib://vault/<kind>/<name> request to a file inside this vault, or null. */
  resolveAsset(kind: string, name: string): string | null {
    if (!/^[\w.-]+$/.test(name) || name.includes('..')) return null
    if (kind === 'custom') return this.p('covers', name)
    if (kind === 'cache') return this.p('cache', 'covers', name)
    if (kind === 'book') {
      const rel = this.findPath(name)
      return rel ? path.join(this.root, rel) : null
    }
    return null
  }

  bookPath(id: string): string {
    return this.absFor(id)
  }

  async importFiles(paths: string[], folder = ''): Promise<ImportResult> {
    const target = path.resolve(this.root, folder)
    if (target !== this.root && !target.startsWith(this.root + path.sep)) throw new Error('Import folder is outside the library')
    await fs.mkdir(target, { recursive: true })
    const known = new Set(Object.values(this.index.files).map((e) => e.id))
    const result: ImportResult = { imported: [], skipped: [] }
    for (const src of paths) {
      const ext = path.extname(src).toLowerCase()
      if (!FORMATS[ext]) {
        result.skipped.push({ path: src, reason: 'Only EPUB and PDF files can be added' })
        continue
      }
      try {
        const id = await fileId(src)
        if (known.has(id)) {
          result.skipped.push({ path: src, reason: 'Already in this library', existingId: id })
          continue
        }
        const dest = await uniquePath(target, path.basename(src))
        await fs.copyFile(src, dest)
        this.store.books[id] = { addedAt: Date.now(), edits: this.store.books[id]?.edits ?? {} }
        known.add(id)
        result.imported.push(id)
      } catch (err) {
        result.skipped.push({ path: src, reason: err instanceof Error ? err.message : String(err) })
      }
    }
    await this.saveStore()
    await this.scan()
    return result
  }

  /** "Save to disk": write copies with the user's edits embedded. Originals are untouched. */
  async exportBooks(ids: string[], destDir: string): Promise<ExportResult> {
    const byId = new Map(this.books().map((b) => [b.id, b]))
    const result: ExportResult = { written: [], failed: [], notes: [], folder: destDir }
    let pdfLimits = false
    for (const id of ids) {
      const b = byId.get(id)
      if (!b) continue
      try {
        const src = new Uint8Array(await fs.readFile(this.absFor(id)))
        const author = b.authors[0] ? `${b.authors[0]} - ` : ''
        const dest = await uniquePath(destDir, safeName(`${author}${b.title}`) + '.' + b.format)
        let out: Uint8Array = src
        if (b.format === 'epub') {
          const rec = this.store.books[id]
          let cover: { data: Uint8Array; ext: string } | undefined
          if (rec?.edits.customCover) {
            cover = {
              data: new Uint8Array(await fs.readFile(this.p('covers', rec.edits.customCover))),
              ext: path.extname(rec.edits.customCover).slice(1)
            }
          }
          out = await writeEpub(src, {
            title: b.title,
            authors: b.authors,
            series: b.series,
            seriesIndex: b.seriesIndex,
            tags: b.tags,
            description: b.description,
            cover
          })
        } else {
          try {
            out = await writePdf(src, { title: b.title, authors: b.authors, tags: b.tags, description: b.description })
          } catch {
            result.notes.push(`“${b.title}” is protected, so it was copied without your edits.`)
          }
          if (b.series || b.coverSource === 'custom') pdfLimits = true
        }
        await fs.writeFile(dest, out)
        result.written.push(dest)
      } catch (err) {
        result.failed.push({ title: b.title, reason: err instanceof Error ? err.message : String(err) })
      }
    }
    if (pdfLimits) result.notes.push('PDFs can’t store a series or a custom cover, so those stay in your library only.')
    return result
  }
}
