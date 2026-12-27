import { expect, it, vi } from 'vitest'
import { runCardCommand } from './cardCommands'
import { selectCard, watchCardTurn } from './cardTarget'
import { storySummary } from './cardVisibility'
import type { PersistedSessionRecord as Story } from '../storage/localDb'
import { newCard, ArtShelf } from '../folio/shelf'
import { commitCard, type Commit } from '../folio/commit'
import { cloneCardSnapshot } from './memoryRouter'
import { executeGenerateImageTool } from './imageToolExecutor'

function fixture(summary = '') {
  const make = (body: string) => newCard({ kind: 'character', name: '同名', summary, content: '',
    modules: [{ id: 'letter', title: '来信', routing: 'triggered', triggers: ['槐花'], body }] }, '设定')!
  const a = make('甲'), b = make('乙')
  let cards = [a, b]
  const ids = cards.map(c => c.id)
  const story: Story = { id: 'test', title: 'test', config: { modelName: '', systemPrompt: '',
    temperature: 0, maxContextMessages: 12, showUsageMeta: false }, messages: [], activeLeafId: null,
    preferredChildByParent: {}, updatedAtMs: 0, editingCardId: b.id, mountedCardIds: ids,
    mountedCardSnapshots: { [a.id]: cloneCardSnapshot(a), [b.id]: cloneCardSnapshot(b) } }
  const other = { ...story, id: 'other' }
  const save = vi.fn(async () => ({ ok: true as boolean }))
  const art = new ArtShelf()
  const commit: Commit = (op, current) => commitCard({
    cards: () => cards, art, stories: [story, other], save, publish: updated => { cards = updated },
  }, op, current)
  const call = (name: string, args: Record<string, unknown> = {}) =>
    runCardCommand({ name, args, session: story, locale: 'zh', cards, commit })
  return { a, b, ids, story, other, call, save, commit, cards: () => cards }
}
const address = { cardName: '同名', path: '来信' }
const write = { ...address, body: '丙' }

it('edits only the chosen namesake, keeps the trigger and leaves every other story alone', async () => {
  const { a, b, cards, story, other, call } = fixture()
  const result = await call('write_module', write)
  expect(JSON.parse(result.resultJson)).toMatchObject({ status: 'updated', saved: true, cardId: b.id })
  expect(cards()[0]).toEqual(a)
  expect(cards()[1].modules).toEqual([{ ...b.modules![0], body: '丙' }])
  expect(story.mountedCardSnapshots![b.id]).toEqual(cards()[1])
  expect(other.mountedCardSnapshots![b.id]).toEqual(b)
  expect((await call('delete_module', { path: '来信' })).failed).toBe(false)
  expect(cards()[0]).toEqual(a)
  expect(cards()[1].content).toBe('')
  expect(cards()[1].modules![0].body).toBe('')
  expect(other.mountedCardSnapshots![b.id]).toEqual(b)
})

it('never guesses from order, creates a substitute or edits all matches when ambiguous', async () => {
  const { a, b, cards, story, ids, call, save } = fixture()
  story.editingCardId = undefined
  expect(selectCard(cards(), ids, a.id).card).toBe(a)
  expect(selectCard(cards(), [a.id], a.name).card).toBe(a)
  for (const name of ['write_module', 'delete_module', 'manage_card_session', 'read_card']) {
    for (const cardName of [undefined, '同名']) {
      const receipt = await call(name, { ...write, cardName, action: 'update_meta', name: '错' })
      expect(JSON.parse(receipt.resultJson)).toMatchObject({ status: 'ambiguous', saved: false })
    }
  }
  expect((await call('write_module', { ...write, cardName: '错' })).failed).toBe(true)
  expect(save).not.toHaveBeenCalled()
  expect(cards()).toEqual([a, b])
  expect((await call('write_module', { ...write, cardName: b.id })).failed).toBe(false)
})
it('keeps protected excerpts out of assistant results, refuses to reveal or downgrade them', async () => {
  const { call, save, cards, b } = fixture('乙')
  expect(storySummary(b)).toBe('')
  expect((await call('read_card', { cardName: '同名' })).resultJson).not.toContain('乙')
  for (const [tool, args] of [['write_module', write], ['delete_module', address],
    ['write_module', { ...write, routing: 'always' }]] as const) {
    const receipt = await call(tool, args)
    expect(receipt.failed).toBe(true)
    expect(receipt.resultJson).not.toContain('乙')
  }
  expect(save).not.toHaveBeenCalled()
  expect(cards()[1]).toEqual(b)
})
it('waits for storage and reports no successful write on failure, including creation and removal', async () => {
  const { call, save, cards, b, story } = fixture()
  let finish!: (v: { ok: boolean }) => void
  save.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const update = call('write_module', write)
  expect(cards()[1]).toEqual(b)
  finish({ ok: false })
  expect((await update).failed).toBe(true)
  save.mockResolvedValue({ ok: false })
  for (const [name, args] of [['manage_card_session', { action: 'unmount' }], ['delete_module', address],
    ['create_card_bulk', { name: '春', kind: 'world', modules: [{ title: '花', body: '梅' }] }]] as const) {
    expect((await call(name, args)).failed).toBe(true)
  }
  expect(cards()).toHaveLength(2)
  expect(story.mountedCardSnapshots![b.id]).toEqual(b)
  expect(story.editingCardId).toBe(b.id)
  expect(save).toHaveBeenCalledTimes(4)
})
it('sends an uncommitted portrait only to chat and never calls generation on ambiguous names', async () => {
  const { ids, cards, b } = fixture()
  const onSetCardCover = vi.fn(async () => false)
  const generateFn = vi.fn(async () => ({ ok: true as const, dataUrl: 'data:image/png;base64,YQ==' }))
  const input = { args: { prompt: '海边', target: 'card_cover', cardName: '同名' },
    cards: cards(), mountedCardIds: ids, locale: 'zh' as const, allocateId: () => 'pic', generateFn,
    onSetCardCover, onSaveStageAsset: () => null }
  expect(JSON.parse((await executeGenerateImageTool(input)).resultJson).status).toBe('ambiguous')
  expect(generateFn).not.toHaveBeenCalled()
  const result = await executeGenerateImageTool({ ...input, editingCardId: b.id })
  expect(JSON.parse(result.resultJson).saved).toBe(false)
  expect(result.chatAttachment?.kind).toBe('image')
  expect(onSetCardCover).toHaveBeenCalledWith(b.id, expect.any(String))
})

it('resolves a selected title before a different card ID and never transfers a pending command', async () => {
  const { story, a, b, cards, save, commit } = fixture()
  const collision = { ...a, id: b.name }
  expect(selectCard([b, collision], [b.id], b.name, b.id).card).toBe(b)
  expect(selectCard([b, collision], [], b.name).status).toBe('ambiguous')
  const turn = watchCardTurn(story, cards, commit, () => true)
  story.mountedCardIds = [a.id]
  story.editingCardId = undefined
  expect(turn.valid()).toBe(false)
  const result = await runCardCommand({ name: 'write_module', args: write,
    session: story, cards: cards(), locale: 'zh', commit: turn.commit })
  expect(result.failed).toBe(true)
  expect(save).not.toHaveBeenCalled()
  expect(cards()).toEqual([a, b])
})
it('rechecks selection when the queued storage operation starts but allows its own consecutive changes', async () => {
  const { story, a, b, cards, commit } = fixture()
  const turn = watchCardTurn(story, cards, commit, () => true)
  const edit = (body: string, guarded: Commit) => runCardCommand({ name: 'write_module', args: { ...write, body },
    session: story, cards: cards(), locale: 'zh', commit: guarded })
  expect((await edit('三', turn.commit)).failed).toBe(false)
  expect((await edit('四', turn.commit)).failed).toBe(false)
  const late = watchCardTurn(story, cards, async (op, session, validate) => {
    story.editingCardId = a.id
    if (!validate?.()) return { status: 'changed' }
    return commit(op, session)
  }, () => true)
  expect((await edit('五', late.commit)).failed).toBe(true)
  expect(cards()[0]).toEqual(a)
  expect(cards()[1].id).toEqual(b.id)
  expect(cards()[1].modules![0].body).toBe('四')
})

it('saves interactive changes only in the selected story unless write-back is explicitly on', async () => {
  const { stageCommand, saveAssets } = await import('./stageDraft')
  const { story, other, a, b, cards, save, commit } = fixture()
  const options = { story, cards: cards(), commit }
  const remember = vi.fn()
  const edit = (content: string) => stageCommand(options, 'stage_write_file',
    { path: 'stage/index.html', content }, 'zh', remember)
  const scene = () => story.mountedCardSnapshots![b.id].immersiveStage
  expect((await edit('<div>一</div>')).failed).toBe(false)
  expect(scene()?.html).toContain('一')
  expect(other.mountedCardSnapshots![b.id].immersiveStage).toBeUndefined()
  expect(cards()[1].immersiveStage).toBeUndefined()
  const picture = [{ name: 'a.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,YQ==' }]
  save.mockResolvedValue({ ok: false })
  expect((await edit('<div>二</div>')).failed).toBe(true)
  expect(await saveAssets(options, b.id, picture)).toBeUndefined()
  expect(scene()?.html).toContain('一')
  expect(scene()?.assets).toBeUndefined()
  expect(remember).toHaveBeenCalledTimes(1)
  save.mockResolvedValue({ ok: true })
  expect(await saveAssets(options, b.id, picture)).toEqual(['assets/a.png'])
  expect(scene()?.assets?.['assets/a.png'].dataUrl).toEqual(picture[0].dataUrl)
  expect(cards()[0]).toEqual(a)
  story.storySettings = { autoSyncCardToLibrary: true }
  expect((await edit('<div>三</div>')).failed).toBe(true)
  expect((await commit({ action: 'pull', id: b.id }, story)).status).toBe('ok')
  expect((await edit('<div>四</div>')).failed).toBe(false)
  expect(cards()[1].immersiveStage?.html).toContain('四')
  expect(other.mountedCardSnapshots![b.id]).toEqual(b)
})

it('can write a chapter after adding a picture, keeping story-only assets separate', async () => {
  const { saveAssets } = await import('./stageDraft')
  const { story, other, cards, commit, call, b } = fixture()
  const options = { story, cards: cards(), commit }
  const picture = { name: 'a.png', mimeType: 'image/png', dataUrl: 'data:image/png;base64,YQ==' }
  const paths = await saveAssets(options, b.id, [picture, { ...picture, dataUrl: 'data:image/png;base64,Yg==' }])
  expect(paths).toEqual(['assets/a.png', 'assets/2-a.png'])
  expect((await call('write_module', write)).failed).toBe(false)
  expect(cards()[1].immersiveStage).toBeUndefined()
  expect(cards()[1].modules![0].body).toBe('丙')
  const current = story.mountedCardSnapshots![b.id]
  expect(current.modules).toEqual(cards()[1].modules)
  expect(Object.keys(current.immersiveStage!.assets!)).toEqual(paths)
  expect(other.mountedCardSnapshots![b.id]).toEqual(b)
})

it('reads the selected edition even when the live card is renamed, without targeting a namesake', async () => {
  const { story, cards, commit, call, a, b } = fixture()
  await commit({ action: 'edit', original: b, change: { name: '新名字', summary: '新简介' } })
  expect(JSON.parse((await call('read_card', address)).resultJson)).toMatchObject({ id: b.id, name: '同名', summary: '' })
  expect((await call('delete_module', address)).failed).toBe(true)
  expect(cards()[0]).toEqual(a)
  expect(cards()[1].modules).toEqual(b.modules)
  const turn = watchCardTurn(story, cards, commit, () => true)
  await commit({ action: 'pull', id: b.id }, story)
  expect(turn.valid()).toBe(false)
  expect(JSON.parse((await call('read_card')).resultJson)).toMatchObject({ id: b.id, name: '新名字', summary: '新简介' })
})
