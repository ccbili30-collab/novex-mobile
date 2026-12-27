import type { ChatMessage, StageAssetEntry } from '../bridge/protocol'

export const UPDATE_STAGE_STATE_TOOL_DEFINITION = {
  type: 'function' as const,
  function: {
    name: 'update_stage_state',
    description:
      'Update the active interactive immersive stage state with a JSON merge patch. Use `{ "$append": [...] }` to append items to arrays and `{ "$inc": number }` to increment/decrement numbers. Call this whenever events, messages, notifications, or choices change in the stage.',
    parameters: {
      type: 'object',
      properties: {
        patch: {
          type: 'object',
          description: 'Partial JSON state patch to merge into the immersive stage state.',
        },
      },
      required: ['patch'],
    },
  },
}

export interface ExtractedStagePatch {
  cleanText: string
  patch: Record<string, unknown> | null
  hasStateBlock: boolean
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

/**
 * Extracts and strips generic ```` ```novex-state ... ``` ```` JSON blocks from a reply.
 * Keeps normal non-immersive chat text clean and readable; also hides incomplete
 * trailing state fences while streaming.
 */
export function extractStagePatch(rawText: string, streaming = false): ExtractedStagePatch {
  if (!rawText.includes('novex-state')) {
    return { cleanText: rawText, patch: null, hasStateBlock: false }
  }

  let mergedPatch: Record<string, unknown> | null = null
  let hasStateBlock = false

  const closedRe = /```novex-state[ \t]*\r?\n([\s\S]*?)\r?\n```/gi
  let cleanText = rawText.replace(closedRe, (_, body: string) => {
    hasStateBlock = true
    try {
      const parsed: unknown = JSON.parse(body.trim())
      if (isPlainObject(parsed)) {
        mergedPatch = mergedPatch ? mergeStageState(mergedPatch, parsed) : parsed
      }
    } catch {
      // Ignore malformed JSON without breaking readable prose
    }
    return ''
  })

  // While streaming, hide an unclosed trailing ```novex-state block so raw JSON never flickers.
  if (streaming) {
    const openIdx = cleanText.toLowerCase().lastIndexOf('```novex-state')
    if (openIdx >= 0) {
      hasStateBlock = true
      cleanText = cleanText.slice(0, openIdx)
    }
  }

  return {
    cleanText: cleanText.replace(/\n{3,}/g, '\n\n').trim(),
    patch: mergedPatch,
    hasStateBlock,
  }
}

/**
 * Generic recursive state merger for any card-defined stage schema.
 * Supports `{ $append: [...] }` for appending to arrays and `{ $inc: n }` for numeric deltas.
 */
export function mergeStageState(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...base }
  for (const [key, val] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (isPlainObject(val)) {
      if (Array.isArray(val.$append)) {
        const prevArr = Array.isArray(next[key]) ? (next[key] as unknown[]) : []
        next[key] = [...prevArr, ...val.$append]
        continue
      }
      if (typeof val.$inc === 'number' && Number.isFinite(val.$inc)) {
        const prevNum = typeof next[key] === 'number' && Number.isFinite(next[key]) ? (next[key] as number) : 0
        next[key] = prevNum + val.$inc
        continue
      }
      const prevObj = isPlainObject(next[key]) ? (next[key] as Record<string, unknown>) : {}
      next[key] = mergeStageState(prevObj, val)
      continue
    }
    next[key] = val
  }
  return next
}

/**
 * Accumulates two unevaluated stage patches without collapsing `$append` or `$inc`
 * into plain arrays/numbers, so local UI patches never overwrite base arrays.
 */
export function accumulateStagePatch(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...prev }
  for (const [key, val] of Object.entries(next)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    const existing = out[key]
    if (isPlainObject(val)) {
      if (Array.isArray(val.$append)) {
        if (isPlainObject(existing) && Array.isArray(existing.$append)) {
          out[key] = { $append: [...existing.$append, ...val.$append] }
        } else if (Array.isArray(existing)) {
          out[key] = [...existing, ...val.$append]
        } else {
          out[key] = { $append: [...val.$append] }
        }
        continue
      }
      if (typeof val.$inc === 'number' && Number.isFinite(val.$inc)) {
        if (isPlainObject(existing) && typeof existing.$inc === 'number') {
          out[key] = { $inc: existing.$inc + val.$inc }
        } else if (typeof existing === 'number') {
          out[key] = existing + val.$inc
        } else {
          out[key] = { $inc: val.$inc }
        }
        continue
      }
      out[key] = isPlainObject(existing) ? accumulateStagePatch(existing, val) : val
      continue
    }
    out[key] = val
  }
  return out
}

/**
 * Deterministically computes the active stage state along the current message branch,
 * replaying both user and assistant `stageStatePatch` (from native tool calls or
 * stage send actions) as well as fallback ` ```novex-state ` blocks in exact
 * chronological order, then applying pure-local UI overrides.
 */
export function resolveActiveStageState(
  initialState: Record<string, unknown> | undefined,
  activeMessages: ChatMessage[],
  localOverrides?: Record<string, unknown>,
): Record<string, unknown> {
  let state: Record<string, unknown> = initialState ? mergeStageState({}, initialState) : {}
  for (const msg of activeMessages) {
    if (msg.stageStatePatch && isPlainObject(msg.stageStatePatch)) {
      state = mergeStageState(state, msg.stageStatePatch)
    }
    if (msg.role === 'assistant' && msg.content) {
      const { patch } = extractStagePatch(msg.content, false)
      if (patch) state = mergeStageState(state, patch)
    }
  }
  if (localOverrides && Object.keys(localOverrides).length > 0) {
    state = mergeStageState(state, localOverrides)
  }
  return state
}

/**
 * Slices a stage state object for the active memory channel before feeding it to the LLM:
 * - Strips internal host-tracking keys prefixed with `__`.
 * - If `state.private` is a plain object keyed by channel/character ID (e.g. `char:linye` or `linye`),
 *   keeps ONLY entries visible to the resolved `visibleChannels` set (or all entries for wildcard `'*'`).
 */
export function filterStageStateForChannel(
  state: Record<string, unknown>,
  channelId?: string | null,
  visibleChannels?: readonly string[] | null,
): Record<string, unknown> {
  const selfChannel = typeof channelId === 'string' && channelId.trim() ? channelId.trim() : 'public'
  const cleanedVis = (visibleChannels ?? []).map((c) => c.trim()).filter(Boolean)
  const isWildcard = cleanedVis.includes('*')
  const visibleSet: ReadonlySet<string> | null = isWildcard
    ? null
    : cleanedVis.length > 0
      ? new Set([...cleanedVis, selfChannel])
      : selfChannel === 'public'
        ? new Set(['public'])
        : new Set(['public', selfChannel])

  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(state)) {
    if (key.startsWith('__')) continue
    if (key === 'private') {
      if (visibleSet === null) {
        if (isPlainObject(val) && Object.keys(val).length > 0) out.private = val
        else if (!isPlainObject(val) && val !== undefined) out.private = val
      } else if (isPlainObject(val)) {
        const filteredPrivate: Record<string, unknown> = {}
        for (const [privKey, privVal] of Object.entries(val)) {
          const cleanKey = privKey.trim()
          if (!cleanKey) continue
          if (visibleSet.has(cleanKey) || visibleSet.has(`char:${cleanKey}`)) {
            filteredPrivate[cleanKey] = privVal
          }
        }
        if (Object.keys(filteredPrivate).length > 0) {
          out.private = filteredPrivate
        }
      }
      // Non-plain `private` values (arrays/primitives/null) are dropped for scoped channels.
      continue
    }
    out[key] = val
  }
  return out
}

/**
 * Sanitizes a stage state patch before applying/committing it during a channel-scoped turn:
 * - When `visibleSet` is null/undefined (wildcard `'*'` or unfiltered), allows all keys.
 * - Otherwise, strips any key inside `patch.private` that is not present in `visibleSet`
 *   (matching either `key` or `char:${key}`), and blocks non-plain `private` values so
 *   a scoped channel cannot overwrite or bypass `state.private`.
 */
export function sanitizeStagePatchForChannel(
  patch: Record<string, unknown>,
  visibleSet: ReadonlySet<string> | null | undefined,
): { patch: Record<string, unknown>; blockedPrivateKeys: string[] } {
  const blockedPrivateKeys: string[] = []
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
    if (key === 'private' && visibleSet != null) {
      if (!isPlainObject(val)) {
        blockedPrivateKeys.push('private')
        continue
      }
      const allowedPrivate: Record<string, unknown> = {}
      for (const [privKey, privVal] of Object.entries(val)) {
        const cleanKey = privKey.trim()
        if (!cleanKey) continue
        if (visibleSet.has(cleanKey) || visibleSet.has(`char:${cleanKey}`)) {
          allowedPrivate[cleanKey] = privVal
        } else {
          blockedPrivateKeys.push(cleanKey)
        }
      }
      if (Object.keys(allowedPrivate).length > 0) {
        out.private = allowedPrivate
      }
      continue
    }
    out[key] = val
  }
  return { patch: out, blockedPrivateKeys }
}

/**
 * Wraps a card-provided full-screen stage HTML document inside an isolated sandbox
 * with Novex CSS theme variables and the generic `window.NovexStage` bridge.
 */
export function buildStageSrcDoc(
  stageHtml: string,
  nonce: string,
  themeVars: Record<string, string>,
  assets?: Record<string, StageAssetEntry>,
): string {
  const safeNonce = JSON.stringify(nonce)
  const assetMap: Record<string, string> = {}
  let resolvedHtml = stageHtml
  if (assets) {
    for (const [rawKey, entry] of Object.entries(assets)) {
      if (!entry || typeof entry.dataUrl !== 'string' || !entry.dataUrl.startsWith('data:')) continue
      const normKey = rawKey.replace(/^\/+/, '')
      assetMap[normKey] = entry.dataUrl
      if (normKey.startsWith('assets/')) {
        assetMap[normKey.slice('assets/'.length)] = entry.dataUrl
      }
      // Rewrite direct HTML/CSS references like src="assets/foo.jpg" or url('assets/foo.jpg')
      const escapedKey = normKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const attrRe = new RegExp(`(["'(])(?:\\.\\/|\\/)?${escapedKey}\\1`, 'g')
      resolvedHtml = resolvedHtml.replace(attrRe, (_, q: string) => `${q}${entry.dataUrl}${q}`)
    }
  }
  const safeAssetsJson = JSON.stringify(assetMap)
  const cssVarsBlock = Object.entries(themeVars)
    .filter(([k, v]) => /^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && v.trim())
    .map(([k, v]) => `  ${k}: ${v.replace(/[;<>]/g, '')};`)
    .join('\n')

  const injectedHead = `<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none';" />
<style data-novex-stage-vars>
:root {
${cssVarsBlock}
}
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  -webkit-font-smoothing: antialiased;
}
</style>
<script data-novex-stage-bridge>
(function(){
  try { Object.defineProperty(window, 'NovexHost', { value: undefined, writable: false, configurable: false }); } catch (e) { try { delete window.NovexHost; } catch (_) {} }
  var NONCE = ${safeNonce};
  var latest = { messages: [], state: {}, isStreaming: false, safeArea: { top: 0, bottom: 0 } };
  var listeners = [];
  var backListeners = [];
  var storagePending = Object.create(null);
  var storageSeq = 0;
  function post(payload) {
    try { window.parent.postMessage(Object.assign({ nonce: NONCE }, payload), '*'); } catch (e) {}
  }
  function storageCall(op, key, value) {
    return new Promise(function(resolve, reject) {
      var reqId = 'st-' + (++storageSeq) + '-' + Date.now();
      var timer = setTimeout(function() {
        if (storagePending[reqId]) {
          delete storagePending[reqId];
          reject(new Error('NovexStage.storage timeout (result unknown): ' + op));
        }
      }, 10000);
      storagePending[reqId] = {
        resolve: function(v) { clearTimeout(timer); resolve(v); },
        reject: function(err) { clearTimeout(timer); reject(err); }
      };
      try {
        window.parent.postMessage({ nonce: NONCE, type: 'novex:stage_storage_req', reqId: reqId, op: op, key: key, value: value }, '*');
      } catch (err) {
        delete storagePending[reqId];
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err || 'postMessage failed')));
      }
    });
  }
  function applyInsets(vars) {
    if (!vars || typeof vars !== 'object') return;
    var root = document.documentElement;
    Object.keys(vars).forEach(function(k){
      if (/^--[a-z0-9-]+$/i.test(k) && typeof vars[k] === 'string') {
        root.style.setProperty(k, vars[k]);
      }
    });
  }
  var ASSETS = ${safeAssetsJson};
  window.NovexStage = {
    getState: function() { return latest; },
    assetUrl: function(path) {
      var clean = String(path || '').replace(/^\\.?\\/+/, '');
      return ASSETS[clean] || ASSETS['assets/' + clean] || path;
    },
    onUpdate: function(fn) {
      if (typeof fn !== 'function') return function(){};
      listeners.push(fn);
      try { fn(latest); } catch (e) { post({ type: 'novex:stage_error', message: String(e && e.message || e) }); }
      return function() {
        var i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    onBack: function(fn) {
      if (typeof fn !== 'function') return function(){};
      backListeners.push(fn);
      return function() {
        var i = backListeners.indexOf(fn);
        if (i >= 0) backListeners.splice(i, 1);
      };
    },
    setCanGoBack: function(canGoBack) {
      post({ type: 'novex:stage_can_go_back', canGoBack: Boolean(canGoBack) });
    },
    setStatusBarStyle: function(style) {
      if (style === 'light' || style === 'dark') {
        post({ type: 'novex:stage_status_bar', style: style });
      }
    },
    send: function(text, patch, options) {
      var s = String(text || '').trim();
      if (!s) return;
      var payload = { type: 'novex:stage_send', text: s };
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
        payload.patch = patch;
      }
      if (options && typeof options === 'object' && !Array.isArray(options)) {
        if (typeof options.channelId === 'string' && options.channelId.trim()) {
          payload.channelId = options.channelId.trim();
        }
        if (Array.isArray(options.visibleChannels)) {
          payload.visibleChannels = options.visibleChannels
            .map(function(c) { return String(c || '').trim(); })
            .filter(Boolean);
        }
      }
      post(payload);
    },
    patchState: function(patch) {
      if (patch && typeof patch === 'object' && !Array.isArray(patch)) {
        post({ type: 'novex:stage_patch', patch: patch });
      }
    },
    storage: {
      get: function(key) { return storageCall('get', String(key || '')); },
      set: function(key, value) { return storageCall('set', String(key || ''), value); },
      remove: function(key) { return storageCall('remove', String(key || '')); },
      keys: function(prefix) { return storageCall('keys', typeof prefix === 'string' ? prefix : ''); },
      clear: function() { return storageCall('clear', ''); }
    },
    media: {
      generateImage: function(params) { return new Promise(function(resolve, reject) { var reqId = 'cap-' + (++storageSeq) + '-' + Date.now(); storagePending[reqId] = { resolve: resolve, reject: reject }; post({ type: 'novex:stage_capability_req', reqId: reqId, cap: 'media.generateImage', params: params || {} }); }); }
    },
    voice: {
      speak: function(params) { return new Promise(function(resolve, reject) { var reqId = 'cap-' + (++storageSeq) + '-' + Date.now(); storagePending[reqId] = { resolve: resolve, reject: reject }; post({ type: 'novex:stage_capability_req', reqId: reqId, cap: 'voice.speak', params: params || {} }); }); },
      synthesize: function(params) { return new Promise(function(resolve, reject) { var reqId = 'cap-' + (++storageSeq) + '-' + Date.now(); storagePending[reqId] = { resolve: resolve, reject: reject }; post({ type: 'novex:stage_capability_req', reqId: reqId, cap: 'voice.synthesize', params: params || {} }); }); },
      stop: function() { return new Promise(function(resolve, reject) { var reqId = 'cap-' + (++storageSeq) + '-' + Date.now(); storagePending[reqId] = { resolve: resolve, reject: reject }; post({ type: 'novex:stage_capability_req', reqId: reqId, cap: 'voice.stop', params: {} }); }); }
    },
    session: {
      getSettings: function() { return new Promise(function(resolve, reject) { var reqId = 'cap-' + (++storageSeq) + '-' + Date.now(); storagePending[reqId] = { resolve: resolve, reject: reject }; post({ type: 'novex:stage_capability_req', reqId: reqId, cap: 'session.getSettings', params: {} }); }); },
      updateSettings: function(patch) { return new Promise(function(resolve, reject) { var reqId = 'cap-' + (++storageSeq) + '-' + Date.now(); storagePending[reqId] = { resolve: resolve, reject: reject }; post({ type: 'novex:stage_capability_req', reqId: reqId, cap: 'session.updateSettings', params: patch || {} }); }); }
    },
    stop: function() { post({ type: 'novex:stage_stop' }); },
    exit: function() { post({ type: 'novex:stage_exit' }); }
  };
  window.addEventListener('error', function(ev) {
    if (ev.target && ev.target !== window) {
      var resource = ev.target.getAttribute && (ev.target.getAttribute('src') || ev.target.getAttribute('href'));
      post({ type: 'novex:stage_error', message: 'Resource failed: ' + String(resource || ev.target.nodeName).split('?')[0].slice(0, 240) });
      return;
    }
    post({
      type: 'novex:stage_error',
      message: String(ev.message || 'Script error'),
      line: typeof ev.lineno === 'number' ? ev.lineno : 0,
      col: typeof ev.colno === 'number' ? ev.colno : 0
    });
  }, true);
  window.addEventListener('unhandledrejection', function(ev) {
    var reason = ev.reason;
    var msg = reason && reason.message ? String(reason.message) : String(reason || 'Unhandled promise rejection');
    post({ type: 'novex:stage_error', message: msg, line: 0, col: 0 });
  });
  window.addEventListener('message', function(ev) {
    if (ev.source !== window.parent) return;
    var d = ev.data;
    if (!d || d.nonce !== NONCE) return;
    if (d.type === 'novex:stage_update') {
      latest = d.payload || latest;
      for (var i = 0; i < listeners.length; i++) {
        try { listeners[i](latest); } catch (e) { post({ type: 'novex:stage_error', message: String(e && e.message || e) }); }
      }
    } else if (d.type === 'novex:stage_insets') {
      applyInsets(d.vars);
    } else if ((d.type === 'novex:stage_storage_res' || d.type === 'novex:stage_capability_res') && typeof d.reqId === 'string') {
      var pending = storagePending[d.reqId];
      if (pending) {
        delete storagePending[d.reqId];
        if (d.ok) pending.resolve(d.value);
        else pending.reject(new Error(String(d.error || 'Storage request failed')));
      }
    } else if (d.type === 'novex:stage_back') {
      for (var j = backListeners.length - 1; j >= 0; j--) {
        try {
          if (backListeners[j]() === true) return;
        } catch (e) {}
      }
    }
  });
  post({ type: 'novex:stage_ready' });
})();
</script>`

  if (/<head[\s>]/i.test(resolvedHtml)) {
    return resolvedHtml.replace(/<head([^>]*)>/i, `<head$1>\n${injectedHead}`)
  }
  if (/<html[\s>]/i.test(resolvedHtml)) {
    return resolvedHtml.replace(/<html([^>]*)>/i, `<html$1>\n<head>${injectedHead}</head>`)
  }
  return `<!DOCTYPE html><html><head>${injectedHead}</head><body>${resolvedHtml}</body></html>`
}
