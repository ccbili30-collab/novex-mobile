import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer, request } from 'node:http'
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listen } from '../server/local.mjs'
import { checkName } from '../server/bundles.mjs'
import { novexCardInit, novexCardPack, novexCardPreview } from '../novex-card-mcp/src/core.mjs'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'novex-server-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const app = await listen(0, { dataDir: join(dir, 'bundles') })
  t.after(() => app.close())
  const lab = await listen(0, { lab: true })
  t.after(() => lab.close())
  const projectDir = join(dir, 'demo')
  await novexCardInit({ targetDir: projectDir, cardName: '海港', cardId: 'harbour' })
  return { app: app.url, lab: lab.url, projectDir, dir }
}

function getAs(url, host) {
  return new Promise((resolve, reject) => {
    request(url, { headers: { host } }, res => {
      let body = ''
      res.on('data', data => { body += data })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    }).on('error', reject).end()
  })
}

test('the app and lab refuse foreign origins and serve separate pages', async t => {
  const { app, lab, projectDir } = await setup(t)
  assert.equal((await getAs(app, 'outside.invalid')).status, 403)
  for (const [origin, other] of [[app, lab], [lab, app]]) {
    assert.equal((await fetch(origin, { headers: { origin: other } })).status, 403)
    assert.equal((await fetch(origin + '/api/model', { method: 'POST' })).status, 403)
    assert.equal((await fetch(origin + '/api/model', { method: 'POST', headers: { origin: 'null' } })).status, 403)
    assert.equal((await fetch(origin + '/assets/..%2Findex.html')).status, 400)
    assert.equal((await fetch(origin + '/.env.local')).status, 404)
  }
  assert.equal((await fetch(app + '/lab.html')).status, 404)
  assert.equal((await fetch(lab + '/index.html')).status, 404)
  assert.equal((await fetch(lab + '/api/model', { method: 'POST', headers: { origin: lab } })).status, 404)
  assert.equal((await fetch(lab + '/api/preview', { method: 'POST', headers: { origin: lab,
    'x-novex-client': 'mcp', 'content-type': 'application/zip' } })).status, 404)
  const { outputPath } = await novexCardPack({ projectDir })
  const status = await novexCardPreview({ zipPath: outputPath, simBaseUrl: lab })
  assert.equal(status.error, 'OPEN_LAB_PAGE')
  assert.equal(status.ok, false)
})

test('the relay streams to the app, omits cookies and refuses redirects', async t => {
  const { app } = await setup(t)
  const requests = []
  const provider = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ headers: req.headers, body })
    if (req.url === '/redirect') return res.writeHead(302, { Location: '/other' }).end()
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Set-Cookie': 'test=private' })
    res.write('data: first\n\n')
    res.end('data: [DONE]\n\n')
  })
  await new Promise(done => provider.listen(0, '127.0.0.1', done))
  t.after(() => { provider.closeAllConnections(); provider.close() })
  const target = 'http://127.0.0.1:' + provider.address().port
  const relay = url => fetch(app + '/api/model', {
    method: 'POST', headers: { origin: app, 'x-novex-target': encodeURIComponent(url), 'x-novex-method': 'POST',
      cookie: 'do-not-forward', authorization: 'Bearer local-test' }, body: 'body',
  })
  assert.equal((await relay('http://remote.invalid/v1')).status, 400)
  assert.equal((await relay(app)).status, 400)
  const reply = await relay(target + '/chat')
  assert.equal(await reply.text(), 'data: first\n\ndata: [DONE]\n\n')
  assert.equal(reply.headers.get('set-cookie'), null)
  assert.equal(requests[0].headers.cookie, undefined)
  assert.equal(requests[0].headers.authorization, 'Bearer local-test')
  assert.equal(requests[0].body, 'body')
  assert.equal((await relay(target + '/redirect')).status, 502)
  assert.equal(requests.length, 2)
})

test('the installed bundle has its own origin, bridge, route fallbacks and deletion', async t => {
  const { app, lab, projectDir, dir } = await setup(t)
  const stage = join(projectDir, 'stage')
  await writeFile(join(stage, 'walk.html'), '<!doctype html><html><head></head><body>trail</body></html>')
  await mkdir(join(stage, 'info'))
  await writeFile(join(stage, 'info', 'index.html'), '<p>about</p>')
  const pack = await novexCardPack({ projectDir })
  assert.ok(pack.ok)
  const options = { method: 'POST', headers: { origin: app, 'content-type': 'application/zip' },
    body: await readFile(pack.outputPath) }
  const api = app + '/api/stage-bundle/'
  const result = await (await fetch(api + 'install', options)).json()
  assert.equal(result.ok, true)
  const id = result.bundle.bundleId
  assert.match(id, /^[a-z0-9-]+$/)
  const subdomain = id + '.stage.localhost:'
  const host = subdomain + new URL(app).port
  const stageGet = path => getAs(app + '/' + path, host)
  for (const path of ['walk', 'walk/', 'walk.html', 'info', 'info/']) {
    const page = await stageGet(path)
    assert.equal(page.status, 200)
    assert.match(page.body, /__novex_bridge\.js/)
    assert.ok(page.headers['content-security-policy'].includes('frame-ancestors ' + app))
  }
  assert.ok((await stageGet('__novex_bridge.js')).body.includes(app))
  assert.equal((await stageGet('api/model')).status, 404)
  assert.equal((await stageGet('..%2findex.html')).status, 400)
  assert.equal((await getAs(lab + '/', subdomain + new URL(lab).port)).status, 404)
  assert.equal((await fetch(api + id, { method: 'DELETE', headers: { origin: lab } })).status, 403)
  assert.equal((await fetch(api + id, { method: 'DELETE', headers: { origin: app } })).status, 200)
  assert.equal((await stageGet('')).status, 404)
  const invalid = await (await fetch(api + 'install', { ...options, body: 'not a zip' })).json()
  assert.equal(invalid.ok, false)
  assert.deepEqual(await readdir(join(dir, 'bundles')), [])
})

test('unsafe names never become paths on the host computer', () => {
  for (const name of ['', '.', '..', '../index.html', 'a/../b', '/root', 'C:/test', 'a\\b', 'CON.js', 'NUL', 'p./x', 'a//b']) {
    assert.throws(() => checkName(name))
  }
  assert.equal(checkName('画面/海港.png'), '画面/海港.png')
})
