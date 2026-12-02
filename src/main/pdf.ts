import { PDFDocument } from 'pdf-lib'
import type { FileMeta } from '@shared/types'

function splitPeople(s: string | undefined): string[] {
  if (!s) return []
  return s
    .split(/\s*(?:;|&|\band\b)\s*/)
    .map((x) => x.trim())
    .filter(Boolean)
}

function splitKeywords(s: string | undefined): string[] {
  if (!s) return []
  return s
    .split(/[;,]/)
    .map((x) => x.trim())
    .filter(Boolean)
}

function clean(s: string | undefined): string | undefined {
  const t = s?.replace(/\s+/g, ' ').trim()
  if (!t) return undefined
  // Placeholder titles that tools commonly leave behind.
  if (/^(untitled|microsoft word - .*|document\d*)$/i.test(t)) return undefined
  return t
}

export async function readPdf(data: Uint8Array): Promise<FileMeta> {
  const doc = await PDFDocument.load(data, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false })
  return {
    title: clean(doc.getTitle()),
    authors: splitPeople(clean(doc.getAuthor())),
    tags: splitKeywords(doc.getKeywords()),
    description: clean(doc.getSubject()),
    pages: doc.getPageCount()
  }
}

export interface PdfWriteMeta {
  title: string
  authors: string[]
  tags: string[]
  description?: string
}

/** Returns a new PDF with the metadata that PDFs can hold. The input is not modified. */
export async function writePdf(data: Uint8Array, m: PdfWriteMeta): Promise<Uint8Array> {
  const doc = await PDFDocument.load(data, { updateMetadata: false })
  doc.setTitle(m.title, { showInWindowTitleBar: true })
  doc.setAuthor(m.authors.join(' & '))
  // pdf-lib joins keywords with spaces, which would merge multi-word tags; use commas like Calibre.
  doc.setKeywords([m.tags.join(', ')])
  if (m.description) doc.setSubject(m.description)
  doc.setModificationDate(new Date())
  return doc.save()
}
