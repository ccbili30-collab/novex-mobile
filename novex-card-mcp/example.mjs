import { resolve } from 'node:path'
import { novexCardInit, novexCardPack } from './src/core.mjs'

const targetDir = resolve(process.argv[2] || 'harbour')
try {
  await novexCardInit({ targetDir, cardId: 'harbour', cardName: '雾港来信' })
  const result = await novexCardPack({ projectDir: targetDir })
  if (!result.ok) throw Error(JSON.stringify(result.errors || result.error))
  console.log(result.outputPath)
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
