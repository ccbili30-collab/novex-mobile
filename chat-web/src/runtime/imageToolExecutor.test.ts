import { describe, expect, it, vi } from 'vitest'
import type { ContextCard } from '../bridge/protocol'
import { executeGenerateImageTool } from './imageToolExecutor'

const FAKE_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const sampleCards: ContextCard[] = [
  {
    id: 'card-1',
    kind: 'character',
    name: '林野',
    summary: '雾港侦探',
    content: '角色设定',
    updatedAtMs: 1,
  },
]

describe('executeGenerateImageTool', () => {
  it('displays generated image in chat without leaking base64 into model tool output', async () => {
    const res = await executeGenerateImageTool({
      args: { prompt: 'misty harbor clocktower at dusk', target: 'chat' },
      cards: sampleCards,
      mountedCardIds: ['card-1'],
      locale: 'zh',
      allocateId: () => 'att-1',
      generateFn: async () => ({ ok: true, dataUrl: FAKE_DATA_URL }),
      onSetCardCover: vi.fn(() => true),
      onSaveStageAsset: vi.fn(() => 'assets/x.png'),
    })
    expect(res.chatAttachment?.kind).toBe('image')
    expect(res.chatAttachment?.previewUrl).toBe(FAKE_DATA_URL)
    expect(res.resultJson).not.toContain('base64')
    expect(JSON.parse(res.resultJson)).toMatchObject({ status: 'ok', target: 'chat', displayedInMessage: true })
  })

  it('sets card cover when target is card_cover', async () => {
    const onSetCardCover = vi.fn(() => true)
    const res = await executeGenerateImageTool({
      args: { prompt: 'anime detective portrait', target: 'card_cover', cardName: '林野' },
      cards: sampleCards,
      mountedCardIds: ['card-1'],
      locale: 'zh',
      allocateId: () => 'att-2',
      generateFn: async () => ({ ok: true, dataUrl: FAKE_DATA_URL }),
      onSetCardCover,
      onSaveStageAsset: vi.fn(() => null),
    })
    expect(onSetCardCover).toHaveBeenCalledWith('card-1', FAKE_DATA_URL)
    expect(JSON.parse(res.resultJson)).toMatchObject({ status: 'ok', target: 'card_cover', cardId: 'card-1' })
    expect(res.chatAttachment?.previewUrl).toBe(FAKE_DATA_URL)
  })

  it('saves stage asset and returns relative assetPath for stage_asset target', async () => {
    const onSaveStageAsset = vi.fn(() => 'assets/bg_cafe.png')
    const res = await executeGenerateImageTool({
      args: { prompt: 'cozy rain cafe interior', target: 'stage_asset', assetName: 'bg_cafe.png' },
      cards: sampleCards,
      mountedCardIds: ['card-1'],
      locale: 'zh',
      allocateId: () => 'att-3',
      generateFn: async () => ({ ok: true, dataUrl: FAKE_DATA_URL }),
      onSetCardCover: vi.fn(() => true),
      onSaveStageAsset,
    })
    expect(onSaveStageAsset).toHaveBeenCalledWith('card-1', 'bg_cafe.png', 'image/png', FAKE_DATA_URL)
    expect(JSON.parse(res.resultJson)).toMatchObject({
      status: 'ok',
      target: 'stage_asset',
      assetPath: 'assets/bg_cafe.png',
    })
  })
})
