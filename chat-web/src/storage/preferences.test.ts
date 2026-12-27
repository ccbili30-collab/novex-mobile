import { describe, expect, it, vi } from 'vitest'
import { PreferenceWrites } from './preferences'

function device() {
  const data = new Map<string, string>()
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, raw: string) => { data.set(key, raw) }),
    removeItem: (key: string) => { data.delete(key) },
  }
  const prefs = new PreferenceWrites(() => store)
  return { data, store, prefs }
}

const display = { key: 'display', value: { visualStyle: 'warm-paper' } }
const profile = { key: 'profile', value: { nickname: '南山' } }

describe('本机外观与完整恢复', () => {
  it('写满后未保存的偏好不会当作成功，可以重试', () => {
    const { prefs, store, data } = device()
    store.setItem.mockImplementationOnce(() => { throw new Error('quota') })
    expect(prefs.save(display.key, display.value)).toBe(false)
    expect(data.size).toBe(0)
    expect(prefs.save(display.key, display.value)).toBe(true)
    expect(data.get(display.key)).toBe(JSON.stringify(display.value))
  })

  it('第二项写入未生效时撤回第一项且不启动故事恢复', async () => {
    const { prefs, store, data } = device()
    data.set(display.key, 'original')
    store.setItem.mockImplementation((key, raw) => { if (key !== profile.key) data.set(key, raw) })
    const restore = vi.fn(async () => ({ ok: true }))
    expect(await prefs.restore([display, profile], restore)).toBe('preferences')
    expect(restore).not.toHaveBeenCalled()
    expect([...data]).toEqual([[display.key, 'original']])
  })

  it('故事库拒绝写入时还原已有偏好并撤销本次新建的键', async () => {
    const { prefs, data } = device()
    data.set(profile.key, 'original')
    expect(await prefs.restore([display, profile], async () => ({ ok: false }))).toBe('database')
    expect([...data]).toEqual([[profile.key, 'original']])
  })

  it('互动进度无效时撤回偏好并保留原有错误类型', async () => {
    const { prefs, data } = device()
    await expect(prefs.restore([display], async () => { throw new Error('stage') })).rejects.toThrow('stage')
    expect(data.size).toBe(0)
    expect(prefs.save(display.key, display.value)).toBe(true)
  })

  it('外部已经更新同一个键时不覆盖新值，也不报告撤回成功', async () => {
    const { prefs, data } = device()
    const result = await prefs.restore([display], async () => {
      expect(prefs.save(display.key, {})).toBe(false)
      data.set(display.key, 'later')
      return { ok: false }
    })
    expect(result).toBe('rollback')
    expect(data.get(display.key)).toBe('later')
  })

  it('写入后单独回读失败时，普通改动不影响重开的选择', () => {
    const { data, prefs, store } = device()
    data.set(display.key, 'original')
    vi.spyOn(store, 'getItem').mockReturnValueOnce('original')
      .mockImplementationOnce(() => { throw new Error('read') })
    expect(prefs.save(display.key, display.value)).toBe(false)
    expect(new PreferenceWrites(() => store).read(display.key)).toBe('original')
  })

  it('恢复前后中断重开时，按同一笔故事库提交结果选择外观和个人资料', async () => {
    const { data, prefs, store } = device()
    data.set(display.key, 'original')
    expect(await prefs.restore([display, profile], async receipt => {
      const old = new PreferenceWrites(() => store)
      expect(old.read(display.key)).toBe('original')
      expect(old.read(profile.key)).toBeNull()
      const current = new PreferenceWrites(() => store, receipt)
      expect(current.read(display.key)).toBe(JSON.stringify(display.value))
      expect(current.read(profile.key)).toBe(JSON.stringify(profile.value))
      return { ok: true }
    })).toBe('saved')
    expect(data.get(display.key)).toBe(JSON.stringify(display.value))
    expect(data.get(profile.key)).toBe(JSON.stringify(profile.value))
  })

  it('提交后未能清理暂存值，重开和再次恢复旧备份仍按上次成功值读取', async () => {
    const { data, store, prefs } = device()
    store.setItem.mockImplementation((key, raw) => {
      if (raw === JSON.stringify(display.value)) throw new Error('interrupted')
      data.set(key, raw)
    })
    expect(await prefs.restore([display], async () => ({ ok: true }))).toBe('saved')
    const reopened = new PreferenceWrites(() => store, prefs.receipt)
    expect(await reopened.restore([profile], async () => ({ ok: true }))).toBe('saved')
    expect(new PreferenceWrites(() => store, reopened.receipt).read(display.key)).toBe(JSON.stringify(display.value))
    expect(await reopened.restore([{ key: display.key, value: {} }], async () => ({ ok: false }))).toBe('database')
    expect(reopened.read(display.key)).toBe(JSON.stringify(display.value))
    expect(reopened.save(display.key, {})).toBe(true)
    expect(reopened.read(display.key)).toBe('{}')
  })

  it('不含外观与资料的旧备份不需要访问偏好存储', async () => {
    const open = vi.fn(() => { throw new Error('blocked') })
    const prefs = new PreferenceWrites(open)
    expect(await prefs.restore([], async () => ({ ok: true }))).toBe('saved')
    expect(open).not.toHaveBeenCalled()
  })
})
