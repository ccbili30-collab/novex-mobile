import type { ChatAttachment, ContextCard } from '../bridge/protocol'
import type { OpenAiToolDefinition } from '../preview/liveModelClient'
import { commands } from '../i18n/cardCommands'
import { selectCard } from './cardTarget'
import { generateHostImage } from './mediaServices'

export const GENERATE_IMAGE_TOOL_DEFINITION: OpenAiToolDefinition = {
  type: 'function',
  function: {
    name: 'generate_image',
    description:
      '调用用户已配置的生图模型生成图片。target="chat" 直接发到当前对话展示；target="card_cover" 设为指定卡片的档案图，保留自选封面；target="stage_asset" 存入前端卡 assets/ 素材目录并返回相对路径供 HTML/CSS 引用。',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: '详细的画面描述提示词（主体、构图、光影、画风、色调等）',
        },
        target: {
          type: 'string',
          enum: ['chat', 'card_cover', 'stage_asset'],
          description: '图片用途：chat（直接发在对话里）/ card_cover（设为卡片档案图）/ stage_asset（存为前端卡素材）。默认 chat。',
        },
        size: {
          type: 'string',
          description: '可选尺寸，例如 "1024x1024"、"1024x1536"、"1536x1024"',
        },
        cardName: {
          type: 'string',
          description: '当 target 为 card_cover 或 stage_asset 时可选：目标卡片名称或 ID；省略则自动选用当前会话挂载的首张卡片',
        },
        assetName: {
          type: 'string',
          description: '当 target 为 stage_asset 时可选：素材文件名（例如 "bg_cafe.png"）',
        },
      },
      required: ['prompt'],
    },
  },
}

export interface ExecuteGenerateImageInput {
  args: Record<string, unknown>
  cards: readonly ContextCard[]
  mountedCardIds: readonly string[]
  editingCardId?: string
  locale: 'zh' | 'en'
  styleHint?: string
  allocateId: () => string
  generateFn?: typeof generateHostImage
  onSetCardCover: (cardId: string, dataUrl: string) => boolean | Promise<boolean>
  onSaveStageAsset: (cardId: string, name: string, mimeType: string, dataUrl: string) => string | null | Promise<string | null>
}

export interface ExecuteGenerateImageResult {
  resultJson: string
  stepLabel: string
  stepSummary: string
  chatAttachment?: ChatAttachment
}

function estimateDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return dataUrl.length
  return Math.floor(((dataUrl.length - comma - 1) * 3) / 4)
}

function extractMimeFromDataUrl(dataUrl: string): string {
  const m = /^data:([^;]+);base64,/i.exec(dataUrl)
  return m?.[1] || 'image/png'
}

export async function executeGenerateImageTool(
  input: ExecuteGenerateImageInput,
): Promise<ExecuteGenerateImageResult> {
  const { args, cards, mountedCardIds, locale, styleHint, allocateId, onSetCardCover, onSaveStageAsset } = input
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : ''
  const rawTarget = typeof args.target === 'string' ? args.target.trim() : 'chat'
  const target: 'chat' | 'card_cover' | 'stage_asset' =
    rawTarget === 'card_cover' || rawTarget === 'stage_asset' ? rawTarget : 'chat'
  const size = typeof args.size === 'string' && args.size.trim() ? args.size.trim() : undefined
  const cardNameArg = typeof args.cardName === 'string' ? args.cardName.trim() : ''
  const assetNameArg = typeof args.assetName === 'string' ? args.assetName.trim() : ''

  if (!prompt) {
    return {
      resultJson: JSON.stringify({ status: 'error', error: 'Missing prompt' }),
      stepLabel: locale === 'zh' ? '生图失败' : 'Image generation failed',
      stepSummary: locale === 'zh' ? '缺少画面描述' : 'Missing prompt',
    }
  }

  const selected = target !== 'chat' ? selectCard(cards, mountedCardIds, cardNameArg, input.editingCardId) : undefined
  if (selected && selected.status !== 'found') {
    const c = commands(locale)
    return {
      resultJson: JSON.stringify({ status: selected.status, error: c[selected.status] }),
      stepLabel: c.unchanged,
      stepSummary: c[selected.status],
    }
  }
  const targetCard = selected?.card

  const gen = input.generateFn ?? generateHostImage
  const res = await gen({ prompt, size, styleHint })
  if (!res.ok) {
    return {
      resultJson: JSON.stringify({ status: 'error', error: res.error }),
      stepLabel: locale === 'zh' ? '生图失败' : 'Image generation failed',
      stepSummary: res.error,
    }
  }

  const mimeType = extractMimeFromDataUrl(res.dataUrl)
  const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : mimeType.includes('webp') ? 'webp' : 'png'
  const safeName = assetNameArg || `generated_${Date.now()}.${ext}`
  const chatAttachment: ChatAttachment = {
    id: allocateId(),
    kind: 'image',
    name: safeName,
    mimeType,
    sizeBytes: estimateDataUrlBytes(res.dataUrl),
    previewUrl: res.dataUrl,
  }

  if (target === 'card_cover' && targetCard) {
    if (!(await onSetCardCover(targetCard.id, res.dataUrl))) {
      const c = commands(locale)
      return {
        resultJson: JSON.stringify({ status: 'failed', saved: false, error: c.failed }),
        stepLabel: c.unchanged, stepSummary: c.failed, chatAttachment,
      }
    }
    return {
      resultJson: JSON.stringify({
        status: 'ok',
        target: 'card_cover',
        cardId: targetCard.id,
        cardName: targetCard.name,
      }),
      stepLabel: locale === 'zh' ? `已保存档案图 · ${targetCard.name}` : `Portrait saved · ${targetCard.name}`,
      stepSummary: prompt.slice(0, 80),
      chatAttachment,
    }
  }

  if (target === 'stage_asset' && targetCard) {
    const savedPath = await onSaveStageAsset(targetCard.id, safeName, mimeType, res.dataUrl)
    if (!savedPath) {
      return {
        resultJson: JSON.stringify({ status: 'error', error: 'Failed to save stage asset' }),
        stepLabel: locale === 'zh' ? '素材写入失败' : 'Failed to save asset',
        stepSummary: safeName,
        chatAttachment,
      }
    }
    return {
      resultJson: JSON.stringify({
        status: 'ok',
        target: 'stage_asset',
        cardId: targetCard.id,
        cardName: targetCard.name,
        assetPath: savedPath,
      }),
      stepLabel: locale === 'zh' ? `已生成素材 · ${savedPath}` : `Asset generated · ${savedPath}`,
      stepSummary: prompt.slice(0, 80),
      chatAttachment,
    }
  }

  return {
    resultJson: JSON.stringify({ status: 'ok', target: 'chat', displayedInMessage: true }),
    stepLabel: locale === 'zh' ? '已生成图片' : 'Image generated',
    stepSummary: prompt.slice(0, 80),
    chatAttachment,
  }
}
