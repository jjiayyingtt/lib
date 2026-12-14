export type BookFormat = 'epub' | 'pdf'

/** Metadata read from the book file itself. Never written back to the file. */
export interface FileMeta {
  title?: string
  authors: string[]
  series?: string
  seriesIndex?: number
  tags: string[]
  description?: string
  publisher?: string
  language?: string
  date?: string
  isbn?: string
  pages?: number
  /** Extension of the cover extracted into the cache, if the file had one. */
  embeddedCover?: string
}

/** The user's edits, stored in <vault>/.lib/library.json. Undefined = use the file's value. */
export interface BookEdits {
  title?: string
  authors?: string[]
  series?: string
  seriesIndex?: number | null
  tags?: string[]
  description?: string
  /** File name of a custom cover in <vault>/.lib/covers/ */
  customCover?: string
}

export interface BookRecord {
  addedAt: number
  edits: BookEdits
}

export type CoverSource = 'custom' | 'embedded' | 'pdf-page' | 'none'

export type Issue = 'No cover' | 'No author' | 'Title from file name' | 'No series number' | 'Duplicate file'

/** What the renderer sees: file metadata merged with edits. */
export interface Book {
  id: string
  path: string
  folder: string
  fileName: string
  format: BookFormat
  size: number
  addedAt: number
  title: string
  authors: string[]
  series?: string
  seriesIndex?: number
  tags: string[]
  description?: string
  publisher?: string
  language?: string
  date?: string
  isbn?: string
  pages?: number
  coverUrl: string | null
  coverSource: CoverSource
  issues: Issue[]
  edited: boolean
}

export interface VaultInfo {
  path: string
  name: string
  lastOpened: number
  /** Set by vaults.list() when the folder can't be found any more. */
  missing?: boolean
}

export interface ScanProgress {
  done: number
  total: number
  scanning: boolean
}

export interface LibrarySnapshot {
  vault: VaultInfo
  books: Book[]
  folders: string[]
}

export interface ImportResult {
  imported: string[]
  skipped: { path: string; reason: string; existingId?: string }[]
}

export interface ExportResult {
  written: string[]
  failed: { title: string; reason: string }[]
  notes: string[]
  folder: string | null
}

export type CoverInput = { filePath: string } | { png: Uint8Array }

/**
 * Self-update state. The installed app downloads updates itself (`downloading`, then `ready`);
 * the portable exe can't replace itself, so it only reports `available`.
 */
export type UpdateState =
  | { status: 'idle' }
  | { status: 'downloading'; version: string }
  | { status: 'ready'; version: string }
  | { status: 'available'; version: string }

export interface LibApi {
  platform: 'win' | 'mac' | 'linux'
  window: {
    setTheme(dark: boolean): void
    minimize(): void
    toggleMaximize(): void
    close(): void
    isMaximized(): Promise<boolean>
    /** Shrink the window to the compact library picker (true) or restore the normal window (false). */
    setPickerMode(on: boolean): void
    onMaximized(cb: (maximized: boolean) => void): () => void
  }
  vaults: {
    list(): Promise<VaultInfo[]>
    current(): Promise<VaultInfo | null>
    open(path: string): Promise<LibrarySnapshot>
    pickAndOpen(): Promise<LibrarySnapshot | null>
    forget(path: string): Promise<VaultInfo[]>
    /** Ask for a folder (no side effects); null if cancelled. */
    pickFolder(): Promise<string | null>
    /** Make a new empty folder `name` inside `parent` and open it as a library. */
    create(parent: string, name: string): Promise<LibrarySnapshot>
    reveal(path: string): Promise<void>
    defaultParent(): Promise<string>
    close(): Promise<void>
  }
  library: {
    snapshot(): Promise<LibrarySnapshot | null>
    rescan(): Promise<void>
    onChanged(cb: (snap: LibrarySnapshot) => void): () => void
    onProgress(cb: (p: ScanProgress) => void): () => void
  }
  books: {
    update(ids: string[], patch: BookEdits): Promise<void>
    addTags(ids: string[], tags: string[]): Promise<void>
    resetEdits(id: string): Promise<void>
    setCover(id: string, input: CoverInput): Promise<void>
    clearCover(id: string): Promise<void>
    cachePdfCover(id: string, png: Uint8Array): Promise<void>
    pickCoverImage(): Promise<string | null>
    exportToDisk(ids: string[]): Promise<ExportResult | null>
    openLastExportFolder(): Promise<void>
    showInFolder(id: string): Promise<void>
    openExternal(id: string): Promise<void>
    trash(ids: string[]): Promise<void>
  }
  importer: {
    pickFiles(): Promise<string[]>
    importPaths(paths: string[], folder?: string): Promise<ImportResult>
    pathForFile(file: File): string
  }
  intro: {
    /** Open the introduction in its own window (or bring it forward). */
    open(): void
    /** Close the introduction window (from inside it). */
    close(): void
  }
  updates: {
    state(): Promise<UpdateState>
    onState(cb: (state: UpdateState) => void): () => void
    /** Quit, install the downloaded update and reopen Lib. */
    install(): void
    /** Open the latest release page (for the portable exe). */
    openReleasePage(): void
  }
}
