// Receipt reading ("Ler nota fiscal"): pure helpers for the review
// screen and for turning the reviewed lines into price writes. The
// reading itself is the `readReceipt` Cloud Function.

// Utils
import {
  findProductByName,
  formatDecimal,
  getLocalIsoDate,
  parseDecimal
} from './shoppingHelpers.js'


// Whether a scanned QR code is an RS NFC-e (its `p` parameter starts
// with a 44-digit access key from state 43). The function checks the
// host; this only keeps the camera from stopping on other QR codes.
export const isNfceQrCode = text =>
  /[?&]p=43\d{42}(\||&|$)/.test(String(text ?? '').trim())


// Receipt units -> the units users pick in the price editor.
export const toAppUnit = receiptUnit => {
  const unit = String(receiptUnit ?? '').trim().toUpperCase()

  if (unit === 'KG') return 'kg'
  if (['L', 'LT', 'LTS', 'LITRO'].includes(unit)) return 'L'

  return 'un'
}


// Only products users can price (CEASA ones have a category and their
// price comes from the market's quote). List items are marked so the
// reader prefers them.
export const buildReceiptCandidates = (products, listProductIds = new Set()) =>
  products
    .filter(product => product.name && !product.category)
    .map(product => ({
      id: product.id,
      name: product.name,
      brand: product.brand ?? null,
      unit: product.unit ?? null,
      onList: listProductIds.has(product.id)
    }))


// The receipt's date, or today when it's missing, invalid or in the
// future.
export const clampReceiptDate = (date, today = getLocalIsoDate()) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && date <= today
    ? date
    : today


// target: { productId } (an existing product) or { name, brand } (a
// new one). Produce and lines without a price start excluded.
export const buildReviewRows = (lines, productsById) =>
  lines.map((line, index) => {
    const product = line.productId && productsById.get(line.productId)
    const matched = product && !product.category

    return {
      key: `${index}-${line.description}`,
      line,
      include: matched || (!line.produce && !!line.unitPrice),
      target: matched
        ? { productId: product.id }
        : { name: line.name || line.description, brand: line.brand ?? null },
      price: line.unitPrice ? formatDecimal(line.unitPrice) : ''
    }
  })


// Reviewed rows -> one entry per product to price:
// { product, price, unit } for existing products, { name, brand, price,
// unit } for new ones. Invalid rows (no price, no name, CEASA product)
// are skipped; the same product twice keeps its last line.
export const planReceiptSave = (rows, products) => {
  const productsById = new Map(products.map(product => [product.id, product]))
  const entries = new Map()

  rows.forEach(row => {
    if (!row.include) return

    const price = Math.round(parseDecimal(row.price) * 100) / 100

    if (!(price > 0)) return

    const unit = toAppUnit(row.line.unit)

    if (row.target.productId) {
      const product = productsById.get(row.target.productId)

      if (!product || product.category) return

      entries.set(product.id, { product, price, unit })
      return
    }

    const name = String(row.target.name ?? '').trim()
    const brand = String(row.target.brand ?? '').trim() || null

    if (!name) return

    // Typed a name that already exists: price that product.
    const existing = findProductByName(products, name, brand)

    if (existing) {
      if (existing.category) return

      entries.set(existing.id, { product: existing, price, unit })
      return
    }

    entries.set(`new:${name.toLowerCase()}|${(brand ?? '').toLowerCase()}`, {
      name,
      brand,
      price,
      unit
    })
  })

  return [...entries.values()]
}
