// React
import { useRef, useState } from 'react'

// Firebase
import {
  collection,
  doc,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'

import { db, functions } from '../services/firebase'

// Utils
import {
  drawScaled,
  findQrCode,
  loadImage,
  RECEIPT_MAX_SIDE,
  toJpegBase64
} from '../utils/imageUtils'
import {
  buildReceiptCandidates,
  planReceiptSave
} from '../utils/receiptHelpers'
import {
  buildManualPrice,
  getKnownStores,
  resolveStore
} from '../utils/shoppingHelpers'


const readReceiptCall = httpsCallable(functions, 'readReceipt', {
  timeout: 120_000
})

const IDLE = { status: 'idle' }

const ERROR_MESSAGES = {
  'functions/failed-precondition':
    'Não conseguimos consultar esta nota na SEFAZ agora. Use uma foto da nota inteira para ler os preços.',
  'functions/resource-exhausted':
    'Você atingiu o limite de notas por hoje. Tente de novo amanhã.',
  'functions/invalid-argument':
    'Não conseguimos usar esta foto. Tente outra.',
  'functions/unauthenticated':
    'Entre na sua conta para ler notas.',
  'functions/deadline-exceeded':
    'A leitura demorou demais. Tente de novo.'
}

const GENERIC_ERROR =
  'Não foi possível ler a nota. Verifique sua conexão e tente de novo.'


// "Ler nota fiscal": reads a receipt with the `readReceipt` Cloud
// Function, from a QR code scanned with the camera (the NFC-e record,
// no photo) or from a photo (its QR code when it has a readable one,
// else the photo itself), and saves the prices the user confirms, at
// the receipt's store.
//
// status: idle -> scanning (live camera) -> reading (step: 'qr' |
// 'reading') -> review (result) or error (message, fromQr). Like the
// item writes, saving isn't awaited: failures go to `onError`.
function useReceiptScan({ products, listProductIds, userId, onError }) {
  const [state, setState] = useState(IDLE)

  // Ignores a read that finishes after the dialog was closed.
  const runRef = useRef(0)


  const read = async (run, { qrText, image = null }) => {
    const isCurrent = () => runRef.current === run

    setState({ status: 'reading', step: 'reading', fromQr: !!qrText })

    try {
      const { data } = await readReceiptCall({
        ...(image && { image }),
        qrText,
        candidates: buildReceiptCandidates(products, listProductIds),
        knownStores: getKnownStores(products).map(store => store.name)
      })

      if (!isCurrent()) return

      if (data.unreadable || data.lines.length === 0) {
        setState({
          status: 'error',
          fromQr: !image,
          message: 'Não encontramos preços nesta foto. Tente uma foto mais nítida, com a nota inteira.'
        })

        return
      }

      setState({ status: 'review', result: { ...data, id: run } })
    } catch (error) {
      console.error(error)

      if (!isCurrent()) return

      setState({
        status: 'error',
        fromQr: !image,
        message: ERROR_MESSAGES[error.code] ?? GENERIC_ERROR
      })
    }
  }


  // Opens the live camera.
  const start = () => {
    runRef.current++
    setState({ status: 'scanning' })
  }


  // A receipt QR code from the camera: SEFAZ has the whole receipt.
  const scanQr = qrText => read(++runRef.current, { qrText })


  const scan = async file => {
    const run = ++runRef.current

    setState({ status: 'reading', step: 'qr' })

    try {
      const image = await loadImage(file)
      const qrText = await findQrCode(image).catch(() => null)

      if (runRef.current !== run) return

      await read(run, {
        qrText,
        image: {
          mediaType: 'image/jpeg',
          data: toJpegBase64(drawScaled(image, RECEIPT_MAX_SIDE))
        }
      })
    } catch (error) {
      console.error(error)

      if (runRef.current !== run) return

      setState({
        status: 'error',
        message: 'Não conseguimos abrir esta foto. Tente outra.'
      })
    }
  }


  const close = () => {
    runRef.current++
    setState(IDLE)
  }


  // rows: reviewed rows (utils/receiptHelpers). Returns the number of
  // prices saved.
  const save = ({ rows, storeName, date }) => {
    const store = resolveStore(storeName, getKnownStores(products))
    const entries = planReceiptSave(rows, products)

    if (!store || entries.length === 0) return 0

    const batch = writeBatch(db)

    entries.forEach(entry => {
      const productRef = entry.product
        ? doc(db, 'products', entry.product.id)
        : doc(collection(db, 'products'))

      const manual = buildManualPrice({
        product: entry.product ?? null,
        price: entry.price,
        date,
        store,
        userId: userId ?? null
      })

      if (entry.product) {
        // Nothing newer to merge when the receipt is older than the
        // product's prices; history still records it.
        if (Object.keys(manual.product).length > 0 || !entry.product.unit) {
          batch.set(
            productRef,
            {
              ...(!entry.product.unit && { unit: entry.unit }),
              ...manual.product,
              priceUpdatedAt: serverTimestamp()
            },
            { merge: true }
          )
        }
      } else {
        batch.set(productRef, {
          name: entry.name,
          ...(entry.brand && { brand: entry.brand }),
          unit: entry.unit,
          ...manual.product,
          createdAt: serverTimestamp(),
          priceUpdatedAt: serverTimestamp()
        })
      }

      batch.set(
        doc(db, 'prices', productRef.id, 'history', manual.historyId),
        // The rules only accept source 'manual' from the app.
        { ...manual.history, via: 'receipt', uploadedAt: serverTimestamp() }
      )
    })

    batch.commit().catch(error => {
      console.error(error)
      onError?.(error)
    })

    setState(IDLE)

    return entries.length
  }


  return {
    ...state,
    start,
    scanQr,
    scan,
    save,
    close
  }
}

export default useReceiptScan
