import { useEffect, useState } from 'react'
import type { ChatMessage, ToolStep, ToolStepStatus } from '../bridge/protocol'
import type { LocaleCopy } from '../i18n/locales'
import { BookOpenIcon, BrainIcon, CheckIcon, ChevronIcon, ToolIcon } from './Icons'

function formatSeconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)}s`
}

function statusLabel(status: ToolStepStatus, copy: LocaleCopy): string {
  switch (status) {
    case 'running':
      return copy.toolStatusRunning
    case 'awaiting_approval':
      return copy.toolStatusAwaiting
    case 'done':
      return copy.toolStatusDone
    case 'denied':
      return copy.toolStatusDenied
    case 'error':
      return copy.toolStatusError
  }
}

interface RecallEntry {
  path: string
  body?: string
}

interface RecallTreeNode {
  name: string
  fullPath: string
  body?: string
  children: RecallTreeNode[]
}

function extractRecallEntries(steps: ToolStep[]): RecallEntry[] {
  const entries: RecallEntry[] = []
  const seen = new Map<string, RecallEntry>()

  const push = (rawPath: string, body?: string) => {
    const clean = rawPath.replace(/\([^)]*\)|\uFF08[^\uFF09]*\uFF09/g, '').trim()
    if (!clean) return
    const existing = seen.get(clean)
    if (existing) {
      if (!existing.body && body) existing.body = body
      return
    }
    const entry: RecallEntry = { path: clean, body }
    seen.set(clean, entry)
    entries.push(entry)
  }

  for (const s of steps) {
    if (s.recalledModules && s.recalledModules.length > 0) {
      for (const m of s.recalledModules) push(m.path, m.body)
      continue
    }
    const raw =
      s.name === 'memory_route'
        ? (s.summary || s.label)
        : s.label.includes('·')
          ? s.label.slice(s.label.indexOf('·') + 1)
          : s.label
    for (const part of raw.split(/[;,\n\uFF1B\u3001]+/)) {
      push(part)
    }
  }
  return entries
}

function buildRecallTree(entries: RecallEntry[]): RecallTreeNode[] {
  const roots: RecallTreeNode[] = []
  for (const entry of entries) {
    const segments = entry.path
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
    if (segments.length === 0) continue
    let level = roots
    let cursorPath = ''
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]
      cursorPath = cursorPath ? `${cursorPath}/${seg}` : seg
      let node = level.find((n) => n.name === seg)
      if (!node) {
        node = { name: seg, fullPath: cursorPath, children: [] }
        level.push(node)
      }
      if (i === segments.length - 1 && entry.body) {
        node.body = entry.body
      }
      level = node.children
    }
  }
  return roots
}

function RecallTreeBranch({ node }: { node: RecallTreeNode }) {
  const hasChildren = node.children.length > 0
  const hasBody = Boolean(node.body)
  const canToggle = hasChildren || hasBody
  const [open, setOpen] = useState(false)

  return (
    <div className="nv-tl-tree-node">
      <button
        type="button"
        className="nv-tl-tree-row"
        aria-expanded={canToggle ? open : undefined}
        disabled={!canToggle}
        onClick={() => canToggle && setOpen((v) => !v)}
      >
        <span className="nv-tl-tree-name">{node.name}</span>
        {canToggle && <ChevronIcon rotated={open} />}
      </button>
      {open && (
        <div className="nv-tl-tree-children">
          {hasBody && <div className="nv-tl-tree-body">{node.body}</div>}
          {node.children.map((child) => (
            <RecallTreeBranch key={child.fullPath} node={child} />
          ))}
        </div>
      )}
    </div>
  )
}

function WorkStepRow({
  step,
  messageId,
  copy,
  onApproveTool,
}: {
  step: ToolStep
  messageId: string
  copy: LocaleCopy
  onApproveTool: (messageId: string, stepId: string, approved: boolean) => void
}) {
  const hasPreview = Boolean(step.streamPreview)
  const [previewOpen, setPreviewOpen] = useState(false)

  return (
    <div className="nv-tl-sub-item">
      <div className="nv-tl-sub-row">
        <button
          type="button"
          className="nv-tl-step-btn"
          disabled={!hasPreview}
          aria-expanded={hasPreview ? previewOpen : undefined}
          onClick={() => hasPreview && setPreviewOpen((v) => !v)}
        >
          <span className="nv-tl-sub-text">
            {step.label}
            {step.summary ? ` · ${step.summary}` : ''}
          </span>
          {step.status === 'done' ? (
            <span className="nv-tl-check" aria-label={statusLabel(step.status, copy)}>
              <CheckIcon size={12} />
            </span>
          ) : step.status === 'running' ? (
            <span className="nv-memory-spinner" aria-hidden="true" />
          ) : (
            <span className="nv-tl-status-text">{statusLabel(step.status, copy)}</span>
          )}
          {hasPreview && <ChevronIcon rotated={previewOpen} />}
        </button>
      </div>
      {previewOpen && step.streamPreview && (
        <pre className="nv-tl-stream-preview">{step.streamPreview}</pre>
      )}
      {step.status === 'awaiting_approval' && (
        <div className="nv-tool-approval-bar">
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
    </div>
  )
}

/**
 * Icon-aligned vertical timeline:
 * - While generating: automatically expanded showing live distinct phases (思考中… / 编辑卡片中… / 回忆中…).
 * - Once finished: automatically collapses into ONE quiet "已完成 ⌄" line; tapping reveals all 3 nodes.
 */
export function AssistantProcessBlock({
  message,
  sessionMode = 'chat',
  copy,
  onApproveTool,
}: {
  message: ChatMessage
  sessionMode?: 'chat' | 'work'
  copy: LocaleCopy
  onApproveTool: (messageId: string, stepId: string, approved: boolean) => void
}) {
  const allSteps = message.tools ?? []
  const recallSteps = allSteps.filter(
    (s) => s.name === 'memory_route' || s.name === 'read_module',
  )
  const workSteps = allSteps.filter(
    (s) => s.name !== 'memory_route' && s.name !== 'read_module',
  )
  const visibleWorkSteps =
    sessionMode === 'work' || workSteps.some((s) => s.status === 'awaiting_approval')
      ? workSteps
      : []

  const isRecalling = recallSteps.some((s) => s.status === 'running')
  const hasActiveWork = visibleWorkSteps.some(
    (s) => s.status === 'running' || s.status === 'awaiting_approval',
  )
  const isEditingCard = visibleWorkSteps.some(
    (s) => s.status === 'running' && (s.name === 'write_module' || s.name === 'create_card_bulk'),
  )
  const isActivelyThinking = message.phase === 'thinking' && !isRecalling && !hasActiveWork
  const isTurnFinished =
    message.phase === 'done' || message.phase === 'stopped' || message.phase === 'error'

  const hasThinking = Boolean(message.thinking || isActivelyThinking)
  const hasWork = visibleWorkSteps.length > 0
  const hasRecall = recallSteps.length > 0

  const [overallOpen, setOverallOpen] = useState<boolean | null>(null)
  const [thinkOpen, setThinkOpen] = useState<boolean | null>(null)
  const [workOpen, setWorkOpen] = useState<boolean | null>(null)
  const [recallOpen, setRecallOpen] = useState<boolean | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!isActivelyThinking) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 100)
    return () => window.clearInterval(timer)
  }, [isActivelyThinking])

  if (!hasThinking && !hasWork && !hasRecall) return null

  const nodes: Array<'think' | 'work' | 'recall'> = []
  if (hasThinking) nodes.push('think')
  if (hasWork) nodes.push('work')
  if (hasRecall) nodes.push('recall')

  const recallEntries = extractRecallEntries(recallSteps)
  const recallTree = buildRecallTree(recallEntries)
  const elapsedMs = isActivelyThinking
    ? Math.max(0, nowMs - (message.phaseStartedAtMs ?? message.createdAtMs))
    : (message.thinkingDurationMs ?? 0)

  const timelineExpanded = overallOpen !== null ? overallOpen : !isTurnFinished
  const thinkExpanded = thinkOpen !== null ? thinkOpen : false
  const workExpanded = workOpen !== null ? workOpen : hasActiveWork
  const recallExpanded = recallOpen !== null ? recallOpen : false
  const workWaiting = visibleWorkSteps.some((s) => s.status === 'awaiting_approval')

  if (isTurnFinished && !timelineExpanded) {
    const metaBits: string[] = []
    if (hasThinking && elapsedMs > 0) metaBits.push(formatSeconds(elapsedMs))
    if (hasWork) metaBits.push(copy.workToolsCountLabel.replace('{count}', String(visibleWorkSteps.length)))
    if (hasRecall) metaBits.push(`${copy.memoryRecallLabel} ${recallEntries.length}`)
    const isErrorPhase = message.phase === 'error'
    const isStoppedPhase = message.phase === 'stopped'
    const summaryLabel = isErrorPhase
      ? copy.processErrorLabel
      : isStoppedPhase
        ? copy.processStoppedLabel
        : copy.processDoneLabel
    return (
      <div className="nv-tl-done-wrap">
        <button
          type="button"
          className="nv-tl-head"
          aria-expanded={false}
          onClick={() => setOverallOpen(true)}
        >
          {!isErrorPhase && !isStoppedPhase && (
            <span className="nv-tl-check" aria-hidden="true">
              <CheckIcon size={12} />
            </span>
          )}
          <span>
            {summaryLabel}
            {metaBits.length > 0 ? ` · ${metaBits.join(' · ')}` : ''}
          </span>
          <ChevronIcon rotated={false} />
        </button>
      </div>
    )
  }

  return (
    <div className="nv-tl-stack">
      {isTurnFinished && (
        <div className="nv-tl-done-wrap">
          <button
            type="button"
            className="nv-tl-head"
            aria-expanded={true}
            onClick={() => setOverallOpen(false)}
          >
            <span className="nv-tl-check" aria-hidden="true">
              <CheckIcon size={12} />
            </span>
            <span>{copy.processDoneLabel}</span>
            <ChevronIcon rotated={true} />
          </button>
        </div>
      )}
      {nodes.map((kind, idx) => {
        const isLast = idx === nodes.length - 1

        if (kind === 'think') {
          const title = isActivelyThinking
            ? `${copy.phaseThinking} ${formatSeconds(elapsedMs)}`
            : elapsedMs > 0
              ? `${copy.phaseThoughtDone} ${formatSeconds(elapsedMs)}`
              : copy.phaseThoughtDone
          const canToggle = Boolean(message.thinking)
          return (
            <div key="think" className={`nv-tl-node ${isLast ? 'nv-tl-node--last' : ''}`}>
              <div className="nv-tl-gutter">
                <span className={`nv-tl-icon ${isActivelyThinking ? 'nv-tl-icon--active' : ''}`}>
                  <BrainIcon size={14} />
                </span>
                {(!isLast || (thinkExpanded && message.thinking)) && (
                  <span className="nv-tl-line" aria-hidden="true" />
                )}
              </div>
              <div className="nv-tl-content">
                <button
                  type="button"
                  className="nv-tl-head"
                  aria-expanded={canToggle ? thinkExpanded : undefined}
                  disabled={!canToggle}
                  onClick={() => canToggle && setThinkOpen(!thinkExpanded)}
                >
                  <span>{title}</span>
                  {canToggle && <ChevronIcon rotated={thinkExpanded} />}
                </button>
                {thinkExpanded && message.thinking && (
                  <div className="nv-tl-body-text">{message.thinking}</div>
                )}
              </div>
            </div>
          )
        }

        if (kind === 'work') {
          const label = workWaiting
            ? copy.phaseAwaitingApproval
            : isEditingCard
              ? copy.workEditingCardLabel
              : hasActiveWork
                ? copy.workWorkingLabel
                : copy.workToolsCountLabel.replace('{count}', String(visibleWorkSteps.length))
          return (
            <div key="work" className={`nv-tl-node ${isLast ? 'nv-tl-node--last' : ''}`}>
              <div className="nv-tl-gutter">
                <span className={`nv-tl-icon ${hasActiveWork ? 'nv-tl-icon--active' : ''}`}>
                  <ToolIcon size={13} />
                </span>
                {(!isLast || workExpanded) && (
                  <span className="nv-tl-line" aria-hidden="true" />
                )}
              </div>
              <div className="nv-tl-content">
                <button
                  type="button"
                  className="nv-tl-head"
                  aria-expanded={workExpanded}
                  onClick={() => setWorkOpen(!workExpanded)}
                >
                  <span>{label}</span>
                  <ChevronIcon rotated={workExpanded} />
                </button>
                {workExpanded && (
                  <div className="nv-tl-sub-list">
                    {visibleWorkSteps.map((step) => (
                      <WorkStepRow
                        key={step.id}
                        step={step}
                        messageId={message.id}
                        copy={copy}
                        onApproveTool={onApproveTool}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        }

        const recallTitle = isRecalling
          ? copy.memoryRecallingLabel
          : recallEntries.length === 1
            ? `${copy.memoryRecallLabel} · ${recallEntries[0].path}`
            : `${copy.memoryRecallLabel} ${recallEntries.length}`
        const canToggleRecall = recallTree.length > 0
        return (
          <div key="recall" className={`nv-tl-node ${isLast ? 'nv-tl-node--last' : ''}`}>
            <div className="nv-tl-gutter">
              <span className={`nv-tl-icon ${isRecalling ? 'nv-tl-icon--active' : ''}`}>
                <BookOpenIcon size={13} />
              </span>
              {(!isLast || (recallExpanded && canToggleRecall)) && (
                <span className="nv-tl-line" aria-hidden="true" />
              )}
            </div>
            <div className="nv-tl-content">
              <button
                type="button"
                className="nv-tl-head"
                aria-expanded={canToggleRecall ? recallExpanded : undefined}
                disabled={!canToggleRecall}
                onClick={() => canToggleRecall && setRecallOpen(!recallExpanded)}
              >
                <span>{recallTitle}</span>
                {canToggleRecall && <ChevronIcon rotated={recallExpanded} />}
              </button>
              {recallExpanded && canToggleRecall && (
                <div className="nv-tl-tree">
                  {recallTree.map((rootNode) => (
                    <RecallTreeBranch key={rootNode.fullPath} node={rootNode} />
                  ))}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
