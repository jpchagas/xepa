// NFC-e (nota fiscal de consumidor eletrônica) lookup for receipts
// from Rio Grande do Sul. The receipt's QR code is a link to SEFAZ-RS's
// public consultation page, which lists the store and every item with
// its quantity, unit and unit price — exact data, no OCR needed.
//
// The page is meant for people, not programs: if its layout changes,
// parseNfceHtml finds no items and the caller falls back to reading
// the photo.

// Only these hosts are ever fetched (the QR text comes from the user).
const ALLOWED_HOSTS = new Set([
  'www.sefaz.rs.gov.br',
  'sefaz.rs.gov.br',
  'dfe-portal.svrs.rs.gov.br'
])

// The first two digits of an access key are the state's IBGE code.
const RS_STATE_CODE = '43'

const FETCH_TIMEOUT_MS = 15_000


const isAllowedUrl = url => {
  try {
    const parsed = new URL(url)

    return (
      ['https:', 'http:'].includes(parsed.protocol) &&
      ALLOWED_HOSTS.has(parsed.hostname)
    )
  } catch {
    return false
  }
}


// QR text -> { url, accessKey }, or null when it isn't an RS NFC-e.
// The `p` parameter is "accessKey|version|environment|...|hash".
export function parseNfceUrl(text) {
  const value = String(text ?? '').trim()

  if (!isAllowedUrl(value)) return null

  const url = new URL(value)
  const p = url.searchParams.get('p')
  const accessKey = p?.split('|')[0]?.replace(/\D/g, '')

  if (!accessKey || accessKey.length !== 44) return null
  if (!accessKey.startsWith(RS_STATE_CODE)) return null

  url.protocol = 'https:'

  return { url: url.toString(), accessKey }
}


const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

const decodeEntities = text =>
  text
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name) => ENTITIES[name.toLowerCase()] ?? match)

const toText = html =>
  decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

// "1.234,56" -> 1234.56
export const parseBrazilianNumber = value => {
  const text = String(value ?? '').trim()

  if (!text) return null

  const number = Number(text.replace(/\./g, '').replace(',', '.'))

  return Number.isFinite(number) ? number : null
}

// Text inside the first element whose class list has `className`, up to
// that element's own closing tag ("<span class="Rqtd"><strong>Qtde.:
// </strong>1</span>" -> "Qtde.: 1").
const textOfClass = (html, className) => {
  const match = html.match(
    new RegExp(
      `<(\\w+)\\b[^>]*\\bclass="[^"]*\\b${className}\\b[^"]*"[^>]*>([\\s\\S]*?)</\\1>`,
      'i'
    )
  )

  return match ? toText(match[2]) : null
}


// The consultation page's layout (shared by the SVRS states): one
// table row per item, with spans txtTit (description), Rqtd
// ("Qtde.: 0,512"), RUN ("UN: KG"), RvlUnit ("Vl. Unit.: 12,99") and
// valor (line total). The store's name is in .txtTopo.
export function parseNfceHtml(html) {
  const source = String(html ?? '')

  const rows = source
    .split(/<tr\b/i)
    .slice(1)
    .filter(row => /\btxtTit\b/.test(row))

  const items = rows
    .map(row => {
      const description = textOfClass(row, 'txtTit')
      const quantity = textOfClass(row, 'Rqtd')
      const unit = textOfClass(row, 'RUN')
      const unitPrice = textOfClass(row, 'RvlUnit')
      const total = textOfClass(row, 'valor')

      return {
        description,
        quantity: parseBrazilianNumber(quantity?.replace(/^.*?:/, '')),
        unit: unit?.replace(/^.*?:/, '').trim().toUpperCase() || null,
        unitPrice: parseBrazilianNumber(unitPrice?.replace(/^.*?:/, '')),
        total: parseBrazilianNumber(total)
      }
    })
    .filter(item => item.description && item.unitPrice > 0)

  const pageText = toText(source)

  const date = pageText.match(/Emiss[ãa]o:?\s*(\d{2})\/(\d{2})\/(\d{4})/i)
  const cnpj = pageText.match(/CNPJ:?\s*([\d./-]{14,18})/i)

  return {
    storeLegalName: textOfClass(source, 'txtTopo'),
    cnpj: cnpj ? cnpj[1].replace(/\D/g, '') : null,
    purchaseDate: date ? `${date[3]}-${date[2]}-${date[1]}` : null,
    items
  }
}


// The RS page wraps the item list in an iframe on the SVRS portal.
const findIframeUrl = (html, baseUrl) => {
  const match = String(html).match(/<iframe[^>]+src="([^"]+)"/i)

  if (!match) return null

  try {
    const url = new URL(decodeEntities(match[1]), baseUrl).toString()

    return isAllowedUrl(url) ? url : null
  } catch {
    return null
  }
}

async function fetchPage(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; XepaReceiptReader/1.0)',
      Accept: 'text/html'
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
  })

  // Redirects must stay on SEFAZ's hosts.
  if (!response.ok || !isAllowedUrl(response.url || url)) {
    throw new Error(`NFC-e page unavailable (${response.status})`)
  }

  return response.text()
}


// { url } from parseNfceUrl -> parsed receipt. Throws when SEFAZ is
// unavailable or the page has no items (layout changed, invalid key).
export async function fetchNfce({ url }, fetchImpl = fetch) {
  const html = await fetchPage(url, fetchImpl)
  let receipt = parseNfceHtml(html)

  if (receipt.items.length === 0) {
    const iframeUrl = findIframeUrl(html, url)

    if (iframeUrl) {
      receipt = parseNfceHtml(await fetchPage(iframeUrl, fetchImpl))
    }
  }

  if (receipt.items.length === 0) {
    throw new Error('NFC-e page has no items')
  }

  return receipt
}
