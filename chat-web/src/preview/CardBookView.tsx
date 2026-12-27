import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ContextCard } from '../bridge/protocol'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import { getMediaServicesCopy } from '../i18n/mediaServicesCopy'
import { useStageBundleImportProgress } from '../frontend-cards/stageBundleHost'
import { MESSAGES, type LocaleCopy } from '../i18n/locales'
import { Gallery, type ShelfPosition, type StartPage } from '../folio/Gallery'
import { artCopy } from '../i18n/folio'
import { CardPreviewView } from './CardPreviewView'
import type { PreviewController } from './mockHost'

export function CardBookView({
  active, onResume, setCardOpen,
  cards,
  activeMountedCardIds,
  initialKind, initialCardId,
  copy,
  controller,
  onStartChatWithCard,
  onStartWorkWithCard,
}: {
  active: boolean
  setCardOpen: (open: boolean) => void
  onResume: (id: string) => void
  cards: ContextCard[]
  activeMountedCardIds: string[]
  initialKind?: 'world' | 'character'
  initialCardId?: string
  copy: LocaleCopy
  controller: PreviewController
  onStartChatWithCard: (cardId: string) => void
  onStartWorkWithCard?: (cardId?: string, kind?: 'world' | 'character') => void
}) {
  const t = artCopy(copy)
  const [entry, startAt] = useState<StartPage>('face')
  const [artStart, setArtStart] = useState(false)
  const [first, setFirst] = useState<string>()
  const trail = useRef<{ id: string; page: string; y: number }[]>([])
  const offset = useRef(0)
  const position = useRef<ShelfPosition>({ top: 0, search: '', filter: initialKind ?? 'all' })
  const backToGallery = () => {
    const prev = trail.current.pop()
    startAt('face')
    offset.current = prev?.y ?? 0
    setFirst(prev?.page)
    setSelectedCardId(prev?.id ?? null)
  }
  const openCard = (card: ContextCard, page?: string, initial: StartPage = 'face') => {
    startAt(initial)
    trail.current = []
    offset.current = 0
    setArtStart(false)
    setFirst(page)
    setSelectedCardId(card.id)
  }
  const [activeKind, setActiveKind] = useState<'world' | 'character'>(() =>
    initialKind ?? 'character')
  const [selectedCardId, setSelectedCardId] = useState<string | null>(initialCardId ?? null)
  const docImportInputRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    if (!active || !selectedCardId) return
    return registerNativeBackHandler(() => { backToGallery(); return true }, 20)
  }, [active, selectedCardId])

  const visibleCards = useMemo(() => cards.filter(c => c.id !== '__session_memory_tree__'), [cards])
  const selectedCard = useMemo(
    () => (selectedCardId ? cards.find((c) => c.id === selectedCardId) ?? null : null),
    [cards, selectedCardId],
  )

  const fullScreen = !!selectedCard || artStart
  useLayoutEffect(() => {
    setCardOpen(fullScreen)
    return () => setCardOpen(false)
  }, [fullScreen, setCardOpen])

  const [importFeedback, setImportFeedback] = useState<{ status: 'loading' | 'success' | 'error'; fileName: string; text: string } | null>(null)
  const bundleProgress = useStageBundleImportProgress()
  const mediaCopy = getMediaServicesCopy(copy === MESSAGES.en ? 'en' : 'zh')

  const handleDocImport = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const list = Array.from(files)
    let totalImported = 0
    let lastFirstId: string | undefined
    let lastKind: ContextCard['kind'] | undefined
    let lastError: string | undefined
    for (const file of list) {
      setImportFeedback({
        status: 'loading',
        fileName: file.name,
        text: mediaCopy.importLoadingFmt.replace('{name}', file.name),
      })
      const res = await controller.importCardFile(file, activeKind)
      if (res.ok) {
        totalImported += res.count
        if (res.firstId) {
          lastFirstId = res.firstId
          lastKind = controller.getSnapshot().cards.find(c => c.id === res.firstId)?.kind
        }
      } else {
        lastError = res.error || copy.importInvalidFile
      }
    }
    if (totalImported > 0) {
      const label = list.length === 1 ? list[0]!.name : `${list.length} files`
      setImportFeedback({
        status: lastError ? 'error' : 'success',
        fileName: label,
        text: mediaCopy.importSuccessFmt.replace('{name}', label).replace('{count}', String(totalImported)) + (lastError ? ' · ' + lastError : ''),
      })
      if (lastKind) setActiveKind(lastKind)
      if (lastFirstId && !lastError) {
        const imported = controller.getSnapshot().cards.find(c => c.id === lastFirstId)
        if (imported) { position.current = { top: 0, search: '', filter: 'all' }; openCard(imported) }
      }
    } else {
      setImportFeedback({
        status: 'error',
        fileName: list[0]?.name ?? '',
        text: mediaCopy.importFailedFmt.replace('{reason}', lastError || copy.importInvalidFile),
      })
    }
  }

  if (selectedCard) {
    const isMountedHere = activeMountedCardIds.includes(selectedCard.id)
    return (
      <CardPreviewView
        key={selectedCard.id}
        entry={entry} first={first} firstY={offset.current} hasParent={trail.current.length > 0} active={active} controller={controller}
        onResume={onResume}
        onLinked={(id, from, y) => {
          startAt('face')
          trail.current.push({ id: selectedCard.id, page: from, y })
          offset.current = 0
          setFirst(undefined)
          setSelectedCardId(id)
        }}
        card={selectedCard}
        isMountedHere={isMountedHere}
        copy={copy}
        onBack={backToGallery}
        onCopy={openCard}
        onAiEdit={
          onStartWorkWithCard
            ? () => onStartWorkWithCard(selectedCard.id, selectedCard.kind)
            : undefined
        }
        onDelete={async () => {
          const ok = await controller.deleteCard(selectedCard.id)
          if (ok) backToGallery()
          return ok
        }}
        onToggleMount={() => controller.toggleSessionCard(selectedCard.id)}
        onStartChat={() => onStartChatWithCard(selectedCard.id)}
      />
    )
  }

  return (
    <div className="nv-cardbook-root">
      <input
        ref={docImportInputRef}
        type="file"
        accept=".png,.zip,.novex.zip,.json,.docx,.pdf,.txt,.md,.markdown,.csv,image/png,application/zip,application/json,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*"
        multiple
        hidden
        onChange={(e) => {
          void handleDocImport(e.target.files)
          e.target.value = ''
        }}
      />

      {importFeedback && (
        <div
          className={importFeedback.status === 'error' ? 'nv-inline-error' : 'nv-cache-inline-notice'}
          role="status"
          aria-live="polite"
        >
          {importFeedback.status === 'loading' && bundleProgress
            ? bundleProgress.phase === 'extracting'
              ? mediaCopy.importExtractingFmt.replace('{name}', importFeedback.fileName)
              : `${mediaCopy.importLoadingFmt.replace('{name}', importFeedback.fileName)} (${bundleProgress.pct}%)`
            : importFeedback.text}
        </div>
      )}

      <Gallery cards={visibleCards} kind={activeKind} choose={setActiveKind} t={t} copy={copy} position={position} active={active}
        art={controller.art} open={openCard} creating={artStart} start={setArtStart} assistant={onStartWorkWithCard && (id => onStartWorkWithCard(id, activeKind))}
        importing={importFeedback?.status === 'loading'} upload={() => docImportInputRef.current?.click()} />
    </div>
  )
}
