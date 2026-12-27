import { randomUUID } from 'node:crypto'

// 实际页面回报完成后才能返回成功。只在测试页打开时接收，内存中最多一包，超时即释放。
export function labChannel() {
  let viewer, job
  const finish = result => {
    if (!job) return
    clearTimeout(job.timer)
    job.done(result)
    job = undefined
  }
  return {
    connect(res) {
      if (viewer) {
        finish({ ok: false, error: 'VIEWER_REPLACED' })
        viewer.end('event: replaced\ndata: {}\n\n')
      }
      viewer = res
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      res.write(': ready\n\n')
      res.on('close', () => {
        if (viewer !== res) return
        viewer = undefined
        finish({ ok: false, error: 'VIEWER_CLOSED' })
      })
    },
    async mount(data, control) {
      if (!viewer) return { ok: false, error: 'OPEN_LAB_PAGE' }
      if (job) return { ok: false, error: 'LAB_BUSY' }
      const id = randomUUID()
      return new Promise(done => {
        job = { id, data, done, timer: setTimeout(() => finish({ ok: false, error: 'PREVIEW_TIMEOUT' }), 20000) }
        viewer.write('data: ' + JSON.stringify({ id, control }) + '\n\n')
      })
    },
    read(id, res) {
      if (!job || job.id !== id) return res.writeHead(404).end()
      res.setHeader('Content-Type', 'application/zip')
      res.end(job.data)
    },
    report(id, result) {
      if (!job || job.id !== id) return false
      finish(result)
      return true
    },
  }
}
