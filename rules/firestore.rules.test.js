// Firestore security rules, run against the emulator:
//   npm run test:rules
// Each case mirrors a write the app (or an abuse of it) makes.

// Third-party
import { readFileSync } from 'node:fs'
import { after, before, beforeEach, describe, test } from 'node:test'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from '@firebase/rules-unit-testing'

// Firebase
import {
  arrayRemove,
  arrayUnion,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore'


const OWNER = 'owner'
const MEMBER = 'member'
const STRANGER = 'stranger'

let env

const db = uid => env.authenticatedContext(uid).firestore()

const seed = (path, data) =>
  env.withSecurityRulesDisabled(context =>
    setDoc(doc(context.firestore(), path), data)
  )


before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-xepa',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') }
  })
})

after(() => env.cleanup())

beforeEach(async () => {
  await env.clearFirestore()

  await seed('sharedLists/list', {
    name: 'Casa',
    ownerId: OWNER,
    members: [OWNER, MEMBER]
  })

  await seed('sharedLists/list/items/item', {
    productId: 'banana_prata',
    amount: 1,
    checked: false
  })

  await seed('products/banana_prata', {
    name: 'Banana Prata',
    unit: 'KG',
    category: 'FRUTAS NACIONAIS',
    latestPrice: { average: 5, fileDate: '2026-11-06' }
  })

  await seed('products/alcool', {
    name: 'Álcool',
    brand: 'Zepellin',
    unit: 'un',
    latestPrice: { average: 10, fileDate: '2026-11-01', source: 'manual' },
    storePrices: {
      zaffari: { price: 10, fileDate: '2026-11-01', storeName: 'Zaffari' }
    }
  })

  await seed('prices/banana_prata/history/2026-11-06', {
    average: 5, min: 4, max: 6, fileDate: '2026-11-06', source: 'ceasa'
  })

  await seed('users/member/notifications/n1', { title: 'Oi', read: false })
})


describe('shared lists', () => {
  const newList = uid => ({
    name: 'Minha Lista',
    ownerId: uid,
    members: [uid],
    createdAt: serverTimestamp()
  })

  test('a user creates their own list', async () => {
    await assertSucceeds(setDoc(doc(db(STRANGER), 'sharedLists/new'), newList(STRANGER)))
  })

  test('a list for someone else, or with extra members, is refused', async () => {
    await assertFails(setDoc(doc(db(STRANGER), 'sharedLists/new'), newList(OWNER)))
    await assertFails(setDoc(doc(db(STRANGER), 'sharedLists/new'), {
      ...newList(STRANGER),
      members: [STRANGER, OWNER]
    }))
  })

  test('only members read a list', async () => {
    await assertSucceeds(getDoc(doc(db(MEMBER), 'sharedLists/list')))
    await assertFails(getDoc(doc(db(STRANGER), 'sharedLists/list')))
  })

  test('any member invites people', async () => {
    await assertSucceeds(updateDoc(doc(db(OWNER), 'sharedLists/list'), { members: arrayUnion('a') }))
    await assertSucceeds(updateDoc(doc(db(MEMBER), 'sharedLists/list'), { members: arrayUnion('b') }))
    await assertFails(updateDoc(doc(db(STRANGER), 'sharedLists/list'), { members: arrayUnion(STRANGER) }))
  })

  test('the owner removes members; other members only remove themselves', async () => {
    await seed('sharedLists/list', { name: 'Casa', ownerId: OWNER, members: [OWNER, MEMBER, 'c'] })

    await assertFails(updateDoc(doc(db(MEMBER), 'sharedLists/list'), { members: arrayRemove('c') }))
    await assertFails(updateDoc(doc(db(MEMBER), 'sharedLists/list'), { members: arrayRemove(OWNER) }))
    await assertSucceeds(updateDoc(doc(db(OWNER), 'sharedLists/list'), { members: arrayRemove('c') }))
    await assertSucceeds(updateDoc(doc(db(MEMBER), 'sharedLists/list'), { members: arrayRemove(MEMBER) }))
  })

  test('the owner can neither leave nor hand over the list', async () => {
    await assertFails(updateDoc(doc(db(OWNER), 'sharedLists/list'), { members: arrayRemove(OWNER) }))
    await assertFails(updateDoc(doc(db(OWNER), 'sharedLists/list'), { ownerId: MEMBER }))
    await assertFails(updateDoc(doc(db(MEMBER), 'sharedLists/list'), { ownerId: MEMBER }))
  })

  test('only the owner renames the list', async () => {
    await assertSucceeds(updateDoc(doc(db(OWNER), 'sharedLists/list'), { name: 'Praia' }))
    await assertFails(updateDoc(doc(db(MEMBER), 'sharedLists/list'), { name: 'Sítio' }))
  })

  test('only the owner deletes the list, items included (deleteList)', async () => {
    await assertFails(deleteDoc(doc(db(MEMBER), 'sharedLists/list')))

    const ownerDb = db(OWNER)
    const batch = writeBatch(ownerDb)

    batch.delete(doc(ownerDb, 'sharedLists/list/items/item'))
    batch.delete(doc(ownerDb, 'sharedLists/list'))

    await assertSucceeds(batch.commit())
  })
})


describe('list items', () => {
  test('members read and write items', async () => {
    await assertSucceeds(getDoc(doc(db(MEMBER), 'sharedLists/list/items/item')))
    await assertSucceeds(updateDoc(doc(db(MEMBER), 'sharedLists/list/items/item'), {
      checked: true,
      storeId: 'zaffari'
    }))
    await assertSucceeds(setDoc(doc(db(OWNER), 'sharedLists/list/items/new'), {
      productId: 'alcool', amount: 1, checked: false, addedBy: OWNER
    }))
  })

  test('strangers and missing lists are refused', async () => {
    await assertFails(getDoc(doc(db(STRANGER), 'sharedLists/list/items/item')))
    await assertFails(updateDoc(doc(db(STRANGER), 'sharedLists/list/items/item'), { checked: true }))
    await assertFails(setDoc(doc(db(OWNER), 'sharedLists/missing/items/x'), { amount: 1 }))
  })
})


describe('products', () => {
  test('a user creates a product (addItem, recipes)', async () => {
    await assertSucceeds(setDoc(doc(db(STRANGER), 'products/sabao'), {
      name: 'Sabão', unit: null, createdAt: serverTimestamp()
    }))
  })

  test('a user-created product can not pretend to be from CEASA', async () => {
    await assertFails(setDoc(doc(db(STRANGER), 'products/fake'), {
      name: 'Banana', category: 'FRUTAS'
    }))
    await assertFails(updateDoc(doc(db(STRANGER), 'products/alcool'), { category: 'FRUTAS' }))
  })

  test('a store price merges into a user product (setItemPrice)', async () => {
    await assertSucceeds(setDoc(doc(db(MEMBER), 'products/alcool'), {
      latestPrice: { average: 15, min: 15, max: 15, fileDate: '2026-11-07', source: 'manual', storeId: 'rissul', storeName: 'Rissul' },
      previousPrice: { average: 10, fileDate: '2026-11-01' },
      storePrices: {
        rissul: { price: 15, previousPrice: null, fileDate: '2026-11-07', storeName: 'Rissul', updatedBy: MEMBER }
      },
      priceUpdatedAt: serverTimestamp()
    }, { merge: true }))
  })

  test('a receipt creates a priced product (useReceiptScan)', async () => {
    await assertSucceeds(setDoc(doc(db(MEMBER), 'products/queijo_new'), {
      name: 'Queijo', brand: 'Tirol', unit: 'kg',
      latestPrice: { average: 45.5, min: 45.5, max: 45.5, fileDate: '2026-11-07', source: 'manual', storeId: 'rissul', storeName: 'Rissul' },
      previousPrice: null,
      storePrices: {
        rissul: { price: 45.5, previousPrice: null, fileDate: '2026-11-07', storeName: 'Rissul', updatedBy: MEMBER }
      },
      createdAt: serverTimestamp(),
      priceUpdatedAt: serverTimestamp()
    }))
  })

  test('CEASA products can not be changed by users', async () => {
    await assertFails(updateDoc(doc(db(MEMBER), 'products/banana_prata'), {
      'latestPrice.average': 0.01
    }))
    await assertFails(updateDoc(doc(db(MEMBER), 'products/banana_prata'), { unit: null }))
    await assertFails(updateDoc(doc(db(MEMBER), 'products/banana_prata'), { name: 'Banana podre' }))
  })

  test('the recipe placeholder merge on an existing CEASA product is allowed', async () => {
    await assertSucceeds(setDoc(doc(db(MEMBER), 'products/banana_prata'), {
      name: 'Banana Prata', createdAt: serverTimestamp()
    }, { merge: true }))
  })

  test('nobody deletes products', async () => {
    await assertFails(deleteDoc(doc(db(MEMBER), 'products/alcool')))
    await assertFails(deleteDoc(doc(db(MEMBER), 'products/banana_prata')))
  })
})


describe('price history', () => {
  const manual = {
    average: 15, min: 15, max: 15, fileDate: '2026-11-07',
    source: 'manual', storeId: 'rissul', storeName: 'Rissul',
    uploadedAt: serverTimestamp()
  }

  test('users write and update manual prices', async () => {
    const ref = doc(db(MEMBER), 'prices/alcool/history/2026-11-07_rissul')

    await assertSucceeds(setDoc(ref, manual))
    await assertSucceeds(setDoc(ref, { ...manual, average: 14 }))
  })

  test('receipt prices are manual history', async () => {
    await assertSucceeds(setDoc(
      doc(db(MEMBER), 'prices/alcool/history/2026-11-05_rissul'),
      { ...manual, fileDate: '2026-11-05', via: 'receipt' }
    ))
  })

  test('CEASA quotes can not be written or overwritten', async () => {
    await assertFails(setDoc(doc(db(MEMBER), 'prices/banana_prata/history/2026-11-07'), {
      ...manual, source: 'ceasa'
    }))
    await assertFails(setDoc(doc(db(MEMBER), 'prices/banana_prata/history/2026-11-06'), manual))
  })

  test('nobody deletes history', async () => {
    await assertFails(deleteDoc(doc(db(MEMBER), 'prices/banana_prata/history/2026-11-06')))
  })
})


describe('server-only and personal data', () => {
  test('meta is readable, import markers are not', async () => {
    await assertSucceeds(getDoc(doc(db(MEMBER), 'meta/ceasa')))
    await assertFails(setDoc(doc(db(MEMBER), 'meta/ceasa'), { lastStatus: 'ok' }))
    await assertFails(getDoc(doc(db(MEMBER), 'ceasaImports/2026-11-06')))
  })

  test('the receipt counter is server-only', async () => {
    await assertFails(getDoc(doc(db(MEMBER), 'receiptUsage/member')))
    await assertFails(setDoc(doc(db(MEMBER), 'receiptUsage/member'), { date: '2026-11-07', count: 0 }))
  })

  test('notifications: only the owner marks them read', async () => {
    await assertSucceeds(updateDoc(doc(db(MEMBER), 'users/member/notifications/n1'), { read: true }))
    await assertFails(updateDoc(doc(db(MEMBER), 'users/member/notifications/n1'), { title: 'x' }))
    await assertFails(getDoc(doc(db(OWNER), 'users/member/notifications/n1')))
  })

  test('fcm tokens are private to their user', async () => {
    await assertSucceeds(setDoc(doc(db(MEMBER), 'users/member/fcmTokens/t1'), { token: 't1' }))
    await assertFails(setDoc(doc(db(OWNER), 'users/member/fcmTokens/t1'), { token: 't1' }))
  })
})
