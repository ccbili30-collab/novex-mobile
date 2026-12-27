import { useRef, useState } from 'react'
import { SparkIcon } from '../components/Icons'
import type { Locale, LocaleCopy, ManualChapter } from '../i18n/locales'
import { getUserManualChapters } from '../i18n/manualData'

export function UserManualView({ copy, locale }: { copy: LocaleCopy; locale: Locale }) {
  const [query, setQuery] = useState('')
  const chapters = getUserManualChapters(locale, query)
  const [activeId, setActiveId] = useState<string>(
    chapters[0]?.id ?? 'start',
  )
  const rootRef = useRef<HTMLDivElement | null>(null)

  const jumpTo = (id: string) => {
    setActiveId(id)
    const root = rootRef.current
    if (!root) return
    const target = root.querySelector<HTMLElement>(`[data-manual-chapter="${id}"]`)
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div ref={rootRef} className="nv-manual">
      <header className="nv-manual-hero">
        <span className="nv-manual-kicker">
          <SparkIcon size={12} />
          <span>{copy.userManualKicker}</span>
        </span>
        <h2 className="nv-manual-title">{copy.userManualHeroTitle}</h2>
        <p className="nv-manual-lead">{copy.userManualHeroLead}</p>
        <input className="nv-field-input" type="search" aria-label={copy.manualSearch}
          placeholder={copy.manualSearch} value={query} onChange={e => { setQuery(e.target.value); setActiveId('') }} />
      </header>
      {!chapters.length && <p role="status" className="nv-setting-hint">{copy.manualEmpty}</p>}

      <nav className="nv-manual-toc" aria-label={copy.meRowManualTitle}>
        {chapters.map((ch: ManualChapter) => (
          <button
            key={ch.id}
            type="button"
            className={`nv-manual-toc-pill${(activeId || chapters[0]?.id) === ch.id ? ' is-on' : ''}`}
            onClick={() => jumpTo(ch.id)}
          >
            {ch.shortTitle}
          </button>
        ))}
      </nav>

      <div className="nv-manual-body">
        {chapters.map((ch: ManualChapter, idx: number) => (
          <section
            key={ch.id}
            data-manual-chapter={ch.id}
            className="nv-manual-chapter"
          >
            <div className="nv-manual-chapter-head">
              <span className="nv-manual-chapter-num">
                {String(idx + 1).padStart(2, '0')}
              </span>
              <h3>{ch.title}</h3>
            </div>
            {ch.summary && <p className="nv-manual-summary">{ch.summary}</p>}

            {ch.bullets && ch.bullets.length > 0 && (
              <ul className="nv-manual-bullets">
                {ch.bullets.map((b) => (
                  <li key={b.label}>
                    <strong>{b.label}</strong>
                    <span>{b.desc}</span>
                  </li>
                ))}
              </ul>
            )}

          </section>
        ))}
      </div>
    </div>
  )
}
