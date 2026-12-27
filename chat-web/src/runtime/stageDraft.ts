import type { CardImmersiveStage, ContextCard, StageAssetEntry } from '../bridge/protocol'
import type { Locale } from '../i18n/locales'
import type { PersistedSessionRecord as Story } from '../storage/localDb'
import type { Commit } from '../folio/commit'
import { newCard } from '../folio/shelf'
import { executeStageBuilderTool } from '../frontend-cards/stageBuilder'
import { commands } from '../i18n/cardCommands'

export type AssetInput = Omit<StageAssetEntry, 'path'> & { name: string }
type Options = { story: Story; cards: readonly ContextCard[]; commit: Commit }
type Stage = CardImmersiveStage | undefined

/** 取当前故事自己在用的版本。助手改卡从哪张进来，就优先操作那张。 */
function mounted({ story, cards }: Options, id: string) {
  if (!story.mountedCardIds?.includes(id)) return
  return story.mountedCardSnapshots?.[id] ?? cards.find(c => c.id === id)
}

export function stageTarget(options: Options) {
  const { story } = options
  if (story.editingCardId) return mounted(options, story.editingCardId)
  const ids = story.mountedCardIds ?? []
  if (ids.length === 1) return mounted(options, ids[0])
  const stages = ids.map(id => mounted(options, id)).filter(c => !!c?.immersiveStage?.html)
  if (stages.length === 1) return stages[0]
}

export async function saveAssets(options: Options, id: string, files: AssetInput[]) {
  const original = mounted(options, id)
  if (!original || !files.length || files.some(f => !f.dataUrl.startsWith('data:'))) return
  const { story, commit } = options
  const assets = { ...original.immersiveStage?.assets }
  const paths = files.map(({ name, ...file }) => {
    const clean = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+/, '').slice(0, 48) || 'img_' + Date.now() + '.jpg'
    let path = 'assets/' + clean
    let i = 1
    while (assets[path] && assets[path].dataUrl !== file.dataUrl) path = 'assets/' + (++i) + '-' + clean
    assets[path] = { ...file, path }
    return path
  })
  const stage = { html: '', ...original.immersiveStage, assets, updatedAtMs: Date.now() }
  const result = await commit({ action: 'stage', original, stage }, story)
  return result.status === 'ok' ? paths : undefined
}

/**
 * [设计意图] 互动页也是卡的内容。先让编辑工具生成草稿，存好再报告写入，错误原样反馈。
 * 只读操作不在卡册留下空白卡。没有选中对象且无法唯一确定时，不许猜测。
 * 默认只改当前故事，用户开启写回时仍要核对原卡版本。撤销记录只对应存过的互动页。
 * 素材和代码走相同的保存入口，不受切到另一段对话的影响。
 */
export async function stageCommand(options: Options, name: string, args: Record<string, unknown>, locale: Locale,
  remember: (id: string, cardId: string, previous: Stage, next: Stage) => void) {
  const { commit, story } = options
  const selected = stageTarget(options)
  const c = commands(locale)
  const reject = (status: 'ambiguous' | 'changed' | 'failed' | 'excerpt') => ({
    failed: true, stepLabel: c.unchanged, stepSummary: c[status],
    resultJson: JSON.stringify({ ok: false, status, error: c[status], saved: false }),
  })
  if (!selected && (story.editingCardId || story.mountedCardIds?.length)) return reject('ambiguous')
  const original = selected ?? newCard({
    name: story.title.trim() || c.unnamed, kind: 'world', content: '', summary: '',
  }, c.chapter)!
  let stage: Stage
  const result = executeStageBuilderTool(name, args, original.immersiveStage, value => { stage = value }, locale)
  if (!stage) return { ...result, failed: JSON.parse(result.resultJson).ok === false }
  const receipt = await commit(selected ? { action: 'stage', original, stage }
    : { action: 'create', card: { ...original, immersiveStage: stage }, mount: true }, story)
  if (receipt.status !== 'ok') return reject(receipt.status)
  remember(story.id, original.id, original.immersiveStage, stage)
  return { ...result, failed: false }
}
