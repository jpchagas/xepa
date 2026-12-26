const currencyFormatter =
  new Intl.NumberFormat(
    'pt-BR',
    {
      style: 'currency',
      currency: 'BRL'
    }
  )


export const formatCurrency = value =>
  currencyFormatter.format(
    Number(value) || 0
  )


// Accepts both "0,5" (pt-BR keyboards) and "0.5".
// Returns NaN for empty or invalid input.
export const parseDecimal = value => {
  const text =
    String(value ?? '')
      .trim()
      .replace(',', '.')

  if (text === '') return NaN

  return Number(text)
}


export const formatDecimal = value =>
  String(value).replace('.', ',')


// Lowercase, accent-free text for search and
// name comparisons ("Maçã" matches "maca").
export const normalizeText = value =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()


export const getProductName = (
  product,
  productId
) =>
  product?.name ??
  String(productId ?? '').replace(/_/g, ' ')


// Name plus brand ("Sabão em pó Ypê") for messages and search.
// Only user-created products have a brand; CEASA ones never do.
export const getProductLabel = (
  product,
  productId
) =>
  [getProductName(product, productId), product?.brand]
    .filter(Boolean)
    .join(' ')


// Each brand is its own product (its own price), so a product is
// identified by name + brand. A missing brand only matches a
// product without one.
export const findProductByName = (
  products,
  name,
  brand = null
) =>
  products.find(
    product =>
      normalizeText(product.name) === normalizeText(name) &&
      normalizeText(product.brand) === normalizeText(brand)
  )


// CEASA units come uppercase ("KG", "UND", "MOL"...).
const UNIT_LABELS = {
  KG: 'kg',
  UN: 'un',
  UND: 'un',
  DZ: 'un', // dozen-priced products are shown per unit
  MOL: 'maço',
  BDJ: 'bandeja',
  CX: 'caixa',
  CXT: 'caixeta',
  VASO: 'vaso',
  L: 'L'
}

export const getDisplayUnit = unit => {
  if (!unit) return ''

  return UNIT_LABELS[unit.toUpperCase()] ?? unit.toLowerCase()
}


export const getEffectivePrice = (
  unit,
  price
) =>
  unit === 'DZ'
    ? price / 12
    : price


export const getItemAmount = item =>
  item.amount ?? 1


// The user's local day as "2026-11-07" (toISOString would give the UTC
// day, which is already tomorrow after 21h in Brazil).
export const getLocalIsoDate = (date = new Date()) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-')


const isoDayNumber = isoDate =>
  Date.parse(`${isoDate}T12:00:00Z`) / 86400000

// Whole days between a price's date and today.
export const getPriceAgeDays = (
  fileDate,
  today = getLocalIsoDate()
) =>
  fileDate
    ? Math.round(isoDayNumber(today) - isoDayNumber(fileDate))
    : null


/** Store prices (products CEASA doesn't quote) */

// Prices of supermarket products vary by store; one older than this
// asks the user for an update.
export const STORE_PRICE_MAX_AGE_DAYS = 7

// Stores are chains ("Zaffari"), identified by their normalized name
// so "zaffari" and "Zaffari " are the same store.
export const normalizeStoreId = name =>
  normalizeText(name)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')

export const cleanStoreName = name =>
  String(name ?? '').trim().replace(/\s+/g, ' ')


// products/{id}.storePrices is { [storeId]: { price, previousPrice,
// fileDate, storeName, updatedBy } }. Returned cheapest first.
export const getStorePrices = product =>
  Object.entries(product?.storePrices ?? {})
    .filter(([, entry]) => entry?.price > 0)
    .map(([storeId, entry]) => ({ storeId, ...entry }))
    .sort((a, b) =>
      a.price - b.price ||
      String(a.storeName).localeCompare(String(b.storeName), 'pt-BR')
    )


// Every store anyone has reported a price at, for the store field's
// suggestions. The first spelling seen is the store's name.
export const getKnownStores = products => {
  const stores = new Map()

  products.forEach(product => {
    getStorePrices(product).forEach(({ storeId, storeName }) => {
      if (!stores.has(storeId)) stores.set(storeId, storeName)
    })
  })

  return [...stores]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}


// Typed store name -> { id, name } using the spelling already known
// for that store, or null when empty.
export const resolveStore = (storeName, knownStores = []) => {
  const typed = cleanStoreName(storeName)

  if (!typed) return null

  const id = normalizeStoreId(typed)

  if (!id) return null

  return {
    id,
    name: knownStores.find(known => known.id === id)?.name ?? typed
  }
}


// What a user-reported price (price editor or receipt) writes: the
// product fields to merge and its history doc. A report older than the
// stored price (an old receipt) only goes to history, so it never hides
// a newer one. `fallbackPrevious` ({ average, fileDate }) stands in for
// a product with no latestPrice. Timestamps are added by the caller.
export const buildManualPrice = ({
  product,
  price,
  date,
  store = null,
  userId = null,
  fallbackPrevious = null
}) => {
  const latest = product?.latestPrice ?? fallbackPrevious ?? null
  const atStore = store ? product?.storePrices?.[store.id] : null

  const isLatest = !latest?.fileDate || date >= latest.fileDate
  const isLatestAtStore = !atStore?.fileDate || date >= atStore.fileDate

  const quote = { average: price, min: price, max: price, fileDate: date }
  const storeFields = store ? { storeId: store.id, storeName: store.name } : {}

  return {
    product: {
      ...(isLatest && {
        latestPrice: { ...quote, source: 'manual', ...storeFields },
        previousPrice: latest?.average
          ? { average: latest.average, fileDate: latest.fileDate ?? null }
          : null
      }),
      ...(store && isLatestAtStore && {
        storePrices: {
          [store.id]: {
            price,
            previousPrice: atStore?.price ?? null,
            fileDate: date,
            storeName: store.name,
            updatedBy: userId
          }
        }
      })
    },
    // One history doc per day and store (CEASA ones are per day only).
    historyId: store ? `${date}_${store.id}` : date,
    history: { ...quote, source: 'manual', ...storeFields },
    // For the item's own snapshot.
    previousPrice: atStore?.price ?? latest?.average ?? null
  }
}


// The product's live price wins over the snapshot saved on the item
// when it was added, which remains the fallback for older data.
// Products with store prices use the item's chosen store, or the
// cheapest store when none was chosen (`store.chosen` tells which).
export const getItemPricing = (
  item,
  product
) => {
  const storePrices = getStorePrices(product)

  if (storePrices.length > 0) {
    const chosen = item.storeId
      ? storePrices.find(entry => entry.storeId === item.storeId)
      : null

    const entry = chosen ?? storePrices[0]

    return {
      price: entry.price,
      previousPrice: entry.previousPrice ?? null,
      fileDate: entry.fileDate ?? null,
      store: {
        id: entry.storeId,
        name: entry.storeName,
        chosen: !!chosen
      },
      storeCount: storePrices.length
    }
  }

  const latest = product?.latestPrice

  if (latest?.average) {
    return {
      price: latest.average,
      previousPrice: product.previousPrice?.average ?? null,
      fileDate: latest.fileDate ?? null,
      store: null,
      storeCount: 0
    }
  }

  return {
    price: item.price ?? null,
    previousPrice: item.previousPrice ?? null,
    fileDate: item.fileDate ?? null,
    store: null,
    storeCount: 0
  }
}


// User-entered prices (products CEASA doesn't quote; CEASA products
// have a category) older than a week ask the user for an update.
// CEASA quotes refresh on their own and show "cotação de dd/mm".
export const needsPriceUpdate = (
  item,
  product,
  today = getLocalIsoDate()
) => {
  if (product?.category) return false

  const { price, fileDate } = getItemPricing(item, product)

  return (
    !!price &&
    getPriceAgeDays(fileDate, today) > STORE_PRICE_MAX_AGE_DAYS
  )
}


export const formatPriceAge = days => {
  if (days === null) return ''
  if (days <= 0) return 'atualizado hoje'
  if (days === 1) return 'atualizado ontem'

  return `atualizado há ${days} dias`
}


export const getItemTotal = (
  item,
  product
) => {
  const { price } = getItemPricing(item, product)

  if (!price) return 0

  return (
    getEffectivePrice(product?.unit, price) *
    getItemAmount(item)
  )
}


export const calculateTotalPrice = (
  items,
  productsById
) =>
  items.reduce(
    (sum, item) =>
      sum +
      getItemTotal(
        item,
        productsById.get(item.productId)
      ),
    0
  )


// Positive = cheaper than the previous price snapshot.
export const calculateSavings = (
  items,
  productsById
) =>
  items.reduce(
    (sum, item) => {
      const product = productsById.get(item.productId)

      const { price, previousPrice } =
        getItemPricing(item, product)

      if (!price || !previousPrice) {
        return sum
      }

      const difference =
        getEffectivePrice(product?.unit, previousPrice) -
        getEffectivePrice(product?.unit, price)

      return sum + difference * getItemAmount(item)
    },
    0
  )


export const getPriceTrend = (
  current,
  previous
) => {
  if (!current || !previous) return null

  const percent =
    Math.round(
      ((current - previous) / previous) * 100
    )

  if (percent === 0) return null

  return {
    direction: percent > 0 ? 'up' : 'down',
    percent: Math.abs(percent)
  }
}


// "2026-09-12" -> "12/09"
export const formatShortDate = fileDate => {
  if (!fileDate) return ''

  const [, month, day] =
    String(fileDate).split('-')

  return day && month
    ? `${day}/${month}`
    : ''
}


export const getLatestFileDate = (
  items,
  productsById
) =>
  items.reduce(
    (latest, item) => {
      const { fileDate } = getItemPricing(
        item,
        productsById.get(item.productId)
      )

      return fileDate && fileDate > latest
        ? fileDate
        : latest
    },
    ''
  )


// True when a price is older than `days` (e.g. a product with no
// trade at CEASA for a while keeps its last known price).
export const isStalePrice = (
  fileDate,
  days = 7
) => {
  if (!fileDate) return false

  return getPriceAgeDays(fileDate) > days
}


export const sortItemsByName = (
  items,
  productsById
) =>
  [...items].sort((a, b) =>
    getProductName(
      productsById.get(a.productId),
      a.productId
    ).localeCompare(
      getProductName(
        productsById.get(b.productId),
        b.productId
      ),
      'pt-BR'
    )
  )
