import { useState, type ReactNode } from 'react'
import type { ChatMessage, ToolStep } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import { CheckIcon, ChevronIcon } from './Icons'

interface WorkTimelineProps {
  message: ChatMessage
  copy: LocaleCopy
  streaming: boolean
  onApproveTool?: (messageId: string, stepId: string, approved: boolean) => void
  renderMarkdown: (text: string, key: string, isStreamingBlock: boolean) => ReactNode
}

function InlineThinkingChip({
  text,
  copy,
  defaultOpen,
}: {
  text: string
  copy: LocaleCopy
  defaultOpen: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  if (!text.trim()) return null
  return (
    <div className="nv-work-seg nv-work-seg--thinking">
      <button
        type="button"
        className="nv-work-seg-toggle"
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
      >
        <span>{copy.thinkingToggle}</span>
        <ChevronIcon size={12} rotated={open} />
      </button>
      {open && <div className="nv-work-seg-think-body">{text}</div>}
    </div>
  )
}

function InlineToolCard({
  messageId,
  step,
  copy,
  onApproveTool,
}: {
  messageId: string
  step: ToolStep
  copy: LocaleCopy
  onApproveTool?: (messageId: string, stepId: string, approved: boolean) => void
}) {
  const [open, setOpen] = useState(step.status === 'awaiting_approval')
  const isRunning = step.status === 'running'
  const isError = step.status === 'error'
  const detailText =
    step.streamPreview ||
    (step.recalledModules?.length
      ? step.recalledModules.map((m) => `【${m.path}】\n${m.body ?? ''}`).join('\n\n')
      : '')
  const hasDetail = Boolean(detailText)

  return (
    <div
      className={`nv-work-seg nv-work-seg--tool nv-work-seg--${step.status}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="nv-work-seg-tool-head"
        onClick={() => hasDetail && setOpen((v) => !v)}
      >
        <span className="nv-work-seg-tool-icon" aria-hidden="true">
          {isRunning ? (
            <span className="nv-memory-spinner" />
          ) : isError ? (
            '!'
          ) : (
            <CheckIcon size={12} />
          )}
        </span>
        <span className="nv-work-seg-tool-label">{step.label}</span>
        {step.summary && <span className="nv-work-seg-tool-summary">{step.summary}</span>}
        {typeof step.durationMs === 'number' && !isRunning && (
          <span className="nv-work-seg-tool-ms">{step.durationMs}ms</span>
        )}
        {hasDetail && <ChevronIcon size={12} rotated={open} />}
      </button>

      {step.status === 'awaiting_approval' && onApproveTool && (
        <div className="nv-tool-approval-row">
          <button
            type="button"
            className="nv-btn-approve"
            onClick={() => onApproveTool(messageId, step.id, true)}
          >
            {copy.actionApprove}
          </button>
          <button
            type="button"
            className="nv-btn-reject"
            onClick={() => onApproveTool(messageId, step.id, false)}
          >
            {copy.actionReject}
          </button>
        </div>
      )}

      {open && hasDetail && (
        <div className="nv-work-seg-tool-detail">
          {detailText}
        </div>
      )}
    </div>
  )
}

/**
 * Renders Work-mode assistant messages with chronological interleaved
 * thinking -> text -> tool -> text segments instead of stacking all tools at the top.
 */
export function WorkTimeline({
  message,
  copy,
  streaming,
  onApproveTool,
  renderMarkdown,
}: WorkTimelineProps) {
  const segments = message.segments ?? []
  const toolById = new Map<string, ToolStep>()
  for (const t of message.tools ?? []) {
    toolById.set(t.id, t)
  }

  return (
    <div className="nv-work-timeline">
      {segments.map((seg, idx) => {
        const isLast = idx === segments.length - 1
        if (seg.type === 'thinking') {
          return (
            <InlineThinkingChip
              key={`${message.id}-wt-${idx}`}
              text={seg.text}
              copy={copy}
              defaultOpen={false}
            />
          )
        }
        if (seg.type === 'tool') {
          const step = toolById.get(seg.stepId)
          if (!step) return null
          return (
            <InlineToolCard
              key={`${message.id}-wtool-${seg.stepId}`}
              messageId={message.id}
              step={step}
              copy={copy}
              onApproveTool={onApproveTool}
            />
          )
        }
        const content = seg.text.replace(/^\n+|\n+$/g, '')
        if (!content.trim()) return null
        return (
          <div key={`${message.id}-wtxt-${idx}`} className="nv-work-seg nv-work-seg--text">
            {renderMarkdown(content, `${message.id}-wtxt-${idx}`, streaming && isLast)}
          </div>
        )
      })}
    </div>
  )
}
