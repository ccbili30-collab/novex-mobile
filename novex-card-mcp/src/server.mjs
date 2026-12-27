#!/usr/bin/env node
/**
 * Standard MCP JSON-RPC 2.0 stdio server for Novex Frontend Cards (v0.3.39).
 *
 * Exposes:
 * - Tools: novex_card_init, novex_card_validate, novex_card_pack, novex_card_preview
 * - Resources: novex://docs/protocol, novex://docs/types, novex://docs/skill
 */
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import {
  LIVE_RESOURCES,
  novexCardInit,
  novexCardPack,
  novexCardPreview,
  novexCardValidate,
  readLiveResource,
} from './core.mjs'
const SERVER_INFO = {
  name: 'novex-card-mcp',
  version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
}

const TOOL_DEFINITIONS = [
  {
    name: 'novex_card_init',
    description: 'Initialize a new Novex interactive frontend card project from official single-html or multi-file-vite template.',
    inputSchema: {
      type: 'object',
      properties: {
        template: { type: 'string', enum: ['single-html', 'multi-file-vite'], description: 'Template type (default: single-html)' },
        targetDir: { type: 'string', description: 'Absolute or relative destination directory' },
        cardId: { type: 'string', description: 'Stable card identifier (replaces {{CARD_ID}})' },
        cardName: { type: 'string', description: 'Display name of the card (replaces {{CARD_NAME}})' },
        overwrite: { type: 'boolean', description: 'Allow writing into a non-empty targetDir (default: false)' },
      },
      required: ['targetDir'],
    },
  },
  {
    name: 'novex_card_validate',
    description: 'Validate a Novex frontend card directory against v0.3.39 protocol (structure.json v2, size/file-count limits, offline CSP, NovexStage bridge, safe-area).',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Card project root containing structure.json and stage/' },
        stageDir: { type: 'string', description: 'Optional override path to built stage directory (defaults to <projectDir>/stage)' },
      },
      required: ['projectDir'],
    },
  },
  {
    name: 'novex_card_pack',
    description: 'Validate and package a Novex frontend card into a compliant .novex.zip (auto-omits *.map, .DS_Store, __MACOSX; enforces 128 MB zip / 256 MB extracted / 2,000 files / 32 MB single file).',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Card project root containing structure.json and stage/' },
        stageDir: { type: 'string', description: 'Optional override path to built stage directory' },
        outputPath: { type: 'string', description: 'Optional output .novex.zip file path' },
      },
      required: ['projectDir'],
    },
  },
  {
    name: 'novex_card_preview',
    description: 'Preview a trusted card in the local Novex browser lab. Open http://127.0.0.1:5175 first. Returns the observed initial stage errors.',
    inputSchema: {
      type: 'object',
      properties: {
        zipPath: { type: 'string', description: 'Path to .novex.zip' },
        stageDir: { type: 'string', description: 'Built stage/ directory with index.html' },
        htmlPath: { type: 'string', description: 'Standalone HTML file' },
        cardId: { type: 'string' }, cardName: { type: 'string' },
        simBaseUrl: { type: 'string', description: 'Lab loopback URL' },
        control: { type: 'object', properties: {
          action: { type: 'string', enum: ['rotate', 'ime'] },
          landscape: { type: 'boolean' }, open: { type: 'boolean' },
        }, required: ['action'] },
      },
      oneOf: [{ required: ['zipPath'] }, { required: ['htmlPath'] }, { required: ['stageDir'] }],
    },
  },
]

function writeMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

function sendResult(id, result) {
  writeMessage({ jsonrpc: '2.0', id, result })
}

function sendError(id, code, message) {
  writeMessage({ jsonrpc: '2.0', id, error: { code, message } })
}

async function handleRequest(req) {
  const { id, method, params } = req
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return
  }
  if (method === 'ping') {
    sendResult(id, {})
    return
  }
  if (method === 'initialize') {
    const clientVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05'
    sendResult(id, {
      protocolVersion: clientVersion,
      capabilities: {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false },
      },
      serverInfo: SERVER_INFO,
    })
    return
  }
  if (method === 'resources/list') {
    sendResult(id, {
      resources: LIVE_RESOURCES.map(({ uri, name, description, mimeType }) => ({
        uri,
        name,
        description,
        mimeType,
      })),
    })
    return
  }
  if (method === 'resources/read') {
    const uri = params?.uri
    if (typeof uri !== 'string' || !uri) {
      sendError(id, -32602, 'Missing required params.uri')
      return
    }
    try {
      const content = await readLiveResource(uri)
      sendResult(id, { contents: [content] })
    } catch (err) {
      sendError(id, -32602, err instanceof Error ? err.message : String(err))
    }
    return
  }
  if (method === 'tools/list') {
    sendResult(id, { tools: TOOL_DEFINITIONS })
    return
  }
  if (method === 'tools/call') {
    const name = params?.name
    const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
    try {
      let data
      if (name === 'novex_card_init') data = await novexCardInit(args)
      else if (name === 'novex_card_validate') data = await novexCardValidate(args)
      else if (name === 'novex_card_pack') data = await novexCardPack(args)
      else if (name === 'novex_card_preview') data = await novexCardPreview(args)
      else {
        sendError(id, -32601, `Unknown tool: ${String(name)}`)
        return
      }
      sendResult(id, {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        isError: data?.ok === false,
      })
    } catch (err) {
      sendResult(id, {
        content: [{ type: 'text', text: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }) }],
        isError: true,
      })
    }
    return
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${String(method)}`)
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let parsed
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return
  }
  void handleRequest(parsed)
})
