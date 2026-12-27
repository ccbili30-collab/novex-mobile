import { getNovexStage, loadStageJsonStrict, saveStageJson, type NovexStageSnapshot } from './novexBridge'

const root = document.getElementById('app')!
root.style.cssText = [
  'display:flex',
  'flex-direction:column',
  'height:100dvh',
  'padding:calc(var(--nv-safe-top, 0px) + 16px) 16px calc(max(var(--nv-ime-bottom, 0px), var(--nv-safe-bottom, 0px)) + 16px)',
  'font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif',
  'background:var(--nv-canvas,#f6f7f9)',
  'color:var(--nv-primary-text,#18181b)',
  'box-sizing:border-box',
  'gap:12px',
].join(';')

root.innerHTML = `
  <h2 id="title" style="margin:0;font-size:18px;">{{CARD_NAME}}</h2>
  <div id="info" style="font-size:13px;opacity:0.75;">正在连接 Novex 宿主…</div>
  <div style="display:flex;gap:8px;">
    <button id="saveBtn" style="padding:8px 14px;border-radius:10px;border:0;background:var(--nv-accent,#2563eb);color:#fff;">测试按对话存档 +1</button>
    <button id="sayBtn" style="padding:8px 14px;border-radius:10px;border:1px solid rgba(0,0,0,0.15);background:var(--nv-surface,#fff);color:inherit;">向宿主发消息</button>
  </div>
`

const titleEl = document.getElementById('title')!
const infoEl = document.getElementById('info')!
const saveBtn = document.querySelector<HTMLButtonElement>('#saveBtn')!
const sayBtn = document.getElementById('sayBtn')!

let count = 0
let loaded = false
let notice = ''
const saveLabel = saveBtn.textContent
saveBtn.disabled = true

function render(snapshot?: NovexStageSnapshot) {
  const ctx = snapshot?.sessionContext
  if (ctx?.character?.name) titleEl.textContent = ctx.character.name
  infoEl.textContent = `对话：${snapshot?.sessionId || '独立预览'} · 用户：${ctx?.user?.name || '我'} · 存档计数：${loaded ? count : "—"} ${notice}`
}

async function readCounter() {
  saveBtn.disabled = true
  notice = '正在读取存档…'
  render(getNovexStage()?.getState())
  try {
    const saved = await loadStageJsonStrict<{ count: number }>('demo/counter')
    if (saved !== undefined && !Number.isSafeInteger(saved.count)) throw Error('Invalid counter')
    count = saved?.count ?? 0
    loaded = true
    notice = ''
    saveBtn.textContent = saveLabel
  } catch {
    notice = '读取失败，未改动存档。'
    saveBtn.textContent = '重新读取'
  } finally {
    render(getNovexStage()?.getState())
    saveBtn.disabled = false
  }
}

saveBtn.addEventListener('click', async () => {
  if (saveBtn.disabled) return
  if (!loaded) return readCounter()
  saveBtn.disabled = true
  try {
    if (!await saveStageJson('demo/counter', { count: count + 1 })) throw Error('Save failed')
    count += 1
    notice = ''
  } catch {
    loaded = false
    notice = '无法确认已保存，请重新读取。'
    saveBtn.textContent = '重新读取'
  } finally {
    render(getNovexStage()?.getState())
    saveBtn.disabled = false
  }
})

sayBtn.addEventListener('click', () => {
  getNovexStage()?.send('你好，这是来自多文件前端卡的一条测试消息。')
})

const stage = getNovexStage()
if (stage?.storage) {
  stage.setStatusBarStyle('dark')
  stage.onUpdate(render)
  void readCounter()
} else {
  notice = '请在诺文或本机测试平台中打开。'
  render()
}
