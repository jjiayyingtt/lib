import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { PDFDocument } from 'pdf-lib'
import { readEpub, writeEpub } from '../src/main/epub'
import { readPdf, writePdf } from '../src/main/pdf'

const PNG_1PX = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
)

async function makeEpub(opts: { version?: '2.0' | '3.0'; cover?: boolean } = {}): Promise<Uint8Array> {
  const v = opts.version ?? '2.0'
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`
  )
  const coverMeta = opts.cover ? '<meta name="cover" content="cov"/>' : ''
  const coverItem = opts.cover ? '<item id="cov" href="images/cover.png" media-type="image/png"/>' : ''
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${v}" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>A Wizard of Earthsea</dc:title>
    <dc:creator opf:role="aut">Ursula K. Le Guin</dc:creator>
    <dc:creator opf:role="ill">Some Illustrator</dc:creator>
    <dc:subject>Fantasy</dc:subject>
    <dc:description>&lt;p&gt;A young wizard.&lt;/p&gt;</dc:description>
    <dc:language>en</dc:language>
    <dc:identifier id="uid" opf:scheme="ISBN">9780547773742</dc:identifier>
    <meta name="calibre:series" content="Earthsea"/>
    <meta name="calibre:series_index" content="1"/>
    ${coverMeta}
  </metadata>
  <manifest>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    ${coverItem}
  </manifest>
  <spine><itemref idref="c1"/></spine>
</package>`
  )
  zip.file('OEBPS/text/ch1.xhtml', '<html><body>' + 'x'.repeat(9000) + '</body></html>')
  if (opts.cover) zip.file('OEBPS/images/cover.png', PNG_1PX)
  return zip.generateAsync({ type: 'uint8array' })
}

describe('EPUB', () => {
  it('reads metadata, series, authors (not illustrators) and the cover', async () => {
    const { meta, cover } = await readEpub(await makeEpub({ cover: true }))
    expect(meta.title).toBe('A Wizard of Earthsea')
    expect(meta.authors).toEqual(['Ursula K. Le Guin'])
    expect(meta.series).toBe('Earthsea')
    expect(meta.seriesIndex).toBe(1)
    expect(meta.tags).toEqual(['Fantasy'])
    expect(meta.description).toBe('A young wizard.')
    expect(meta.isbn).toBe('9780547773742')
    expect(meta.pages).toBeGreaterThan(1)
    expect(cover?.ext).toBe('png')
    expect(cover?.data.length).toBe(PNG_1PX.length)
  })

  it('writes edits into a copy and keeps mimetype first', async () => {
    for (const version of ['2.0', '3.0'] as const) {
      const out = await writeEpub(await makeEpub({ version }), {
        title: 'The Tombs of Atuan',
        authors: ['Ursula K. Le Guin', 'Second Author'],
        series: 'Earthsea Cycle',
        seriesIndex: 2,
        tags: ['Fantasy', 'Classics'],
        description: 'Edited description',
        cover: { data: PNG_1PX, ext: 'png' }
      })
      const zip = await JSZip.loadAsync(out)
      expect(Object.keys(zip.files)[0]).toBe('mimetype')
      const { meta, cover } = await readEpub(out)
      expect(meta.title).toBe('The Tombs of Atuan')
      expect(meta.authors).toEqual(['Ursula K. Le Guin', 'Second Author'])
      expect(meta.series).toBe('Earthsea Cycle')
      expect(meta.seriesIndex).toBe(2)
      expect(meta.tags).toEqual(['Fantasy', 'Classics'])
      expect(meta.description).toBe('Edited description')
      expect(cover?.ext).toBe('png')
    }
  })

  it('replaces an existing cover instead of adding a second one', async () => {
    const out = await writeEpub(await makeEpub({ cover: true }), {
      title: 't', authors: ['a'], tags: [], cover: { data: PNG_1PX, ext: 'jpg' }
    })
    const zip = await JSZip.loadAsync(out)
    const images = Object.keys(zip.files).filter((k) => k.includes('cover'))
    expect(images).toEqual(['OEBPS/images/cover.jpg'])
  })
})

describe('PDF', () => {
  it('reads and writes the info dictionary', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    doc.addPage()
    doc.setTitle('Grid Systems')
    doc.setAuthor('Josef Müller-Brockmann')
    doc.setKeywords(['design, typography'])
    const bytes = await doc.save()

    const meta = await readPdf(bytes)
    expect(meta.title).toBe('Grid Systems')
    expect(meta.authors).toEqual(['Josef Müller-Brockmann'])
    expect(meta.tags).toEqual(['design', 'typography'])
    expect(meta.pages).toBe(2)

    const out = await writePdf(bytes, { title: 'New', authors: ['A', 'B'], tags: ['science fiction', 'x'], description: 'd' })
    const again = await readPdf(out)
    expect(again.title).toBe('New')
    expect(again.authors).toEqual(['A', 'B'])
    expect(again.tags).toEqual(['science fiction', 'x'])
    expect(again.description).toBe('d')
  })
})
