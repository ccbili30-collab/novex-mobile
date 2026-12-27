import { describe, expect, it } from 'vitest'
import {
  applyCompatRenderRules,
  buildSandboxSrcDoc,
  extractCompatRenderRulesFromChara,
  hasFrontendCardSegments,
  splitMessageForFrontendCards,
} from './compatPipeline'

describe('frontend-cards compatPipeline', () => {
  it('extracts display-only regex_scripts from SillyTavern chara card and skips promptOnly', () => {
    const rules = extractCompatRenderRulesFromChara({
      extensions: {
        regex_scripts: [
          {
            id: 'r1',
            scriptName: '状态栏渲染',
            findRegex: '/<status>([\\s\\S]*?)<\\/status>/g',
            replaceString: '<style>.s{color:red}</style><div class="s">$1</div>',
            placement: [2],
            disabled: false,
            promptOnly: false,
          },
          {
            id: 'r2',
            scriptName: '仅提示词规则',
            findRegex: '/foo/g',
            replaceString: 'bar',
            placement: [2],
            promptOnly: true,
          },
        ],
      },
    })
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatchObject({
      id: 'r1',
      name: '状态栏渲染',
      placement: ['assistant'],
      disabled: false,
    })
  })

  it('applies compat render rules with capture groups and {{match}} cleanly', () => {
    const rules = extractCompatRenderRulesFromChara({
      extensions: {
        regex_scripts: [
          {
            scriptName: 'HP Card',
            findRegex: '/\\[HP:(\\d+)\\]/g',
            replaceString: '<style>.hp{font-weight:700}</style><div class="hp">HP $1</div>',
            placement: [2],
          },
        ],
      },
    })
    const out = applyCompatRenderRules('他收起剑。[HP:88]', rules, 'assistant')
    expect(out).toContain('<div class="hp">HP 88</div>')
    // Must not apply to user role when placement is assistant-only
    expect(applyCompatRenderRules('[HP:88]', rules, 'user')).toBe('[HP:88]')
  })

  it('splits mixed Markdown + status bar HTML into markdown and html segments', () => {
    const raw =
      '她推开窗看了一眼雨夜。\n\n<style>.hud{padding:8px}</style><div class="hud">地点：雾港</div>\n\n接下来你打算怎么做？'
    const segments = splitMessageForFrontendCards(raw)
    expect(hasFrontendCardSegments(segments)).toBe(true)
    expect(segments).toHaveLength(3)
    expect(segments[0].kind).toBe('markdown')
    expect(segments[1]).toEqual({
      kind: 'html',
      html: '<style>.hud{padding:8px}</style><div class="hud">地点：雾港</div>',
    })
    expect(segments[2].kind).toBe('markdown')
  })

  it('keeps small plain HTML coding examples as normal Markdown code blocks', () => {
    const raw = '这里是一个普通链接示例：\n\n```html\n<a href="https://example.com">Hello</a>\n```'
    const segments = splitMessageForFrontendCards(raw)
    expect(hasFrontendCardSegments(segments)).toBe(false)
    expect(segments).toHaveLength(1)
    expect(segments[0].kind).toBe('markdown')
  })

  it('renders fenced ```html blocks containing <style> as sandboxed widgets', () => {
    const raw = '状态更新：\n\n```html\n<style>.box{border:1px solid currentColor}</style><div class="box">OK</div>\n```'
    const segments = splitMessageForFrontendCards(raw)
    expect(hasFrontendCardSegments(segments)).toBe(true)
    expect(segments.some((s) => s.kind === 'html')).toBe(true)
  })

  it('wraps srcdoc with theme variables, nonce, and clean-room triggerSlash shim', () => {
    const doc = buildSandboxSrcDoc('<div class="hud">Hi</div>', 'nonce-123', {
      '--nv-accent': 'teal',
    })
    expect(doc).toContain('--nv-accent: teal;')
    expect(doc).toContain('"nonce-123"')
    expect(doc).toContain('window.triggerSlash')
    expect(doc).toContain('ResizeObserver')
  })

  it('splits consecutive nested inline-styled HTML islands (task panel + nav bar + danmaku)', () => {
    const turn = [
      '雨滴敲在潮湿的石砖上，报童停止了口哨。',
      '',
      '<div style="box-sizing:border-box;width:100%;border-radius:12px;padding:12px;background:bisque;color:saddlebrown;border:1px solid darkgoldenrod">',
      '  <div>【克苏鲁之门 · 任务面板】</div>',
      '  <details open><summary>◆ 主线任务（1）</summary><div><div>新手引导</div></div></details>',
      '</div>',
      '',
      '<div style="display:flex;flex-wrap:wrap;gap:6px;background:black;padding:8px">',
      '  <span>【个人】</span><span>【背包】</span><span>【隐藏】</span>',
      '</div>',
    ].join('\n')
    const segments = splitMessageForFrontendCards(turn)
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'html', 'html'])
    expect(segments[1].kind === 'html' && segments[1].html).toContain('</details>')
    expect(segments[2].kind === 'html' && segments[2].html).toContain('【背包】')
  })
})
