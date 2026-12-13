import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rename, rm, writeFile, readdir, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { Library, guessFromFileName } from '../src/main/library'
import { readEpub } from '../src/main/epub'

async function epub(title: string, author?: string): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file('META-INF/container.xml', `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
  zip.file('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title>${author ? `<dc:creator>${author}</dc:creator>` : ''}</metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`)
  zip.file('c.xhtml', `<html><body>${title}</body></html>`)
  return zip.generateAsync({ type: 'uint8array' })
}

const dirs: string[] = []
async function tempDir(): Promise<string> {
  const d = await mkdtemp(path.join(tmpdir(), 'elib-test-'))
  dirs.push(d)
  return d
}
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

function quietEvents() {
  return { changed: () => {}, progress: () => {} }
}

describe('guessFromFileName', () => {
  it('splits "Author - Title"', () => {
    expect(guessFromFileName('Ursula Le Guin - The Dispossessed.epub')).toEqual({ author: 'Ursula Le Guin', title: 'The Dispossessed' })
    expect(guessFromFileName('scan_0042.pdf')).toEqual({ title: 'scan 0042' })
  })
})

describe('Library (vault)', () => {
  it('scans nested folders, keeps edits across renames and never touches book files', async () => {
    const vault = await tempDir()
    await mkdir(path.join(vault, 'Sci-fi'))
    const original = await epub('Dune', 'Frank Herbert')
    await writeFile(path.join(vault, 'Sci-fi', 'dune.epub'), original)
    await writeFile(path.join(vault, 'notes.txt'), 'ignored')
    const pdf = await PDFDocument.create()
    pdf.addPage()
    await writeFile(path.join(vault, 'scan_0042.pdf'), await pdf.save())

    const lib = new Library(vault, quietEvents())
    await lib.open()
    let books = lib.books()
    expect(books.map((b) => b.title).sort()).toEqual(['Dune', 'scan 0042'])
    expect(lib.folders()).toEqual(['Sci-fi'])
    const dune = books.find((b) => b.title === 'Dune')!
    expect(dune.folder).toBe('Sci-fi')
    expect(dune.issues).toContain('No cover')
    const scan = books.find((b) => b.format === 'pdf')!
    expect(scan.issues).toEqual(expect.arrayContaining(['No author', 'Title from file name']))

    await lib.update([dune.id], { title: 'Dune (edited)', series: 'Dune', seriesIndex: 1, tags: ['sci-fi'] })
    await rename(path.join(vault, 'Sci-fi', 'dune.epub'), path.join(vault, 'moved.epub'))
    await lib.scan()
    books = lib.books()
    const moved = books.find((b) => b.id === dune.id)!
    expect(moved.path).toBe('moved.epub')
    expect(moved.title).toBe('Dune (edited)')
    expect(moved.series).toBe('Dune')
    expect(moved.edited).toBe(true)

    // The book file is byte-for-byte unchanged.
    expect(new Uint8Array(await readFile(path.join(vault, 'moved.epub')))).toEqual(original)
    const store = JSON.parse(await readFile(path.join(vault, '.elibrary', 'library.json'), 'utf8'))
    expect(store.books[dune.id].edits.title).toBe('Dune (edited)')

    // A fresh Library instance reads the same edits back from the vault.
    lib.close()
    const again = new Library(vault, quietEvents())
    await again.open()
    expect(again.books().find((b) => b.id === dune.id)!.title).toBe('Dune (edited)')
    again.close()
  })

  it('imports files, skips duplicates, and saves edited copies to disk', async () => {
    const vault = await tempDir()
    const outside = await tempDir()
    const src = path.join(outside, 'Le Guin - Earthsea.epub')
    await writeFile(src, await epub('A Wizard of Earthsea'))
    await writeFile(path.join(outside, 'readme.txt'), 'x')

    const lib = new Library(vault, quietEvents())
    await lib.open()
    const res = await lib.importFiles([src, path.join(outside, 'readme.txt')])
    expect(res.imported).toHaveLength(1)
    expect(res.skipped).toHaveLength(1)
    const dup = await lib.importFiles([src])
    expect(dup.skipped[0].reason).toMatch(/Already/)

    const id = res.imported[0]
    await lib.update([id], { authors: ['Ursula K. Le Guin'], series: 'Earthsea', seriesIndex: 1 })
    await lib.setCover(id, { png: new Uint8Array([137, 80, 78, 71]) })
    const exp = await lib.exportBooks([id], outside)
    expect(exp.failed).toEqual([])
    expect(path.basename(exp.written[0])).toBe('Ursula K. Le Guin - A Wizard of Earthsea.epub')
    const { meta, cover } = await readEpub(new Uint8Array(await readFile(exp.written[0])))
    expect(meta.authors).toEqual(['Ursula K. Le Guin'])
    expect(meta.series).toBe('Earthsea')
    expect(cover).toBeDefined()

    // The library copy still has no author: export never modifies the vault's file.
    const inVault = (await readdir(vault)).find((f) => f.endsWith('.epub'))!
    const vaultMeta = await readEpub(new Uint8Array(await readFile(path.join(vault, inVault))))
    expect(vaultMeta.meta.authors).toEqual([])
    lib.close()
  })

  it('re-reads a book that was unreadable on the last scan, even if its timestamp is unchanged', async () => {
    const vault = await tempDir()
    const file = path.join(vault, 'Fahrenheit 451.epub')
    // Caught mid-copy: the file exists but isn't a complete EPUB yet.
    const full = await epub('Fahrenheit 451', 'Ray Bradbury')
    await writeFile(file, full.slice(0, 40))
    const st = await stat(file)
    const lib = new Library(vault, quietEvents())
    await lib.open()
    expect(lib.books()).toHaveLength(1)
    expect(lib.books()[0].authors).toEqual([])

    // The copy finishes; keep the same timestamp to mimic tools that preserve it.
    await writeFile(file, full)
    await utimes(file, st.atime, st.mtime)
    await lib.scan()
    const b = lib.books()[0]
    expect(b.title).toBe('Fahrenheit 451')
    expect(b.authors).toEqual(['Ray Bradbury'])
    lib.close()
  })
})
