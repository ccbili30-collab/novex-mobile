import type { CardModule, ContextCard } from '../bridge/protocol'
import { uid } from '../folio/model'

/** 提纲只提供可改的题目。没有代替用户写的正文，也不预设秘密的触发词。 */
export function buildCardTemplate(kind: ContextCard['kind'], zh: boolean): CardModule[] {
  const titles = kind === 'character'
    ? zh ? ['人物/基础档案', '人物/性格与说话方式', '过往/秘密与触发点', '关系/重要的人与事']
      : ['Cast/Core Profile', 'Cast/Voice & Traits', 'Past/Hidden Secret', 'Bonds/Relationships']
    : zh ? ['核心/世界法则', '核心/日常与氛围', '词条/专有名词与禁忌', '地理/主要地点与势力']
      : ['Core/World Laws', 'Core/Atmosphere', 'Lore/Terms & Taboos', 'Atlas/Places & Factions']
  const modes = ['always', 'always', 'triggered', 'manual'] as const
  return titles.map((title, index) => ({ id: 'mod-' + uid(), title, routing: modes[index], body: '' }))
}
