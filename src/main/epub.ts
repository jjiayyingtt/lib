import JSZip from 'jszip'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import type { FileMeta } from '@shared/types'

const NS_OPF = 'http://www.idpf.org/2007/opf'
const NS_DC = 'http://purl.org/dc/elements/1.1/'
const NS_CONTAINER = 'urn:oasis:names:tc:opendocument:xmlns:container'

type XDoc = ReturnType<DOMParser['parseFromString']>
type XEl = NonNullable<ReturnType<XDoc['getElementById']>>

export interface EpubReadResult {
  meta: FileMeta
  cover?: { data: Uint8Array; ext: string }
}

/** What gets embedded into an exported copy. */
export interface EpubWriteMeta {
  title: string
  authors: string[]
  series?: string
  seriesIndex?: number
  tags: string[]
  description?: string
  cover?: { data: Uint8Array; ext: string }
}

function parseXml(text: string): XDoc {
  return new DOMParser({ onError: () => {} }).parseFromString(text, 'application/xml')
}

function els(parent: XDoc | XEl, ns: string, name: string): XEl[] {
  return Array.from(parent.getElementsByTagNameNS(ns, name)) as XEl[]
}

function text(el: XEl | undefined): string | undefined {
  const t = el?.textContent?.replace(/\s+/g, ' ').trim()
  return t ? t : undefined
}

function stripHtml(s: string | undefined): string | undefined {
  if (!s) return undefined
  const out = s
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return out || undefined
}

function dirOf(path: string): string {
  const i = path.lastIndexOf('/')
  return i === -1 ? '' : path.slice(0, i + 1)
}

function resolveHref(base: string, href: string): string {
  const parts = (base + decodeURIComponent(href.split('#')[0])).split('/')
  const out: string[] = []
  for (const p of parts) {
    if (p === '..') out.pop()
    else if (p !== '.' && p !== '') out.push(p)
  }
  return out.join('/')
}

function extFromMedia(mediaType: string | null, href: string): string {
  const m = (mediaType || '').toLowerCase()
  if (m.includes('png')) return 'png'
  if (m.includes('gif')) return 'gif'
  if (m.includes('webp')) return 'webp'
  if (m.includes('svg')) return 'svg'
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg'
  const e = href.split('.').pop()?.toLowerCase() || 'jpg'
  return e === 'jpeg' ? 'jpg' : e
}

function mediaFromExt(ext: string): string {
  switch (ext) {
    case 'png': return 'image/png'
    case 'gif': return 'image/gif'
    case 'webp': return 'image/webp'
    default: return 'image/jpeg'
  }
}

function findFile(zip: JSZip, path: string): JSZip.JSZipObject | null {
  const direct = zip.file(path)
  if (direct) return direct
  const lower = path.toLowerCase()
  const hit = Object.keys(zip.files).find((k) => k.toLowerCase() === lower)
  return hit ? zip.file(hit) : null
}

async function loadOpf(zip: JSZip): Promise<{ opfPath: string; doc: XDoc }> {
  const container = findFile(zip, 'META-INF/container.xml')
  let opfPath: string | undefined
  if (container) {
    const cdoc = parseXml(await container.async('string'))
    const rootfile = els(cdoc, NS_CONTAINER, 'rootfile')[0] || (Array.from(cdoc.getElementsByTagName('rootfile'))[0] as XEl | undefined)
    opfPath = rootfile?.getAttribute('full-path') || undefined
  }
  if (!opfPath) opfPath = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.opf'))
  if (!opfPath) throw new Error('Not a valid EPUB: no package document found')
  const opf = findFile(zip, opfPath)
  if (!opf) throw new Error('Not a valid EPUB: package document missing')
  return { opfPath, doc: parseXml(await opf.async('string')) }
}

function metaByName(doc: XDoc, name: string): XEl | undefined {
  return els(doc, NS_OPF, 'meta').find((m) => m.getAttribute('name') === name)
}

function manifestItems(doc: XDoc): XEl[] {
  return els(doc, NS_OPF, 'item')
}

function findCoverItem(doc: XDoc): XEl | undefined {
  const items = manifestItems(doc)
  const byProp = items.find((i) => (i.getAttribute('properties') || '').split(/\s+/).includes('cover-image'))
  if (byProp) return byProp
  const coverId = metaByName(doc, 'cover')?.getAttribute('content')
  if (coverId) {
    const byId = items.find((i) => i.getAttribute('id') === coverId)
    if (byId && (byId.getAttribute('media-type') || '').startsWith('image/')) return byId
  }
  return items.find((i) => {
    const mt = i.getAttribute('media-type') || ''
    const id = (i.getAttribute('id') || '') + ' ' + (i.getAttribute('href') || '')
    return mt.startsWith('image/') && /cover/i.test(id)
  })
}

function creatorIsAuthor(doc: XDoc, el: XEl): boolean {
  const role = el.getAttributeNS(NS_OPF, 'role') || el.getAttribute('opf:role') || el.getAttribute('role')
  if (role) return role === 'aut'
  const id = el.getAttribute('id')
  if (id) {
    const refine = els(doc, NS_OPF, 'meta').find(
      (m) => m.getAttribute('refines') === '#' + id && m.getAttribute('property') === 'role'
    )
    if (refine) return text(refine) === 'aut'
  }
  return true
}

export async function readEpub(data: Uint8Array): Promise<EpubReadResult> {
  const zip = await JSZip.loadAsync(data)
  const { opfPath, doc } = await loadOpf(zip)
  const base = dirOf(opfPath)

  const authors = els(doc, NS_DC, 'creator')
    .filter((c) => creatorIsAuthor(doc, c))
    .map((c) => text(c))
    .filter((s): s is string => !!s)

  const tags = els(doc, NS_DC, 'subject')
    .map((s) => text(s))
    .filter((s): s is string => !!s)

  let series = metaByName(doc, 'calibre:series')?.getAttribute('content') || undefined
  let seriesIndexRaw = metaByName(doc, 'calibre:series_index')?.getAttribute('content') || undefined
  if (!series) {
    const coll = els(doc, NS_OPF, 'meta').find((m) => m.getAttribute('property') === 'belongs-to-collection')
    if (coll) {
      series = text(coll)
      const id = coll.getAttribute('id')
      if (id) {
        const pos = els(doc, NS_OPF, 'meta').find(
          (m) => m.getAttribute('refines') === '#' + id && m.getAttribute('property') === 'group-position'
        )
        seriesIndexRaw = text(pos)
      }
    }
  }
  const seriesIndex = seriesIndexRaw !== undefined && seriesIndexRaw !== '' ? Number(seriesIndexRaw) : undefined

  const isbnEl = els(doc, NS_DC, 'identifier').find((i) => {
    const scheme = (i.getAttributeNS(NS_OPF, 'scheme') || i.getAttribute('opf:scheme') || '').toLowerCase()
    return scheme === 'isbn' || /isbn/i.test(text(i) || '')
  })
  const isbn = text(isbnEl)?.replace(/^urn:isbn:/i, '')

  // Page estimate: roughly 2,000 characters of markup per printed page.
  let textBytes = 0
  for (const item of manifestItems(doc)) {
    const mt = item.getAttribute('media-type') || ''
    if (!mt.includes('html')) continue
    const f = findFile(zip, resolveHref(base, item.getAttribute('href') || ''))
    const size = (f as unknown as { _data?: { uncompressedSize?: number } })?._data?.uncompressedSize
    if (size) textBytes += size
  }
  const pages = textBytes ? Math.max(1, Math.round(textBytes / 2000)) : undefined

  const meta: FileMeta = {
    title: text(els(doc, NS_DC, 'title')[0]),
    authors,
    series: series || undefined,
    seriesIndex: seriesIndex !== undefined && !Number.isNaN(seriesIndex) ? seriesIndex : undefined,
    tags,
    description: stripHtml(text(els(doc, NS_DC, 'description')[0]) ?? els(doc, NS_DC, 'description')[0]?.textContent ?? undefined),
    publisher: text(els(doc, NS_DC, 'publisher')[0]),
    language: text(els(doc, NS_DC, 'language')[0]),
    date: text(els(doc, NS_DC, 'date')[0]),
    isbn,
    pages
  }

  let cover: EpubReadResult['cover']
  const coverItem = findCoverItem(doc)
  if (coverItem) {
    const href = coverItem.getAttribute('href') || ''
    const f = findFile(zip, resolveHref(base, href))
    if (f) {
      const ext = extFromMedia(coverItem.getAttribute('media-type'), href)
      if (ext !== 'svg') {
        cover = { data: await f.async('uint8array'), ext }
        meta.embeddedCover = ext
      }
    }
  }
  return { meta, cover }
}

function removeAll(list: XEl[]): void {
  for (const el of list) el.parentNode?.removeChild(el)
}

function addDc(doc: XDoc, metadata: XEl, name: string, value: string, attrs: Record<string, string> = {}): XEl {
  const prefix = metadata.lookupPrefix(NS_DC) || 'dc'
  const el = doc.createElementNS(NS_DC, `${prefix}:${name}`) as unknown as XEl
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('opf:')) el.setAttributeNS(NS_OPF, k, v)
    else el.setAttribute(k, v)
  }
  el.appendChild(doc.createTextNode(value))
  metadata.appendChild(el)
  return el
}

function addMeta(doc: XDoc, metadata: XEl, attrs: Record<string, string>): void {
  const el = doc.createElementNS(NS_OPF, 'meta') as unknown as XEl
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  metadata.appendChild(el)
}

/** Returns a new EPUB with the given metadata embedded. The input is not modified. */
export async function writeEpub(data: Uint8Array, m: EpubWriteMeta): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(data)
  const { opfPath, doc } = await loadOpf(zip)
  const base = dirOf(opfPath)
  const pkg = els(doc, NS_OPF, 'package')[0]
  const isEpub3 = (pkg?.getAttribute('version') || '2').startsWith('3')
  const metadata = els(doc, NS_OPF, 'metadata')[0]
  if (!metadata) throw new Error('EPUB has no metadata section')

  removeAll(els(doc, NS_DC, 'title'))
  addDc(doc, metadata, 'title', m.title)

  const oldAuthors = els(doc, NS_DC, 'creator').filter((c) => creatorIsAuthor(doc, c))
  const oldIds = oldAuthors.map((c) => c.getAttribute('id')).filter(Boolean) as string[]
  removeAll(oldAuthors)
  removeAll(els(doc, NS_OPF, 'meta').filter((x) => oldIds.some((id) => x.getAttribute('refines') === '#' + id)))
  for (const a of m.authors) addDc(doc, metadata, 'creator', a, isEpub3 ? {} : { 'opf:role': 'aut' })

  removeAll(els(doc, NS_DC, 'subject'))
  for (const t of m.tags) addDc(doc, metadata, 'subject', t)

  removeAll(els(doc, NS_DC, 'description'))
  if (m.description) addDc(doc, metadata, 'description', m.description)

  removeAll(els(doc, NS_OPF, 'meta').filter((x) => /^calibre:series/.test(x.getAttribute('name') || '')))
  const colls = els(doc, NS_OPF, 'meta').filter((x) => x.getAttribute('property') === 'belongs-to-collection')
  const collIds = colls.map((c) => c.getAttribute('id')).filter(Boolean) as string[]
  removeAll(colls)
  removeAll(els(doc, NS_OPF, 'meta').filter((x) => collIds.some((id) => x.getAttribute('refines') === '#' + id)))
  if (m.series) {
    addMeta(doc, metadata, { name: 'calibre:series', content: m.series })
    if (m.seriesIndex !== undefined) addMeta(doc, metadata, { name: 'calibre:series_index', content: String(m.seriesIndex) })
  }

  if (m.cover) {
    const existing = findCoverItem(doc)
    const media = mediaFromExt(m.cover.ext)
    if (existing) {
      const oldPath = resolveHref(base, existing.getAttribute('href') || '')
      const oldHref = existing.getAttribute('href') || ''
      const newHref = oldHref.replace(/\.[^./]+$/, '') + '.' + m.cover.ext
      const real = Object.keys(zip.files).find((k) => k.toLowerCase() === oldPath.toLowerCase())
      if (real) zip.remove(real)
      zip.file(resolveHref(base, newHref), m.cover.data)
      existing.setAttribute('href', newHref)
      existing.setAttribute('media-type', media)
    } else {
      const manifest = els(doc, NS_OPF, 'manifest')[0]
      const item = doc.createElementNS(NS_OPF, 'item') as unknown as XEl
      const href = `elib-cover.${m.cover.ext}`
      item.setAttribute('id', 'elib-cover')
      item.setAttribute('href', href)
      item.setAttribute('media-type', media)
      if (isEpub3) item.setAttribute('properties', 'cover-image')
      manifest?.appendChild(item)
      zip.file(resolveHref(base, href), m.cover.data)
      removeAll(els(doc, NS_OPF, 'meta').filter((x) => x.getAttribute('name') === 'cover'))
      addMeta(doc, metadata, { name: 'cover', content: 'elib-cover' })
    }
  }

  const opfReal = Object.keys(zip.files).find((k) => k.toLowerCase() === opfPath.toLowerCase()) || opfPath
  zip.file(opfReal, new XMLSerializer().serializeToString(doc))

  // Rebuild so "mimetype" is the first entry and stored uncompressed, as the EPUB spec requires.
  const out = new JSZip()
  out.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  for (const name of Object.keys(zip.files)) {
    const entry = zip.files[name]
    if (name === 'mimetype') continue
    if (entry.dir) out.folder(name)
    else out.file(name, await entry.async('uint8array'))
  }
  return out.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } })
}
