import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { cpSync, existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Library } from './library'
import { VaultRegistry } from './vaults'
import type { BookEdits, CoverInput, LibrarySnapshot, UpdateState, VaultInfo } from '@shared/types'

// Development hooks (ignored unless set): a separate settings folder, a library to open, and a screenshot to take.
const DEV = {
  userData: process.env.LIB_USER_DATA,
  open: process.env.LIB_OPEN,
  snapshot: process.env.LIB_SNAPSHOT,
  snapshotDelay: Number(process.env.LIB_SNAPSHOT_DELAY || 4000),
  script: process.env.LIB_SNAPSHOT_SCRIPT
}
if (DEV.userData) app.setPath('userData', DEV.userData)
else migrateOldSettings()

/**
 * The app used to be called eLibrary, with its settings (library list, preferences) in
 * AppData/elibrary. Copy them to the new Lib folder once, before Chromium opens it.
 */
function migrateOldSettings(): void {
  try {
    const now = app.getPath('userData')
    const old = path.join(app.getPath('appData'), 'elibrary')
    if (path.resolve(now) === path.resolve(old) || !existsSync(old)) return
    if (existsSync(path.join(now, 'vaults.json'))) return
    cpSync(old, now, { recursive: true, force: false, errorOnExist: false })
  } catch (err) {
    console.warn('Could not copy settings from the old eLibrary folder:', err)
  }
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'lib', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])

let win: BrowserWindow | null = null
let registry: VaultRegistry
let library: Library | null = null
let vault: VaultInfo | null = null
let lastExportDir: string | null = null
let startup: Promise<void> = Promise.resolve()

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

// ---------- Updates (GitHub Releases, via electron-updater) ----------
const RELEASES_URL = 'https://github.com/jjiayyingtt/lib/releases/latest'
let updateState: UpdateState = { status: 'idle' }

function setUpdateState(state: UpdateState): void {
  updateState = state
  send('update:state', state)
}

/**
 * The installed app downloads updates in the background and installs them on quit, or at once from
 * the status bar's Restart button. The portable exe can't replace itself: it only says a version is out.
 */
function startUpdates(): void {
  if (!app.isPackaged) return
  const portable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR)
  autoUpdater.autoDownload = !portable
  autoUpdater.autoInstallOnAppQuit = !portable
  autoUpdater.on('update-available', (info) =>
    setUpdateState({ status: portable ? 'available' : 'downloading', version: info.version })
  )
  autoUpdater.on('update-downloaded', (info) => setUpdateState({ status: 'ready', version: info.version }))
  autoUpdater.on('error', (err) => {
    console.log('[update]', err.message)
    if (updateState.status === 'downloading') setUpdateState({ status: 'idle' })
  })
  const check = (): void => {
    if (updateState.status === 'idle') autoUpdater.checkForUpdates().catch((err) => console.log('[update]', err.message))
  }
  setTimeout(check, 10_000)
  setInterval(check, 6 * 60 * 60 * 1000)
}

function snapshot(): LibrarySnapshot | null {
  if (!library || !vault) return null
  return { vault, books: library.books(), folders: library.folders() }
}

function requireLibrary(): Library {
  if (!library) throw new Error('No library is open')
  return library
}

async function openVault(dir: string): Promise<LibrarySnapshot> {
  const st = await fs.stat(dir)
  if (!st.isDirectory()) throw new Error('A library must be a folder')
  // Libraries made before the rename keep their edits in .elibrary; move it to .lib once.
  const oldData = path.join(dir, '.elibrary')
  const newData = path.join(dir, '.lib')
  if (existsSync(oldData) && !existsSync(newData)) await fs.rename(oldData, newData).catch((e) => console.warn('Could not rename .elibrary to .lib:', e))
  library?.close()
  vault = await registry.touch(dir)
  const lib = new Library(dir, {
    changed: () => {
      if (library === lib) send('library:changed', snapshot())
    },
    progress: (p) => {
      if (library === lib) send('library:progress', p)
    }
  })
  library = lib
  win?.setTitle(`${vault.name} — Lib`)
  await lib.open()
  return snapshot()!
}

const PICKER = { width: 780, height: 500 }

function registerIpc(): void {
  ipcMain.on('window:setTheme', (_e, dark: boolean) => {
    win?.setBackgroundColor(dark ? '#222224' : '#E9E9EB')
  })
  ipcMain.on('window:minimize', () => win?.minimize())
  ipcMain.on('window:toggleMaximize', () => {
    if (!win) return
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipcMain.on('window:close', () => win?.close())
  // The library picker is a small fixed window (like Obsidian's vault switcher); the library is a normal window.
  let normal: { bounds: Electron.Rectangle; maximized: boolean } | null = null
  let pickerMode = false
  ipcMain.on('window:pickerMode', (_e, on: boolean) => {
    if (!win || on === pickerMode) return
    pickerMode = on
    if (on) {
      normal = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
      if (win.isMaximized()) win.unmaximize()
      if (win.isFullScreen()) win.setFullScreen(false)
      // Resize first: Windows ignores size changes on a window that's already non-resizable.
      win.setMinimumSize(PICKER.width, PICKER.height)
      win.setSize(PICKER.width, PICKER.height)
      win.center()
      win.setResizable(false)
      win.setMaximizable(false)
    } else {
      win.setResizable(true)
      win.setMaximizable(true)
      win.setMinimumSize(900, 600)
      if (normal) {
        win.setBounds(normal.bounds)
        if (normal.maximized) win.maximize()
      } else {
        win.setSize(1440, 920)
        win.center()
      }
    }
  })
  ipcMain.handle('window:isMaximized', () => win?.isMaximized() ?? false)
  ipcMain.on('intro:open', () => createIntroWindow())
  ipcMain.on('intro:close', () => introWin?.close())
  ipcMain.handle('update:state', () => updateState)
  ipcMain.on('update:install', () => {
    if (updateState.status === 'ready') autoUpdater.quitAndInstall(true, true)
  })
  ipcMain.on('update:openReleasePage', () => void shell.openExternal(RELEASES_URL))
  ipcMain.handle('vaults:list', async () =>
    Promise.all(
      registry.list().map(async (v) => {
        const ok = await fs.stat(v.path).then((s) => s.isDirectory(), () => false)
        return ok ? v : { ...v, missing: true }
      })
    )
  )
  ipcMain.handle('vaults:pickFolder', async () => {
    const res = await dialog.showOpenDialog(win!, { title: 'Choose where to put the new library', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'] })
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0]
  })
  ipcMain.handle('vaults:defaultParent', () => app.getPath('documents'))
  ipcMain.handle('vaults:create', async (_e, parent: string, name: string) => {
    const clean = String(name ?? '').trim()
    if (!clean) throw new Error('Give the library a name')
    if (/[\\/:*?"<>|]/.test(clean) || clean === '.' || clean === '..') throw new Error('A library name can’t contain \\ / : * ? " < > |')
    const st = await fs.stat(parent).catch(() => null)
    if (!st?.isDirectory()) throw new Error('That location doesn’t exist any more')
    const dir = path.join(parent, clean)
    const existing = await fs.readdir(dir).catch(() => null)
    if (existing && existing.length) throw new Error(`There’s already a folder called “${clean}” there. Pick another name, or use “Open folder as library”.`)
    await fs.mkdir(dir, { recursive: true })
    return openVault(dir)
  })
  ipcMain.handle('vaults:reveal', async (_e, p: string) => {
    const err = await shell.openPath(p)
    if (err) throw new Error(err)
  })
  ipcMain.handle('vaults:current', async () => {
    await startup
    return vault
  })
  ipcMain.handle('vaults:open', (_e, dir: string) => openVault(dir))
  ipcMain.handle('vaults:pickAndOpen', async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Choose a folder for your library',
      buttonLabel: 'Use this folder',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    return openVault(res.filePaths[0])
  })
  ipcMain.handle('vaults:forget', async (_e, dir: string) => {
    await registry.forget(dir)
    return registry.list()
  })
  ipcMain.handle('vaults:close', async () => {
    library?.close()
    library = null
    vault = null
    await registry.clearLast()
    win?.setTitle('Lib')
  })

  ipcMain.handle('library:snapshot', async () => {
    await startup
    return snapshot()
  })
  ipcMain.handle('library:rescan', () => requireLibrary().scan())

  ipcMain.handle('books:update', (_e, ids: string[], patch: BookEdits) => requireLibrary().update(ids, patch))
  ipcMain.handle('books:addTags', (_e, ids: string[], tags: string[]) => requireLibrary().addTags(ids, tags))
  ipcMain.handle('books:resetEdits', (_e, id: string) => requireLibrary().resetEdits(id))
  ipcMain.handle('books:setCover', (_e, id: string, input: CoverInput) => requireLibrary().setCover(id, input))
  ipcMain.handle('books:clearCover', (_e, id: string) => requireLibrary().clearCover(id))
  ipcMain.handle('books:cachePdfCover', (_e, id: string, png: Uint8Array) => requireLibrary().cachePdfCover(id, png))
  ipcMain.handle('books:pickCoverImage', async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Choose a cover image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }]
    })
    return res.canceled ? null : res.filePaths[0] || null
  })
  ipcMain.handle('books:exportToDisk', async (_e, ids: string[]) => {
    const lib = requireLibrary()
    const res = await dialog.showOpenDialog(win!, {
      title: ids.length === 1 ? 'Save a copy to…' : `Save ${ids.length} copies to…`,
      buttonLabel: 'Save here',
      defaultPath: lastExportDir ?? app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    const dest = res.filePaths[0]
    if (path.resolve(dest) === lib.root || path.resolve(dest).startsWith(lib.root + path.sep)) {
      throw new Error('Choose a folder outside the library, or the copies would be added as new books.')
    }
    lastExportDir = dest
    return lib.exportBooks(ids, dest)
  })
  ipcMain.handle('books:openLastExportFolder', async () => {
    if (lastExportDir) await shell.openPath(lastExportDir)
  })
  ipcMain.handle('books:showInFolder', (_e, id: string) => shell.showItemInFolder(requireLibrary().bookPath(id)))
  ipcMain.handle('books:openExternal', async (_e, id: string) => {
    const err = await shell.openPath(requireLibrary().bookPath(id))
    if (err) throw new Error(err)
  })
  ipcMain.handle('books:trash', async (_e, ids: string[]) => {
    const lib = requireLibrary()
    for (const id of ids) await shell.trashItem(lib.bookPath(id))
    await lib.scan()
  })

  ipcMain.handle('importer:pickFiles', async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Add books',
      buttonLabel: 'Add to library',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Books', extensions: ['epub', 'pdf'] }]
    })
    return res.canceled ? [] : res.filePaths
  })
  ipcMain.handle('importer:importPaths', (_e, paths: string[], folder?: string) => requireLibrary().importFiles(paths, folder))
}

function registerProtocol(): void {
  protocol.handle('lib', async (req) => {
    const url = new URL(req.url)
    const [, kind, raw] = url.pathname.split('/')
    const file = url.host === 'vault' && library ? library.resolveAsset(kind, decodeURIComponent(raw || '')) : null
    if (!file) return new Response('Not found', { status: 404 })
    try {
      const res = await net.fetch(pathToFileURL(file).toString())
      const headers = new Headers(res.headers)
      headers.set('Access-Control-Allow-Origin', '*')
      headers.set('Cache-Control', 'no-cache')
      return new Response(res.body, { status: res.status, headers })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

// ---------- The introduction: its own small window ----------
// First launch: the introduction opens alone; when it closes (Done, Skip, its close button, Esc or
// Alt+F4) the main window opens, as the library picker unless a library was open before. Replaying it
// ("Show the introduction") opens the same window beside the main one and leaves the main one alone.
const INTRO = { width: 560, height: 412 }
let introWin: BrowserWindow | null = null
/** Set on a first launch: the main window waits for the introduction to close. */
let firstRun = false
const onboardingFile = (): string => path.join(app.getPath('userData'), 'onboarding.json')

async function introSeen(): Promise<boolean> {
  try {
    return JSON.parse(await fs.readFile(onboardingFile(), 'utf8')).introDone === true
  } catch {
    return false
  }
}

function loadRenderer(w: BrowserWindow, hash?: string): void {
  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(process.env.ELECTRON_RENDERER_URL + (hash ? '#' + hash : ''))
  else void w.loadFile(path.join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

function createIntroWindow(): void {
  if (introWin) return introWin.focus()
  introWin = new BrowserWindow({
    width: INTRO.width,
    height: INTRO.height,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    show: false,
    title: 'Welcome to Lib',
    icon: path.join(__dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#2a2724' : '#fbf8f3',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  introWin.once('ready-to-show', () => introWin?.show())
  introWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  introWin.webContents.on('will-navigate', (e) => e.preventDefault())
  // Closing it any way ends the introduction. On the first run, open the main window before this one
  // goes, so the app never has zero windows (which would quit it).
  introWin.on('close', () => {
    void fs.writeFile(onboardingFile(), JSON.stringify({ introDone: true })).catch(() => undefined)
    if (firstRun && !win) createWindow()
    firstRun = false
  })
  introWin.on('closed', () => {
    introWin = null
  })
  loadRenderer(introWin, 'intro')
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Lib',
    icon: path.join(__dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 12, y: 8 } } : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#222224' : '#E9E9EB',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win?.show())
  // Folder watching can miss changes (notably in OneDrive folders); re-check when the app comes back into focus.
  win.on('focus', () => library?.scheduleRescan(300))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })
  loadRenderer(win)
  win.on('maximize', () => send('window:maximized', true))
  win.on('unmaximize', () => send('window:maximized', false))
  win.on('closed', () => {
    win = null
  })
  if (DEV.snapshot) {
    win.webContents.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`))
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (DEV.script) {
          await win!.webContents.executeJavaScript(DEV.script).catch((e) => console.log('[script error]', e))
          await new Promise((r) => setTimeout(r, 1500))
        }
        const img = await win!.webContents.capturePage()
        await fs.writeFile(DEV.snapshot!, img.toPNG())
        app.quit()
      }, DEV.snapshotDelay)
    })
  }
}

app.whenReady().then(async () => {
  registry = new VaultRegistry(app.getPath('userData'))
  await registry.load()
  registerProtocol()
  registerIpc()
  const last = DEV.open || registry.last()
  startup = last
    ? openVault(last).then(
        () => undefined,
        () => undefined
      )
    : Promise.resolve()
  // A dev run that opens a library or takes a screenshot skips the introduction.
  if (DEV.open || DEV.snapshot || (await introSeen())) createWindow()
  else {
    firstRun = true
    createIntroWindow()
  }
  startUpdates()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  library?.close()
  if (process.platform !== 'darwin') app.quit()
})
