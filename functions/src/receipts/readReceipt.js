// The `readReceipt` callable: the app sends the QR code's text (scanned
// live or found in the photo) and/or the photo, plus its candidate
// products; this returns the
// receipt's lines matched to products, for the user to review. Nothing
// is saved here — the app writes the prices the user confirms.

// Services
import { readWithClaude } from './claude.js'
import { fetchNfce, parseNfceUrl } from './nfce.js'


// Each read costs an API call.
export const RECEIPT_DAILY_LIMIT = 10

// Anthropic accepts images up to 5 MB; base64 adds a third.
const MAX_IMAGE_BASE64_LENGTH = 6_800_000

const MAX_CANDIDATES_IN = 2000
const MAX_STORES_IN = 200


export class ReceiptInputError extends Error {}
export class ReceiptQuotaError extends Error {}
// A QR code scanned without a photo, and SEFAZ couldn't be read.
export class ReceiptNeedsPhotoError extends Error {}


const text = (value, max) =>
  typeof value === 'string' ? value.slice(0, max) : null

// Untrusted client input -> clean values, or throws ReceiptInputError.
export function validateReceiptInput(data) {
  const image = data?.image ?? null
  const qrText = text(data?.qrText, 2000)

  // A QR code scanned with the camera comes without a photo.
  if (!image && !parseNfceUrl(qrText)) {
    throw new ReceiptInputError('A photo or an NFC-e QR code is required')
  }

  if (
    image &&
    (image.mediaType !== 'image/jpeg' ||
      typeof image.data !== 'string' ||
      image.data.length === 0 ||
      image.data.length > MAX_IMAGE_BASE64_LENGTH)
  ) {
    throw new ReceiptInputError('The photo must be a JPEG image')
  }

  const candidates = (Array.isArray(data.candidates) ? data.candidates : [])
    .slice(0, MAX_CANDIDATES_IN)
    .filter(candidate => typeof candidate?.id === 'string' && typeof candidate?.name === 'string')
    .map(candidate => ({
      id: candidate.id.slice(0, 128),
      name: candidate.name.slice(0, 80),
      brand: text(candidate.brand, 40),
      unit: text(candidate.unit, 10),
      onList: candidate.onList === true
    }))

  const knownStores = (Array.isArray(data.knownStores) ? data.knownStores : [])
    .slice(0, MAX_STORES_IN)
    .filter(name => typeof name === 'string')
    .map(name => name.slice(0, 40))

  return {
    image: image && { mediaType: image.mediaType, data: image.data },
    qrText,
    candidates,
    knownStores
  }
}


// One read counted per user and day (São Paulo time); throws
// ReceiptQuotaError at the limit. Returns the reads left.
export async function consumeReceiptQuota({ db, uid, today, limit = RECEIPT_DAILY_LIMIT }) {
  const ref = db.doc(`receiptUsage/${uid}`)

  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref)
    const usage = snapshot.exists ? snapshot.data() : null
    const count = usage?.date === today ? usage.count : 0

    if (count >= limit) throw new ReceiptQuotaError('Daily receipt limit reached')

    transaction.set(ref, { date: today, count: count + 1 })

    return limit - count - 1
  })
}

// A read that failed on our side doesn't count.
export async function refundReceiptQuota({ db, uid, today }) {
  const ref = db.doc(`receiptUsage/${uid}`)

  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref)
    const usage = snapshot.exists ? snapshot.data() : null

    if (usage?.date === today && usage.count > 0) {
      transaction.set(ref, { date: today, count: usage.count - 1 })
    }
  })
}


const isPrice = value =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

const roundPrice = value =>
  isPrice(value) ? Math.round(value * 100) / 100 : null

const cleanLine = (line, validIds) => ({
  description: String(line.description ?? '').trim(),
  quantity: typeof line.quantity === 'number' && line.quantity > 0 ? line.quantity : null,
  unit: line.unit ? String(line.unit).trim().toUpperCase() : null,
  unitPrice: roundPrice(line.unitPrice),
  total: roundPrice(line.total),
  // Only ids the app sent; the model must never invent one.
  productId: validIds.has(line.productId) ? line.productId : null,
  name: String(line.name ?? '').trim(),
  brand: line.brand ? String(line.brand).trim() : null,
  produce: line.produce === true
})


// NFC-e numbers are official, so only the matching comes from Claude.
// Without NFC-e data everything comes from Claude's reading.
export function mergeReceipt({ nfce = null, claude, candidates }) {
  const validIds = new Set(candidates.map(candidate => candidate.id))

  const claudeLines = new Map(
    (claude.lines ?? []).map(line => [line.line, line])
  )

  const lines = nfce
    ? nfce.items.map((item, index) => {
        const match = claudeLines.get(index) ?? {}

        return cleanLine(
          {
            ...match,
            ...item,
            name: match.name || item.description
          },
          validIds
        )
      })
    : (claude.lines ?? []).map(line => cleanLine(line, validIds))

  return {
    source: nfce ? 'nfce' : 'photo',
    storeName: claude.storeName?.trim() || nfce?.storeLegalName || null,
    purchaseDate: nfce?.purchaseDate ?? claude.purchaseDate ?? null,
    lines: lines.filter(line => line.description && (line.unitPrice || line.total))
  }
}


// Tries the NFC-e record first (exact numbers), then the photo.
export async function readReceipt({
  db,
  anthropic,
  logger,
  uid,
  data,
  today,
  fetchImpl = fetch
}) {
  const input = validateReceiptInput(data)

  const remaining = await consumeReceiptQuota({ db, uid, today })

  try {
    let nfce = null
    const nfceUrl = input.qrText && parseNfceUrl(input.qrText)

    if (nfceUrl) {
      try {
        nfce = await fetchNfce(nfceUrl, fetchImpl)
      } catch (error) {
        logger.warn('NFC-e lookup failed', { error: error.message, hasPhoto: !!input.image })
      }
    }

    if (!nfce && !input.image) {
      throw new ReceiptNeedsPhotoError('SEFAZ unavailable and no photo')
    }

    const { result, usage } = await readWithClaude(anthropic, {
      image: nfce ? null : input.image,
      nfce,
      candidates: input.candidates,
      knownStores: input.knownStores
    })

    logger.info('Receipt read', {
      source: nfce ? 'nfce' : 'photo',
      lines: result.lines.length,
      inputTokens: usage?.input_tokens,
      outputTokens: usage?.output_tokens
    })

    if (!nfce && result.readable === false) {
      return { ...mergeReceipt({ claude: { lines: [] }, candidates: [] }), unreadable: true, remaining }
    }

    return {
      ...mergeReceipt({ nfce, claude: result, candidates: input.candidates }),
      unreadable: false,
      remaining
    }
  } catch (error) {
    await refundReceiptQuota({ db, uid, today }).catch(() => {})

    throw error
  }
}
