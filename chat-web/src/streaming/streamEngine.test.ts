import { describe, expect, it } from 'vitest'
import {
  computeDrainCount,
  splitMarkdownBlocks,
  stabilizeStreamingMarkdown,
} from './streamEngine'

describe('stabilizeStreamingMarkdown', () => {
  it('closes an unclosed fenced code block and leaves closed fences untouched', () => {
    const open = '```ts\nconst answer = 42'
    expect(stabilizeStreamingMarkdown(open)).toBe('```ts\nconst answer = 42\n```')

    const closed = '```ts\nconst answer = 42\n```'
    expect(stabilizeStreamingMarkdown(closed)).toBe(closed)
  })

  it('closes partial bold/code spans and strips bare dangling openers', () => {
    expect(stabilizeStreamingMarkdown('这是**')).toBe('这是')
    expect(stabilizeStreamingMarkdown('这是**重要内容')).toBe('这是**重要内容**')
    expect(stabilizeStreamingMarkdown('调用 `useSmartScroll')).toBe('调用 `useSmartScroll`')
    expect(stabilizeStreamingMarkdown('调用 `')).toBe('调用 ')
  })
})

describe('splitMarkdownBlocks', () => {
  it('locks completed paragraphs above and keeps blank lines inside fences intact', () => {
    const sample = [
      '第一段已完成。',
      '',
      '```ts',
      'const a = 1',
      '',
      'const b = 2',
      '```',
      '',
      '正在输出的最末段',
    ].join('\n')

    const result = splitMarkdownBlocks(sample)
    expect(result.stableBlocks).toEqual([
      '第一段已完成。',
      ['```ts', 'const a = 1', '', 'const b = 2', '```'].join('\n'),
    ])
    expect(result.activeTail).toBe('正在输出的最末段')
  })
})

describe('computeDrainCount', () => {
  it('drains smoothly proportional to pending backlog and finishes quickly at end of turn', () => {
    const tiny = computeDrainCount('正在', 16.67, false)
    expect(tiny).toBe(1)

    const medium = computeDrainCount('这是一段正在平稳吐出的文字', 16.67, false)
    expect(medium).toBe(2)

    const burst = computeDrainCount('这是一段超过十六个字且网络突发下发的较长正文内容用于测试加速释放', 16.67, false)
    expect(burst).toBeGreaterThan(2)

    const finishBurst = computeDrainCount('收尾剩下内容', 16.67, true)
    expect(finishBurst).toBeGreaterThanOrEqual(3)
  })

  it('never splits a UTF-16 surrogate pair emoji across frames', () => {
    const text = 'Hi🚀ok'
    // elapsedMs=45 gives scale=2.7 -> round(2.7)=3, which would split surrogate unless bumped to 4.
    const count = computeDrainCount(text, 45, false)
    expect(count).toBe(4)
    expect(text.slice(0, count).includes('\uD83D\uDE80')).toBe(true)
  })

  it('caps large backlog bursts to smooth per-frame steps both streaming and finishing', () => {
    const huge = '测试内容'.repeat(200)
    expect(computeDrainCount(huge, 16.67, false)).toBeLessThanOrEqual(14)
    expect(computeDrainCount(huge, 16.67, true)).toBeLessThanOrEqual(18)
  })
})
