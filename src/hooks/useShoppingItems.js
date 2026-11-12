// React
import { useEffect, useRef, useState } from 'react'

// Firebase
import {
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore'

import { db } from '../services/firebase'

// Utils
import {
  cleanStoreName,
  findProductByName,
  getItemAmount,
  getItemPricing,
  getKnownStores,
  getLocalIsoDate,
  normalizeStoreId,
  normalizeText
} from '../utils/shoppingHelpers'


const NO_ITEMS = []

const NO_PRICES = { price: null, previousPrice: null, fileDate: null }

// The item's own price fields: a fallback snapshot of the product's
// price when it was added (lists show the live price).
const snapshotPrices = product => {
  if (!product) return NO_PRICES

  const { price, previousPrice, fileDate } = getItemPricing({}, product)

  return { price, previousPrice, fileDate }
}


// Writes are not awaited: Firestore applies them to the local
// cache immediately (the snapshot updates the UI) and syncs when
// online. Failures are reported through `onError`.
// `userId` is stored as `addedBy` on new items so the other members
// of a shared list get notified (functions/src/notifications).
function useShoppingItems(listId, products, { onError, userId } = {}) {
  const [state, setState] = useState({
    listId: null,
    items: NO_ITEMS
  })

  const onErrorRef = useRef(onError)

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])


  useEffect(() => {
    if (!listId) return

    const unsubscribe = onSnapshot(
      collection(db, 'sharedLists', listId, 'items'),
      snapshot => {
        setState({
          listId,
          items: snapshot.docs.map(docSnap => ({
            id: docSnap.id,
            ...docSnap.data()
          }))
        })
      },
      error => {
        console.error(error)
        setState({ listId, items: NO_ITEMS })
      }
    )

    return () => unsubscribe()
  }, [listId])


  // Items from a previously selected list are never shown.
  const isCurrent =
    !!listId && state.listId === listId

  const items =
    isCurrent ? state.items : NO_ITEMS

  const loading =
    !!listId && !isCurrent


  const track = write => {
    write.catch(error => {
      console.error(error)
      onErrorRef.current?.(error)
    })
  }

  const itemsRef = () =>
    collection(db, 'sharedLists', listId, 'items')

  const itemRef = id =>
    doc(db, 'sharedLists', listId, 'items', id)


  const updateAmount = (id, amount) => {
    if (!listId) return

    if (isNaN(amount) || amount < 0) return

    track(
      updateDoc(itemRef(id), { amount })
    )
  }


  // newItem: { type: 'existing', product, storeId? } | { type: 'new', name }
  // Adding a product that's already on the list bumps its amount.
  // `storeId` picks the store to buy it at (else the cheapest is shown).
  const addItem = async newItem => {
    if (!newItem || !listId) return null

    let productId = null
    let product = null

    if (newItem.type === 'existing') {
      product = newItem.product
      productId = product.id
    }

    if (newItem.type === 'new') {
      const name = newItem.name.trim()

      if (!name) return null

      // A new product has no brand yet (it's set in the price
      // editor), so only a brandless product with this name is reused.
      product = findProductByName(products, name) ?? null

      if (product) {
        productId = product.id
      } else {
        const productRef =
          doc(collection(db, 'products'))

        track(
          setDoc(productRef, {
            name,
            unit: null,
            createdAt: serverTimestamp()
          })
        )

        productId = productRef.id
      }
    }

    if (!productId) return null

    const storeId = newItem.storeId ?? null

    const existingItem = items.find(
      item => item.productId === productId
    )

    if (existingItem) {
      track(
        updateDoc(itemRef(existingItem.id), {
          amount: getItemAmount(existingItem) + 1,
          ...(storeId && { storeId })
        })
      )

      return { status: 'incremented', productId }
    }

    track(
      setDoc(doc(itemsRef()), {
        productId,
        ...snapshotPrices(product),
        amount: 1,
        checked: false,
        ...(storeId && { storeId }),
        addedBy: userId ?? null,
        createdAt: serverTimestamp(),
        isCustom: newItem.type === 'new'
      })
    )

    return { status: 'added', productId }
  }


  // Manual price for products CEASA doesn't quote, stored on the
  // product (every list sees it), in its history, and on the item as a
  // fallback.
  // `storeName` (required for non-CEASA products) says where the price
  // was found: it goes to the product's `storePrices` and becomes the
  // item's store. `latestPrice` keeps the most recent report.
  // `brand` (optional) names the product's brand. When that name +
  // brand already exists, the item moves to it so each brand keeps
  // its own prices; otherwise the brand is set on the product.
  const setItemPrice = (item, price, unit, brand, storeName) => {
    if (!listId || !item?.productId) return

    const product = products.find(
      candidate => candidate.id === item.productId
    )

    const target = brand && product
      ? findProductByName(products, product.name, brand)
      : null

    const productId = target?.id ?? item.productId
    const priced = target ?? product

    const previous =
      priced?.latestPrice ??
      (item.price && { average: item.price, fileDate: item.fileDate })

    // Reuse the spelling already known for this store.
    const typedStore = cleanStoreName(storeName)
    const storeId = typedStore ? normalizeStoreId(typedStore) : null

    const store = storeId && {
      id: storeId,
      name:
        getKnownStores(products).find(known => known.id === storeId)?.name ??
        typedStore
    }

    const previousAtStore =
      store && priced?.storePrices?.[store.id]?.price

    const date = getLocalIsoDate()

    const quote = {
      average: price,
      min: price,
      max: price,
      fileDate: date
    }

    const batch = writeBatch(db)

    // merge: true merges nested maps, so other stores' prices stay.
    batch.set(
      doc(db, 'products', productId),
      {
        ...(unit && !target?.unit && { unit }),
        ...(brand && !target && { brand }),
        latestPrice: {
          ...quote,
          source: 'manual',
          ...(store && { storeId: store.id, storeName: store.name })
        },
        previousPrice: previous?.average
          ? { average: previous.average, fileDate: previous.fileDate ?? null }
          : null,
        ...(store && {
          storePrices: {
            [store.id]: {
              price,
              previousPrice: previousAtStore ?? null,
              fileDate: date,
              storeName: store.name,
              updatedBy: userId ?? null
            }
          }
        }),
        priceUpdatedAt: serverTimestamp()
      },
      { merge: true }
    )

    // One history doc per day and store (CEASA ones are per day only).
    batch.set(
      doc(
        db,
        'prices',
        productId,
        'history',
        store ? `${date}_${store.id}` : date
      ),
      {
        ...quote,
        source: 'manual',
        ...(store && { storeId: store.id, storeName: store.name }),
        uploadedAt: serverTimestamp()
      }
    )

    const prices = {
      price,
      previousPrice: previousAtStore ?? previous?.average ?? null,
      fileDate: date,
      ...(store && { storeId: store.id })
    }

    const existingItem = target && items.find(
      candidate =>
        candidate.productId === target.id && candidate.id !== item.id
    )

    if (existingItem) {
      // That brand is already on the list: merge into it.
      batch.update(itemRef(existingItem.id), {
        ...prices,
        amount:
          Math.round(
            (getItemAmount(existingItem) + getItemAmount(item)) * 1000
          ) / 1000
      })

      batch.delete(itemRef(item.id))
    } else {
      batch.update(itemRef(item.id), { ...prices, productId })
    }

    track(batch.commit())
  }


  // Where the user plans to buy the item (one of the product's stores).
  const selectStore = (item, storeId) => {
    if (!listId) return

    track(
      updateDoc(itemRef(item.id), { storeId })
    )
  }


  // Adds a recipe's ingredients in one batch.
  // entries: [{ productId, name, ceasa, amount }]; productId is null
  // for products that don't exist yet. Items already on the list get
  // the amount added (and are unchecked, since more is needed).
  const addRecipeItems = (entries, recipeName) => {
    if (!listId || entries.length === 0) return null

    const productsById = new Map(
      products.map(product => [product.id, product])
    )

    const batch = writeBatch(db)

    let added = 0
    let updated = 0

    for (const entry of entries) {
      let productId = entry.productId

      // Off-CEASA entries never reuse a CEASA product with the same
      // name (CEASA's "Mostarda" is mustard greens).
      const product = productId
        ? productsById.get(productId)
        : products.find(
            candidate =>
              !candidate.category &&
              !candidate.brand &&
              normalizeText(candidate.name) === normalizeText(entry.name)
          )

      if (product) {
        productId = product.id
      } else if (productId) {
        // CEASA product not imported yet (or not loaded yet): create it
        // under its CEASA id so the next import fills in unit, category
        // and price. No `unit` here: when the product does exist, this
        // merge must not wipe its real unit (and the rules only let it
        // touch createdAt).
        batch.set(
          doc(db, 'products', productId),
          { name: entry.name, createdAt: serverTimestamp() },
          { merge: true }
        )
      } else {
        const productRef = doc(collection(db, 'products'))

        batch.set(productRef, {
          name: entry.name,
          unit: null,
          createdAt: serverTimestamp()
        })

        productId = productRef.id
      }

      const existingItem = items.find(
        item => item.productId === productId
      )

      if (existingItem) {
        batch.update(itemRef(existingItem.id), {
          amount:
            Math.round(
              (getItemAmount(existingItem) + entry.amount) * 1000
            ) / 1000,
          checked: false,
          recipes: arrayUnion(recipeName)
        })

        updated++
        continue
      }

      batch.set(doc(itemsRef()), {
        productId,
        ...snapshotPrices(product),
        amount: entry.amount,
        checked: false,
        isCustom: !entry.ceasa,
        recipes: [recipeName],
        addedBy: userId ?? null,
        createdAt: serverTimestamp()
      })

      added++
    }

    track(batch.commit())

    return { added, updated }
  }


  // Replaces the item's product with a cheaper, similar one. The amount
  // and recipes stay; `swappedFrom` records the original for the
  // "Trocado de ..." caption and for undo.
  const swapItem = (item, product, fromName) => {
    if (!listId) return

    track(
      updateDoc(itemRef(item.id), {
        productId: product.id,
        price: product.latestPrice?.average ?? null,
        previousPrice: product.previousPrice?.average ?? null,
        fileDate: product.latestPrice?.fileDate ?? null,
        swappedFrom: { productId: item.productId, name: fromName }
      })
    )
  }

  // Puts back the fields an item had before swapItem.
  const undoSwap = item => {
    if (!listId) return

    track(
      updateDoc(itemRef(item.id), {
        productId: item.productId,
        price: item.price ?? null,
        previousPrice: item.previousPrice ?? null,
        fileDate: item.fileDate ?? null,
        swappedFrom: item.swappedFrom ?? deleteField()
      })
    )
  }

  // "Manter": don't suggest this alternative for this item again.
  const dismissSwap = (item, productId) => {
    if (!listId) return

    track(
      updateDoc(itemRef(item.id), {
        swapDismissed: arrayUnion(productId)
      })
    )
  }


  const toggleChecked = item => {
    if (!listId) return

    track(
      updateDoc(itemRef(item.id), {
        checked: !item.checked
      })
    )
  }


  const removeItem = item => {
    if (!listId) return

    track(deleteDoc(itemRef(item.id)))
  }


  // Puts a removed item back with the same id (undo).
  const restoreItem = item => {
    if (!listId) return

    const { id, ...data } = item

    // `restored` stops the "item added" notification from firing again.
    track(setDoc(itemRef(id), { ...data, restored: true }))
  }


  const deleteItems = itemsToDelete => {
    if (!listId || itemsToDelete.length === 0) return

    const batch = writeBatch(db)

    itemsToDelete.forEach(item => {
      batch.delete(itemRef(item.id))
    })

    track(batch.commit())
  }

  const clearItems = () =>
    deleteItems(items)

  const removeCheckedItems = () =>
    deleteItems(items.filter(item => item.checked))


  return {
    items,
    loading,
    addItem,
    addRecipeItems,
    updateAmount,
    setItemPrice,
    selectStore,
    swapItem,
    undoSwap,
    dismissSwap,
    toggleChecked,
    removeItem,
    restoreItem,
    clearItems,
    removeCheckedItems
  }
}

export default useShoppingItems
