import { useMemo, useState } from 'react'
import type { ContextCard } from '../bridge/protocol'
import { CloseIcon, PlusIcon, SearchIcon } from '../components/Icons'
import { bookCopy, type BookCopy } from '../i18n/book'
import { artCopy } from '../i18n/folio'
import type { LocaleCopy } from '../i18n/locales'
import type { PreviewController, PreviewControllerSnapshot } from '../preview/mockHost'
import { storySummary } from '../runtime/cardVisibility'
import { NvSheet } from '../ui/Overlay'
import { NvButton, NvSection, NvSegmented, NvSwitchRow } from '../ui/Primitives'
import { same } from './editions'
import { initialFolio, type Folio } from './model'
import { Print } from './Print'
import '../styles/editions.css'

type Props = { sim: PreviewControllerSnapshot; copy: LocaleCopy; controller: PreviewController }
type Version = { card: ContextCard; book?: Folio }
type Decision = 'review' | 'push' | 'remove'
type Filter = 'character' | 'world' | 'all'

function Edition({ card, book, copy, caption }: Version & { copy: LocaleCopy; caption?: string }) {
  const art = useMemo(() => book ?? initialFolio(card), [card, book])
  return <div className="nv-edition">
    <div className="nv-print-wrap"><Print card={card} book={art} page={art.pages[0]} small labels={artCopy(copy)} /></div>
    <div><strong>{card.name}</strong><small>{caption || storySummary(card) ||
      (card.kind === 'world' ? copy.cardTabWorlds : copy.cardTabCharacters)}</small></div>
  </div>
}

function differences(b: BookCopy, local: Version, remote: Version) {
  const a = local.card, z = remote.card
  const changes = [
    (!same(local.book, remote.book) || a.coverUrl !== z.coverUrl) && b.editionArt,
    (a.name !== z.name || a.summary !== z.summary || !same(a.tags, z.tags)) && b.editionAbout,
    (!same(a.modules, z.modules) || a.content !== z.content) && b.editionText,
    !same(a.defaults, z.defaults) && b.editionRules,
    (!same(a.immersiveStage, z.immersiveStage) || !same(a.compatRenderRules, z.compatRenderRules) ||
      a.compatRenderEnabled !== z.compatRenderEnabled) && b.editionOther,
  ].filter(Boolean)
  return changes.length ? changes.join(' · ') + ' ' + b.editionHint : ''
}

/**
 * [设计意图] 故事与卡册分开陈列，读者能认出旧封面，再决定是否取用新版。
 * 对照图使用实际的两份作品，只列出有变化的部分，不在摘录中展示秘密。
 * 从故事移除不同版本或用故事版替换原件都要先说明后果。同步只处理选中的那一张卡。
 * 保存期间锁定选择，失败留在原处重试，已经写过的消息和开局规则不跟着重写。
 */
export function SessionCards({ sim, copy, controller }: Props) {
  const [query, search] = useState('')
  const [filter, choose] = useState<Filter>('all')
  const [panel, set] = useState<{ id: string; action: Decision }>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState(false)
  const [message, tell] = useState('')
  const b = bookCopy(copy), t = artCopy(copy)
  const id = sim.activeSessionId
  const active = sim.activeSessionCards.filter(c => sim.activeMountedCardIds.includes(c.id))
  const q = query.trim().toLowerCase()
  const available = sim.cards.filter(c => !sim.activeMountedCardIds.includes(c.id))
  const list = available.filter(c => (filter === 'all' || filter === c.kind) &&
    (!q || [c.name, storySummary(c), ...(c.tags ?? [])].some(x => x.toLowerCase().includes(q))))
  const open = (key: string, action: Decision) => { warn(false); tell(''); set({ id: key, action }) }
  const close = () => { if (!busy) { warn(false); set(undefined) } }
  const current = active.find(c => c.id === panel?.id)
  const live = sim.cards.find(c => c.id === panel?.id)
  const local = current && { card: current, book: controller.storyBook(current.id) }
  const remote = live && { card: live, book: controller.art.get(live.id) }
  async function save(action: 'toggle' | 'pull' | 'copy' | 'push', key: string) {
    if (busy) return
    wait(true); warn(false); tell('')
    try {
      const ok = action === 'toggle' ? await controller.toggleSessionCard(key, id)
        : action === 'pull' ? await controller.syncSessionCardSnapshot(key, id)
        : action === 'push' ? await controller.pushSessionCardToLibrary(key, id)
        : await controller.saveSessionCardAsNew(key, id)
      if (ok) {
        set(undefined)
        tell(action === 'pull' ? b.syncSaved : action === 'push' ? b.pushSaved : action === 'copy' ? b.copySaved : '')
      } else warn(true)
    } catch { warn(true) } finally { wait(false) }
  }
  const issue = error && <p className="nv-art-error" role="alert">{t.saveError}</p>
  return <NvSection caption={copy.sessionCardsCaption}>
    <div className="nv-story-shelf">
      {active.map(card => {
        const stale = sim.staleMountedCardIds.includes(card.id)
        const missing = !sim.cards.some(c => c.id === card.id)
        return <div className="nv-edition-row" key={card.id}>
          <Edition card={card} book={controller.storyBook(card.id)} copy={copy} caption={missing ? b.orphan : undefined} />
          {missing && <NvButton className="nv-edition-sync" variant="ghost" disabled={busy}
            onClick={() => void save('copy', card.id)}>{b.restoreCopy}</NvButton>}
          {stale && <NvButton className="nv-edition-sync" variant="ghost" disabled={busy}
            onClick={() => open(card.id, 'review')}>{copy.cardUpdateAvailableBadge}</NvButton>}
          <NvButton variant="icon" aria-label={b.removeStory + ' · ' + card.name} disabled={busy}
            onClick={() => stale || missing ? open(card.id, 'remove') : void save('toggle', card.id)}><CloseIcon size={15} /></NvButton>
        </div>
      })}
      {!!active.length && <NvSwitchRow title={copy.cardAutoSyncLibTitle}
        checked={!!sim.activeStorySettings.autoSyncCardToLibrary}
        onChange={autoSyncCardToLibrary => controller.updateSessionStorySettings({ autoSyncCardToLibrary })} />}
      {!panel && issue}
      {message && <p className="nv-reading-help" role="status">{message}</p>}
      {!!available.length && <>
        <label className="nv-card-search">
          <SearchIcon size={16} />
          <input className="nv-card-search-input" value={query} onChange={e => search(e.target.value)}
            placeholder={copy.cardSearchPlaceholder} aria-label={copy.cardSearchPlaceholder} />
        </label>
        <NvSegmented options={[{ id: 'all', label: copy.cardFilterAll }, { id: 'world', label: copy.cardTabWorlds },
          { id: 'character', label: copy.cardTabCharacters }]} value={filter} onChange={choose} />
        <div className="nv-edition-list">
          {list.map(card => <NvButton variant="ghost" className="nv-edition-row" key={card.id} disabled={busy}
            aria-label={b.addStory + ' · ' + card.name} onClick={() => void save('toggle', card.id)}>
            <Edition card={card} book={controller.art.get(card.id)} copy={copy} /><PlusIcon size={17} />
          </NvButton>)}
          {!list.length && <p className="nv-reading-help">{b.noResults}</p>}
        </div>
      </>}
      {!active.length && !available.length && <p className="nv-reading-help">{copy.cardEmptyHint}</p>}
    </div>
    {panel && local && !remote && <NvSheet title={b.removeStory} onClose={close} closeLabel={t.close}>
      <Edition {...local} copy={copy} caption={b.orphan} />
      <p className="nv-reading-help">{b.removeLast}</p>
      {issue}
      <NvButton variant="row" disabled={busy} onClick={() => void save('copy', panel.id)}>{b.restoreCopy}</NvButton>
      <NvButton variant="row" danger disabled={busy} onClick={() => void save('toggle', panel.id)}>{b.removeStory}</NvButton>
      <NvButton variant="row" disabled={busy} onClick={close}>{copy.actionCancel}</NvButton>
    </NvSheet>}
    {panel && local && remote && <NvSheet onClose={close} closeLabel={t.close}
      title={panel.action === 'review' ? copy.cardUpdateAvailableBadge : panel.action === 'push' ? b.confirmReplace : b.removeStory}>
      <div className="nv-compare">
        <div className="nv-edition-pair">
          <Edition {...local} copy={copy} caption={b.thisEdition} />
          <Edition {...remote} copy={copy} caption={b.liveEdition} />
        </div>
        <strong>{differences(b, local, remote)}</strong>
        {issue}
        {panel.action === 'review' ? <>
          <p className="nv-reading-help">{b.syncHint}</p>
          <NvButton variant="primary" wide disabled={busy} onClick={() => void save('pull', panel.id)}>{copy.cardSyncPullFromLibBtn}</NvButton>
          <NvButton variant="row" disabled={busy} onClick={() => void save('copy', panel.id)}>{copy.cardSyncSaveAsNewBtn}</NvButton>
          <NvButton variant="row" disabled={busy} onClick={() => open(panel.id, 'push')}>{copy.cardSyncPushToLibBtn}</NvButton>
        </> : <>
          <p className="nv-reading-help">{panel.action === 'push' ? b.restoreHint : b.unmountHint}</p>
          <NvButton variant="row" danger disabled={busy}
            onClick={() => void save(panel.action === 'push' ? 'push' : 'toggle', panel.id)}>
            {panel.action === 'push' ? b.confirmReplace : b.removeStory}
          </NvButton>
        </>}
        <NvButton variant="row" disabled={busy}
          onClick={() => panel.action === 'push' ? open(panel.id, 'review') : close()}>
          {panel.action === 'review' ? copy.cardSyncCancelBtn : panel.action === 'push' ? b.cancelDecision : copy.actionCancel}
        </NvButton>
      </div>
    </NvSheet>}
  </NvSection>
}
