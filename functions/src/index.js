// Third-party
import Anthropic from '@anthropic-ai/sdk'

// Firebase
import { initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { setGlobalOptions } from 'firebase-functions'
import { defineSecret } from 'firebase-functions/params'
import * as logger from 'firebase-functions/logger'
import { getMessaging } from 'firebase-admin/messaging'
import { onDocumentCreated } from 'firebase-functions/v2/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { onSchedule } from 'firebase-functions/v2/scheduler'

// Services
import { addDays, syncCeasaPrices, toLocalIsoDate } from './ceasa/syncPrices.js'
import { handleItemAdded } from './notifications/itemsAdded.js'
import { notifyPriceIncreases } from './notifications/priceIncreases.js'
import {
  readReceipt as readReceiptData,
  ReceiptInputError,
  ReceiptNeedsPhotoError,
  ReceiptQuotaError
} from './receipts/readReceipt.js'


initializeApp()

setGlobalOptions({
  region: 'southamerica-east1',
  // One import at a time.
  maxInstances: 1
})

const db = getFirestore()
const messaging = getMessaging()

// Backfills and late imports shouldn't alert about old quotes.
const PRICE_ALERT_MAX_AGE_DAYS = 3

// Same admin as the web app's Settings screen.
const ADMIN_EMAILS = ['jpchagas@gmail.com']

// firebase functions:secrets:set ANTHROPIC_API_KEY
const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY')

const RUN_OPTIONS = {
  timeoutSeconds: 540,
  memory: '512MiB'
}


// Records the outcome in meta/ceasa, which the app shows in Settings.
async function runSync(trigger) {
  const statusRef = db.doc('meta/ceasa')

  try {
    const result = await syncCeasaPrices({ db, logger })

    await statusRef.set(
      {
        lastRunAt: FieldValue.serverTimestamp(),
        lastStatus: 'ok',
        lastError: null,
        lastTrigger: trigger,
        ...(result.importedDates.length > 0 && {
          latestFileDate: result.importedDates.at(-1),
          lastImportAt: FieldValue.serverTimestamp()
        })
      },
      { merge: true }
    )

    logger.info('CEASA sync finished', {
      trigger,
      importedDates: result.importedDates,
      updatedProducts: result.updatedProducts,
      priceIncreases: result.priceIncreases.length
    })

    const latestFileDate = result.importedDates.at(-1)
    const today = toLocalIsoDate(new Date())

    if (
      latestFileDate &&
      latestFileDate >= addDays(today, -PRICE_ALERT_MAX_AGE_DAYS)
    ) {
      // Prices are already saved; a notification failure is logged
      // but doesn't mark the import as failed.
      try {
        await notifyPriceIncreases({
          db,
          messaging,
          logger,
          fileDate: latestFileDate,
          increases: result.priceIncreases
        })
      } catch (error) {
        logger.error('Price notifications failed', { error: error.message })
      }
    }

    return {
      importedDates: result.importedDates,
      updatedProducts: result.updatedProducts
    }
  } catch (error) {
    logger.error('CEASA sync failed', { trigger, error: error.message })

    await statusRef.set(
      {
        lastRunAt: FieldValue.serverTimestamp(),
        lastStatus: 'error',
        lastError: error.message,
        lastTrigger: trigger
      },
      { merge: true }
    )

    throw error
  }
}


// CEASA publishes once per business day, usually between 7h and 11h.
// Extra runs are cheap no-ops and catch late publications.
export const syncCeasaPricesDaily = onSchedule(
  {
    ...RUN_OPTIONS,
    schedule: '0 9,12,16 * * 1-6',
    timeZone: 'America/Sao_Paulo',
    retryCount: 1
  },
  async () => {
    await runSync('schedule')
  }
)


// "Atualizar agora" in the app's Settings (admin only).
export const refreshCeasaPrices = onCall(RUN_OPTIONS, async request => {
  const email = request.auth?.token?.email

  if (!email || !ADMIN_EMAILS.includes(email)) {
    throw new HttpsError('permission-denied', 'Only admins can refresh prices.')
  }

  try {
    return await runSync('manual')
  } catch (error) {
    throw new HttpsError('internal', error.message)
  }
})


// Someone added an item to a shared list: tell the other members.
export const notifyListItemAdded = onDocumentCreated(
  {
    document: 'sharedLists/{listId}/items/{itemId}',
    // Recipes add many items at once; don't queue behind the import's
    // single-instance limit.
    maxInstances: 10
  },
  async event => {
    await handleItemAdded({
      db,
      messaging,
      logger,
      listId: event.params.listId,
      item: event.data?.data()
    })
  }
)


// "Ler nota fiscal": reads a receipt photo (or its NFC-e record) and
// matches the lines to products. The app saves what the user confirms.
export const readReceipt = onCall(
  {
    secrets: [ANTHROPIC_API_KEY],
    timeoutSeconds: 120,
    memory: '512MiB',
    // Independent of the import's single instance.
    maxInstances: 10
  },
  async request => {
    const uid = request.auth?.uid

    if (!uid) {
      throw new HttpsError('unauthenticated', 'Sign in to read receipts.')
    }

    try {
      return await readReceiptData({
        db,
        anthropic: new Anthropic({ apiKey: ANTHROPIC_API_KEY.value() }),
        logger,
        uid,
        data: request.data,
        today: toLocalIsoDate(new Date())
      })
    } catch (error) {
      if (error instanceof ReceiptInputError) {
        throw new HttpsError('invalid-argument', error.message)
      }

      if (error instanceof ReceiptNeedsPhotoError) {
        throw new HttpsError('failed-precondition', error.message)
      }

      if (error instanceof ReceiptQuotaError) {
        throw new HttpsError('resource-exhausted', error.message)
      }

      logger.error('Receipt reading failed', { uid, error: error.message })

      throw new HttpsError('internal', 'Could not read the receipt.')
    }
  }
)
