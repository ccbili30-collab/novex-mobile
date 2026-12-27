import type { CardModule, CardSessionDefaults, ContextCard } from '../bridge/protocol'
import type { PersistedSessionRecord } from '../storage/localDb'
import type { Locale } from '../i18n/locales'
import { commands } from '../i18n/cardCommands'
import type { CardOperation, Commit } from '../folio/commit'
import { getCardModules } from '../folio/cardFile'
import { newCard } from '../folio/shelf'
import { blankChapter, firstEmpty, openingRules, withChapter } from '../folio/revision'
import { resolveModuleRouting, storySummary } from './cardVisibility'
import { selectCard, workLibrary } from './cardTarget'

type Args = Record<string, unknown>
type Input = {
  name: string; args: Args; cards: readonly ContextCard[]
  session: PersistedSessionRecord; locale: Locale; commit: Commit
}
const text = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const object = (v: unknown): v is Args => typeof v === 'object' && v !== null && !Array.isArray(v)
const optionalText = (v: unknown) => v === undefined || typeof v === 'string'
function defaults(raw: unknown, base?: CardSessionDefaults) {
  if (raw === undefined) return base
  if (!object(raw)) return null
  const change: CardSessionDefaults = {}
  for (const field of ['textStylePrompt', 'perTurnPrompt'] as const) {
    if (!optionalText(raw[field])) return null
    if (typeof raw[field] === 'string') change[field] = raw[field]
  }
  for (const field of ['diceInjectionEnabled', 'ledgerInjectionEnabled'] as const) {
    if (raw[field] === undefined) continue
    if (typeof raw[field] !== 'boolean') return null
    change[field] = raw[field]
  }
  return openingRules(base, change)
}

function chapter(raw: Args, title: string, prior?: CardModule): CardModule | undefined {
  const body = text(raw.body)
  if (!title || !body) return
  if (raw.triggers !== undefined && (!Array.isArray(raw.triggers) || !raw.triggers.every(t => typeof t === 'string'))) return
  const keys = Array.isArray(raw.triggers) ? raw.triggers.map(text).filter(Boolean) : prior?.triggers
  // 只改正文时原样保留权限。新写的触发词不能在省略方式时变成常驻内容。
  const mode = raw.routing === undefined
    ? (keys?.length && (!prior || raw.triggers !== undefined) ? 'triggered' : prior ? resolveModuleRouting(prior) : 'always')
    : raw.routing
  if (mode !== 'always' && mode !== 'triggered' && mode !== 'manual') return
  if (prior?.routing === 'triggered' && mode !== 'triggered') return
  if (mode === 'triggered' && !keys?.length && (raw.triggers !== undefined || prior?.routing !== 'triggered')) return
  return { id: prior?.id ?? blankChapter().id, title, body, routing: mode,
    ...(mode === 'triggered' && keys?.length ? { triggers: keys } : {}) }
}

/**
 * [设计意图] 助手和手写共用同一次存档、同一个版本判断。
 * 先锁定唯一的卡和章节，再把完整变更交给卡册，等手机回执后才反馈。
 * 改写保留原章节编号、触发条件和排版引用。无法判断对象时不能猜，也不能另建一张顶替。
 * 读取只回传目录和可见简介。正文是否可读仍由每轮用户原话决定。
 */
export async function runCardCommand({ name, args, cards, session, locale, commit }: Input) {
  const c = commands(locale)
  const reply = (result: Args, label: string, summary: string, failed = false) => ({
    resultJson: JSON.stringify(result), stepLabel: label, stepSummary: summary, failed,
  })
  const reject = (status: 'not_found' | 'ambiguous' | 'invalid' | 'excerpt' | 'changed' | 'failed') =>
    reply({ status, error: c[status], saved: false }, c.unchanged, c[status], true)
  const save = async (operation: CardOperation, label: string, result: Args) => {
    const { status, card } = await commit(operation, session)
    if (status !== 'ok') return reject(status)
    if (!card) return reject('failed')
    return reply({ ...result, cardId: card.id, name: card.name, saved: true,
      ...(operation.action === 'edit' && name === 'manage_card_session' ? { summary: storySummary(card) } : {}) },
      label, [card.name, text(args.path)].filter(Boolean).join(' · '))
  }
  if (!optionalText(args.cardName) || !optionalText(args.summary)) return reject('invalid')
  if (name === 'create_card_bulk') {
    const setup = defaults(args.defaults)
    if (setup === null || !Array.isArray(args.modules) || !args.modules.length ||
        (args.mountToSession !== undefined && typeof args.mountToSession !== 'boolean') ||
        (args.kind !== 'world' && args.kind !== 'character')) return reject('invalid')
    const modules: CardModule[] = []
    for (const raw of args.modules) {
      const next = object(raw) ? chapter(raw, text(raw.title)) : undefined
      if (!next) return reject('invalid')
      modules.push(next)
    }
    const card = newCard({ name: text(args.name), kind: args.kind, summary: text(args.summary),
      content: '', modules, defaults: setup }, c.chapter)
    if (!card) return reject('invalid')
    const mount = args.mountToSession !== false
    return save({ action: 'create', card, mount }, c.created,
      { status: 'created', id: card.id, kind: card.kind, moduleCount: modules.length, mounted: mount })
  }

  const requested = text(args.cardName)
  const mounted = session.mountedCardIds ?? []
  const target = selectCard(workLibrary(session, cards), mounted, requested, session.editingCardId)
  const path = text(args.path)
  if (target.status !== 'found') {
    if (target.status === 'ambiguous' || mounted.length || session.editingCardId || name !== 'write_module')
      return reject(target.status)
    const mod = chapter(args, path)
    if (!mod) return reject('invalid')
    const card = newCard({ name: requested || session.title || c.unnamed, kind: 'character',
      summary: '', content: '', modules: [mod] }, c.chapter)
    if (!card) return reject('invalid')
    return save({ action: 'create', card, mount: true }, c.created, { status: 'created_card', card: card.name, path })
  }
  const original = name === 'read_card' ? target.card : cards.find(c => c.id === target.card.id) ?? target.card
  const { id, name: cardName } = original
  const modules = getCardModules(original)
  if (name === 'read_card') {
    return reply({ id, name: cardName, kind: original.kind, summary: storySummary(original),
      defaults: original.defaults ?? null, modules: modules.map(m => ({
        title: m.title, routing: resolveModuleRouting(m), triggers: m.triggers ?? [], chars: m.body.length,
      })) }, c.read, cardName)
  }
  if (name === 'manage_card_session') {
    const action = args.action
    if (action === 'mount' || action === 'unmount') {
      if (action === 'unmount' && !mounted.includes(id)) return reject('not_found')
      const status = action === 'mount' ? 'mounted' : 'unmounted'
      return save({ action, id }, c[status], { status, cardName })
    }
    const setup = defaults(args.defaults, original.defaults)
    if (action !== 'update_meta' || !optionalText(args.name) || setup === null ||
        (!text(args.name) && args.summary === undefined && args.defaults === undefined)) return reject('invalid')
    return save({ action: 'edit', original, change: {
      ...(text(args.name) ? { name: text(args.name) } : {}),
      ...(args.summary !== undefined ? { summary: text(args.summary) } : {}),
      ...(args.defaults !== undefined ? { defaults: setup } : {}),
    } }, c.updated, { status: 'updated' })
  }
  if (!path) return reject('invalid')
  const matches = modules.filter(m => m.title.trim().toLowerCase() === path.toLowerCase())
  if (matches.length > 1) return reject('ambiguous')
  const prior = matches[0]
  if (name === 'delete_module') {
    if (!prior) return reject('not_found')
    return save({ action: 'edit', original, change: withChapter(original, prior.id) }, c.deleted,
      { status: 'deleted', card: cardName, path })
  }
  if (name !== 'write_module') return reject('invalid')
  const empty = firstEmpty(original)
  const next = chapter(args, path, prior ?? empty)
  if (!next) return reject('invalid')
  return save({ action: 'edit', original, change: withChapter(original, next.id, next) }, c.written,
    { status: prior ? 'updated' : 'created', card: cardName, path, routing: next.routing })
}
