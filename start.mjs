import { existsSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('请安装 Node.js 24 或更新版本（脚本运行环境）。')
  process.exit(1)
}
const { listen } = await import('./server/local.mjs')

const web = fileURLToPath(new URL('./chat-web/', import.meta.url))
const hasApp = existsSync(web + 'dist/index.html')
// The standalone lab download contains neither app source nor its HTML entry.
const labOnly = process.argv.includes('--lab-only') || (!hasApp && !existsSync(web + 'index.html'))
const built = (labOnly || hasApp) && existsSync(web + 'dist/lab.html')
if (!built || process.argv.includes('--build')) {
  function pnpm(...args) {
    const result = spawnSync('pnpm', args, { cwd: web, stdio: 'inherit', shell: process.platform === 'win32' })
    if (result.error) console.error('请先安装 pnpm（依赖管理器），或下载已构建的本机版。')
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  pnpm('install', '--frozen-lockfile')
  pnpm('run', 'build')
}
const services = []
async function stop() {
  await Promise.all(services.splice(0).map(s => s.close()))
}
try {
  const lab = await listen(Number(process.env.NOVEX_LAB_PORT || 5175), { lab: true })
  services.push(lab)
  if (!labOnly) {
    const app = await listen(Number(process.env.NOVEX_PORT || 5174), { labUrl: lab.url })
    services.unshift(app)
    console.log('手机版   ' + app.url)
  }
  console.log('测试平台 ' + lab.url + '\n按 Ctrl+C 停止服务。')
  if (process.argv.includes('--open')) {
    const url = services[0].url
    const [tool, ...args] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]
    const browser = spawn(tool, args, { detached: true, stdio: 'ignore' })
    browser.once('error', () => console.log('请在浏览器打开 ' + url))
    browser.unref()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  await stop()
  console.error(error.code === 'EADDRINUSE' ? '端口被占用，请检查本机服务或设置 NOVEX_PORT、NOVEX_LAB_PORT。' : error.message)
  process.exitCode = 1
}
