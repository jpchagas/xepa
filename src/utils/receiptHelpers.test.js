// Third-party
import assert from 'node:assert/strict'
import test from 'node:test'

// Utils
import {
  buildReceiptCandidates,
  buildReviewRows,
  clampReceiptDate,
  isNfceQrCode,
  planReceiptSave,
  toAppUnit
} from './receiptHelpers.js'


const products = [
  { id: 'tomate', name: 'Tomate', unit: 'KG', category: 'Hortaliças' },
  { id: 'a', name: 'Sabão em pó' },
  { id: 'b', name: 'Sabão em pó', brand: 'Omo', unit: 'un' },
  { id: 'c', name: '' }
]

const productsById = new Map(products.map(product => [product.id, product]))

const line = (fields = {}) => ({
  description: 'SAB PO OMO',
  quantity: 1,
  unit: 'UN',
  unitPrice: 32.9,
  total: 32.9,
  productId: null,
  name: 'Sabão em pó',
  brand: 'Omo',
  produce: false,
  ...fields
})


test('isNfceQrCode accepts RS receipt QR codes only', () => {
  const key = '43261193015006003562651120009972901959413080'

  assert.equal(isNfceQrCode(`https://dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce?p=${key}|2|1|1|BB3C`), true)
  assert.equal(isNfceQrCode(`https://www.sefaz.rs.gov.br/NFCE/NFCE-COM.aspx?p=${key}|2|1|1|BB3C`), true)
  assert.equal(isNfceQrCode(`https://www.fazenda.sp.gov.br/qrcode?p=35${key.slice(2)}|2|1`), false)
  assert.equal(isNfceQrCode('https://example.com'), false)
  assert.equal(isNfceQrCode(null), false)
})

test('toAppUnit maps receipt units to the editor units', () => {
  assert.equal(toAppUnit('KG'), 'kg')
  assert.equal(toAppUnit('lt'), 'L')
  assert.equal(toAppUnit('UN'), 'un')
  assert.equal(toAppUnit('PCT'), 'un')
  assert.equal(toAppUnit(null), 'un')
})

test('buildReceiptCandidates leaves out CEASA and unnamed products', () => {
  assert.deepEqual(buildReceiptCandidates(products, new Set(['b'])), [
    { id: 'a', name: 'Sabão em pó', brand: null, unit: null, onList: false },
    { id: 'b', name: 'Sabão em pó', brand: 'Omo', unit: 'un', onList: true }
  ])
})

test('clampReceiptDate keeps valid past dates only', () => {
  assert.equal(clampReceiptDate('2026-12-05', '2026-12-10'), '2026-12-05')
  assert.equal(clampReceiptDate('2026-12-11', '2026-12-10'), '2026-12-10')
  assert.equal(clampReceiptDate('05/12/2026', '2026-12-10'), '2026-12-10')
  assert.equal(clampReceiptDate(null, '2026-12-10'), '2026-12-10')
})

test('buildReviewRows matches products and excludes produce', () => {
  const [matched, unmatched, produce, ceasaMatch] = buildReviewRows(
    [
      line({ productId: 'b' }),
      line({ productId: null, name: 'Detergente', brand: null, unitPrice: 2.5 }),
      line({ description: 'TOMATE KG', name: 'Tomate', brand: null, produce: true, unitPrice: 8.99 }),
      line({ productId: 'tomate', produce: true })
    ],
    productsById
  )

  assert.deepEqual(matched.target, { productId: 'b' })
  assert.equal(matched.include, true)
  assert.equal(matched.price, '32,9')

  assert.deepEqual(unmatched.target, { name: 'Detergente', brand: null })
  assert.equal(unmatched.include, true)

  assert.equal(produce.include, false)

  // A CEASA product is never a target.
  assert.deepEqual(ceasaMatch.target, { name: 'Sabão em pó', brand: 'Omo' })
  assert.equal(ceasaMatch.include, false)
})

test('planReceiptSave prices existing and new products', () => {
  const plan = planReceiptSave(
    [
      { include: true, line: line(), target: { productId: 'b' }, price: '32,90' },
      { include: true, line: line({ unit: 'KG' }), target: { name: 'Queijo', brand: ' ' }, price: '45.5' },
      { include: false, line: line(), target: { productId: 'a' }, price: '1' }
    ],
    products
  )

  assert.deepEqual(plan, [
    { product: products[2], price: 32.9, unit: 'un' },
    { name: 'Queijo', brand: null, price: 45.5, unit: 'kg' }
  ])
})

test('planReceiptSave reuses an existing product for a typed name', () => {
  const plan = planReceiptSave(
    [{ include: true, line: line(), target: { name: 'sabão em pó', brand: 'OMO' }, price: '30' }],
    products
  )

  assert.equal(plan[0].product.id, 'b')
})

test('planReceiptSave skips invalid rows and CEASA products', () => {
  const plan = planReceiptSave(
    [
      { include: true, line: line(), target: { productId: 'tomate' }, price: '9' },
      { include: true, line: line(), target: { name: 'Tomate', brand: null }, price: '9' },
      { include: true, line: line(), target: { name: '  ', brand: null }, price: '9' },
      { include: true, line: line(), target: { productId: 'a' }, price: '0' },
      { include: true, line: line(), target: { productId: 'missing' }, price: '9' }
    ],
    products
  )

  assert.deepEqual(plan, [])
})

test('planReceiptSave keeps one entry per product', () => {
  const plan = planReceiptSave(
    [
      { include: true, line: line(), target: { productId: 'b' }, price: '30' },
      { include: true, line: line(), target: { productId: 'b' }, price: '31' },
      { include: true, line: line(), target: { name: 'Queijo' }, price: '40' },
      { include: true, line: line(), target: { name: 'queijo' }, price: '41' }
    ],
    products
  )

  assert.deepEqual(plan.map(entry => entry.price), [31, 41])
})
