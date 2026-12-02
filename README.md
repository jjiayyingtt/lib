# eLibrary

A desktop ebook library manager (EPUB and PDF). Works like an Obsidian vault: a library is just a folder.

- **Your files stay yours.** Books are ordinary files in the folder; organise them however you like in Explorer/Finder and the app picks up changes live.
- **Book files are never modified.** Edits (title, authors, series, tags, description, custom covers) are stored in a hidden `.elibrary/` folder inside the library, the way Calibre keeps them in its own database.
- **Save to disk** writes copies with your edits embedded (EPUB: everything incl. cover; PDF: title, authors, tags, description).
- Several libraries can be opened and switched from the name in the top bar.

## What's inside `.elibrary/`

| Path | What | Safe to delete? |
| --- | --- | --- |
| `library.json` | Your edits and when each book was added | No — this is your data |
| `covers/` | Custom covers you chose or generated | No |
| `cache/` | Scan index and extracted covers | Yes, it's rebuilt on the next scan |

Edits are matched to books by content, so renaming or moving a file keeps its edits.

## Develop

```sh
npm install
npm run dev        # run with hot reload
npm test           # format and library tests
npm run typecheck
npm run build      # production build into out/
```

Dev-only environment variables: `ELIB_OPEN` (open this folder as the library), `ELIB_USER_DATA` (use a separate settings folder), `ELIB_SNAPSHOT` (save a screenshot to this path after `ELIB_SNAPSHOT_DELAY` ms, then quit).

## Layout

- `src/main` — Electron main process: vault registry, folder scanning and watching, EPUB/PDF reading and writing
- `src/preload` — the small, typed API exposed to the UI
- `src/renderer` — React UI (semantic zoom library, details panel, Inbox, command palette)
- `src/shared` — types shared by both sides
