// [设计意图] 库里有待确认的增删或布置时，后台故事仍可继续输出。等上一笔得到回执后，
// 才用最新的故事与已确认的卡册生成下一份存档。普通输入沿用同步读取快照的旧路径。
export class LibraryWrites {
  private tail?: Promise<void>

  run<T>(work: () => Promise<T>): Promise<T> {
    const next = (this.tail ?? Promise.resolve()).then(work)
    const finish = () => { if (this.tail === settled) this.tail = undefined }
    const settled = next.then(finish, finish)
    this.tail = settled
    return next
  }

  after<T>(capture: () => Promise<T>) {
    return this.tail ? this.run(capture) : capture()
  }
}
