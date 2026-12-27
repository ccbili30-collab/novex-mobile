import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatAttachment, ChatMessage, CompatRenderRule } from '../bridge/protocol'
import { postToHost } from '../bridge/runtime'
import type { ScrollFollowMode } from '../hooks/scrollPhysics'
import { useSmartScroll } from '../hooks/useSmartScroll'
import { getCopy } from '../i18n/locales'
import { useChatStore, type ChatStore } from '../state/chatStore'
import {
  buildSiblingInfoMap,
  computeInContextIds,
  resolveActivePath,
  type SiblingNavIds,
} from '../state/messageTree'
import { NvButton } from '../ui/Primitives'
import { formatFileSize, isSafeImageUrl } from '../utils/attachments'
import {
  ArrowDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  FileIcon,
  SearchIcon,
  SparkIcon,
} from './Icons'
import { isStreamingPhase, MessageItem } from './MessageItem'

const INITIAL_WINDOW_SIZE = 24
const WINDOW_EXPAND_STEP = 24
const EMPTY_SIBLINGS: SiblingNavIds = { siblingIds: [], index: 0, total: 1 }

interface RoleDisplay {
  userName: string
  userAvatarUrl?: string
  assistantName: string
  assistantAvatarUrl?: string
  showRoleHeader?: boolean
}

export const ChatStreamView = memo(function ChatStreamView({
  store,
  roleDisplay,
  searchOpen = false,
  scrollToTopSignal = 0,
  compatRenderRules,
  onSendAction,
  onSearchOpenChange,
  onScrollModeChange,
}: {
  store: ChatStore
  roleDisplay?: RoleDisplay
  searchOpen?: boolean
  scrollToTopSignal?: number
  compatRenderRules?: CompatRenderRule[]
  onSendAction?: (text: string) => void
  onSearchOpenChange?: (open: boolean) => void
  onScrollModeChange?: (mode: ScrollFollowMode) => void
}) {
  const state = useChatStore(store)
  const copy = getCopy(state.locale)
  const [toastText, setToastText] = useState<string | null>(null)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [tappedMsgId, setTappedMsgId] = useState<string | null>(null)
  const [lightboxImage, setLightboxImage] = useState<ChatAttachment | null>(null)
  const [previewDoc, setPreviewDoc] = useState<ChatAttachment | null>(null)
  const [activeMatchIdx, setActiveMatchIdx] = useState(0)
  const [visibleCount, setVisibleCount] = useState(INITIAL_WINDOW_SIZE)

  const messageRefs = useRef(new Map<string, HTMLDivElement>())
  const sentinelRef = useRef<HTMLButtonElement | null>(null)
  const pendingPrependRef = useRef<{ prevHeight: number } | null>(null)
  const prevSessionRef = useRef(state.sessionId)

  if (prevSessionRef.current !== state.sessionId) {
    prevSessionRef.current = state.sessionId
    if (visibleCount !== INITIAL_WINDOW_SIZE) {
      setVisibleCount(INITIAL_WINDOW_SIZE)
    }
  }

  const activePath = useMemo(
    () =>
      resolveActivePath(
        state.messages,
        state.activeLeafId,
        state.preferredChildByParent,
      ),
    [state.messages, state.activeLeafId, state.preferredChildByParent],
  )

  const inContextIds = useMemo(
    () => computeInContextIds(activePath, state.config.maxContextMessages),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- treeVersion tracks topology & divider edits without recomputing on text_delta
    [state.treeVersion, state.config.maxContextMessages],
  )

  const siblingMap = useMemo(
    () => buildSiblingInfoMap(state.messages),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- treeVersion tracks node insertion/deletion/reparenting only
    [state.treeVersion],
  )

  const hiddenAboveCount = Math.max(0, activePath.length - visibleCount)
  const visibleMessages = useMemo(
    () => (hiddenAboveCount > 0 ? activePath.slice(hiddenAboveCount) : activePath),
    [activePath, hiddenAboveCount],
  )

  const matchIds = useMemo(() => {
    const q = state.searchQuery.trim().toLowerCase()
    if (!q) return []
    return activePath
      .filter(
        (m) =>
          !m.isContextDivider &&
          (m.content.toLowerCase().includes(q) ||
            (m.thinking?.toLowerCase().includes(q) ?? false) ||
            (m.quotedText?.toLowerCase().includes(q) ?? false) ||
            (m.attachments?.some((a) => a.name.toLowerCase().includes(q)) ?? false)),
      )
      .map((m) => m.id)
  }, [activePath, state.searchQuery])

  const matchIdSet = useMemo(() => new Set(matchIds), [matchIds])
  const clampedMatchIdx =
    matchIds.length > 0 ? Math.min(activeMatchIdx, matchIds.length - 1) : 0
  const activeMatchId = matchIds[clampedMatchIdx] ?? null

  useEffect(() => {
    setActiveMatchIdx(0)
  }, [state.searchQuery])

  useEffect(() => {
    if (!activeMatchId) return
    const matchIndex = activePath.findIndex((m) => m.id === activeMatchId)
    if (matchIndex >= 0 && matchIndex < hiddenAboveCount) {
      setVisibleCount(activePath.length - matchIndex + 6)
      return
    }
    const el = messageRefs.current.get(activeMatchId)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [activeMatchId, activePath, hiddenAboveCount])

  useEffect(() => {
    if (!lightboxImage && !previewDoc) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightboxImage(null)
        setPreviewDoc(null)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [lightboxImage, previewDoc])

  const lastUserMsg = useMemo(() => {
    for (let i = activePath.length - 1; i >= 0; i--) {
      const m = activePath[i]
      if (!m.isContextDivider && m.role === 'user') return m
    }
    return null
  }, [activePath])

  const streamingActive = useMemo(
    () =>
      activePath.some(
        (m) => !m.isContextDivider && m.role === 'assistant' && isStreamingPhase(m.phase),
      ),
    [activePath],
  )

  const handleRetryMemoryDistill = useCallback(
    (messageId: string) => postToHost({ type: 'retry_memory_distill', messageId }),
    [],
  )

  const handleAnswerQuestion = useCallback(
    (messageId: string, answer: string) =>
      postToHost({ type: 'answer_question', messageId, answer }),
    [],
  )

  const getMessageElement = useCallback(
    (id: string) => messageRefs.current.get(id) ?? null,
    [],
  )

  const {
    containerRef,
    contentRef,
    runwayPx,
    scrollMode,
    showScrollToBottom,
    scrollToBottom,
    scrollToTop,
    handleScroll,
    handleWheel,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handlePointerDown,
    handlePointerUp,
  } = useSmartScroll({
    sessionId: state.sessionId,
    activeLeafId: state.activeLeafId,
    lastUserMessageId: lastUserMsg?.id ?? null,
    activeTurnUserId: lastUserMsg?.id ?? null,
    isStreaming: streamingActive,
    getMessageElement,
  })

  const [pastThreeMessages, setPastThreeMessages] = useState(false)
  const prevTopSignalRef = useRef(scrollToTopSignal)

  const checkPastThreeMessages = useCallback(() => {
    const el = containerRef.current
    if (!el) {
      setPastThreeMessages(false)
      return
    }
    const turns = activePath.filter((m) => !m.isContextDivider)
    if (turns.length < 4) {
      setPastThreeMessages(false)
      return
    }
    const thirdFromEnd = turns[turns.length - 3]
    const anchorEl = thirdFromEnd ? messageRefs.current.get(thirdFromEnd.id) : null
    if (!anchorEl) {
      const dist = Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop)
      setPastThreeMessages(dist > 220)
      return
    }
    const containerBottom = el.getBoundingClientRect().bottom
    const anchorTop = anchorEl.getBoundingClientRect().top
    setPastThreeMessages(anchorTop >= containerBottom - 8)
  }, [activePath, containerRef])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let rafId: number | null = null
    const scheduleCheck = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        checkPastThreeMessages()
      })
    }
    scheduleCheck()
    el.addEventListener('scroll', scheduleCheck, { passive: true })
    return () => {
      el.removeEventListener('scroll', scheduleCheck)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [containerRef, checkPastThreeMessages])

  useEffect(() => {
    if (scrollToTopSignal === prevTopSignalRef.current) return
    prevTopSignalRef.current = scrollToTopSignal
    if (hiddenAboveCount > 0) {
      setVisibleCount(activePath.length)
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          scrollToTop('smooth')
        })
      })
      return
    }
    scrollToTop('smooth')
  }, [scrollToTopSignal, hiddenAboveCount, activePath.length, scrollToTop])

  const shouldRenderBottomBtn =
    pastThreeMessages || (streamingActive && showScrollToBottom)

  const expandOlderMessages = useCallback(() => {
    if (hiddenAboveCount <= 0) return
    const el = containerRef.current
    if (el && pendingPrependRef.current === null) {
      pendingPrependRef.current = { prevHeight: el.scrollHeight }
    }
    setVisibleCount((prev) => prev + WINDOW_EXPAND_STEP)
  }, [hiddenAboveCount, containerRef])

  useLayoutEffect(() => {
    const pending = pendingPrependRef.current
    const el = containerRef.current
    if (!pending || !el) return
    pendingPrependRef.current = null
    const delta = el.scrollHeight - pending.prevHeight
    if (delta > 0) {
      el.scrollTop += delta
    }
  }, [visibleMessages.length, containerRef])

  useEffect(() => {
    const sentinel = sentinelRef.current
    const root = containerRef.current
    if (!sentinel || !root || hiddenAboveCount <= 0) return
    if (typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry?.isIntersecting && root.scrollTop <= 240) {
          expandOlderMessages()
        }
      },
      { root, rootMargin: '120px 0px 0px 0px', threshold: 0.01 },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [containerRef, hiddenAboveCount, expandOlderMessages])

  useEffect(() => {
    onScrollModeChange?.(scrollMode)
  }, [scrollMode, onScrollModeChange])

  const registerRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) {
      messageRefs.current.set(id, el)
    } else {
      messageRefs.current.delete(id)
    }
  }, [])

  const handleTapActivate = useCallback((messageId: string) => {
    const selected = typeof window !== 'undefined' ? window.getSelection()?.toString() : ''
    if (selected) return
    setTappedMsgId((prev) => (prev === messageId ? null : messageId))
  }, [])

  const handlePreviewImage = useCallback(
    (messageId: string, attachment: ChatAttachment) => {
      postToHost({
        type: 'open_attachment',
        messageId,
        attachmentId: attachment.id,
      })
      if (attachment.kind === 'image' && isSafeImageUrl(attachment.previewUrl)) {
        setLightboxImage(attachment)
      } else {
        setPreviewDoc(attachment)
      }
    },
    [],
  )

  const handleCopyMessage = useCallback(
    (message: ChatMessage) => {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(message.content).catch(() => {})
      }
      postToHost({
        type: 'copy_text',
        messageId: message.id,
        text: message.content,
      })
      setCopiedMsgId(message.id)
      setToastText(copy.actionCopied)
      window.setTimeout(() => {
        setCopiedMsgId((prev) => (prev === message.id ? null : prev))
        setToastText(null)
      }, 1400)
    },
    [copy.actionCopied],
  )

  const handleEditSave = useCallback((messageId: string, text: string) => {
    postToHost({ type: 'edit_save', messageId, text })
  }, [])

  const handleEditResend = useCallback((messageId: string, text: string) => {
    postToHost({ type: 'edit_and_resend', messageId, text })
  }, [])

  const handleRegenerate = useCallback((messageId: string) => {
    postToHost({ type: 'regenerate', messageId })
  }, [])

  const handleContinue = useCallback((messageId: string) => {
    postToHost({ type: 'continue_generation', messageId })
  }, [])

  const handleSwitchBranch = useCallback(
    (messageId: string, targetSiblingId: string) => {
      postToHost({ type: 'switch_branch', messageId, targetSiblingId })
    },
    [],
  )

  const handleFork = useCallback((messageId: string) => {
    postToHost({ type: 'fork_session', messageId })
  }, [])

  const handleQuote = useCallback((message: ChatMessage) => {
    postToHost({ type: 'quote_message', messageId: message.id, text: message.content })
  }, [])

  const handleRemoveDivider = useCallback((messageId: string) => {
    postToHost({ type: 'remove_context_divider', messageId })
  }, [])

  const handleDelete = useCallback(
    (messageId: string, mode: 'single' | 'subtree') => {
      postToHost({ type: 'delete_message', messageId, mode })
    },
    [],
  )

  const handleApproveTool = useCallback(
    (messageId: string, stepId: string, approved: boolean) => {
      postToHost({ type: 'approve_tool', messageId, stepId, approved })
    },
    [],
  )

  const isSearchVisible = searchOpen || state.searchQuery.length > 0

  return (
    <div className="nv-stream-shell">
      {(isSafeImageUrl(state.storySettings.sessionBgUrl) ||
        isSafeImageUrl(state.display.chatBgUrl)) && (
        <div className="nv-stream-bg" aria-hidden="true">
          <div className="nv-stream-bg-image" />
          <div className="nv-stream-bg-scrim" />
        </div>
      )}
      {isSearchVisible && (
        <div className="nv-search-bar">
          <div className="nv-search-input-wrap">
            <SearchIcon size={14} />
            <input
              type="text"
              className="nv-search-input"
              value={state.searchQuery}
              placeholder={copy.searchPlaceholder}
              autoFocus
              onChange={(e) =>
                store.applyEvent({ type: 'search_updated', query: e.target.value })
              }
            />
            {state.searchQuery.trim().length > 0 && (
              <span className="nv-search-count">
                {matchIds.length > 0
                  ? `${clampedMatchIdx + 1}/${matchIds.length}`
                  : copy.searchEmpty}
              </span>
            )}
          </div>
          <button
            type="button"
            className="nv-icon-btn"
            title={copy.searchPrev}
            aria-label={copy.searchPrev}
            disabled={matchIds.length === 0}
            onClick={() =>
              setActiveMatchIdx((i) => (i - 1 + matchIds.length) % matchIds.length)
            }
          >
            <ChevronLeftIcon />
          </button>
          <button
            type="button"
            className="nv-icon-btn"
            title={copy.searchNext}
            aria-label={copy.searchNext}
            disabled={matchIds.length === 0}
            onClick={() => setActiveMatchIdx((i) => (i + 1) % matchIds.length)}
          >
            <ChevronRightIcon />
          </button>
          <button
            type="button"
            className="nv-icon-btn"
            title={copy.searchClose}
            aria-label={copy.searchClose}
            onClick={() => {
              store.applyEvent({ type: 'search_updated', query: '' })
              onSearchOpenChange?.(false)
            }}
          >
            <CloseIcon />
          </button>
        </div>
      )}

      <div
        ref={containerRef}
        className="nv-stream-scroll"
        tabIndex={0}
        onScroll={handleScroll}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
      >
        <div ref={contentRef} className="nv-stream-inner">
          {hiddenAboveCount > 0 && (
            <button
              ref={sentinelRef}
              type="button"
              className="nv-history-more-btn"
              onClick={expandOlderMessages}
            >
              <span>
                {copy.historyHiddenNotice.replace('{count}', String(hiddenAboveCount))}
              </span>
              <strong>{copy.historyLoadMore}</strong>
            </button>
          )}

          {visibleMessages.length === 0 ? (
            <div className="nv-empty">
              <span className="nv-empty-mark">
                <SparkIcon size={18} />
              </span>
              <h2 className="nv-empty-title">{copy.welcomeTitle}</h2>
              <p className="nv-empty-sub">{copy.welcomeSubtitle}</p>
              <div className="nv-prompt-pill">
                <span>{copy.systemPromptLabel}: </span>
                <strong>{state.systemPrompt.trim() || copy.systemPromptEmpty}</strong>
              </div>
            </div>
          ) : (
            visibleMessages.map((message, idx) => (
              <MessageItem
                key={message.id}
                message={message}
                inContext={inContextIds.has(message.id)}
                isLatest={idx === visibleMessages.length - 1}
                isTapActive={tappedMsgId === message.id}
                chatLayout={state.storySettings.chatLayout ?? state.display.chatLayout}
                sessionMode={state.storySettings.sessionMode ?? 'chat'}
                userDisplayName={roleDisplay?.userName}
                assistantDisplayName={roleDisplay?.assistantName}
                showRoleHeader={roleDisplay?.showRoleHeader}
                userAvatarUrl={roleDisplay?.userAvatarUrl ?? state.display.userAvatarUrl}
                assistantAvatarUrl={roleDisplay?.assistantAvatarUrl ?? state.display.assistantAvatarUrl}
                siblingInfo={siblingMap.get(message.id) ?? EMPTY_SIBLINGS}
                showUsageMeta={state.config.showUsageMeta}
                isCopied={copiedMsgId === message.id}
                isSearchMatch={matchIdSet.has(message.id)}
                isActiveSearchMatch={activeMatchId === message.id}
                copy={copy}
                registerRef={registerRef}
                onTapActivate={handleTapActivate}
                onPreviewImage={handlePreviewImage}
                onCopy={handleCopyMessage}
                onEditSave={handleEditSave}
                onEditResend={handleEditResend}
                onRegenerate={handleRegenerate}
                onContinue={handleContinue}
                onRetryMemoryDistill={handleRetryMemoryDistill}
                onAnswerQuestion={handleAnswerQuestion}
                compatRenderRules={compatRenderRules}
                onSendAction={onSendAction}
                onSwitchBranch={handleSwitchBranch}
                onFork={handleFork}
                onQuote={handleQuote}
                onRemoveDivider={handleRemoveDivider}
                onDelete={handleDelete}
                onApproveTool={handleApproveTool}
              />
            ))
          )}
          <div
            className="nv-scroll-runway"
            style={{ height: runwayPx }}
            aria-hidden="true"
          />
        </div>
      </div>

      {shouldRenderBottomBtn && (
        <button
          type="button"
          className="nv-scroll-bottom-btn"
          title={streamingActive ? copy.actionStreamingToBottom : copy.actionScrollToBottom}
          aria-label={streamingActive ? copy.actionStreamingToBottom : copy.actionScrollToBottom}
          onClick={() => scrollToBottom('smooth')}
        >
          {streamingActive && <span className="nv-pulse-dot" />}
          <span className="nv-scroll-bottom-short">{copy.actionScrollToBottomShort}</span>
          <ArrowDownIcon size={13} />
        </button>
      )}

      {state.canUndoDelete && (
        <div className="nv-undo-bar">
          <span>{copy.undoDeletedNotice}</span>
          <button
            type="button"
            className="nv-undo-btn"
            onClick={() => postToHost({ type: 'undo_delete' })}
          >
            {copy.actionUndoDelete}
          </button>
        </div>
      )}

      {toastText && <div className="nv-toast">{toastText}</div>}

      {lightboxImage && isSafeImageUrl(lightboxImage.previewUrl) && (
        <div
          className="nv-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.name || copy.attachmentImageAlt}
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            className="nv-lightbox-close"
            title={copy.lightboxClose}
            aria-label={copy.lightboxClose}
            onClick={() => setLightboxImage(null)}
          >
            <CloseIcon size={18} />
          </button>
          <img
            className="nv-lightbox-img"
            src={lightboxImage.previewUrl}
            alt={lightboxImage.name || copy.attachmentImageAlt}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {previewDoc && (
        <div
          className="nv-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={previewDoc.name || copy.docModalTitle}
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="nv-doc-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nv-doc-modal-head">
              <div className="nv-doc-modal-title-group">
                <span className="nv-file-chip-icon">
                  <FileIcon size={16} />
                </span>
                <div className="nv-doc-modal-meta">
                  <div className="nv-doc-modal-name">{previewDoc.name}</div>
                  <div className="nv-doc-modal-sub">
                    <span className="nv-file-chip-badge">
                      {(previewDoc.docFormat ?? 'file').toUpperCase()}
                    </span>
                    <span>{formatFileSize(previewDoc.sizeBytes)}</span>
                    {previewDoc.pageCount && (
                      <>
                        <span>·</span>
                        <span>
                          {copy.attachmentParsedPages.replace(
                            '{count}',
                            String(previewDoc.pageCount),
                          )}
                        </span>
                      </>
                    )}
                    {(previewDoc.extractedCharCount ??
                      previewDoc.extractedText?.length ??
                      0) > 0 && (
                      <>
                        <span>·</span>
                        <span className="nv-file-chip-parsed">
                          {copy.attachmentParsedChars.replace(
                            '{count}',
                            (
                              previewDoc.extractedCharCount ??
                              previewDoc.extractedText?.length ??
                              0
                            ).toLocaleString(),
                          )}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="nv-doc-modal-actions">
                {(previewDoc.extractedText || previewDoc.textPreview) && (
                  <NvButton
                    variant="secondary"
                    onClick={() => {
                      const full =
                        previewDoc.extractedText ?? previewDoc.textPreview ?? ''
                      if (
                        typeof navigator !== 'undefined' &&
                        navigator.clipboard?.writeText
                      ) {
                        void navigator.clipboard.writeText(full).catch(() => {})
                      }
                      setToastText(copy.actionCopied)
                      window.setTimeout(() => setToastText(null), 1400)
                    }}
                  >
                    <CopyIcon size={12} />
                    <span>{copy.docModalCopyText}</span>
                  </NvButton>
                )}
                <button
                  type="button"
                  className="nv-icon-btn"
                  title={copy.lightboxClose}
                  aria-label={copy.lightboxClose}
                  onClick={() => setPreviewDoc(null)}
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            </div>

            <pre className="nv-doc-modal-body">
              {previewDoc.extractedText ??
                previewDoc.textPreview ??
                copy.attachmentBinaryNotice}
            </pre>
          </div>
        </div>
      )}
    </div>
  )
})
