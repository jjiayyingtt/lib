import { useEffect, useRef, useState } from 'react'
import { api } from './lib'
import { useTheme } from './App'

// The introduction, in its own small window: four short looping clips of a little Lib, one idea each,
// under a headline and one quiet line. Shown on the first launch, before the library picker, and again
// from "Show the introduction" in the command palette. Pages move on by themselves after one full play (except the last); the segments
// show how far the current clip has got. With reduced motion each page shows a still and nothing
// moves on by itself. The clips use made-up books, so they make sense in an empty library too.

const STAGE_W = 472
const STAGE_H = 210

const mod = api().platform === 'mac' ? '⌘' : 'Ctrl '
const PAGES = [
  { title: 'Your folder is your library.', sub: 'Drop in EPUBs and PDFs and they appear as books. Lib never changes your files.' },
  { title: 'Zoom from every book to one.', sub: `Pinch, or hold ${mod.trim()} and scroll: from your whole library at a glance to full details.` },
  { title: 'Fix a book in place.', sub: 'Click a cover to edit its title, authors, series, tags or cover.' },
  { title: 'Find anything.', sub: `Start typing anywhere, or press ${mod}K for every command.` }
]

// ---------- The scene: everything the clips move ----------

const BOOKS = [
  { title: 'Paper Rivers', bg: '#8a5a44', ink: '#f1e4d4' },
  { title: 'The Quiet Shelf', bg: '#4f6b5a', ink: '#e6efe6' },
  { title: 'Field Notes', bg: '#c9b48a', ink: '#3a3226' },
  { title: 'A Small Lamp', bg: '#3e4a5c', ink: '#e3e8ef' },
  { title: 'North of Nowhere', bg: '#a8604b', ink: '#f6e6dc' }
]
const COVER_W = 48
const COVER_H = 70
const slotX = (i: number): number => 84 + i * 64
const SHELF_Y = 70
const CENTER = { x: STAGE_W / 2, y: SHELF_Y + COVER_H / 2 }

interface Scene {
  covers: { o: number; s: number; flag: number }[]
  shelfY: number
  folder: number
  file: { x: number; y: number; o: number }
  pointer: { x: number; y: number; o: number; pressed: boolean }
  ripple: { x: number; y: number; k: number }
  panel: number
  panelTitle: string
  palette: number
  query: string
  /** The zoom clip: a live shelf laid out like the real one at zoom `z` (36 = whole library … 210 = details). */
  zoomOn: boolean
  z: number
  fingers: { o: number; spread: number }
  /** The "Ctrl + scroll" chip by the pointer (0..1), and a pulse on each notch. */
  scrollCue: number
  notch: number
}

function freshScene(): Scene {
  return {
    covers: BOOKS.map(() => ({ o: 1, s: 1, flag: 0 })),
    shelfY: SHELF_Y,
    folder: 0,
    file: { x: 0, y: 0, o: 0 },
    pointer: { x: 430, y: 180, o: 0, pressed: false },
    ripple: { x: 0, y: 0, k: -1 },
    panel: 0,
    panelTitle: '',
    palette: 0,
    query: '',
    zoomOn: false,
    z: 150,
    fingers: { o: 0, spread: 1 },
    scrollCue: 0,
    notch: 0
  }
}

// ---------- The zoom clip's shelf: the real app's levels and reflow, in miniature ----------

const SHELF_TITLES = ['Paper Rivers', 'The Quiet Shelf', 'Field Notes', 'A Small Lamp', 'North of Nowhere', 'The Long Index', 'Salt and Ash', 'Winter Hours', 'Common Ground', 'The Glass Year']
const SHELF_AUTHORS = ['Tom Hale', 'Ada Marlow', 'Ruth Okafor', 'Ines Varga', 'Sam Ito']
const TONES = ['#8a5a44', '#4f6b5a', '#c9b48a', '#3e4a5c', '#a8604b', '#6b6250', '#9b8a6a', '#2f3d36', '#b98a5c', '#5c4a5e']
const SHELF_N = 220
const HUD_H = 26

function levelName(z: number): string {
  return z < 44 ? 'Whole library' : z < 110 ? 'Covers' : z < 135 ? 'Titles' : z < 175 ? 'Titles + authors' : 'Details'
}

/** Where each book sits at zoom z: the same thresholds as LibraryView (captions at 110, 135, 175). */
function shelfLayout(z: number) {
  const w = 0.36 * z
  const h = w * 1.45
  const gx = z < 44 ? 3 : z < 110 ? 10 : 16
  const caption = (z >= 110 ? 12 : 0) + (z >= 135 ? 9 : 0) + (z >= 175 ? 9 : 0)
  const gy = z < 44 ? 3 : z < 110 ? 10 : 10 + caption
  const cols = Math.max(1, Math.floor((STAGE_W - 32 + gx) / (w + gx)))
  const x0 = (STAGE_W - (cols * w + (cols - 1) * gx)) / 2
  const top = 14
  const bottom = STAGE_H - HUD_H - 6
  const items: { i: number; x: number; y: number }[] = []
  for (let i = 0; i < SHELF_N; i++) {
    const y = top + Math.floor(i / cols) * (h + gy)
    if (y > bottom) break
    items.push({ i, x: x0 + (i % cols) * (w + gx), y })
  }
  return { w, h, items }
}

// ---------- Timeline: cancellable waits and tweens ----------

class Cancelled extends Error {}
const smooth = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10)
const easeOut = (t: number): number => 1 - (1 - t) ** 3

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Cancelled())
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    const stop = (): void => {
      window.clearTimeout(t)
      reject(new Cancelled())
    }
    signal.addEventListener('abort', stop, { once: true })
  })
}

function tween(ms: number, frame: (k: number) => void, signal: AbortSignal, ease = smooth): Promise<void> {
  if (signal.aborted) return Promise.reject(new Cancelled())
  return new Promise((resolve, reject) => {
    const start = performance.now()
    let raf = 0
    const stop = (): void => {
      cancelAnimationFrame(raf)
      reject(new Cancelled())
    }
    signal.addEventListener('abort', stop, { once: true })
    const step = (now: number): void => {
      const t = Math.min((now - start) / ms, 1)
      frame(ease(t))
      if (t < 1) raf = requestAnimationFrame(step)
      else {
        signal.removeEventListener('abort', stop)
        resolve()
      }
    }
    raf = requestAnimationFrame(step)
  })
}

async function moveTo(sc: Scene, x: number, y: number, ms: number, signal: AbortSignal): Promise<void> {
  const fx = sc.pointer.x
  const fy = sc.pointer.y
  await tween(ms, (k) => {
    sc.pointer.x = fx + (x - fx) * k
    sc.pointer.y = fy + (y - fy) * k - Math.sin(k * Math.PI) * 14 // a slight arc, like a hand
  }, signal)
}

async function tap(sc: Scene, signal: AbortSignal): Promise<void> {
  sc.pointer.pressed = true
  sc.ripple = { x: sc.pointer.x, y: sc.pointer.y, k: 0 }
  await wait(110, signal)
  sc.pointer.pressed = false
  await tween(420, (k) => (sc.ripple.k = k), signal, easeOut)
  sc.ripple.k = -1
}

async function type(sc: Scene, set: (s: string) => void, text: string, perChar: number, signal: AbortSignal): Promise<void> {
  for (let i = 1; i <= text.length; i++) {
    set(text.slice(0, i))
    await wait(perChar, signal)
  }
}

// ---------- The four clips ----------

interface Clip {
  reset(sc: Scene): void
  play(sc: Scene, signal: AbortSignal): Promise<void>
  still(sc: Scene): void
}

const CLIPS: Clip[] = [
  {
    // Files drop into the folder and become books.
    reset: (sc) => {
      Object.assign(sc, freshScene())
      sc.covers.forEach((c) => (c.o = 0))
      sc.folder = 1
    },
    play: async (sc, signal) => {
      await wait(700, signal)
      for (let i = 0; i < BOOKS.length; i++) {
        const tx = slotX(i) + COVER_W / 2 - 14
        const ty = SHELF_Y + 18
        sc.file = { x: 400, y: -30, o: 0 }
        await tween(560, (k) => {
          sc.file.x = 400 + (tx - 400) * k
          sc.file.y = -30 + (ty + 30) * k
          sc.file.o = Math.min(1, k * 3)
        }, signal, easeOut)
        sc.file.o = 0
        await tween(240, (k) => {
          sc.covers[i].o = k
          sc.covers[i].s = 0.88 + 0.12 * k
        }, signal, easeOut)
      }
      await wait(1800, signal)
      await tween(320, (k) => sc.covers.forEach((c) => (c.o = 1 - k)), signal)
    },
    still: (sc) => {
      Object.assign(sc, freshScene())
      sc.folder = 1
    }
  },
  {
    // Pinch out from titles and authors to the whole library, then Ctrl+scroll in to full details.
    reset: (sc) => {
      Object.assign(sc, freshScene())
      sc.zoomOn = true
      sc.z = 150
    },
    play: async (sc, signal) => {
      await wait(900, signal)
      await tween(220, (k) => (sc.fingers.o = k), signal)
      await tween(1600, (k) => {
        sc.fingers.spread = 1 - 0.65 * k
        sc.z = 150 - (150 - 38) * k
      }, signal)
      await tween(220, (k) => (sc.fingers.o = 1 - k), signal)
      await wait(1400, signal)
      sc.pointer = { x: CENTER.x + 40, y: 120, o: 0, pressed: false }
      await tween(260, (k) => {
        sc.pointer.o = k
        sc.scrollCue = k
      }, signal)
      for (const [to, ms, hold] of [[110, 800, 300], [150, 600, 250], [205, 800, 0]] as const) {
        const from = sc.z
        await tween(ms, (k) => {
          sc.z = from + (to - from) * k
          sc.notch = Math.sin(k * Math.PI)
        }, signal)
        await wait(hold, signal)
      }
      await tween(260, (k) => {
        sc.pointer.o = 1 - k
        sc.scrollCue = 1 - k
      }, signal)
      await wait(1600, signal)
      const from = sc.z
      await tween(600, (k) => (sc.z = from + (150 - from) * k), signal)
      await wait(300, signal)
    },
    still: (sc) => {
      Object.assign(sc, freshScene())
      sc.zoomOn = true
      sc.z = 38
    }
  },
  {
    // Click a cover, the details panel slides in, the title gets fixed and its flag goes away.
    reset: (sc) => {
      Object.assign(sc, freshScene())
      sc.covers[1].flag = 1
      sc.panelTitle = 'untitled_scan_04'
    },
    play: async (sc, signal) => {
      await tween(240, (k) => (sc.pointer.o = k), signal)
      await wait(400, signal)
      await moveTo(sc, slotX(1) + COVER_W - 6, SHELF_Y + COVER_H - 10, 760, signal)
      await wait(250, signal)
      sc.covers[1].s = 0.96
      await tap(sc, signal)
      sc.covers[1].s = 1
      await tween(380, (k) => (sc.panel = k), signal, easeOut)
      await moveTo(sc, 384, 150, 520, signal)
      await wait(500, signal)
      const from = sc.panelTitle
      for (let i = from.length; i >= 0; i -= 2) {
        sc.panelTitle = from.slice(0, i)
        await wait(28, signal)
      }
      await type(sc, (s) => (sc.panelTitle = s), 'The Quiet Shelf', 70, signal)
      await wait(350, signal)
      await tween(320, (k) => (sc.covers[1].flag = 1 - k), signal)
      await wait(1600, signal)
      await tween(360, (k) => {
        sc.panel = 1 - k
        sc.pointer.o = 1 - k
      }, signal)
    },
    still: (sc) => {
      Object.assign(sc, freshScene())
      sc.panel = 1
      sc.panelTitle = 'The Quiet Shelf'
    }
  },
  {
    // The palette opens, a few letters filter the books down to one.
    reset: (sc) => Object.assign(sc, freshScene()),
    play: async (sc, signal) => {
      await wait(500, signal)
      await tween(360, (k) => {
        sc.shelfY = SHELF_Y + 56 * k
        sc.palette = k
      }, signal)
      await wait(300, signal)
      await type(sc, (s) => (sc.query = s), 'quiet', 150, signal)
      await wait(1800, signal)
      await tween(360, (k) => {
        sc.shelfY = SHELF_Y + 56 * (1 - k)
        sc.palette = 1 - k
      }, signal)
      sc.query = ''
      await wait(300, signal)
    },
    still: (sc) => {
      Object.assign(sc, freshScene())
      sc.shelfY = SHELF_Y + 56
      sc.palette = 1
      sc.query = 'quiet'
    }
  }

]

const APPROX_MS = [5800, 10200, 7600, 4900]

// ---------- The window ----------

const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function Intro({ onDone }: { onDone: () => void }) {
  const [page, setPage] = useState(0)
  const scene = useRef<Scene>(freshScene())
  const [, setFrame] = useState(0)
  const [progress, setProgress] = useState(0)
  const last = page === PAGES.length - 1


  // Redraw every frame while open: the clips mutate the scene in place.
  useEffect(() => {
    let raf = 0
    const loop = (): void => {
      setFrame((f) => (f + 1) % 1e6)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  // Play this page's clip on a loop; after one full play, move on (the last page stays).
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const clip = CLIPS[page]
    const sc = scene.current
    setProgress(0)
    if (reducedMotion()) {
      clip.still(sc)
      setProgress(1)
      return () => controller.abort()
    }
    void (async () => {
      try {
        for (let plays = 0; ; plays++) {
          clip.reset(sc)
          const start = performance.now()
          const tick = (): void => {
            if (signal.aborted) return
            setProgress(Math.min((performance.now() - start) / APPROX_MS[page], 1))
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
          await clip.play(sc, signal)
          if (plays === 0 && page < PAGES.length - 1) {
            setPage(page + 1)
            return
          }
        }
      } catch (err) {
        if (!(err instanceof Cancelled)) throw err
      }
    })()
    return () => controller.abort()
  }, [page])

  const next = (): void => (last ? onDone() : setPage(page + 1))
  const back = (): void => setPage(Math.max(0, page - 1))

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onDone()
      else if (e.key === 'ArrowRight' || e.key === 'Enter') next()
      else if (e.key === 'ArrowLeft') back()
      else if (e.key !== 'Tab') return e.stopPropagation()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    // Capture, so type-to-search and other shortcuts stay quiet while the introduction is open.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  const sc = scene.current
  const zoom = window.innerWidth / STAGE_W
  const fill = (i: number): number => (i < page ? 1 : i > page ? 0 : progress)
  const q = sc.query.toLowerCase()
  const matches = (t: string): boolean => !q || t.toLowerCase().includes(q)
  const shelf = sc.zoomOn ? shelfLayout(sc.z) : null

  return (
    <div className="intro" role="dialog" aria-labelledby="intro-title">
        <section className="intro-stage" style={{ height: STAGE_H * zoom }} aria-hidden="true">
          <div className="intro-scene" style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${zoom})` }}>
            <div className="i-folder" style={{ opacity: sc.folder * 0.9 }}>
              <span>My books</span>
            </div>

            {BOOKS.map((b, i) => {
              const c = sc.covers[i]
              if (shelf) return null
              const x = slotX(i)
              const y = sc.shelfY
              const dim = matches(b.title) ? 1 : 0.22
              return (
                <div
                  key={b.title}
                  className={'i-cover' + (q && matches(b.title) ? ' hit' : '')}
                  style={{
                    left: x,
                    top: y,
                    background: b.bg,
                    color: b.ink,
                    opacity: c.o * dim,
                    transform: `scale(${c.s})`
                  }}
                >
                  <i style={{ width: 30 }} />
                  <i style={{ width: 22 }} />
                  <i className="by" style={{ width: 18 }} />
                  <span className="i-flag" style={{ opacity: c.flag }} />
                </div>
              )
            })}

            {shelf && (
              <>
                {shelf.items.map(({ i, x, y }) => {
                  const big = shelf.w >= 30
                  return (
                    <div key={i} className="i-book" style={{ left: x, top: y, width: shelf.w }}>
                      <div className="i-bookcv" style={{ height: shelf.h, background: TONES[(i * 7 + (i >> 3)) % TONES.length], borderRadius: shelf.w < 20 ? 1.5 : 3 }}>
                        {big && <i style={{ width: '62%' }} />}
                        {big && <i style={{ width: '44%' }} />}
                      </div>
                      {sc.z >= 110 && <div className="i-cap t">{SHELF_TITLES[i % SHELF_TITLES.length]}</div>}
                      {sc.z >= 135 && <div className="i-cap a">{SHELF_AUTHORS[i % SHELF_AUTHORS.length]}</div>}
                      {sc.z >= 175 && <div className="i-cap m">EPUB · {180 + ((i * 37) % 300)} pages</div>}
                    </div>
                  )
                })}
                <div className="i-hud">
                  <span>−</span>
                  <span className="i-slider"><b style={{ left: `${((sc.z - 36) / (210 - 36)) * 100}%` }} /></span>
                  <span>+</span>
                  <span className="i-level">{levelName(sc.z)}</span>
                </div>
              </>
            )}

            <div className="i-file" style={{ left: sc.file.x, top: sc.file.y, opacity: sc.file.o }}>
              <span>EPUB</span>
            </div>

            <div className="i-panel" style={{ transform: `translateX(${(1 - sc.panel) * 200}px)`, opacity: sc.panel > 0 ? 1 : 0 }}>
              <div className="i-panel-cover" style={{ background: BOOKS[1].bg }} />
              <div className="i-panel-label">Title</div>
              <div className="i-panel-title">
                {sc.panelTitle}
                <span className="i-caret" />
              </div>
              <div className="i-panel-label">Author</div>
              <div className="i-panel-line" />
            </div>

            <div className="i-palette" style={{ opacity: sc.palette, transform: `translateY(${(1 - sc.palette) * -8}px)` }}>
              <div className="i-input">
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
                <span className={sc.query ? '' : 'ph'}>{sc.query || 'Search books and commands'}</span>
                {sc.query && <span className="i-caret" />}
              </div>
              {BOOKS.filter((b) => matches(b.title)).slice(0, 3).map((b, i) => (
                <div key={b.title} className={'i-row' + (i === 0 && q ? ' on' : '')}>
                  <span className="i-sw" style={{ background: b.bg }} />
                  {b.title}
                </div>
              ))}
            </div>

            <span className="i-finger" style={{ left: CENTER.x - 50 * sc.fingers.spread - 9, top: CENTER.y - 9, opacity: sc.fingers.o }} />
            <span className="i-finger" style={{ left: CENTER.x + 50 * sc.fingers.spread - 9, top: CENTER.y - 9, opacity: sc.fingers.o }} />

            {sc.ripple.k >= 0 && (
              <span className="i-ripple" style={{ left: sc.ripple.x - 16, top: sc.ripple.y - 16, opacity: 0.5 * (1 - sc.ripple.k), transform: `scale(${0.3 + 0.7 * sc.ripple.k})` }} />
            )}
            <div className="i-scroll" style={{ left: sc.pointer.x + 14, top: sc.pointer.y - 6 - 3 * sc.notch, opacity: sc.scrollCue * sc.pointer.o }}>
              <kbd>{mod.trim()}</kbd> + scroll
            </div>
            <svg className="i-pointer" width="13" height="20" viewBox="0 0 13 20" style={{ left: sc.pointer.x, top: sc.pointer.y, opacity: sc.pointer.o, transform: `scale(${sc.pointer.pressed ? 0.86 : 1})` }}>
              <path d="M1 1v15.5l4-3.6 2.6 5.8 2.6-1.1-2.6-5.7h5.4z" />
            </svg>
          </div>
          <button type="button" className="intro-close" aria-label="Close" onClick={onDone}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M2 2l6 6M8 2l-6 6" /></svg>
          </button>
        </section>

        <div key={page} className="intro-words">
          <h1 id="intro-title">{PAGES[page].title}</h1>
          <p>{PAGES[page].sub}</p>
        </div>

        <footer className="intro-footer">
          <div className="intro-segments" role="tablist" aria-label="Pages">
            {PAGES.map((p, i) => (
              <button key={i} type="button" className="intro-seg" role="tab" aria-selected={i === page} aria-label={p.title} onClick={() => setPage(i)}>
                <span style={{ transform: `scaleX(${fill(i)})` }} />
              </button>
            ))}
          </div>
          <div className="intro-actions">
            <button type="button" className="intro-text" onClick={page > 0 ? back : onDone}>
              {page > 0 ? 'Back' : 'Skip'}
            </button>
            <button type="button" className="intro-next" onClick={next} autoFocus>
              {last ? 'Done' : 'Next'}
            </button>
          </div>
        </footer>
    </div>
  )
}

/** The introduction's own window (loaded as index.html#intro). Closing it any way ends the introduction. */
export function IntroWindow() {
  const [dark] = useTheme()
  useEffect(() => {
    document.documentElement.className = 'os-' + api().platform
    document.title = 'Welcome to Lib'
  }, [])
  return (
    <div className={'app intro-app ' + (dark ? 't-dark' : 't-light')}>
      <Intro onDone={() => api().intro.close()} />
    </div>
  )
}
