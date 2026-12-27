type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Entry = { key: string; value: object }
export type RestoreReceipt = { id: string; versions: Record<string, string> }
type Pending = { restoreId: string; before: string | null; after: string }
type Change = { key: string; written: string; original: string | null; after: string }

// [设计意图] 普通改动保存确认后才呈现。恢复备份时，即使中途关掉应用也不能给旧故事配上新外观。
// 故事库和本机偏好不在同一个存储里。暂存前后值，把对应的选择编号和故事一起提交。
// 收到回执后缩回普通值。若进程中断，重开按故事库里的编号选出正确的一份，绝不按时间猜。
// 编号只在本机生效。不同键各自确认，没带外观的旧备份不能动已有选择。
export class PreferenceWrites {
  private restoring = false
  private unconfirmed = false

  constructor(
    private readonly open: () => Store = () => window.localStorage,
    public receipt?: RestoreReceipt,
  ) {}

  read(key: string) {
    return this.selected(key, this.open().getItem(key))
  }

  private selected(key: string, raw: string | null) {
    if (!raw?.startsWith('{"restoreId":')) return raw
    const record: Pending = JSON.parse(raw)
    return this.receipt?.versions?.[key] === record.restoreId ? record.after : record.before
  }

  save(key: string, value: object) {
    if (this.restoring || this.unconfirmed) return false
    try {
      const store = this.open()
      const before = store.getItem(key)
      const raw = JSON.stringify(value)
      if (raw === before) return true
      store.setItem(key, raw)
      try {
        if (store.getItem(key) === raw) return true
      } catch {
        // 同步写入已返回，但回读出错。立即撤回，不向界面发布未经确认的值。
        this.write(store, key, before)
      }
    } catch { /* 设备拒绝读写。 */ }
    return false
  }

  async restore(entries: Entry[], commit: (receipt: RestoreReceipt) => Promise<{ ok: boolean; unconfirmed?: boolean }>) {
    if (this.unconfirmed) return 'unconfirmed'
    if (this.restoring) return 'preferences'
    const restoreId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    const next = { id: restoreId, versions: { ...this.receipt?.versions } }
    const changes: Change[] = []
    this.restoring = true
    try {
      try {
        for (const { key, value } of entries) {
          const store = this.open()
          const original = store.getItem(key)
          const before = this.selected(key, original)
          const after = JSON.stringify(value)
          if (before === after) continue
          const written = JSON.stringify({ restoreId, before, after })
          store.setItem(key, written)
          changes.push({ key, after, written, original })
          if (store.getItem(key) !== written) throw new Error('Preference write not confirmed')
          next.versions[key] = restoreId
        }
      } catch {
        return this.finish(changes, false) ? 'preferences' : 'rollback'
      }

      try {
        const result = await commit(next)
        if (result.unconfirmed) {
          // 设备没有回应。保留两份偏好并暂停写入，重开时使用实际存下来的那份。
          this.unconfirmed = true
          return 'unconfirmed'
        }
        if (result.ok) {
          this.receipt = next
          this.finish(changes, true)
          return 'saved'
        }
      } catch (error) {
        if (!this.finish(changes, false)) return 'rollback'
        throw error
      }
      return this.finish(changes, false) ? 'database' : 'rollback'
    } finally {
      this.restoring = false
    }
  }

  private write(store: Store, key: string, raw: string | null) {
    if (raw === null) store.removeItem(key)
    else store.setItem(key, raw)
  }

  private finish(changes: Change[], committed: boolean) {
    let complete = true
    for (const { key, written, original, after } of changes.reverse()) {
      try {
        const store = this.open()
        const current = store.getItem(key)
        const target = committed ? after : original
        if (current === target) continue
        if (current !== written) {
          complete = false
          continue
        }
        this.write(store, key, target)
        if (store.getItem(key) !== target) complete = false
      } catch {
        // 清理留下的双份记录仍能按库中编号读取。
        complete = false
      }
    }
    return complete
  }
}
