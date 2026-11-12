// Third-party
import assert from 'node:assert/strict'
import test from 'node:test'

// Utils
import {
  findProductByName,
  getItemPricing,
  getProductLabel,
  getKnownStores,
  getLocalIsoDate,
  getPriceAgeDays,
  getStorePrices,
  needsPriceUpdate,
  normalizeStoreId
} from './shoppingHelpers.js'


const products = [
  { id: 'banana_prata', name: 'Banana Prata', unit: 'KG', category: 'Frutas' },
  { id: 'a', name: 'Sabão em pó' },
  { id: 'b', name: 'Sabão em pó', brand: 'Ypê' },
  { id: 'c', name: 'Sabão em pó', brand: 'Omo' }
]


test('getProductLabel appends the brand when there is one', () => {
  assert.equal(getProductLabel(products[2]), 'Sabão em pó Ypê')
  assert.equal(getProductLabel(products[1]), 'Sabão em pó')
  assert.equal(getProductLabel(undefined, 'feijao_preto'), 'feijao preto')
})


test('findProductByName matches name and brand, ignoring case and accents', () => {
  assert.equal(findProductByName(products, 'sabao em po', 'ype')?.id, 'b')
  assert.equal(findProductByName(products, 'Sabão em pó', 'OMO')?.id, 'c')
  assert.equal(findProductByName(products, 'Sabão em pó', 'Brilhante'), undefined)
})


test('findProductByName without a brand only matches brandless products', () => {
  assert.equal(findProductByName(products, 'sabão em pó')?.id, 'a')
  assert.equal(findProductByName(products.slice(2), 'sabão em pó'), undefined)
  assert.equal(findProductByName(products, 'banana prata')?.id, 'banana_prata')
})


const alcohol = {
  id: 'alcool',
  name: 'Álcool',
  brand: 'Zepellin',
  latestPrice: { average: 15, fileDate: '2026-11-05' },
  storePrices: {
    rissul: { price: 15, previousPrice: 14, fileDate: '2026-11-05', storeName: 'Rissul' },
    zaffari: { price: 10, previousPrice: null, fileDate: '2026-10-20', storeName: 'Zaffari' }
  }
}


test('normalizeStoreId ignores case, accents and spacing', () => {
  assert.equal(normalizeStoreId('  Zaffari '), 'zaffari')
  assert.equal(normalizeStoreId('Pão de Açúcar'), 'pao_de_acucar')
  assert.equal(normalizeStoreId('Super  Rissul!'), 'super_rissul')
})


test('getStorePrices lists stores cheapest first', () => {
  assert.deepEqual(
    getStorePrices(alcohol).map(entry => entry.storeId),
    ['zaffari', 'rissul']
  )
  assert.deepEqual(getStorePrices({ name: 'Sal' }), [])
})


test('getItemPricing uses the chosen store, else the cheapest', () => {
  const cheapest = getItemPricing({}, alcohol)

  assert.equal(cheapest.price, 10)
  assert.deepEqual(cheapest.store, { id: 'zaffari', name: 'Zaffari', chosen: false })
  assert.equal(cheapest.storeCount, 2)

  const chosen = getItemPricing({ storeId: 'rissul' }, alcohol)

  assert.equal(chosen.price, 15)
  assert.equal(chosen.previousPrice, 14)
  assert.equal(chosen.store.chosen, true)

  // A store without a price falls back to the cheapest.
  assert.equal(getItemPricing({ storeId: 'nacional' }, alcohol).price, 10)
})


test('getItemPricing without store prices keeps the old behavior', () => {
  const ceasa = { latestPrice: { average: 5, fileDate: '2026-11-06' }, previousPrice: { average: 4 } }

  assert.equal(getItemPricing({ price: 9 }, ceasa).price, 5)
  assert.equal(getItemPricing({ price: 9 }, ceasa).store, null)
  assert.equal(getItemPricing({ price: 9, fileDate: '2026-01-01' }, undefined).price, 9)
})


test('getKnownStores keeps one entry per store', () => {
  const other = {
    storePrices: { zaffari: { price: 3, fileDate: '2026-11-01', storeName: 'zaffari' } }
  }

  assert.deepEqual(
    getKnownStores([alcohol, other]).map(store => store.name),
    ['Rissul', 'Zaffari']
  )
})


test('getPriceAgeDays counts calendar days', () => {
  assert.equal(getPriceAgeDays('2026-11-07', '2026-11-07'), 0)
  assert.equal(getPriceAgeDays('2026-10-31', '2026-11-07'), 7)
  assert.equal(getPriceAgeDays('2026-02-28', '2026-03-01'), 1)
  assert.equal(getPriceAgeDays(null), null)
})


test('getLocalIsoDate uses the local day', () => {
  assert.equal(getLocalIsoDate(new Date(2026, 0, 5, 23, 30)), '2026-01-05')
})


test('needsPriceUpdate flags user prices older than a week', () => {
  const today = '2026-11-07'

  // Cheapest store (Zaffari) is 18 days old; Rissul is 2.
  assert.equal(needsPriceUpdate({}, alcohol, today), true)
  assert.equal(needsPriceUpdate({ storeId: 'rissul' }, alcohol, today), false)

  // CEASA products update on their own.
  const banana = { category: 'Frutas', latestPrice: { average: 5, fileDate: '2026-10-01' } }
  assert.equal(needsPriceUpdate({}, banana, today), false)

  // No price yet: nothing to update.
  assert.equal(needsPriceUpdate({}, { name: 'Sal' }, today), false)
})
