import { memo, useMemo, useRef, useState, type ReactNode } from 'react'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import { sanitizeUri } from 'micromark-util-sanitize-uri'
import type { PhrasingContent, Root, TableCell, TableRow } from 'mdast'
import { postToHost } from '../bridge/runtime'
import { useSmoothStreamText } from '../hooks/useSmoothStreamText'
import type { LocaleCopy } from '../i18n/locales'
import {
  splitMarkdownBlocks,
  stabilizeStreamingMarkdown,
} from '../streaming/streamEngine'
import { CheckIcon, CopyIcon, TableIcon } from './Icons'

type BlockNode = Root['children'][number]

interface RevealSpan {
  id: number
  start: number
  end: number
  bornAt: number
}

interface RevealTracker {
  tailKey: string
  lastLen: number
  nextId: number
  spans: RevealSpan[]
}

interface RevealContext {
  spans: RevealSpan[]
  revealClass: string
  offset: number
}

const BLOCKED_PROTOCOLS = ['javascript:', 'vbscript:', 'data:']
const SPAN_LIFETIME_MS = 760

export function sanitizeSafeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  const normalized = trimmed.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
  if (BLOCKED_PROTOCOLS.some((scheme) => normalized.startsWith(scheme))) {
    return null
  }
  const sanitized = sanitizeUri(trimmed)
  if (!sanitized) return null
  const sanitizedLower = sanitized.replace(/[\u0000-\u0020]+/g, '').toLowerCase()
  if (BLOCKED_PROTOCOLS.some((scheme) => sanitizedLower.startsWith(scheme))) {
    return null
  }
  return sanitized
}

const GFM_EXT = [gfm()]
const GFM_MDAST_EXT = [gfmFromMarkdown()]
const AST_CACHE = new Map<string, Root | null>()

function parseMarkdown(source: string): Root | null {
  const canCache = source.length <= 64_000
  if (canCache && AST_CACHE.has(source)) {
    const cached = AST_CACHE.get(source) ?? null
    AST_CACHE.delete(source)
    AST_CACHE.set(source, cached)
    return cached
  }
  let parsed: Root | null = null
  try {
    parsed = fromMarkdown(source, { extensions: GFM_EXT, mdastExtensions: GFM_MDAST_EXT })
  } catch {
    parsed = null
  }
  if (canCache) {
    if (AST_CACHE.size >= 256) {
      const oldest = AST_CACHE.keys().next().value
      if (oldest !== undefined) AST_CACHE.delete(oldest)
    }
    AST_CACHE.set(source, parsed)
  }
  return parsed
}

function computePlainLengthInline(nodes: PhrasingContent[]): number {
  let len = 0
  for (const node of nodes) {
    if (node.type === 'text' || node.type === 'inlineCode') len += node.value.length
    else if (node.type === 'strong' || node.type === 'emphasis' || node.type === 'delete' || node.type === 'link') len += computePlainLengthInline(node.children)
    else if (node.type === 'image') len += (node.alt || node.url).length
    else if ('value' in node && typeof node.value === 'string') len += node.value.length
  }
  return len
}

function computePlainLengthBlocks(nodes: BlockNode[]): number {
  let len = 0
  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        len += computePlainLengthInline(node.children)
        break
      case 'blockquote':
        len += computePlainLengthBlocks(node.children as BlockNode[])
        break
      case 'list':
        for (const item of node.children) {
          len += computePlainLengthBlocks(item.children as BlockNode[])
        }
        break
      case 'code':
      case 'html':
        len += node.value.length
        break
      case 'table':
        for (const row of node.children as TableRow[]) {
          for (const cell of row.children) {
            len += computePlainLengthInline(cell.children)
          }
        }
        break
      default:
        break
    }
  }
  return len
}

const WIPE_REVEAL_CLASS = 'nv-reveal nv-reveal--wipe'

function renderSlicedText(value: string, ctx: RevealContext | null, keyPrefix: string): ReactNode {
  if (!ctx || !ctx.revealClass || ctx.spans.length === 0) {
    if (ctx) ctx.offset += value.length
    return value
  }

  const base = ctx.offset
  const limit = base + value.length
  ctx.offset = limit

  let cursor = base
  const parts: ReactNode[] = []

  for (const span of ctx.spans) {
    if (span.end <= cursor) continue
    if (span.start >= limit) break

    if (span.start > cursor) {
      parts.push(value.slice(cursor - base, span.start - base))
      cursor = span.start
    }

    const sliceEnd = Math.min(limit, span.end)
    if (sliceEnd > cursor) {
      parts.push(
        <span key={`${keyPrefix}-sp-${span.id}`} className={ctx.revealClass}>
          {value.slice(cursor - base, sliceEnd - base)}
        </span>,
      )
      cursor = sliceEnd
    }
  }

  if (parts.length === 0) return value
  if (cursor < limit) {
    parts.push(value.slice(cursor - base))
  }
  return parts
}

function CodeBlockView({
  lang,
  value,
  renderedValue,
  copyLabel,
  copiedLabel,
}: {
  lang: string | null | undefined
  value: string
  renderedValue?: ReactNode
  copyLabel: string
  copiedLabel: string
}) {
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).catch(() => {})
    }
    postToHost({ type: 'copy_text', messageId: 'code-block', text: value })
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1400)
  }

  return (
    <div className="nv-code-block">
      <div className="nv-code-head">
        <span className="nv-code-lang">{lang?.trim() || 'text'}</span>
        <button type="button" className="nv-icon-btn nv-code-copy-btn" onClick={handleCopy}>
          {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
          <span>{copied ? copiedLabel : copyLabel}</span>
        </button>
      </div>
      <pre className="nv-code-pre">
        <code>{renderedValue ?? value}</code>
      </pre>
    </div>
  )
}

function TableBlockView({
  headerRow,
  bodyRows,
  rowKeyPrefix,
  revealCtx,
  copy,
}: {
  headerRow: TableRow | undefined
  bodyRows: TableRow[]
  rowKeyPrefix: string
  revealCtx: RevealContext | null
  copy: LocaleCopy
}) {
  const [layout, setLayout] = useState<'vertical' | 'horizontal'>('vertical')

  const renderCellContent = (cell: TableCell | undefined, cellKey: string) =>
    cell ? renderInline(cell.children, cellKey, revealCtx) : null

  return (
    <div className="nv-table-wrap">
      <div className="nv-table-head">
        <span className="nv-table-meta">
          <TableIcon size={12} />
          <span>
            {bodyRows.length} {copy.tableRowsUnit}
          </span>
        </span>
        <button
          type="button"
          className="nv-table-toggle-btn"
          onClick={() =>
            setLayout((prev) => (prev === 'vertical' ? 'horizontal' : 'vertical'))
          }
        >
          {layout === 'vertical' ? copy.tableSwitchHorizontal : copy.tableSwitchVertical}
        </button>
      </div>

      {layout === 'vertical' ? (
        bodyRows.length > 0 ? (
          <div className="nv-table-cards">
            {bodyRows.map((row, rIdx) => {
              const firstCell = row.children[0]
              const firstHeader = headerRow?.children[0]
              const restCells = row.children.slice(1)
              return (
                <div key={`${rowKeyPrefix}-c-${rIdx}`} className="nv-table-card">
                  <div className="nv-table-card-title">
                    {firstHeader && restCells.length > 0 && (
                      <span className="nv-table-card-head-key">
                        {renderCellContent(firstHeader, `${rowKeyPrefix}-h0-${rIdx}`)}
                      </span>
                    )}
                    <span className="nv-table-card-head-val">
                      {renderCellContent(firstCell, `${rowKeyPrefix}-r${rIdx}-c0`)}
                    </span>
                  </div>
                  {restCells.length > 0 && (
                    <div className="nv-table-card-rows">
                      {restCells.map((cell, offsetIdx) => {
                        const cIdx = offsetIdx + 1
                        const colHeader = headerRow?.children[cIdx]
                        return (
                          <div key={`${rowKeyPrefix}-r${rIdx}-kv${cIdx}`} className="nv-table-kv">
                            {colHeader && (
                              <span className="nv-table-kv-key">
                                {renderCellContent(colHeader, `${rowKeyPrefix}-hk-${rIdx}-${cIdx}`)}
                              </span>
                            )}
                            <span className="nv-table-kv-val">
                              {renderCellContent(cell, `${rowKeyPrefix}-r${rIdx}-c${cIdx}`)}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          headerRow && (
            <div className="nv-table-cards">
              <div className="nv-table-card">
                <div className="nv-table-card-rows">
                  {headerRow.children.map((cell, cIdx) => (
                    <div key={`${rowKeyPrefix}-h-only-${cIdx}`} className="nv-table-kv">
                      <span className="nv-table-kv-key">
                        {renderCellContent(cell, `${rowKeyPrefix}-ho-${cIdx}`)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )
        )
      ) : (
        <div className="nv-table-scroll">
          <table>
            {headerRow && (
              <thead>
                <tr>
                  {headerRow.children.map((cell, cIdx) => (
                    <th key={`${rowKeyPrefix}-h-c${cIdx}`}>
                      {renderCellContent(cell, `${rowKeyPrefix}-h-c${cIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            {bodyRows.length > 0 && (
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={`${rowKeyPrefix}-r${rIdx}`}>
                    {row.children.map((cell, cIdx) => (
                      <td key={`${rowKeyPrefix}-r${rIdx}-c${cIdx}`}>
                        {renderCellContent(cell, `${rowKeyPrefix}-r${rIdx}-c${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>
      )}
    </div>
  )
}

function renderInline(
  nodes: PhrasingContent[],
  keyPrefix: string,
  revealCtx: RevealContext | null,
): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`
    switch (node.type) {
      case 'text':
        return renderSlicedText(node.value, revealCtx, key)
      case 'inlineCode':
        return <code key={key}>{renderSlicedText(node.value, revealCtx, key)}</code>
      case 'strong':
        return <strong key={key}>{renderInline(node.children, key, revealCtx)}</strong>
      case 'emphasis':
        return <em key={key}>{renderInline(node.children, key, revealCtx)}</em>
      case 'delete':
        return <del key={key}>{renderInline(node.children, key, revealCtx)}</del>
      case 'break':
        return <br key={key} />
      case 'link': {
        const safeHref = sanitizeSafeUrl(node.url)
        if (!safeHref) {
          return <span key={key}>{renderInline(node.children, key, revealCtx)}</span>
        }
        return (
          <a
            key={key}
            href={safeHref}
            rel="noopener noreferrer"
            onClick={(event) => {
              event.preventDefault()
              postToHost({ type: 'open_link', url: safeHref })
            }}
          >
            {renderInline(node.children, key, revealCtx)}
          </a>
        )
      }
      case 'image':
        return <span key={key}>{renderSlicedText(node.alt || node.url, revealCtx, key)}</span>
      default:
        return 'value' in node && typeof node.value === 'string'
          ? renderSlicedText(node.value, revealCtx, key)
          : null
    }
  })
}

function renderBlocks(
  nodes: BlockNode[],
  keyPrefix: string,
  copy: LocaleCopy,
  revealCtx: RevealContext | null,
  tailIndicator: ReactNode = null,
): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`
    const isLastBlock = index === nodes.length - 1
    const attachIndicator = isLastBlock ? tailIndicator : null

    switch (node.type) {
      case 'paragraph':
        return (
          <p key={key}>
            {renderInline(node.children, key, revealCtx)}
            {attachIndicator}
          </p>
        )
      case 'heading': {
        const children = renderInline(node.children, key, revealCtx)
        if (node.depth === 1) return <h1 key={key}>{children}{attachIndicator}</h1>
        if (node.depth === 2) return <h2 key={key}>{children}{attachIndicator}</h2>
        if (node.depth === 3) return <h3 key={key}>{children}{attachIndicator}</h3>
        return <h4 key={key}>{children}{attachIndicator}</h4>
      }
      case 'blockquote':
        return (
          <blockquote key={key}>
            {renderBlocks(node.children as BlockNode[], key, copy, revealCtx, attachIndicator)}
          </blockquote>
        )
      case 'list': {
        const items = node.children.map((item, itemIdx) => {
          const isLastItem = itemIdx === node.children.length - 1
          return (
            <li key={`${key}-${itemIdx}`}>
              {typeof item.checked === 'boolean' && (
                <input type="checkbox" checked={item.checked} readOnly />
              )}
              {renderBlocks(
                item.children as BlockNode[],
                `${key}-${itemIdx}`,
                copy,
                revealCtx,
                isLastItem ? attachIndicator : null,
              )}
            </li>
          )
        })
        return node.ordered ? (
          <ol key={key} start={node.start ?? 1}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        )
      }
      case 'code': {
        const renderedValue = renderSlicedText(node.value, revealCtx, key)
        return (
          <CodeBlockView
            key={key}
            lang={node.lang}
            value={node.value}
            renderedValue={renderedValue}
            copyLabel={copy.actionCopy}
            copiedLabel={copy.actionCopied}
          />
        )
      }
      case 'table': {
        const [headerRow, ...bodyRows] = node.children as TableRow[]
        return (
          <TableBlockView
            key={key}
            headerRow={headerRow}
            bodyRows={bodyRows}
            rowKeyPrefix={key}
            revealCtx={revealCtx}
            copy={copy}
          />
        )
      }
      case 'thematicBreak':
        return <hr key={key} />
      case 'html':
        return (
          <pre key={key} className="nv-code-pre">
            {renderSlicedText(node.value, revealCtx, key)}
          </pre>
        )
      default:
        return null
    }
  })
}

const StaticMarkdownBlock = memo(function StaticMarkdownBlock({
  blockText,
  blockKey,
  copy,
}: {
  blockText: string
  blockKey: string
  copy: LocaleCopy
}) {
  const tree = useMemo(() => parseMarkdown(blockText), [blockText])
  return <>{tree ? renderBlocks(tree.children, blockKey, copy, null) : <p>{blockText}</p>}</>
})

export const MarkdownView = memo(function MarkdownView({
  messageId,
  text,
  streaming,
  copy,
}: {
  messageId: string
  text: string
  streaming: boolean
  copy: LocaleCopy
}) {
  const { displayText, isRevealing } = useSmoothStreamText(
    text,
    streaming,
    messageId,
  )

  const trackerRef = useRef<RevealTracker>({
    tailKey: '',
    lastLen: 0,
    nextId: 1,
    spans: [],
  })

  const settledTree = useMemo(
    () => (isRevealing ? null : parseMarkdown(displayText)),
    [displayText, isRevealing],
  )

  const split = useMemo(
    () => (isRevealing ? splitMarkdownBlocks(displayText) : null),
    [displayText, isRevealing],
  )

  const tailTree = useMemo(() => {
    if (!isRevealing || !split?.activeTail) return null
    return parseMarkdown(stabilizeStreamingMarkdown(split.activeTail))
  }, [isRevealing, split])

  if (!isRevealing) {
    trackerRef.current.lastLen = 0
    trackerRef.current.spans = []
    if (!displayText) return null
    return (
      <div className="nv-md">
        {settledTree ? renderBlocks(settledTree.children, 'md', copy, null) : <p>{displayText}</p>}
      </div>
    )
  }

  const indicator = <span className="nv-stream-orb" aria-hidden="true" />

  if (!displayText) {
    return <div className="nv-md">{indicator}</div>
  }

  const stableBlocks = split?.stableBlocks ?? []
  const activeTail = split?.activeTail ?? ''
  const tailKey = `${messageId}:${stableBlocks.length}`
  const plainLen = tailTree ? computePlainLengthBlocks(tailTree.children) : activeTail.length

  const nowMs = Date.now()
  const tracker = trackerRef.current
  tracker.spans = tracker.spans.filter((sp) => nowMs - sp.bornAt < SPAN_LIFETIME_MS)

  if (tracker.tailKey !== tailKey) {
    const isInitialMountWithLongText = tracker.tailKey === '' && plainLen > 32
    tracker.tailKey = tailKey
    tracker.lastLen = plainLen
    tracker.spans =
      plainLen > 0 && !isInitialMountWithLongText && plainLen <= 40
        ? [{ id: tracker.nextId++, start: 0, end: plainLen, bornAt: nowMs }]
        : []
  } else if (plainLen < tracker.lastLen) {
    tracker.lastLen = plainLen
    tracker.spans = []
  } else if (plainLen > tracker.lastLen) {
    tracker.spans.push({
      id: tracker.nextId++,
      start: tracker.lastLen,
      end: plainLen,
      bornAt: nowMs,
    })
    tracker.lastLen = plainLen
  }

  const revealCtx: RevealContext = {
    spans: tracker.spans,
    revealClass: WIPE_REVEAL_CLASS,
    offset: 0,
  }

  const lastTailNode = tailTree?.children[tailTree.children.length - 1]
  const canInlineIndicator =
    lastTailNode?.type === 'paragraph' ||
    lastTailNode?.type === 'heading' ||
    lastTailNode?.type === 'blockquote' ||
    lastTailNode?.type === 'list'

  return (
    <div className="nv-md">
      {stableBlocks.map((blockText, idx) => (
        <StaticMarkdownBlock
          key={`${messageId}-sb-${idx}`}
          blockKey={`${messageId}-sb-${idx}`}
          blockText={blockText}
          copy={copy}
        />
      ))}
      {tailTree ? (
        <>
          {renderBlocks(
            tailTree.children,
            `${messageId}-tail-${stableBlocks.length}`,
            copy,
            revealCtx,
            canInlineIndicator ? indicator : null,
          )}
          {!canInlineIndicator && indicator}
        </>
      ) : (
        <p>
          {activeTail}
          {indicator}
        </p>
      )}
    </div>
  )
})
