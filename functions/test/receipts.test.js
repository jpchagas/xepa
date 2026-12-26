// Node
import assert from 'node:assert/strict'
import { test } from 'node:test'

// Services
import {
  buildReceiptRequest,
  MAX_CANDIDATES,
  parseReceiptResponse
} from '../src/receipts/claude.js'
import {
  fetchNfce,
  parseBrazilianNumber,
  parseNfceHtml,
  parseNfceUrl
} from '../src/receipts/nfce.js'
import {
  consumeReceiptQuota,
  mergeReceipt,
  readReceipt,
  RECEIPT_DAILY_LIMIT,
  ReceiptInputError,
  ReceiptNeedsPhotoError,
  ReceiptQuotaError,
  validateReceiptInput
} from '../src/receipts/readReceipt.js'


const ACCESS_KEY = '43261293015006000113650070001234561001234567'
const QR_URL = `https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=${ACCESS_KEY}|2|1|1|ABCDEF`

// Synthetic page in the SVRS consultation layout. Item 1 copies the
// markup of a real page (dfe-portal.svrs.rs.gov.br, Nov 2026) byte for
// byte apart from the values: CRLF + tabs and a literal no-break space
// before the unit price.
const REAL_ITEM = [
  '<tr id="Item + 1"><td valign="top"><span class="txtTit">SAB PO OMO 1,6KG</span><span class="RCod">',
  '\t\t\t\t\t\t\t\t\t\t(Código:',
  '\t\t\t\t\t\t\t\t\t\t000000000007891150',
  '\t\t\t\t\t\t\t\t\t\t)',
  '\t\t\t\t\t\t\t\t\t</span><br /><span class="Rqtd"><strong>Qtde.:</strong>1</span><span class="RUN"><strong>UN: </strong>UN</span><span class="RvlUnit"><strong>Vl. Unit.:</strong>',
  '\t\t\t\t\t\t\t\t\t\t\u00a0',
  '\t\t\t\t\t\t\t\t\t\t32,90</span></td><td align="right" valign="top" class="txtTit noWrap">',
  '\t\t\t\t\t\t\t\t\tVl. Total',
  '\t\t\t\t\t\t\t\t\t<br /><span class="valor">32,90</span></td></tr>'
].join('\r\n')

const NFCE_HTML = `
<div id="conteudo">
  <div class="txtCenter">
    <div id="u20" class="txtTopo">COMPANHIA ZAFFARI COM. E IND.</div>
    <div class="text">CNPJ: 93.015.006/0001-13</div>
  </div>
  <table id="tabResult">
    ${REAL_ITEM}
    <tr id="Item + 2">
      <td><span class="txtTit2">TOMATE &amp; CIA KG</span><span class="txtTit">TOMATE KG</span>
        <span class="Rqtd"><strong>Qtde.:</strong>0,512</span>
        <span class="RUN"><strong>UN: </strong>KG</span>
        <span class="RvlUnit"><strong>Vl. Unit.:</strong>&nbsp;8,99</span></td>
      <td><span class="valor">4,60</span></td>
    </tr>
  </table>
  <div id="infos"><li><strong>EMISSÃO NORMAL</strong></li><li><strong>Número: </strong>997290 <strong> Série: </strong>112 <strong> Emissão: </strong>05/12/2026 18:31:02 - Via Consumidor 2</li></div>
</div>`


/** nfce.js */

test('parseNfceUrl accepts RS NFC-e links only', () => {
  assert.deepEqual(parseNfceUrl(QR_URL), {
    url: QR_URL,
    accessKey: ACCESS_KEY
  })

  assert.equal(parseNfceUrl(QR_URL.replace('http', 'ftp')), null)
  assert.equal(parseNfceUrl('https://evil.example/NFCE?p=' + ACCESS_KEY), null)
  assert.equal(parseNfceUrl(QR_URL.replace('p=43', 'p=35')), null) // São Paulo
  assert.equal(parseNfceUrl('https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=123|2'), null)
  assert.equal(parseNfceUrl('not a url'), null)
  assert.equal(parseNfceUrl(null), null)
})

test('parseNfceUrl accepts the SVRS portal link printed on receipts', () => {
  const url = `https://dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce?p=${ACCESS_KEY}|2|1|1|ABCDEF`

  assert.equal(parseNfceUrl(url)?.accessKey, ACCESS_KEY)
})

test('parseNfceUrl upgrades http links to https', () => {
  const parsed = parseNfceUrl(QR_URL.replace('https', 'http'))

  assert.ok(parsed.url.startsWith('https://'))
})

test('parseBrazilianNumber reads pt-BR numbers', () => {
  assert.equal(parseBrazilianNumber('1.234,56'), 1234.56)
  assert.equal(parseBrazilianNumber('0,512'), 0.512)
  assert.equal(parseBrazilianNumber('7'), 7)
  assert.equal(parseBrazilianNumber(''), null)
  assert.equal(parseBrazilianNumber('abc'), null)
})

test('parseNfceHtml reads store, date and items', () => {
  const receipt = parseNfceHtml(NFCE_HTML)

  assert.equal(receipt.storeLegalName, 'COMPANHIA ZAFFARI COM. E IND.')
  assert.equal(receipt.cnpj, '93015006000113')
  assert.equal(receipt.purchaseDate, '2026-12-05')
  assert.deepEqual(receipt.items, [
    { description: 'SAB PO OMO 1,6KG', quantity: 1, unit: 'UN', unitPrice: 32.9, total: 32.9 },
    { description: 'TOMATE KG', quantity: 0.512, unit: 'KG', unitPrice: 8.99, total: 4.6 }
  ])
})

test('parseNfceHtml finds nothing on an unrelated page', () => {
  assert.deepEqual(parseNfceHtml('<html><body>Erro</body></html>').items, [])
})

const fakeFetch = pages => async url => {
  const html = pages[url]

  return {
    ok: html !== undefined,
    status: html === undefined ? 404 : 200,
    url,
    text: async () => html
  }
}

test('fetchNfce follows the RS page into the SVRS iframe', async () => {
  const iframeUrl = 'https://dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce?p=x'

  const receipt = await fetchNfce(
    { url: QR_URL },
    fakeFetch({
      [QR_URL]: `<iframe id="iframeConteudo" src="${iframeUrl}"></iframe>`,
      [iframeUrl]: NFCE_HTML
    })
  )

  assert.equal(receipt.items.length, 2)
})

test('fetchNfce never follows an iframe to another host', async () => {
  await assert.rejects(
    fetchNfce(
      { url: QR_URL },
      fakeFetch({
        [QR_URL]: '<iframe src="https://evil.example/page"></iframe>',
        'https://evil.example/page': NFCE_HTML
      })
    ),
    /no items/
  )
})

test('fetchNfce rejects redirects off SEFAZ', async () => {
  const redirecting = async () => ({
    ok: true,
    status: 200,
    url: 'https://evil.example/',
    text: async () => NFCE_HTML
  })

  await assert.rejects(fetchNfce({ url: QR_URL }, redirecting), /unavailable/)
})


/** claude.js */

const candidates = [
  { id: 'p1', name: 'Sabão em pó', brand: 'Omo', unit: 'un', onList: false },
  { id: 'p2', name: 'Detergente', brand: null, unit: null, onList: true }
]

test('buildReceiptRequest sends the photo when there is no NFC-e data', () => {
  const request = buildReceiptRequest({
    image: { mediaType: 'image/jpeg', data: 'AAAA' },
    candidates,
    knownStores: ['Zaffari']
  })

  const [image, text] = request.messages[0].content

  assert.equal(request.model, 'claude-opus-5-5')
  assert.equal(request.fallbacks, 'default')
  assert.equal(image.type, 'image')
  assert.equal(image.source.data, 'AAAA')
  assert.match(text.text, /Known stores: Zaffari/)
  // List items first.
  assert.ok(text.text.indexOf('"p2"') < text.text.indexOf('"p1"'))
})

test('buildReceiptRequest sends NFC-e lines as text, without the photo', () => {
  const request = buildReceiptRequest({
    image: { mediaType: 'image/jpeg', data: 'AAAA' },
    nfce: parseNfceHtml(NFCE_HTML),
    candidates
  })

  const content = request.messages[0].content

  assert.equal(content.length, 1)
  assert.equal(content[0].type, 'text')
  assert.match(content[0].text, /"line":1,"description":"TOMATE KG"/)
  assert.match(content[0].text, /COMPANHIA ZAFFARI/)
})

test('buildReceiptRequest caps the candidates', () => {
  const many = Array.from({ length: MAX_CANDIDATES + 50 }, (_, index) => ({
    id: `id${index}`,
    name: `Produto ${index}`
  }))

  const request = buildReceiptRequest({ nfce: { items: [] }, candidates: many })
  const lines = request.messages[0].content[0].text.match(/"id":/g)

  assert.equal(lines.length, MAX_CANDIDATES)
})

test('parseReceiptResponse reads the JSON and rejects unusable answers', () => {
  const ok = {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: '{"readable":true,"storeName":null,"purchaseDate":null,"lines":[]}' }]
  }

  assert.deepEqual(parseReceiptResponse(ok).lines, [])
  assert.throws(() => parseReceiptResponse({ ...ok, stop_reason: 'refusal' }), /declined/)
  assert.throws(() => parseReceiptResponse({ ...ok, stop_reason: 'max_tokens' }), /too long/)
  assert.throws(() => parseReceiptResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] }), /format/)
})


/** readReceipt.js */

test('validateReceiptInput requires a JPEG and cleans candidates', () => {
  assert.throws(() => validateReceiptInput({}), ReceiptInputError)
  assert.throws(
    () => validateReceiptInput({ image: { mediaType: 'image/png', data: 'AA' } }),
    ReceiptInputError
  )

  const input = validateReceiptInput({
    image: { mediaType: 'image/jpeg', data: 'AA' },
    qrText: 42,
    candidates: [{ id: 'p1', name: 'Arroz', onList: 'yes' }, { id: 7 }, null],
    knownStores: ['Zaffari', 3]
  })

  assert.equal(input.qrText, null)
  assert.deepEqual(input.candidates, [
    { id: 'p1', name: 'Arroz', brand: null, unit: null, onList: false }
  ])
  assert.deepEqual(input.knownStores, ['Zaffari'])
})

test('mergeReceipt keeps NFC-e numbers and Claude matches', () => {
  const nfce = parseNfceHtml(NFCE_HTML)

  const merged = mergeReceipt({
    nfce,
    candidates,
    claude: {
      storeName: 'Zaffari',
      purchaseDate: '2026-01-01',
      lines: [
        // Claude's copy of the numbers is ignored.
        { line: 0, description: 'x', unitPrice: 1, productId: 'p1', name: 'Sabão em pó', brand: 'Omo', produce: false },
        { line: 1, description: 'x', unitPrice: 1, productId: 'invented', name: 'Tomate', brand: null, produce: true }
      ]
    }
  })

  assert.equal(merged.source, 'nfce')
  assert.equal(merged.storeName, 'Zaffari')
  assert.equal(merged.purchaseDate, '2026-12-05')
  assert.deepEqual(merged.lines[0], {
    description: 'SAB PO OMO 1,6KG',
    quantity: 1,
    unit: 'UN',
    unitPrice: 32.9,
    total: 32.9,
    productId: 'p1',
    name: 'Sabão em pó',
    brand: 'Omo',
    produce: false
  })
  assert.equal(merged.lines[1].productId, null) // never an unknown id
  assert.equal(merged.lines[1].unitPrice, 8.99)
  assert.equal(merged.lines[1].produce, true)
})

test('mergeReceipt falls back to the legal name and drops lines without prices', () => {
  const merged = mergeReceipt({
    candidates,
    claude: {
      storeName: null,
      purchaseDate: '2026-12-05',
      lines: [
        { line: 0, description: 'ARROZ 5KG', quantity: 1, unit: 'un', unitPrice: 24.999, total: 25, productId: null, name: 'Arroz', brand: null, produce: false },
        { line: 1, description: 'ILEGIVEL', quantity: null, unit: null, unitPrice: null, total: null, productId: null, name: '', brand: null, produce: false }
      ]
    }
  })

  assert.equal(merged.source, 'photo')
  assert.equal(merged.storeName, null)
  assert.equal(merged.lines.length, 1)
  assert.equal(merged.lines[0].unitPrice, 25)
  assert.equal(merged.lines[0].unit, 'UN')
})


// Minimal Firestore double: one doc store, transactions run inline.
const fakeDb = () => {
  const docs = new Map()

  return {
    docs,
    doc: path => ({ path }),
    runTransaction: async fn =>
      fn({
        get: async ref => ({
          exists: docs.has(ref.path),
          data: () => docs.get(ref.path)
        }),
        set: (ref, data) => docs.set(ref.path, data)
      })
  }
}

test('consumeReceiptQuota counts per day and stops at the limit', async () => {
  const db = fakeDb()

  assert.equal(await consumeReceiptQuota({ db, uid: 'u1', today: '2026-12-05', limit: 2 }), 1)
  assert.equal(await consumeReceiptQuota({ db, uid: 'u1', today: '2026-12-05', limit: 2 }), 0)
  await assert.rejects(
    consumeReceiptQuota({ db, uid: 'u1', today: '2026-12-05', limit: 2 }),
    ReceiptQuotaError
  )

  // A new day starts over.
  assert.equal(await consumeReceiptQuota({ db, uid: 'u1', today: '2026-12-06', limit: 2 }), 1)
})

const silentLogger = { info() {}, warn() {}, error() {} }

const fakeAnthropic = (result, calls = []) => ({
  beta: {
    messages: {
      create: async params => {
        calls.push(params)

        return {
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: JSON.stringify(result) }],
          usage: { input_tokens: 1, output_tokens: 1 }
        }
      }
    }
  }
})

const photoResult = {
  readable: true,
  storeName: 'Nacional',
  purchaseDate: '2026-12-04',
  lines: [
    { line: 0, description: 'DETERG LIMPOL', quantity: 2, unit: 'UN', unitPrice: 2.49, total: 4.98, productId: 'p2', name: 'Detergente', brand: 'Limpol', produce: false }
  ]
}

const data = {
  image: { mediaType: 'image/jpeg', data: 'AAAA' },
  candidates
}

test('readReceipt uses the NFC-e record when the QR code works', async () => {
  const db = fakeDb()
  const calls = []

  const result = await readReceipt({
    db,
    anthropic: fakeAnthropic({ ...photoResult, lines: [] }, calls),
    logger: silentLogger,
    uid: 'u1',
    data: { ...data, qrText: QR_URL },
    today: '2026-12-05',
    fetchImpl: fakeFetch({ [parseNfceUrl(QR_URL).url]: NFCE_HTML })
  })

  assert.equal(result.source, 'nfce')
  assert.equal(result.lines.length, 2)
  assert.equal(result.remaining, RECEIPT_DAILY_LIMIT - 1)
  assert.equal(calls[0].messages[0].content[0].type, 'text') // no photo sent
})

test('readReceipt reads the photo when SEFAZ fails', async () => {
  const calls = []

  const result = await readReceipt({
    db: fakeDb(),
    anthropic: fakeAnthropic(photoResult, calls),
    logger: silentLogger,
    uid: 'u1',
    data: { ...data, qrText: QR_URL },
    today: '2026-12-05',
    fetchImpl: fakeFetch({})
  })

  assert.equal(result.source, 'photo')
  assert.equal(result.storeName, 'Nacional')
  assert.equal(result.lines[0].productId, 'p2')
  assert.equal(calls[0].messages[0].content[0].type, 'image')
})

test('readReceipt refunds the quota when Claude fails', async () => {
  const db = fakeDb()

  const failing = { beta: { messages: { create: async () => { throw new Error('overloaded') } } } }

  await assert.rejects(
    readReceipt({ db, anthropic: failing, logger: silentLogger, uid: 'u1', data, today: '2026-12-05' }),
    /overloaded/
  )

  assert.equal(db.docs.get('receiptUsage/u1').count, 0)
})

test('readReceipt reports unreadable photos', async () => {
  const result = await readReceipt({
    db: fakeDb(),
    anthropic: fakeAnthropic({ readable: false, storeName: null, purchaseDate: null, lines: [] }),
    logger: silentLogger,
    uid: 'u1',
    data,
    today: '2026-12-05'
  })

  assert.equal(result.unreadable, true)
  assert.deepEqual(result.lines, [])
})

test('validateReceiptInput accepts a scanned QR code without a photo', () => {
  assert.equal(validateReceiptInput({ qrText: QR_URL }).image, null)

  assert.throws(() => validateReceiptInput({}), ReceiptInputError)
  assert.throws(() => validateReceiptInput({ qrText: 'https://example.com/?p=1' }), ReceiptInputError)
})

test('readReceipt reads a scanned QR code from SEFAZ alone', async () => {
  const calls = []

  const result = await readReceipt({
    db: fakeDb(),
    anthropic: fakeAnthropic({ ...photoResult, lines: [] }, calls),
    logger: silentLogger,
    uid: 'u1',
    data: { qrText: QR_URL, candidates },
    today: '2026-12-05',
    fetchImpl: fakeFetch({ [parseNfceUrl(QR_URL).url]: NFCE_HTML })
  })

  assert.equal(result.source, 'nfce')
  assert.equal(result.lines.length, 2)
})

test('readReceipt asks for a photo when SEFAZ fails on a scanned QR code', async () => {
  const db = fakeDb()
  const calls = []

  await assert.rejects(
    readReceipt({
      db,
      anthropic: fakeAnthropic(photoResult, calls),
      logger: silentLogger,
      uid: 'u1',
      data: { qrText: QR_URL, candidates },
      today: '2026-12-05',
      fetchImpl: fakeFetch({})
    }),
    ReceiptNeedsPhotoError
  )

  assert.equal(calls.length, 0)
  assert.equal(db.docs.get('receiptUsage/u1').count, 0)
})
