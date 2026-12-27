import { describe, expect, it } from 'vitest'
import {
  decodeXmlEntities,
  extractDocumentFromBuffer,
  extractTextFromWordXml,
  parseDocxBuffer,
  parsePdfBuffer,
} from './documentParser'

async function compressWebBytes(
  data: Uint8Array,
  format: 'deflate' | 'deflate-raw',
): Promise<Uint8Array> {
  const cs = new CompressionStream(format)
  const writer = cs.writable.getWriter()
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  void writer.write(copy)
  void writer.close()

  const reader = cs.readable.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      total += value.byteLength
    }
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

async function buildMinimalZipWithEntry(
  entryName: string,
  content: string,
): Promise<ArrayBuffer> {
  const enc = new TextEncoder()
  const nameBytes = enc.encode(entryName)
  const rawData = enc.encode(content)
  const compData = await compressWebBytes(rawData, 'deflate-raw')

  const localHeader = new Uint8Array(30)
  const lView = new DataView(localHeader.buffer)
  lView.setUint32(0, 0x04034b50, true)
  lView.setUint16(4, 20, true)
  lView.setUint16(8, 8, true) // method 8 = deflate-raw
  lView.setUint32(18, compData.byteLength, true)
  lView.setUint32(22, rawData.byteLength, true)
  lView.setUint16(26, nameBytes.byteLength, true)

  const cdOffset = localHeader.byteLength + nameBytes.byteLength + compData.byteLength

  const cdHeader = new Uint8Array(46)
  const cdView = new DataView(cdHeader.buffer)
  cdView.setUint32(0, 0x02014b50, true)
  cdView.setUint16(4, 20, true)
  cdView.setUint16(6, 20, true)
  cdView.setUint16(10, 8, true)
  cdView.setUint32(20, compData.byteLength, true)
  cdView.setUint32(24, rawData.byteLength, true)
  cdView.setUint16(28, nameBytes.byteLength, true)
  cdView.setUint32(42, 0, true)

  const eocd = new Uint8Array(22)
  const eView = new DataView(eocd.buffer)
  eView.setUint32(0, 0x06054b50, true)
  eView.setUint16(8, 1, true)
  eView.setUint16(10, 1, true)
  eView.setUint32(12, cdHeader.byteLength + nameBytes.byteLength, true)
  eView.setUint32(16, cdOffset, true)

  const totalLen =
    localHeader.byteLength +
    nameBytes.byteLength +
    compData.byteLength +
    cdHeader.byteLength +
    nameBytes.byteLength +
    eocd.byteLength
  const out = new Uint8Array(totalLen)
  let pos = 0
  for (const part of [localHeader, nameBytes, compData, cdHeader, nameBytes, eocd]) {
    out.set(part, pos)
    pos += part.byteLength
  }
  return out.buffer
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff
  }
  return out
}

function bytesToLatin1Str(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i])
  }
  return out
}

async function buildMinimalPdfWithCMap(): Promise<ArrayBuffer> {
  const cmapStream = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin begincmap',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    '2 beginbfchar',
    '<0001> <8BFA>',
    '<0002> <6587>',
    'endbfchar',
    'endcmap',
  ].join('\n')
  const compressedCMap = bytesToLatin1Str(
    await compressWebBytes(latin1ToBytes(cmapStream), 'deflate'),
  )

  const pageStream = 'BT /F1 12 Tf 1 0 0 1 72 720 Tm <00010002>Tj ( Noven PDF)Tj ET'
  const compressedPage = bytesToLatin1Str(
    await compressWebBytes(latin1ToBytes(pageStream), 'deflate'),
  )

  const pdfLatin = [
    '%PDF-1.4',
    '1 0 obj <</Type /Page /Contents 4 0 R /Resources <</Font <</F1 2 0 R>>>>>> endobj',
    '2 0 obj <</Type /Font /Subtype /Type0 /ToUnicode 3 0 R>> endobj',
    `3 0 obj <</Filter /FlateDecode /Length ${compressedCMap.length}>>\nstream\n${compressedCMap}\nendstream\nendobj`,
    `4 0 obj <</Filter /FlateDecode /Length ${compressedPage.length}>>\nstream\n${compressedPage}\nendstream\nendobj`,
    '%%EOF',
  ].join('\n')

  return latin1ToBytes(pdfLatin).buffer as ArrayBuffer
}

describe('documentParser', () => {
  it('decodes XML entities and formats Word XML paragraphs and table cells', () => {
    expect(decodeXmlEntities('A &amp; B &lt;C&gt; &#x4E2D;&#25991;')).toBe('A & B <C> 中文')

    const sampleXml = [
      '<w:document><w:body>',
      '<w:p><w:r><w:t>第一章：雾港设定</w:t></w:r></w:p>',
      '<w:tbl><w:tr><w:p><w:tc><w:r><w:t>属性</w:t></w:r></w:tc><w:tc><w:r><w:t>数值 &amp; 说明</w:t></w:r></w:tc></w:p></w:tr></w:tbl>',
      '</w:body></w:document>',
    ].join('')
    const res = extractTextFromWordXml(sampleXml)
    expect(res.paragraphCount).toBe(2)
    expect(res.text).toBe('第一章：雾港设定\n属性 | 数值 & 说明')
  })

  it('extracts DOCX buffer via Web DecompressionStream deflate-raw', async () => {
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>诺文移动端本地 DOCX 解析测试</w:t></w:r></w:p><w:p><w:r><w:t>第二段内容完整保留</w:t></w:r></w:p></w:body></w:document>'
    const zipBuf = await buildMinimalZipWithEntry('word/document.xml', xml)
    const parsed = await parseDocxBuffer(zipBuf)
    expect(parsed.paragraphCount).toBe(2)
    expect(parsed.text).toContain('诺文移动端本地 DOCX 解析测试')
    expect(parsed.text).toContain('第二段内容完整保留')
  })

  it('extracts PDF buffer with FlateDecode and ToUnicode CMap', async () => {
    const pdfBuf = await buildMinimalPdfWithCMap()
    const parsed = await parsePdfBuffer(pdfBuf)
    expect(parsed.pageCount).toBe(1)
    expect(parsed.text).toContain('诺文 Noven PDF')
  })

  it('routes real buffer formats without requiring local documents', async () => {
    const body = '<w:document><w:body><w:p><w:r><w:t>北港</w:t></w:r></w:p></w:body></w:document>'
    const doc = await extractDocumentFromBuffer(await buildMinimalZipWithEntry('word/document.xml', body), 'sample.docx', '')
    expect(doc.extractedText).toContain('北港')
    const pdf = await extractDocumentFromBuffer(await buildMinimalPdfWithCMap(), 'sample.pdf', 'application/pdf')
    expect(pdf.extractedText).toContain('诺文 Noven PDF')
  })
})
