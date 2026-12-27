import './styles/tokens.css'
import './styles/controls.css'
import './styles/chat.css'
import './styles/motion.css'
import './styles/lab.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { LayersIcon, PlusIcon, SendIcon, CloseIcon } from './components/Icons'
import { ImmersiveStageFrame } from './frontend-cards/ImmersiveStageFrame'
import { getStageBundleHost, MAX_STAGE_BUNDLE_ZIP_BYTES } from './frontend-cards/stageBundleHost'
import { mergeStageState } from './frontend-cards/stageProtocol'
import { parseNovexCardZip } from './utils/chatImporter'
import { NvButton, NvNotice, NvSegmented, NvSwitchRow } from './ui/Primitives'
import type { CardImmersiveStage, ChatMessage } from './bridge/protocol'
import { lab as t } from './i18n/lab'
import { stageKvClearScope } from './storage/localDb'

type Preview = { name: string; stage: CardImmersiveStage; key: string; job?: string }
type Control = { landscape?: boolean; keyboard?: boolean }
type Status = { ok: boolean; stageErrors: string[]; name?: string; landscape?: boolean; keyboard?: boolean }
async function report(id: string, result: Status) {
  await fetch('/api/jobs/' + id, { method: 'POST', body: JSON.stringify(result) }).catch(() => {})
}

function Lab() {
  const [current, setCurrent] = useState<Preview>()
  const [orientation, orient] = useState<'portrait' | 'landscape'>('portrait')
  const [keyboard, setKeyboard] = useState(false)
  const [safe, setSafe] = useState(false)
  const [dark, setDark] = useState(false)
  const [signal, setSignal] = useState<string>(t.offline)
  const [errors, setErrors] = useState<string[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [state, setState] = useState<Record<string, unknown>>({})
  const [draft, setDraft] = useState('')
  const [connected, setConnected] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const ready = loaded && connected
  const resetFrame = () => { setConnected(false); setLoaded(false) }
  const [loading, setLoading] = useState(false)
  const [reload, setReload] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const back = useRef<(() => void) | null>(null)
  const registerBack = useCallback((fn: (() => void) | null) => { back.current = fn }, [])
  const [canBack, setCanBack] = useState(false)
  const sequence = useRef(0)
  const log = useRef<HTMLDivElement>(null)
  const pending = useRef<{ id: string; errors: string[] } | null>(null)
  const fail = (text: string) => {
    const short = text.slice(0, 1000)
    setErrors(prev => [short, ...prev].slice(0, 16))
    if (pending.current && pending.current.errors.length < 8) pending.current.errors.push(short)
  }
  const unload = () => {
    sequence.current++
    if (pending.current) void report(pending.current.id, { ok: false, stageErrors: [t.stopped] })
    pending.current = null
    setMessages([]); setState({}); setDraft(''); resetFrame(); setErrors([]); setCurrent(undefined); setLoading(false)
  }

  async function open(file: File | 'sample' | string, control?: Control) {
    if (pending.current) {
      if (typeof file === 'string' && file !== 'sample') void report(file, { ok: false, stageErrors: [t.busy] })
      return
    }
    const job = typeof file === 'string' && file !== 'sample' ? file : undefined
    unload()
    const seq = sequence.current
    if (job) pending.current = { id: job, errors: [] }
    setLoading(true)
    try {
      const source = typeof file === 'string'
        ? new File([await (await fetch(job ? '/api/jobs/' + job : '/api/sample')).blob()], job ? 'preview.novex.zip' : 'sample.html')
        : file
      const html = /\.html?$/i.test(source.name)
      if (source.size > (html ? 16 * 1024 ** 2 : MAX_STAGE_BUNDLE_ZIP_BYTES)) throw Error(t.limit)
      const card = html ? { name: source.name, immersiveStage: { html: await source.text() } }
        : (await parseNovexCardZip(new Uint8Array(await source.arrayBuffer()), source.name))[0]
      if (!card?.immersiveStage?.html.trim()) throw Error(t.invalid)
      const stage: CardImmersiveStage = card.immersiveStage
      if (seq !== sequence.current) {
        if (stage.bundleId) void getStageBundleHost().deleteBundle(stage.bundleId)
        return
      }
      if (control) { orient(control.landscape ? 'landscape' : 'portrait'); setKeyboard(!!control.keyboard) }
      setCurrent({ name: file === 'sample' ? t.sample : card.name, key: crypto.randomUUID(), stage, job })
      setState(stage.initialState ?? {})
    } catch (err) {
      if (seq !== sequence.current) return
      const reason = err instanceof Error && err.message === t.limit ? t.limit : t.invalid
      fail(reason)
      if (job) void report(job, { ok: false, stageErrors: [reason] })
      pending.current = null
    } finally { if (seq === sequence.current) setLoading(false) }
  }

  useEffect(() => {
    const events = new EventSource('/api/events')
    events.onopen = () => setSignal(t.connected)
    events.onerror = () => setSignal(t.offline)
    events.addEventListener('replaced', () => { events.close(); setSignal(t.replaced) })
    events.onmessage = event => {
      const { id, control } = JSON.parse(event.data)
      void open(id, control)
    }
    return () => events.close()
  }, [])
  useEffect(() => () => {
    if (current?.stage.bundleId) void getStageBundleHost().deleteBundle(current.stage.bundleId)
    if (current) void stageKvClearScope(current.key)
  }, [current])
  useEffect(() => {
    if (!current) return
    const timer = window.setTimeout(() => {
      if (!ready) fail(t.issue)
      const job = pending.current
      if (job && job.id === current.job) {
        void report(job.id, { ok: ready && !job.errors.length, stageErrors: job.errors,
          name: current.name.slice(0, 120), landscape: orientation === 'landscape', keyboard })
        pending.current = null
      }
    }, ready ? 550 : 6500)
    return () => window.clearTimeout(timer)
  }, [current, ready, orientation, keyboard, reload])
  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = dark ? 'dark' : 'light'
    root.style.setProperty('--nv-ime-bottom', keyboard ? '214px' : '0px')
    root.style.setProperty('--nv-safe-top', safe ? '38px' : '0px')
    root.style.setProperty('--nv-safe-bottom', safe ? '20px' : '0px')
  }, [dark, keyboard, safe])
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight }, [messages])
  const add = (role: 'user' | 'assistant', content: string, channelId?: string) => setMessages(prev =>
    [...prev.slice(-99), { id: crypto.randomUUID(), parentId: prev.at(-1)?.id ?? null,
      role, content, channelId, createdAtMs: Date.now(), phase: 'done' }])
  const patch = (value: Record<string, unknown>) => setState(prev => mergeStageState(prev, value))
  const reloadStage = () => { resetFrame(); setErrors([]); setReload(n => n + 1) }
  return <div className="lab" onDragOver={e => e.preventDefault()} onDrop={e => {
    e.preventDefault()
    if (e.dataTransfer.files[0]) void open(e.dataTransfer.files[0])
  }}>
    <header className="lab-heading">
      <LayersIcon size={24}/><b>{t.app}</b><h1>{t.title}</h1>
      <span role="status" data-live={signal === t.connected}>{signal}</span>
      <input type="file" hidden ref={input} accept=".zip,.html,.htm" onChange={e => {
        const file = e.target.files?.[0]
        if (file) void open(file)
        e.target.value = ''
      }} />
      <NvButton variant="primary" disabled={loading} onClick={() => input.current?.click()}><PlusIcon/>{t.pick}</NvButton>
    </header>
    <main className="lab-grid">
      <section className="lab-workbench" aria-label={t.stage}>
        <div className="lab-controls">
          <NvSegmented options={[{ id: 'portrait', label: t.portrait }, { id: 'landscape', label: t.landscape }]}
            value={orientation} onChange={orient} />
          <NvButton variant="ghost" disabled={!current} onClick={reloadStage}>{t.replay}</NvButton>
          <NvButton variant="ghost" disabled={!canBack} onClick={() => back.current?.()}>{t.back}</NvButton>
          <NvButton variant="icon" disabled={!current} aria-label={t.exit} onClick={unload}><CloseIcon/></NvButton>
        </div>
        <div className="lab-frame" data-mode={orientation}>
          {current ? <ImmersiveStageFrame key={current.key + reload} visible isolatedPreview stageHtml={current.stage.html}
            bundleId={current.stage.bundleId} stageAssets={current.stage.assets} title={current.name}
            messages={messages} stageState={state} isStreaming={false}
            storageScope={current.key} sessionId={current.key}
            sessionContext={{ sessionId: current.key, sessionTitle: current.name, user: { name: t.user } }}
            onSend={(text, changes, options) => { add('user', text, options?.channelId); if (changes) patch(changes) }}
            onPatchState={patch} onStop={() => setDraft('')} onExit={unload} onCanGoBackChange={setCanBack}
            registerBackTrigger={registerBack} onStageError={fail} onStageReady={() => setConnected(true)} onFirstPaintReady={() => setLoaded(true)} />
            : <div className="lab-empty">
              <span className="lab-symbol"><LayersIcon size={40}/></span>
              <strong>{loading ? t.loading : t.empty}</strong><p>{t.types}</p>
              <NvButton disabled={loading} onClick={() => void open('sample')}>{t.sample}</NvButton>
            </div>}
          {keyboard && <div className="lab-keys">{t.keyboard}</div>}
        </div>
        <div className="lab-caption">{current ? current.name + ' · ' + (ready ? t.ready : t.bridge) : t.idle}</div>
      </section>
      <aside className="lab-panel">
        <div className="lab-strip">
          <NvSwitchRow title={t.safe} checked={safe} onChange={setSafe}/>
          <NvSwitchRow title={t.keyboard} checked={keyboard} onChange={setKeyboard}/>
          <NvSwitchRow title={t.night} checked={dark} onChange={setDark}/>
        </div>
        <h2>{t.log}<small>{messages.length}</small></h2>
        <div className="lab-log" ref={log}>
          {!messages.length && <p>{t.guide}</p>}
          {messages.map(m => <div key={m.id}><b>{m.role === 'user' ? t.user : t.assistant}</b> {m.content}</div>)}
        </div>
        <form onSubmit={e => { e.preventDefault(); if (draft.trim() && current) {
          add('assistant', draft.trim(), messages.at(-1)?.channelId); setDraft('')
        } }}>
          <input className="nv-field-input" aria-label={t.reply} placeholder={t.reply} value={draft} disabled={!current}
            onChange={e => setDraft(e.target.value)} />
          <NvButton type="submit" variant="primary" aria-label={t.send} disabled={!current || !draft.trim()}><SendIcon/></NvButton>
        </form>
        <details open><summary>{t.error} · {errors.length}</summary>
          {errors.length ? errors.map((msg,i) => <NvNotice error key={i}>{msg}</NvNotice>) : <p>{t.clean}</p>}
        </details>
        <details><summary>{t.state}</summary><pre>{JSON.stringify(state, null, 2)}</pre></details>
        <footer><strong>{t.isolated}</strong><p>{t.repeat}</p></footer>
      </aside>
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<Lab/>)
