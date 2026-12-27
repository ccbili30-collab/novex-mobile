import type { CompatRenderRule } from '../bridge/protocol'

export type MessageRenderSegment =
  | { kind: 'markdown'; content: string }
  | { kind: 'html'; html: string }

const MAX_REGEX_PATTERN_LEN = 12_000
const MAX_RULE_INPUT_LEN = 120_000
const MAX_RULE_OUTPUT_LEN = 180_000

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/**
 * Clean-room extractor for SillyTavern character card `extensions.regex_scripts`
 * (display-only rules; `promptOnly` scripts are intentionally ignored).
 */
export function extractCompatRenderRulesFromChara(
  data: Record<string, unknown>,
): CompatRenderRule[] {
  const ext = isRecord(data.extensions) ? data.extensions : null
  const rawList = Array.isArray(ext?.regex_scripts)
    ? ext.regex_scripts
    : Array.isArray(data.regex_scripts)
      ? data.regex_scripts
      : []

  const rules: CompatRenderRule[] = []
  for (const [idx, item] of rawList.entries()) {
    if (!isRecord(item)) continue
    if (item.promptOnly === true) continue
    const findRegex = typeof item.findRegex === 'string' ? item.findRegex.trim() : ''
    const replaceString = typeof item.replaceString === 'string' ? item.replaceString : ''
    if (!findRegex) continue

    // SillyTavern numeric placement convention: 1 = user input, 2 = AI output
    const placement: ('user' | 'assistant')[] = []
    if (Array.isArray(item.placement)) {
      for (const p of item.placement) {
        if (p === 1 || p === 'user') placement.push('user')
        if (p === 2 || p === 'assistant') placement.push('assistant')
      }
    }
    if (placement.length === 0) placement.push('assistant')

    rules.push({
      id:
        typeof item.id === 'string' && item.id.trim()
          ? item.id.trim()
          : `compat-rule-${idx + 1}`,
      name:
        typeof item.scriptName === 'string' && item.scriptName.trim()
          ? item.scriptName.trim()
          : typeof item.name === 'string' && item.name.trim()
            ? item.name.trim()
            : `Rule ${idx + 1}`,
      findRegex,
      replaceString,
      placement: Array.from(new Set(placement)),
      disabled: item.disabled === true,
      markdownOnly: item.markdownOnly === true,
    })
  }
  return rules
}

/**
 * Parses either a JS regex literal string (`/pattern/gimsu`) or a bare pattern.
 */
export function parseRegexLiteral(raw: string): RegExp | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_REGEX_PATTERN_LEN) return null
  try {
    if (trimmed.startsWith('/')) {
      const lastSlash = trimmed.lastIndexOf('/')
      if (lastSlash > 0) {
        const pattern = trimmed.slice(1, lastSlash)
        const rawFlags = trimmed.slice(lastSlash + 1)
        const safeFlags = rawFlags.replace(/[^dgimsuvy]/g, '')
        return new RegExp(pattern, safeFlags || 'g')
      }
    }
    return new RegExp(trimmed, 'g')
  } catch {
    return null
  }
}

/**
 * Applies display-only compatibility render rules. Never mutates stored history
 * or LLM context; runs with size guards so malformed rules cannot freeze mobile.
 */
export function applyCompatRenderRules(
  text: string,
  rules: CompatRenderRule[],
  role: 'user' | 'assistant' = 'assistant',
): string {
  if (!text || rules.length === 0 || text.length > MAX_RULE_INPUT_LEN) return text
  let current = text
  for (const rule of rules) {
    if (rule.disabled || rule.promptOnly) continue
    const targets = rule.placement && rule.placement.length > 0 ? rule.placement : ['assistant']
    if (!targets.includes(role)) continue
    const regex = parseRegexLiteral(rule.findRegex)
    if (!regex) continue
    try {
      const next = current.replace(regex, (fullMatch, ...args) => {
        // Support SillyTavern's `{{match}}` token and `$1..$9` capture groups.
        let out = rule.replaceString.replace(/\{\{match\}\}/gi, fullMatch)
        out = out.replace(/\$(\d+)/g, (_, numStr: string) => {
          const idx = Number(numStr) - 1
          return typeof args[idx] === 'string' ? args[idx] : ''
        })
        return out
      })
      if (next.length <= MAX_RULE_OUTPUT_LEN) {
        current = next
      }
    } catch {
      // Skip failing individual rule without breaking message display
    }
  }
  return current
}

function looksLikeRenderableHtmlBlock(snippet: string): boolean {
  const s = snippet.trim()
  if (s.length < 24) return false
  if (/<!doctype\s+html/i.test(s) || /<html[\s>]/i.test(s)) return true
  if (/<style[\s>]/i.test(s) || /<script[\s>]/i.test(s)) return true
  // Multi-element styled container (e.g. inline status bar without <style>)
  const hasStyledContainer =
    /<(div|section|article|table|details)\b[^>]*\b(style|class)\s*=/i.test(s) &&
    /<\/(div|section|article|table|details)\s*>/i.test(s)
  return hasStyledContainer
}

function looksLikeFencedHtmlWidget(snippet: string): boolean {
  const s = snippet.trim()
  if (s.length < 32) return false
  // Accept full docs, <style>/<script>, <details> panels, or inline-styled container islands
  // while leaving tiny plain HTML code examples (like `<a href="...">Hello</a>`) as code blocks.
  if (
    /<!doctype\s+html/i.test(s) ||
    /<html[\s>]/i.test(s) ||
    /<style[\s>]/i.test(s) ||
    /<script[\s>]/i.test(s) ||
    /<details[\s>]/i.test(s)
  ) {
    return true
  }
  return looksLikeRenderableHtmlBlock(s)
}

const CONTAINER_TAGS = new Set([
  'div',
  'section',
  'article',
  'table',
  'details',
  'main',
  'aside',
  'header',
  'footer',
  'nav',
  'figure',
])

/**
 * Finds the matching closing tag index for a balanced HTML container starting at `openStart`.
 * Returns the index right after `</tag>`, or -1 if unbalanced.
 */
function findBalancedTagEnd(src: string, openStart: number, tagName: string): number {
  const lower = tagName.toLowerCase()
  const tokenRe = new RegExp(`<(\\/)?${lower}\\b[^>]*>`, 'gi')
  tokenRe.lastIndex = openStart
  let depth = 0
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(src)) !== null) {
    const full = m[0]
    const isClose = Boolean(m[1])
    const isSelfClose = /\/\s*>$/.test(full)
    if (isClose) {
      depth -= 1
      if (depth === 0) return tokenRe.lastIndex
    } else if (!isSelfClose) {
      depth += 1
    }
  }
  return -1
}

/**
 * Splits a finished message into ordered Markdown and sandboxed HTML segments.
 * Fast-paths pure text messages with zero allocations when no HTML markers exist.
 * Uses a balanced-tag scanner so arbitrarily nested `<div style="...">` and `<details>`
 * HTML islands render intact without truncating at the first inner `</div>`.
 */
export function splitMessageForFrontendCards(
  rawText: string,
  rules: CompatRenderRule[] = [],
  role: 'user' | 'assistant' = 'assistant',
): MessageRenderSegment[] {
  const transformed =
    rules.length > 0 ? applyCompatRenderRules(rawText, rules, role) : rawText

  if (!transformed.includes('<') && !transformed.includes('```')) {
    return transformed ? [{ kind: 'markdown', content: transformed }] : []
  }

  const segments: MessageRenderSegment[] = []
  let cursor = 0
  let mdStart = 0

  const flushMarkdown = (endIdx: number) => {
    const chunk = transformed.slice(mdStart, endIdx)
    if (chunk.trim()) segments.push({ kind: 'markdown', content: chunk })
  }

  // Scan linearly for:
  // 1) Fenced ```html ... ``` blocks
  // 2) Full <!DOCTYPE html>...</html> or <html>...</html>
  // 3) Optional <style>...</style> followed by a balanced styled container (<div style="...">, <details>, etc.)
  const triggerRe =
    /(```html[ \t]*\r?\n)|(<!doctype\s+html[^>]*>\s*<html\b|<html\b)|(<style\b[^>]*>[\s\S]*?<\/style>\s*)|(<(?:div|section|article|table|details|main|aside|header|footer|nav|figure)\b[^>]*>)/gi

  while (cursor < transformed.length) {
    triggerRe.lastIndex = cursor
    const m = triggerRe.exec(transformed)
    if (!m) break

    const start = m.index

    // Case 1: Fenced ```html block
    if (m[1]) {
      const closeFence = transformed.indexOf('\n```', triggerRe.lastIndex)
      if (closeFence === -1) {
        cursor = triggerRe.lastIndex
        continue
      }
      const end = closeFence + 4
      const inner = transformed.slice(triggerRe.lastIndex, closeFence)
      if (looksLikeFencedHtmlWidget(inner)) {
        flushMarkdown(start)
        segments.push({ kind: 'html', html: inner.trim() })
        mdStart = end
      }
      cursor = end
      continue
    }

    // Case 2: Full HTML document
    if (m[2]) {
      const htmlOpenIdx = transformed.toLowerCase().indexOf('<html', start)
      const end = htmlOpenIdx >= 0 ? findBalancedTagEnd(transformed, htmlOpenIdx, 'html') : -1
      if (end > start) {
        flushMarkdown(start)
        segments.push({ kind: 'html', html: transformed.slice(start, end).trim() })
        mdStart = end
        cursor = end
        continue
      }
      cursor = triggerRe.lastIndex
      continue
    }

    // Case 3: <style>...</style> followed by one or more balanced HTML containers
    if (m[3]) {
      let scan = triggerRe.lastIndex
      let matchedAny = false
      while (scan < transformed.length) {
        const ws = transformed.slice(scan).match(/^\s*/)
        const nextPos = scan + (ws ? ws[0].length : 0)
        const openTag = transformed.slice(nextPos).match(/^<([a-z]+)\b[^>]*>/i)
        if (!openTag || !CONTAINER_TAGS.has(openTag[1].toLowerCase())) break
        const tagEnd = findBalancedTagEnd(transformed, nextPos, openTag[1])
        if (tagEnd <= nextPos) break
        scan = tagEnd
        matchedAny = true
      }
      if (matchedAny) {
        flushMarkdown(start)
        segments.push({ kind: 'html', html: transformed.slice(start, scan).trim() })
        mdStart = scan
        cursor = scan
        continue
      }
      cursor = triggerRe.lastIndex
      continue
    }

    // Case 4: Raw top-level inline-styled container island (<div style="...">...</div> or <details>...)
    if (m[4]) {
      const tagMatch = m[4].match(/^<([a-z]+)\b/i)
      const tagName = tagMatch ? tagMatch[1].toLowerCase() : ''
      const isStyledOrDetails =
        tagName === 'details' || /\b(style|class)\s*=/i.test(m[4])
      if (isStyledOrDetails && tagName) {
        const end = findBalancedTagEnd(transformed, start, tagName)
        if (end > start) {
          const candidate = transformed.slice(start, end)
          if (looksLikeRenderableHtmlBlock(candidate) || tagName === 'details') {
            flushMarkdown(start)
            segments.push({ kind: 'html', html: candidate.trim() })
            mdStart = end
            cursor = end
            continue
          }
        }
      }
      cursor = triggerRe.lastIndex
      continue
    }

    cursor = triggerRe.lastIndex
  }

  // Fallback: if compat rules transformed the entire message into a styled HTML block
  if (segments.length === 0 && transformed !== rawText && looksLikeRenderableHtmlBlock(transformed)) {
    return [{ kind: 'html', html: transformed.trim() }]
  }

  flushMarkdown(transformed.length)
  return segments
}

export function hasFrontendCardSegments(segments: MessageRenderSegment[]): boolean {
  return segments.some((s) => s.kind === 'html')
}

/**
 * Wraps an untrusted HTML/CSS/JS fragment into an isolated srcdoc document
 * with Novex theme CSS variables, auto-height ResizeObserver, and a clean-room
 * interaction shim (`triggerSlash`, `sendMessage`, `NovexCompat.send`, `[data-send]`).
 */
export function buildSandboxSrcDoc(
  htmlFragment: string,
  nonce: string,
  themeVars: Record<string, string>,
): string {
  const safeNonce = JSON.stringify(nonce)
  const cssVarsBlock = Object.entries(themeVars)
    .filter(([k, v]) => /^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && v.trim())
    .map(([k, v]) => `  ${k}: ${v.replace(/[;<>]/g, '')};`)
    .join('\n')

  const injectedHead = `<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style data-novex-host-base>
:root {
${cssVarsBlock}
}
*, *::before, *::after { box-sizing: border-box; }
html {
  margin: 0;
  padding: 0;
  height: auto;
  background: transparent;
}
body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: auto;
  display: flow-root;
  background: transparent;
  color: var(--nv-primary-text, CanvasText);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", sans-serif;
  line-height: 1.55;
  overflow-x: hidden;
  -webkit-font-smoothing: antialiased;
}
img, svg, video, canvas, table { max-width: 100%; }
</style>
<script data-novex-host-shim>
(function(){
  try { Object.defineProperty(window, 'NovexHost', { value: undefined, writable: false, configurable: false }); } catch (e) { try { delete window.NovexHost; } catch (_) {} }
  var NONCE = ${safeNonce};
  var lastH = 0;
  var lastSendAt = 0;
  function post(payload) {
    try { window.parent.postMessage(Object.assign({ nonce: NONCE }, payload), '*'); } catch (e) {}
  }
  function measure() {
    var body = document.body;
    if (!body) return;
    var rectH = body.getBoundingClientRect ? body.getBoundingClientRect().height : 0;
    var h = Math.ceil(Math.max(rectH, body.offsetHeight));
    if (h > 0 && Math.abs(h - lastH) >= 2) {
      lastH = h;
      post({ type: 'novex:resize', height: h });
    }
  }
  function sendText(raw) {
    var text = String(raw || '').trim();
    if (!text) return;
    var now = Date.now();
    if (now - lastSendAt < 350) return;
    lastSendAt = now;
    post({ type: 'novex:send', text: text });
  }
  window.NovexCompat = { send: sendText };
  window.sendMessage = sendText;
  window.triggerSlash = function(cmd) {
    var s = String(cmd || '').trim();
    if (!s) return;
    var m = s.match(/^\\/(?:send|sendas|say|input)\\s+([\\s\\S]+)$/i);
    sendText(m ? m[1] : s.replace(/^\\/[a-z_-]+\\s*/i, ''));
  };
  document.addEventListener('click', function(ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-novex-send],[data-send]') : null;
    if (el) {
      var msg = el.getAttribute('data-novex-send') || el.getAttribute('data-send');
      if (msg) {
        ev.preventDefault();
        sendText(msg);
        return;
      }
    }
    var span = ev.target && ev.target.closest ? ev.target.closest('span,button') : null;
    if (span && span.childElementCount === 0) {
      var label = (span.textContent || '').trim();
      var navMatch = label.match(/^【([^【】]{1,12})】$/);
      if (navMatch && span.parentElement) {
        var cs = window.getComputedStyle(span.parentElement);
        if (cs.display === 'flex' || cs.display === 'inline-flex' || cs.display === 'grid') {
          ev.preventDefault();
          sendText(navMatch[1]);
        }
      }
    }
  }, true);
  document.addEventListener('DOMContentLoaded', function() {
    var spans = document.querySelectorAll('span');
    for (var i = 0; i < spans.length; i++) {
      var sp = spans[i];
      if (sp.childElementCount === 0 && /^【[^【】]{1,12}】$/.test((sp.textContent || '').trim()) && sp.parentElement) {
        var pcs = window.getComputedStyle(sp.parentElement);
        if (pcs.display === 'flex' || pcs.display === 'inline-flex' || pcs.display === 'grid') {
          sp.style.cursor = 'pointer';
        }
      }
    }
  });
  document.addEventListener('toggle', measure, true);
  window.addEventListener('load', measure);
  if (typeof ResizeObserver !== 'undefined') {
    var ro = new ResizeObserver(measure);
    document.addEventListener('DOMContentLoaded', function() {
      if (document.body) ro.observe(document.body);
      measure();
    });
  }
  setTimeout(measure, 60);
  setTimeout(measure, 320);
})();
</script>`

  if (/<head[\s>]/i.test(htmlFragment)) {
    return htmlFragment.replace(/<head([^>]*)>/i, `<head$1>\n${injectedHead}`)
  }
  if (/<html[\s>]/i.test(htmlFragment)) {
    return htmlFragment.replace(/<html([^>]*)>/i, `<html$1>\n<head>${injectedHead}</head>`)
  }
  return `<!DOCTYPE html><html><head>${injectedHead}</head><body>${htmlFragment}</body></html>`
}
