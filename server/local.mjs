import { createServer } from 'node:http'
import { readFile, rm, mkdtemp } from 'node:fs/promises'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { checkName, install, mimeOf, serveBundle } from './bundles.mjs'
import { labChannel } from './lab.mjs'
import { MAX_STAGE_BUNDLE_ZIP_BYTES, SAFE_BUNDLE_ID_RE } from '../novex-card-mcp/src/card-format.mjs'

const dist = fileURLToPath(new URL('../chat-web/dist/', import.meta.url))
const host = '127.0.0.1'
const originFor = port => 'http://' + host + ':' + port

async function body(req, limit) {
  const chunks = []
  let n = 0
  for await (const chunk of req) {
    n += chunk.length
    if (n > limit) throw Error('Request too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// Only the local app can relay a request. Never forward cookies, follow redirects,
// render upstream markup as same-origin HTML, or log requests and keys.
async function relay(req, res, port) {
  const url = new URL(decodeURIComponent(req.headers['x-novex-target'] ?? ''))
  const method = req.headers['x-novex-method']?.toUpperCase()
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.username || url.password || !['GET','POST'].includes(method) ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:' && Number(url.port) !== port))) {
    return res.writeHead(400).end('Use HTTPS or a loopback provider')
  }
  const headers = {}
  for (const key of ['authorization','content-type','accept','x-api-key','anthropic-version',
    'anthropic-dangerous-direct-browser-access','x-goog-api-key']) {
    if (typeof req.headers[key] === 'string') headers[key] = req.headers[key]
  }
  const stop = new AbortController()
  res.on('close', () => stop.abort())
  try {
    const data = method === 'POST' ? await body(req, 64 * 1024 ** 2) : undefined
    const upstream = await fetch(url, { method, headers, body: data, redirect: 'error', signal: stop.signal })
    const type = upstream.headers.get('content-type')?.split(';')[0].toLowerCase() || ''
    res.writeHead(upstream.status, {
      'Content-Type': /^(application\/json|text\/event-stream|audio\/[\w.+-]+|image\/(png|jpeg|webp))$/.test(type) ? type : 'text/plain',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    })
    if (!upstream.body) return res.end()
    await pipeline(Readable.fromWeb(upstream.body), res)
  } catch {
    if (!res.headersSent) res.writeHead(502).end('Provider connection failed. Check the URL and network.')
    else res.destroy()
  }
}

export async function listen(port, { lab = false, labUrl, dataDir = join(homedir(), '.novex-data', 'bundles') } = {}) {
  const link = labUrl && /^http:\/\/127\.0\.0\.1:\d+$/.test(labUrl)
    ? '<meta name="novex-lab" content="' + labUrl + '">' : ''
  const channel = lab && labChannel()
  const root = lab ? await mkdtemp(join(tmpdir(), 'novex-lab-')) : dataDir
  let installing = false
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const fail = status => res.writeHead(status).end()
    const json = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)) }
    try {
      const origin = originFor(port)
      const from = req.headers.origin
      const rawHost = req.headers.host ?? ''
      const name = decodeURIComponent((req.url ?? '').split('?')[0].slice(1))
      const get = req.method === 'GET'
      const post = req.method === 'POST'
      if (get && rawHost.endsWith('.stage.localhost:' + port)) {
        const id = rawHost.slice(0, -('.stage.localhost:' + port).length)
        return await serveBundle(root, id, name, origin, res)
      }
      if (rawHost !== host + ':' + port || (from !== undefined && from !== origin)) return fail(403)
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
      res.setHeader('X-Frame-Options', 'DENY')
      if (channel && name === 'api/preview' && post && !from && !req.headers['sec-fetch-site'] &&
          req.headers['x-novex-client'] === 'mcp' && req.headers['content-type'] === 'application/zip') {
        const control = JSON.parse(req.headers['x-novex-control'] || '{}')
        return json(await channel.mount(await body(req, MAX_STAGE_BUNDLE_ZIP_BYTES), control))
      }
      if (!get && from !== origin) return fail(403)
      if (!lab && name === 'api/model' && post) return await relay(req, res, port)
      if (name === 'api/stage-bundle/config' && get) return json({ bundlePort: port })
      if (name === 'api/stage-bundle/install' && post && req.headers['content-type'] === 'application/zip') {
        if (installing) return fail(409)
        installing = true
        try { return json({ ok: true, bundle: await install(root, await body(req, MAX_STAGE_BUNDLE_ZIP_BYTES)) }) }
        catch { return json({ ok: false, error: 'Invalid or oversized stage bundle' }) }
        finally { installing = false }
      }
      if (name.startsWith('api/stage-bundle/') && req.method === 'DELETE') {
        const id = name.slice('api/stage-bundle/'.length)
        if (!SAFE_BUNDLE_ID_RE.test(id)) return fail(400)
        await rm(join(root, id), { recursive: true, force: true })
        return json({ ok: true })
      }
      if (channel && name === 'api/sample' && get) {
        const html = await readFile(new URL('../novex-card-mcp/templates/single-html/stage/index.html', import.meta.url), 'utf8')
        res.setHeader('Content-Type', 'text/plain')
        return res.end(html.replaceAll('{{CARD_NAME}}', '雾港来信'))
      }
      if (channel && name === 'api/events' && get) return channel.connect(res)
      if (channel && name.startsWith('api/jobs/')) {
        const id = name.slice('api/jobs/'.length)
        if (get) return channel.read(id, res)
        if (post) return json({ ok: channel.report(id, JSON.parse((await body(req, 65536)).toString())) })
      }
      if (!get || (name && !name.startsWith('assets/') && !name.startsWith('hero/') && !name.startsWith('folio/') &&
          name !== (lab ? 'lab.html' : 'index.html'))) return fail(404)
      const rel = checkName(name || (lab ? 'lab.html' : 'index.html'))
      const file = await readFile(join(dist, rel))
      res.setHeader('Content-Type', mimeOf(rel))
      res.end(rel === 'index.html' ? file.toString().replace('<head>', '<head><meta name="novex-relay" content="1">' + link) : file)
    } catch (error) {
      if (!res.headersSent) fail(error.code === 'ENOENT' ? 404 : 400)
      else res.destroy()
    }
  })
  try {
    await new Promise((ok, fail) => server.once('error', fail).listen(port, host, ok))
    port = server.address().port
  } catch (error) {
    if (lab) await rm(root, { recursive: true, force: true })
    throw error
  }
  return {
    url: originFor(port),
    async close() {
      const closed = new Promise(done => server.close(done))
      server.closeAllConnections()
      await closed
      if (lab) await rm(root, { recursive: true, force: true })
    },
  }
}
