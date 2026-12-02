import { memo, useState } from 'react'
import type { Book } from '@shared/types'
import { coverStyleFor, initialOf, learnColour } from './lib'

interface Props {
  book: Book
  showFlag?: boolean
  onColour?: (id: string, hex: string) => void
}

/** The book's real cover when it has one, otherwise a generated typographic cover. */
export const Cover = memo(function Cover({ book, showFlag, onColour }: Props) {
  const [failed, setFailed] = useState<string | null>(null)
  const useImage = book.coverUrl && failed !== book.coverUrl
  const { palette, template } = coverStyleFor(book)
  const [bg, fg, accent] = palette
  const author = book.authors[0] ?? ''

  return (
    <div className="cv" style={useImage ? { background: '#d8d0c2' } : { background: bg, color: fg }}>
      {useImage ? (
        <img
          src={book.coverUrl!}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          crossOrigin="anonymous"
          onLoad={(e) => {
            const hex = learnColour(book.coverUrl!, e.currentTarget)
            if (hex && onColour) onColour(book.id, hex)
          }}
          onError={() => setFailed(book.coverUrl)}
        />
      ) : (
        <div className="gen" aria-hidden="true">
          {template === 0 && (
            <>
              <div className="shape" style={{ background: accent }} />
              <div className="t0">
                <div className="ti">{book.title}</div>
                <div className="au">{author}</div>
              </div>
            </>
          )}
          {template === 1 && (
            <div className="t1">
              <div className="au">{author}</div>
              <div className="rule" />
              <div className="ti">{book.title}</div>
            </div>
          )}
          {template === 2 && (
            <div className="t2" style={{ background: fg, color: bg }}>
              <div className="ti">{book.title}</div>
              <div className="au">{author}</div>
            </div>
          )}
          {template === 3 && (
            <>
              <div className="t3big">{initialOf(book.title)}</div>
              <div className="t3">
                <div className="ti">{book.title}</div>
                <div className="au">{author}</div>
              </div>
            </>
          )}
        </div>
      )}
      {showFlag && <div className="flag" title={book.issues.join(', ')} />}
    </div>
  )
})
