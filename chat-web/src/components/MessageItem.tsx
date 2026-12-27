import { memo, useEffect, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { registerNativeBackHandler } from '../bridge/nativeHost'
import type {
  ChatAttachment,
  ChatLayoutStyle,
  ChatMessage,
  CompatRenderRule,
} from '../bridge/protocol'
import {
  hasFrontendCardSegments,
  splitMessageForFrontendCards,
} from '../frontend-cards/compatPipeline'
import { extractStagePatch } from '../frontend-cards/stageProtocol'
import { SandboxFrame } from '../frontend-cards/SandboxFrame'
import type { LocaleCopy } from '../i18n/locales'
import { getMediaServicesCopy } from '../i18n/mediaServicesCopy'
import {
  isTtsRouteConfigured,
  speakHostTts,
  stopHostTts,
  useSpeakingMessageId,
} from '../runtime/mediaServices'
import {
  estimateTokens,
  estimateWordCountCached,
  type SiblingNavIds,
} from '../state/messageTree'
import { formatFileSize, isSafeImageUrl } from '../utils/attachments'
import { ActionMenu, type ActionMenuItem } from './ActionMenu'
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ContinueIcon,
  CopyIcon,
  EditIcon,
  FileIcon,
  ForkIcon,
  MoreIcon,
  QuoteIcon,
  RetryIcon,
  StopIcon,
  VolumeIcon,
  SparkIcon,
  TrashIcon,
  UserIcon,
} from './Icons'
import { MarkdownView } from './MarkdownView'
import { AssistantProcessBlock } from './ProcessBlocks'
import { WorkTimeline } from './WorkTimeline'
import { TurnStatusBar } from './TurnStatusBar'

export function isStreamingPhase(phase: ChatMessage['phase']): boolean {
  return (
    phase === 'connecting' ||
    phase === 'thinking' ||
    phase === 'streaming' ||
    phase === 'tool_running' ||
    phase === 'awaiting_approval' ||
    phase === 'retrying'
  )
}

function AvatarBadge({
  role,
  avatarUrl,
  alt,
}: {
  role: 'user' | 'assistant'
  avatarUrl?: string
  alt: string
}) {
  const safeSrc = isSafeImageUrl(avatarUrl) ? avatarUrl : undefined
  return (
    <div
      className={`nv-avatar ${role === 'user' ? 'nv-avatar--user' : 'nv-avatar--assistant'}`}
      aria-hidden={safeSrc ? undefined : true}
    >
      {safeSrc ? (
        <img src={safeSrc} alt={alt} />
      ) : role === 'user' ? (
        <UserIcon size={15} />
      ) : (
        <SparkIcon size={15} />
      )}
    </div>
  )
}

function splitNaturalBubbles(text: string): string[] {
  const lines = text.split('\n')
  const parts: string[] = []
  let buf: string[] = []
  let inFence = false
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      buf.push(line)
      continue
    }
    if (!inFence && line.trim() === '') {
      const chunk = buf.join('\n').trim()
      if (chunk) parts.push(chunk)
      buf = []
      continue
    }
    buf.push(line)
  }
  const tail = buf.join('\n').trim()
  if (tail) parts.push(tail)
  return parts.length > 0 ? parts : [text]
}

function AttachmentList({
  messageId,
  attachments,
  copy,
  onPreviewImage,
}: {
  messageId: string
  attachments?: ChatAttachment[]
  copy: LocaleCopy
  onPreviewImage: (messageId: string, attachment: ChatAttachment) => void
}) {
  if (!attachments || attachments.length === 0) return null

  const images = attachments.filter((a) => a.kind === 'image' && isSafeImageUrl(a.previewUrl))
  const files = attachments.filter((a) => !(a.kind === 'image' && isSafeImageUrl(a.previewUrl)))

  return (
    <div className="nv-attach-list">
      {images.length > 0 && (
        <div className={`nv-attach-grid ${images.length === 1 ? 'nv-attach-grid--single' : ''}`}>
          {images.map((img) => (
            <button
              key={img.id}
              type="button"
              className="nv-attach-img-btn"
              title={img.name}
              aria-label={img.name || copy.attachmentImageAlt}
              onClick={() => onPreviewImage(messageId, img)}
            >
              <img src={img.previewUrl} alt={img.name || copy.attachmentImageAlt} />
            </button>
          ))}
        </div>
      )}

      {files.length > 0 && (
        <div className="nv-attach-files">
          {files.map((file) => {
            const charCount =
              file.extractedCharCount ??
              file.extractedText?.length ??
              file.textPreview?.length ??
              0
            const badge = (file.docFormat ?? 'file').toUpperCase()
            const parsedLabel =
              charCount > 0
                ? copy.attachmentParsedChars.replace(
                    '{count}',
                    charCount.toLocaleString(),
                  )
                : copy.attachmentBinaryNotice

            return (
              <button
                key={file.id}
                type="button"
                className="nv-file-chip nv-file-chip--clickable"
                title={copy.attachmentClickToInspect}
                onClick={(e) => {
                  e.stopPropagation()
                  onPreviewImage(messageId, file)
                }}
              >
                <span className="nv-file-chip-icon">
                  <FileIcon size={14} />
                </span>
                <span className="nv-file-chip-meta">
                  <span className="nv-file-chip-name">{file.name}</span>
                  <span className="nv-file-chip-size">
                    <span className="nv-file-chip-badge">{badge}</span>
                    <span>{formatFileSize(file.sizeBytes)}</span>
                    <span>·</span>
                    <span className="nv-file-chip-parsed">{parsedLabel}</span>
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export interface MessageItemProps {
  message: ChatMessage
  inContext: boolean
  isLatest: boolean
  isTapActive: boolean
  chatLayout: ChatLayoutStyle
  sessionMode?: 'chat' | 'work'
  userDisplayName?: string
  assistantDisplayName?: string
  showRoleHeader?: boolean
  userAvatarUrl?: string
  assistantAvatarUrl?: string
  siblingInfo: SiblingNavIds
  showUsageMeta: boolean
  isCopied: boolean
  isSearchMatch: boolean
  isActiveSearchMatch: boolean
  copy: LocaleCopy
  registerRef: (id: string, el: HTMLDivElement | null) => void
  onTapActivate: (messageId: string) => void
  onPreviewImage: (messageId: string, attachment: ChatAttachment) => void
  onCopy: (message: ChatMessage) => void
  onEditSave: (messageId: string, text: string) => void
  onEditResend: (messageId: string, text: string) => void
  onRegenerate: (messageId: string) => void
  onContinue: (messageId: string) => void
  onRetryMemoryDistill?: (messageId: string) => void
  onAnswerQuestion?: (messageId: string, answer: string) => void
  compatRenderRules?: CompatRenderRule[]
  onSendAction?: (text: string) => void
  onSwitchBranch: (messageId: string, targetSiblingId: string) => void
  onFork: (messageId: string) => void
  onQuote: (message: ChatMessage) => void
  onRemoveDivider: (messageId: string) => void
  onDelete: (messageId: string, mode: 'single' | 'subtree') => void
  onApproveTool: (messageId: string, stepId: string, approved: boolean) => void
}

export const MessageItem = memo(function MessageItem({
  message,
  inContext,
  isLatest,
  isTapActive,
  chatLayout,
  sessionMode = 'chat',
  userDisplayName,
  assistantDisplayName,
  showRoleHeader,
  userAvatarUrl,
  assistantAvatarUrl,
  siblingInfo,
  showUsageMeta,
  isCopied,
  isSearchMatch,
  isActiveSearchMatch,
  copy,
  registerRef,
  onTapActivate,
  onPreviewImage,
  onCopy,
  onEditSave,
  onEditResend,
  onRegenerate,
  onContinue,
  onRetryMemoryDistill,
  onAnswerQuestion,
  compatRenderRules,
  onSendAction,
  onSwitchBranch,
  onFork,
  onQuote,
  onRemoveDivider,
  onDelete,
  onApproveTool,
}: MessageItemProps) {
  const [editing, setEditing] = useState(false)
  const [draftText, setDraftText] = useState(message.content)
  const speakingMessageId = useSpeakingMessageId()
  const isSpeaking = speakingMessageId === message.id
  const mediaCopy = getMediaServicesCopy('zh')
  const ttsReady = isTtsRouteConfigured()
  const handleToggleSpeak = () => {
    if (isSpeaking) {
      stopHostTts()
      return
    }
    const clean = extractStagePatch(message.content, false).cleanText.trim()
    if (!clean) return
    void speakHostTts({ text: clean, messageId: message.id })
  }

  useEffect(() => {
    if (!editing) {
      setDraftText(message.content)
    }
  }, [message.content, editing])

  useEffect(() => {
    if (!editing) return
    return registerNativeBackHandler(() => {
      setEditing(false)
      setDraftText(message.content)
      return true
    }, 35)
  }, [editing, message.content])

  if (message.isContextDivider) {
    return (
      <div
        ref={(el) => registerRef(message.id, el)}
        className="nv-divider-row"
      >
        <span className="nv-divider-line" />
        <span className="nv-divider-pill">
          <span>{copy.dividerLabel}</span>
          <button
            type="button"
            className="nv-divider-remove"
            title={copy.actionRemoveDivider}
            aria-label={copy.actionRemoveDivider}
            onClick={() => onRemoveDivider(message.id)}
          >
            <CloseIcon size={12} />
          </button>
        </span>
        <span className="nv-divider-line" />
      </div>
    )
  }

  const streaming = isStreamingPhase(message.phase)
  const isUser = message.role === 'user'
  const isBubbleLayout = chatLayout === 'bubble'
  const userRoleName = userDisplayName || copy.avatarUserName
  const assistantRoleName = assistantDisplayName || message.modelName || copy.avatarAssistantName

  const handleRowClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('button, a, input, textarea, .nv-inline-editor')) return
    onTapActivate(message.id)
  }

  const branchNav =
    siblingInfo.total > 1 ? (
      <div className="nv-branch-nav">
        <button
          type="button"
          className="nv-branch-btn"
          title={copy.branchPrevLabel}
          aria-label={copy.branchPrevLabel}
          disabled={siblingInfo.index <= 0}
          onClick={() => {
            const targetId = siblingInfo.siblingIds[siblingInfo.index - 1]
            if (targetId) onSwitchBranch(message.id, targetId)
          }}
        >
          <ChevronLeftIcon />
        </button>
        <span className="nv-branch-count">
          {siblingInfo.index + 1} / {siblingInfo.total}
        </span>
        <button
          type="button"
          className="nv-branch-btn"
          title={copy.branchNextLabel}
          aria-label={copy.branchNextLabel}
          disabled={siblingInfo.index >= siblingInfo.total - 1}
          onClick={() => {
            const targetId = siblingInfo.siblingIds[siblingInfo.index + 1]
            if (targetId) onSwitchBranch(message.id, targetId)
          }}
        >
          <ChevronRightIcon />
        </button>
      </div>
    ) : null

  const menuItems: ActionMenuItem[] = [
    {
      id: 'quote',
      label: copy.actionQuote,
      icon: <QuoteIcon size={13} />,
      onSelect: () => onQuote(message),
    },
    {
      id: 'fork',
      label: copy.actionForkSession,
      icon: <ForkIcon size={13} />,
      onSelect: () => onFork(message.id),
    },
    {
      id: 'del-single',
      label: copy.actionDeleteSingle,
      armedLabel: copy.actionDeleteConfirmAgain,
      icon: <TrashIcon size={13} />,
      danger: true,
      requireArm: true,
      onSelect: () => onDelete(message.id, 'single'),
    },
    {
      id: 'del-subtree',
      label: copy.actionDeleteSubtree,
      armedLabel: copy.actionDeleteConfirmAgain,
      icon: <TrashIcon size={13} />,
      danger: true,
      requireArm: true,
      onSelect: () => onDelete(message.id, 'subtree'),
    },
  ]

  const rowClasses = [
    'nv-msg-row',
    isUser ? 'nv-msg-row--user' : 'nv-msg-row--assistant',
    isBubbleLayout ? 'nv-msg-row--bubble' : '',
    isLatest ? 'nv-msg-row--latest' : '',
    isTapActive ? 'nv-msg-row--active' : '',
    !inContext ? 'nv-msg-out-of-context' : '',
    isSearchMatch ? 'nv-msg-search-match' : '',
    isActiveSearchMatch ? 'nv-msg-search-active' : '',
  ]
    .filter(Boolean)
    .join(' ')

  const editPortalTarget =
    editing && typeof document !== 'undefined'
      ? (document.querySelector('.nv-phone-frame') ?? document.body)
      : null

  const editSheet = editPortalTarget
    ? createPortal(
        <div
          className="nv-edit-backdrop nv-edit-backdrop--full"
          onClick={() => {
            setEditing(false)
            setDraftText(message.content)
          }}
        >
          <div
            className="nv-edit-page nv-edit-page--full"
            role="dialog"
            aria-modal="true"
            aria-label={copy.actionEdit}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nv-edit-page-bar">
              <button
                type="button"
                className="nv-edit-page-action nv-edit-page-action--cancel"
                onClick={() => {
                  setEditing(false)
                  setDraftText(message.content)
                }}
              >
                {copy.actionCancel}
              </button>
              <div className="nv-edit-page-actions">
                <button
                  type="button"
                  className={`nv-edit-page-action ${isUser ? '' : 'nv-edit-page-action--primary'}`}
                  disabled={isUser && draftText.trim().length === 0}
                  onClick={() => {
                    const trimmed = isUser ? draftText.trim() : draftText
                    if (isUser && !trimmed) return
                    setEditing(false)
                    onEditSave(message.id, trimmed)
                  }}
                >
                  {copy.actionSaveOnly}
                </button>
                {isUser && (
                  <button
                    type="button"
                    className="nv-edit-page-action nv-edit-page-action--primary"
                    disabled={draftText.trim().length === 0}
                    onClick={() => {
                      const trimmed = draftText.trim()
                      if (!trimmed) return
                      setEditing(false)
                      onEditResend(message.id, trimmed)
                    }}
                  >
                    {copy.actionSaveAndResend}
                  </button>
                )}
              </div>
            </div>
            <textarea
              className="nv-edit-page-textarea"
              value={draftText}
              autoFocus
              onChange={(e) => setDraftText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                  setEditing(false)
                  setDraftText(message.content)
                }
              }}
            />
          </div>
        </div>,
        editPortalTarget,
      )
    : null

  if (isUser) {
    const userContentCol = (
      <div className={isBubbleLayout ? 'nv-bubble-col nv-bubble-col--user' : 'nv-editorial-user-col'}>
        {isBubbleLayout && showRoleHeader && <div className="nv-msg-role-name">{userRoleName}</div>}
        {message.quotedText && (
          <div className="nv-quote-box">{message.quotedText}</div>
        )}

        <div className="nv-user-bubble">
          <AttachmentList
            messageId={message.id}
            attachments={message.attachments}
            copy={copy}
            onPreviewImage={onPreviewImage}
          />
          {message.content && <div className="nv-user-text">{message.content}</div>}
        </div>
      </div>
    )

    return (
      <div
        ref={(el) => registerRef(message.id, el)}
        className={rowClasses}
        onClick={handleRowClick}
      >
        {isBubbleLayout ? (
          <div className="nv-bubble-turn nv-bubble-turn--user">
            {userContentCol}
            <AvatarBadge
              role="user"
              avatarUrl={userAvatarUrl}
              alt={userRoleName}
            />
          </div>
        ) : (
          userContentCol
        )}

        <div className={`nv-msg-footer ${isBubbleLayout ? 'nv-msg-footer--indented-right' : ''}`}>
          {(message.edited || !inContext) && (
            <>
              {message.edited && <span className="nv-micro-badge">{copy.badgeEdited}</span>}
              {!inContext && (
                <span className="nv-micro-badge">{copy.badgeOutOfContext}</span>
              )}
            </>
          )}
          {branchNav}
          <div className="nv-msg-tools">
            {ttsReady && message.content.trim().length > 0 && (
              <button
                type="button"
                className={`nv-icon-btn nv-icon-btn--ghost ${isSpeaking ? 'nv-icon-btn--active' : ''}`}
                title={isSpeaking ? mediaCopy.msgStopSpeakLabel : mediaCopy.msgSpeakLabel}
                aria-label={isSpeaking ? mediaCopy.msgStopSpeakLabel : mediaCopy.msgSpeakLabel}
                onClick={handleToggleSpeak}
              >
                {isSpeaking ? <StopIcon size={14} /> : <VolumeIcon size={15} />}
              </button>
            )}
            <button
              type="button"
              className={`nv-icon-btn nv-icon-btn--ghost ${isCopied ? 'nv-icon-btn--active' : ''}`}
              title={isCopied ? copy.actionCopied : copy.actionCopy}
              aria-label={isCopied ? copy.actionCopied : copy.actionCopy}
              onClick={() => onCopy(message)}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
            </button>
            <button
              type="button"
              className="nv-icon-btn nv-icon-btn--ghost"
              title={copy.actionRetry}
              aria-label={copy.actionRetry}
              onClick={() => onRegenerate(message.id)}
            >
              <RetryIcon />
            </button>
            <button
              type="button"
              className="nv-icon-btn nv-icon-btn--ghost"
              title={copy.actionEdit}
              aria-label={copy.actionEdit}
              onClick={() => {
                setDraftText(message.content)
                setEditing(true)
              }}
            >
              <EditIcon />
            </button>
            <ActionMenu
              trigger={<MoreIcon />}
              triggerLabel={copy.actionMore}
              items={menuItems}
            />
          </div>
        </div>
        {editSheet}
      </div>
    )
  }

  const finished =
    message.phase === 'done' ||
    message.phase === 'stopped' ||
    message.phase === 'error' ||
    message.phase === undefined

  const showFooterMeta =
    showUsageMeta &&
    finished &&
    !streaming &&
    !editing &&
    (message.content.length > 0 || message.durationMs !== undefined)

  const wordCount = showFooterMeta ? estimateWordCountCached(message) : 0
  const tokenCount = showFooterMeta
    ? (message.usage?.outputTokens ?? estimateTokens(message.content))
    : 0

  const stageExtracted =
    message.content.length > 0
      ? extractStagePatch(message.content, streaming)
      : { cleanText: '', patch: null, hasStateBlock: false }
  const visibleContent = message.ephemeralDisplaySuffix
    ? `${stageExtracted.cleanText}${stageExtracted.cleanText ? '\n\n' : ''}${message.ephemeralDisplaySuffix}`
    : stageExtracted.cleanText

  const renderSegments =
    !streaming && visibleContent.length > 0
      ? splitMessageForFrontendCards(visibleContent, compatRenderRules, 'assistant')
      : null
  const hasRichFrontendCard =
    renderSegments !== null && hasFrontendCardSegments(renderSegments)

  const naturalBubbles =
    !hasRichFrontendCard && isBubbleLayout && !editing && visibleContent.length > 0
      ? splitNaturalBubbles(visibleContent)
      : null

  const effectiveMsgMode = message.sessionMode ?? sessionMode
  const hasInterleavedWorkSegments =
    effectiveMsgMode === 'work' &&
    !editing &&
    !hasRichFrontendCard &&
    Array.isArray(message.segments) &&
    message.segments.some((s) => s.type === 'tool') &&
    message.segments.some((s) => s.type === 'text' && s.text.trim().length > 0)

  const assistantProcessHeader = (
    <>
      {!hasInterleavedWorkSegments &&
        (message.thinking ||
          message.phase === 'thinking' ||
          (message.tools && message.tools.length > 0)) && (
          <AssistantProcessBlock
            message={message}
            sessionMode={sessionMode}
            copy={copy}
            onApproveTool={onApproveTool}
          />
        )}

      {message.phase !== 'error' && (
        <TurnStatusBar
          message={message}
          copy={copy}
          onRetry={onRegenerate}
        />
      )}

      <AttachmentList
        messageId={message.id}
        attachments={message.attachments}
        copy={copy}
        onPreviewImage={onPreviewImage}
      />
    </>
  )

  const assistantPostContent = (
    <>
      {message.phase === 'error' && (
        <TurnStatusBar
          message={message}
          copy={copy}
          onRetry={onRegenerate}
        />
      )}

      {stageExtracted.hasStateBlock && !streaming && (
        <div className="nv-stage-sync-note">{copy.stageStateSyncedNote}</div>
      )}

      {message.frames && message.frames.length > 0 && (
        <div className="nv-frames-stack">
          {message.frames.map((frame) => (
            <div key={frame.id} className="nv-frame-card">
              {frame.title || frame.kind}
            </div>
          ))}
        </div>
      )}

      {message.askQuestion && message.askQuestion.options.length > 0 && (
        <div className="nv-ask-question-box">
          {message.askQuestion.question && message.askQuestion.question !== message.content.trim() && (
            <div className="nv-ask-question-title">{message.askQuestion.question}</div>
          )}
          <div className="nv-ask-question-opts">
            {message.askQuestion.options.map((opt) => {
              const chosen = message.askQuestion?.answeredOption === opt
              const locked = Boolean(message.askQuestion?.answeredOption)
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={locked}
                  className={`nv-ask-opt-btn ${chosen ? 'nv-ask-opt-btn--chosen' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (!locked) onAnswerQuestion?.(message.id, opt)
                  }}
                >
                  <span>{opt}</span>
                  {chosen && <CheckIcon size={12} />}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {message.memoryDistill && (
        <div className="nv-memory-distill-row">
          {message.memoryDistill.status === 'running' ? (
            <span className="nv-memory-distill-chip nv-memory-distill-chip--running">
              <span className="nv-memory-spinner" aria-hidden="true" />
              <span>{copy.memoryDistillingLabel}</span>
            </span>
          ) : message.memoryDistill.status === 'done' ? (
            <span className="nv-memory-distill-chip nv-memory-distill-chip--done">
              <span>
                {copy.memoryDistillDoneLabel}
                {message.memoryDistill.nodeTitles && message.memoryDistill.nodeTitles.length > 0
                  ? ` · ${message.memoryDistill.nodeTitles.join('、')}`
                  : ''}
              </span>
              <CheckIcon size={12} />
            </span>
          ) : (
            <button
              type="button"
              className="nv-memory-distill-chip nv-memory-distill-chip--error"
              title={message.memoryDistill.errorMessage}
              onClick={(e) => {
                e.stopPropagation()
                onRetryMemoryDistill?.(message.id)
              }}
            >
              <span>{copy.memoryDistillFailedLabel}</span>
              <CloseIcon size={11} />
            </button>
          )}
        </div>
      )}
    </>
  )

  const assistantBody = (
    <>
      {assistantProcessHeader}

      {hasInterleavedWorkSegments ? (
        <WorkTimeline
          message={message}
          copy={copy}
          streaming={message.phase === 'streaming'}
          onApproveTool={onApproveTool}
          renderMarkdown={(text, key, isStreamingBlock) => (
            <MarkdownView
              key={key}
              messageId={key}
              text={text}
              streaming={isStreamingBlock}
              copy={copy}
            />
          )}
        />
      ) : hasRichFrontendCard && renderSegments ? (
        <div className="nv-rich-segments">
          {renderSegments.map((seg, idx) =>
            seg.kind === 'html' ? (
              <SandboxFrame
                key={`${message.id}-fc-${idx}`}
                html={seg.html}
                title={copy.sandboxFrameTitle}
                isLatest={isLatest}
                onSendAction={onSendAction}
              />
            ) : (
              <MarkdownView
                key={`${message.id}-md-${idx}`}
                messageId={`${message.id}-md-${idx}`}
                text={seg.content}
                streaming={false}
                copy={copy}
              />
            ),
          )}
        </div>
      ) : (
        (visibleContent.length > 0 || message.phase === 'streaming') && (
          <MarkdownView
            messageId={message.id}
            text={visibleContent}
            streaming={message.phase === 'streaming'}
            copy={copy}
          />
        )
      )}

      {assistantPostContent}
    </>
  )

  return (
    <div
      ref={(el) => registerRef(message.id, el)}
      className={rowClasses}
      onClick={handleRowClick}
    >
      {isBubbleLayout ? (
        <div className="nv-bubble-turn nv-bubble-turn--assistant">
          <AvatarBadge
            role="assistant"
            avatarUrl={assistantAvatarUrl}
            alt={assistantRoleName}
          />
          <div className="nv-bubble-col nv-bubble-col--assistant">
            <div className="nv-bubble-sender">
              {showRoleHeader ? (
                <div className="nv-msg-role-name">{assistantRoleName}</div>
              ) : (
                <span>{message.modelName || copy.avatarAssistantName}</span>
              )}
              {message.edited && (
                <span className="nv-micro-badge">{copy.badgeEdited}</span>
              )}
              {!inContext && (
                <span className="nv-micro-badge">{copy.badgeOutOfContext}</span>
              )}
            </div>
            {naturalBubbles && naturalBubbles.length > 1 ? (
              <div className="nv-assistant-bubble-stack">
                {assistantProcessHeader}
                {naturalBubbles.map((chunk, idx) => (
                  <div key={`${message.id}-b-${idx}`} className="nv-assistant-bubble">
                    <MarkdownView
                      messageId={`${message.id}-b-${idx}`}
                      text={chunk}
                      streaming={message.phase === 'streaming' && idx === naturalBubbles.length - 1}
                      copy={copy}
                    />
                  </div>
                ))}
                {assistantPostContent}
              </div>
            ) : (
              <div className="nv-assistant-bubble">{assistantBody}</div>
            )}
          </div>
        </div>
      ) : (
        <>
          {(message.edited || !inContext) && (
            <div className="nv-msg-header-meta">
              {message.edited && (
                <span className="nv-micro-badge">{copy.badgeEdited}</span>
              )}
              {!inContext && (
                <span className="nv-micro-badge">{copy.badgeOutOfContext}</span>
              )}
            </div>
          )}
          {assistantBody}
        </>
      )}

      {finished && !streaming && !editing && (
        <div className={`nv-msg-footer ${isBubbleLayout ? 'nv-msg-footer--indented-left' : ''}`}>
          {branchNav}
          <div className="nv-msg-tools">
            {ttsReady && message.content.trim().length > 0 && (
              <button
                type="button"
                className={`nv-icon-btn nv-icon-btn--ghost ${isSpeaking ? 'nv-icon-btn--active' : ''}`}
                title={isSpeaking ? mediaCopy.msgStopSpeakLabel : mediaCopy.msgSpeakLabel}
                aria-label={isSpeaking ? mediaCopy.msgStopSpeakLabel : mediaCopy.msgSpeakLabel}
                onClick={handleToggleSpeak}
              >
                {isSpeaking ? <StopIcon size={14} /> : <VolumeIcon size={15} />}
              </button>
            )}
            <button
              type="button"
              className={`nv-icon-btn nv-icon-btn--ghost ${isCopied ? 'nv-icon-btn--active' : ''}`}
              title={isCopied ? copy.actionCopied : copy.actionCopy}
              aria-label={isCopied ? copy.actionCopied : copy.actionCopy}
              onClick={() => onCopy(message)}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
            </button>
            {message.content.trim().length > 0 && (
              <button
                type="button"
                className="nv-icon-btn nv-icon-btn--ghost"
                title={copy.actionContinue}
                aria-label={copy.actionContinue}
                onClick={() => onContinue(message.id)}
              >
                <ContinueIcon />
              </button>
            )}
            <button
              type="button"
              className="nv-icon-btn nv-icon-btn--ghost"
              title={copy.actionRetry}
              aria-label={copy.actionRetry}
              onClick={() => onRegenerate(message.id)}
            >
              <RetryIcon />
            </button>
            <button
              type="button"
              className="nv-icon-btn nv-icon-btn--ghost"
              title={copy.actionEdit}
              aria-label={copy.actionEdit}
              onClick={() => {
                setDraftText(message.content)
                setEditing(true)
              }}
            >
              <EditIcon />
            </button>
            <ActionMenu
              trigger={<MoreIcon />}
              triggerLabel={copy.actionMore}
              items={menuItems}
            />
          </div>
          {showFooterMeta && (
            <span className="nv-meta-text">
              {message.modelName ? `${message.modelName} · ` : ''}
              {wordCount} {copy.metaWordsUnit} · ~{tokenCount} {copy.metaTokensLabel}
              {message.durationMs !== undefined
                ? ` · ${(message.durationMs / 1000).toFixed(1)}s`
                : ''}
            </span>
          )}
        </div>
      )}
      {editSheet}
    </div>
  )
})
