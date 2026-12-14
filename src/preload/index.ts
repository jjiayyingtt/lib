import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { LibApi, LibrarySnapshot, ScanProgress, UpdateState } from '@shared/types'

function on<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: unknown, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: LibApi = {
  platform: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux',
  window: {
    setTheme: (dark) => ipcRenderer.send('window:setTheme', dark),
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggleMaximize'),
    close: () => ipcRenderer.send('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    setPickerMode: (on) => ipcRenderer.send('window:pickerMode', on),
    onMaximized: (cb) => on<boolean>('window:maximized', cb)
  },
  vaults: {
    list: () => ipcRenderer.invoke('vaults:list'),
    current: () => ipcRenderer.invoke('vaults:current'),
    open: (p) => ipcRenderer.invoke('vaults:open', p),
    pickAndOpen: () => ipcRenderer.invoke('vaults:pickAndOpen'),
    forget: (p) => ipcRenderer.invoke('vaults:forget', p),
    pickFolder: () => ipcRenderer.invoke('vaults:pickFolder'),
    create: (parent, name) => ipcRenderer.invoke('vaults:create', parent, name),
    reveal: (p) => ipcRenderer.invoke('vaults:reveal', p),
    defaultParent: () => ipcRenderer.invoke('vaults:defaultParent'),
    close: () => ipcRenderer.invoke('vaults:close')
  },
  library: {
    snapshot: () => ipcRenderer.invoke('library:snapshot'),
    rescan: () => ipcRenderer.invoke('library:rescan'),
    onChanged: (cb) => on<LibrarySnapshot>('library:changed', cb),
    onProgress: (cb) => on<ScanProgress>('library:progress', cb)
  },
  books: {
    update: (ids, patch) => ipcRenderer.invoke('books:update', ids, patch),
    addTags: (ids, tags) => ipcRenderer.invoke('books:addTags', ids, tags),
    resetEdits: (id) => ipcRenderer.invoke('books:resetEdits', id),
    setCover: (id, input) => ipcRenderer.invoke('books:setCover', id, input),
    clearCover: (id) => ipcRenderer.invoke('books:clearCover', id),
    cachePdfCover: (id, png) => ipcRenderer.invoke('books:cachePdfCover', id, png),
    pickCoverImage: () => ipcRenderer.invoke('books:pickCoverImage'),
    exportToDisk: (ids) => ipcRenderer.invoke('books:exportToDisk', ids),
    openLastExportFolder: () => ipcRenderer.invoke('books:openLastExportFolder'),
    showInFolder: (id) => ipcRenderer.invoke('books:showInFolder', id),
    openExternal: (id) => ipcRenderer.invoke('books:openExternal', id),
    trash: (ids) => ipcRenderer.invoke('books:trash', ids)
  },
  importer: {
    pickFiles: () => ipcRenderer.invoke('importer:pickFiles'),
    importPaths: (paths, folder) => ipcRenderer.invoke('importer:importPaths', paths, folder),
    pathForFile: (file) => webUtils.getPathForFile(file)
  },
  intro: {
    open: () => ipcRenderer.send('intro:open'),
    close: () => ipcRenderer.send('intro:close')
  },
  updates: {
    state: () => ipcRenderer.invoke('update:state'),
    onState: (cb) => on<UpdateState>('update:state', cb),
    install: () => ipcRenderer.send('update:install'),
    openReleasePage: () => ipcRenderer.send('update:openReleasePage')
  }
}

contextBridge.exposeInMainWorld('lib', api)
