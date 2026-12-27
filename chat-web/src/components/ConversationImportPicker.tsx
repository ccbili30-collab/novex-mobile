import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import type { LocaleCopy } from '../i18n/locales'
import type { ImportedConversation } from '../utils/chatImporter'
import { CheckIcon, SearchIcon } from './Icons'

const PAGE_SIZE = 80

function formatShortDate(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function ConversationImportPicker({
  conversations,
  copy,
  onCancel,
  onConfirm,
}: {
  conversations: ImportedConversation[]
  copy: LocaleCopy
  onCancel: () => void
  onConfirm: (selected: ImportedConversation[]) => void
}) {
  const [query, setQuery] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(() => {
    if (conversations.length <= 10) {
      return new Set(conversations.map((_, idx) => idx))
    }
    return new Set()
  })

  useEffect(() => {
    return registerNativeBackHandler(() => {
      onCancel()
      return true
    }, 40)
  }, [onCancel])

  const indexed = useMemo(
    () =>
      conversations.map((chat, idx) => {
        const firstUser = chat.messages.find((m) => m.role === 'user' && m.content.trim())
        const preview = (firstUser?.content ?? chat.messages[0]?.content ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 90)
        const dateLabel = formatShortDate(
          chat.updatedAtMs ?? chat.messages.at(-1)?.createdAtMs,
        )
        return {
          idx,
          chat,
          preview,
          dateLabel,
          searchHaystack: `${chat.title}\n${preview}`.toLowerCase(),
        }
      }),
    [conversations],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return indexed
    return indexed.filter((item) => item.searchHaystack.includes(q))
  }, [indexed, query])

  const visibleItems = filtered.slice(0, visibleLimit)
  const remaining = Math.max(0, filtered.length - visibleItems.length)

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  const selectVisibleAll = () => {
    setSelectedIndices((prev) => {
      const next = new Set(prev)
      for (const item of filtered) next.add(item.idx)
      return next
    })
  }

  const clearAll = () => {
    setSelectedIndices(new Set())
  }

  const selectedCount = selectedIndices.size

  if (typeof document === 'undefined') return null
  const portalTarget = document.querySelector('.nv-phone-frame') ?? document.body

  return createPortal(
    <div
      className="nv-edit-page nv-import-picker"
      role="dialog"
      aria-modal="true"
      aria-label={copy.importPickerTitle}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="nv-edit-page-bar">
        <button
          type="button"
          className="nv-edit-page-action nv-edit-page-action--cancel"
          onClick={onCancel}
        >
          {copy.actionCancel}
        </button>
        <span className="nv-edit-page-title">{copy.importPickerTitle}</span>
        <button
          type="button"
          className="nv-edit-page-action nv-edit-page-action--primary"
          disabled={selectedCount === 0}
          onClick={() => {
            const chosen = conversations.filter((_, idx) => selectedIndices.has(idx))
            if (chosen.length > 0) onConfirm(chosen)
          }}
        >
          {copy.importPickerConfirmBtn.replace('{count}', String(selectedCount))}
        </button>
      </div>

      <div className="nv-import-picker-tools">
        <div className="nv-import-picker-search">
          <SearchIcon size={14} />
          <input
            type="text"
            className="nv-import-picker-search-input"
            value={query}
            placeholder={copy.importPickerSearchPlaceholder}
            onChange={(e) => {
              setQuery(e.target.value)
              setVisibleLimit(PAGE_SIZE)
            }}
          />
        </div>
        <div className="nv-import-picker-meta-bar">
          <span className="nv-import-picker-count">
            {copy.importPickerSelectedCount
              .replace('{selected}', String(selectedCount))
              .replace('{total}', String(conversations.length))}
          </span>
          <div className="nv-import-picker-quick">
            <button
              type="button"
              className="nv-import-picker-link"
              disabled={filtered.length === 0}
              onClick={selectVisibleAll}
            >
              {copy.importPickerSelectAll}
            </button>
            <button
              type="button"
              className="nv-import-picker-link"
              disabled={selectedCount === 0}
              onClick={clearAll}
            >
              {copy.importPickerClearAll}
            </button>
          </div>
        </div>
      </div>

      <div className="nv-import-picker-list">
        {visibleItems.length === 0 ? (
          <div className="nv-import-picker-empty">{copy.importPickerEmptySearch}</div>
        ) : (
          <>
            {visibleItems.map((item) => {
              const checked = selectedIndices.has(item.idx)
              return (
                <button
                  key={item.idx}
                  type="button"
                  className={`nv-import-picker-row ${checked ? 'nv-import-picker-row--selected' : ''}`}
                  onClick={() => toggleIndex(item.idx)}
                >
                  <span
                    className={`nv-import-picker-check ${checked ? 'nv-import-picker-check--on' : ''}`}
                    aria-hidden="true"
                  >
                    {checked && <CheckIcon size={12} />}
                  </span>
                  <span className="nv-import-picker-body">
                    <span className="nv-import-picker-row-title">{item.chat.title}</span>
                    <span className="nv-import-picker-row-meta">
                      {copy.importPickerMessagesCount.replace('{count}', String(item.chat.messages.length))}
                      {item.dateLabel ? ` · ${item.dateLabel}` : ''}
                    </span>
                    {item.preview && (
                      <span className="nv-import-picker-row-preview">{item.preview}</span>
                    )}
                  </span>
                </button>
              )
            })}
            {remaining > 0 && (
              <button
                type="button"
                className="nv-import-picker-more"
                onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
              >
                {copy.importPickerLoadMore.replace('{remaining}', String(remaining))}
              </button>
            )}
          </>
        )}
      </div>
    </div>,
    portalTarget,
  )
}
