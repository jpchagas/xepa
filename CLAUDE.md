# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Xepa is a mobile-first PWA for collaborative grocery shopping lists with historical price data (sourced from CEASA/RS spreadsheets). Stack: React 19 + Vite 7, Material UI 7, React Router 7, Framer Motion, Firebase Auth + Firestore, deployed to Firebase Hosting. Plain JavaScript (JSX), no TypeScript. UI copy is in Portuguese (pt-BR).

## Commands

```bash
npm run dev        # Vite dev server
npm run build      # production build to dist/
npm run lint       # ESLint (flat config, eslint.config.js)
npm run preview    # serve the production build
npm test           # node:test for src/**/*.test.js (recipe/swap data + helpers)
npm run nutrition  # re-download src/data/nutrition.js from TabNut (after editing swapGroups.js)
firebase deploy --only hosting   # deploys dist/ (SPA rewrite to index.html)
npm run test:rules               # firestore.rules against the Firestore emulator (rules/*.test.js; needs Java)
firebase deploy --only firestore:rules

cd functions && npm test         # node:test suite for the CEASA import and receipts (runs before every functions deploy)
firebase functions:secrets:set ANTHROPIC_API_KEY  # once, for readReceipt
firebase deploy --only functions # needs the Blaze plan
```

Both the web app (`npm test`) and `functions/` have node:test suites. Web files imported by tests must use explicit `.js` extensions on their own imports (Node ESM), e.g. `recipeHelpers.js`.

## Architecture

Strict split: **components render UI, hooks own state and Firestore logic**.

- `src/main.jsx` — StrictMode → MUI ThemeProvider → CssBaseline → BrowserRouter → App.
- `src/theme.js` — design tokens (`brand`, `brandGradient`) and MUI overrides. Brand yellow `#FFD400` is a fill color only; non-filled primary buttons/labels use ink (`#16161A`) because yellow text is unreadable on white. Note: in `sx`, a numeric `borderRadius` is multiplied by `shape.borderRadius` (14), so use px strings (`'18px'`).
- `src/App.jsx` — composition only: `useAuth()` + `useSplashScreen()` gate a presentational `SplashScreen`, then render `IOSInstallBanner` (outside the animation tree) and `AppRoutes`.
- `src/routes/` — `AppRoutes` wraps `Routes` in `AnimatePresence mode="wait"` keyed by pathname (routes only — don't put other children inside it). Use `PublicRoute`/`PrivateRoute` guards rather than inline `user ? … : <Navigate>`.
- `src/features/<feature>/` — feature UI. In `auth/`, `Login`/`Register`/`ForgotPassword` are page composition only; `*Form` components are pure form UI; `AuthLayout`/`AuthCard` are shared shells; logic lives in `useLogin`/`useRegister`/`useForgotPassword`.
- `src/pages/MainScreen.jsx` — the main authenticated screen (receives `user` from `AppRoutes`); wires the hooks together and passes data/handlers to `features/shopping` and `features/settings`. The active tab lives in the URL (`/main?tab=settings`) so Back from Privacy/Contact returns to Settings. Destructive list actions go through one `ConfirmDialog`; item removals use an undo snackbar (`useAlert` + `AppSnackbar`).
- `src/components/` — shared UI: `feedback/` (splash, snackbar, confirm dialog, iOS install banner, ads), `navigation/`, `layout/` (`PageSlide`, `StaticPage`), `inputs/PasswordField`, `display/UserAvatar`.
- `src/hooks/` — all Firestore reads/writes and realtime `onSnapshot` listeners. `useShoppingItems` does **not** await writes: Firestore applies them to the local cache instantly and syncs later (works offline in the store); failures go to its `onError` option. Its state is keyed by list id so a previous list's items never flash after switching.
- `src/services/firebase.js` — the single Firebase init; exports `auth`, `db` (Firestore with `persistentLocalCache`). Import from `services/firebase`, never a local `./firebase`.
- `src/utils/shoppingHelpers.js` — pure price/format helpers. They take a product (or a `productsById` Map), not the products array. Use `parseDecimal` for user-typed numbers (pt-BR keyboards type `0,5`). `authErrors.js` maps Firebase error codes to pt-BR messages; `userHelpers.js` avatar initial/color; `deviceUtils.js` iOS/Safari/standalone detection.

### Firestore data model

Security rules are versioned in `firestore.rules` (Cloud Functions bypass them). When adding a client write, add a case to `rules/firestore.rules.test.js`: users can't write CEASA products (those with `category`) except the recipe placeholder's `createdAt`, can't set `category`, never delete products or history, and only write `source: 'manual'` history; only a list's owner deletes, renames or removes others from it, any member invites, non-owners can leave.

- `users` — user docs (created on register; looked up by email when sharing).
- `products` — catalog: `name`, `unit` (CEASA codes: KG, UND, DZ, MOL, BDJ, CX…; `getDisplayUnit` maps them to labels), `category`, and the live price summary `latestPrice` {average, min, max, fileDate} / `previousPrice` {average, fileDate}. Users can create products manually; those (never CEASA ones) can have an optional `brand`, set in the item's "Informar preço" editor. Each brand is its own product with its own price, so products are identified by name + brand (`findProductByName`; no brand matches only brandless products). Saving a brand that already exists for that name moves the item to that product. Search matches the brand; recipes only match brandless products. Prices of non-CEASA products vary by store, so they also have `storePrices` { [storeId]: { price, previousPrice, fileDate, storeName, updatedBy } }: stores are chains, `storeId` is `normalizeStoreId(name)`, and the store field (required in the price editor for non-CEASA products) suggests stores from `getKnownStores(products)` — there is no `stores` collection. `latestPrice` keeps the most recent report.
- `prices/{productId}/history/{fileDate}` — one doc per quote day (`average`/`min`/`max`, `source: 'ceasa' | 'manual'`); manual prices with a store use `{fileDate}_{storeId}` and carry `storeId`/`storeName`; ones saved from a receipt also have `via: 'receipt'` (their `source` stays `'manual'`, the only value the rules accept from clients).
- `ceasaImports/{fileDate}` — server-only marker that a CEASA quote was imported (idempotency).
- `receiptUsage/{uid}` — server-only `{ date, count }` of receipts read today (`RECEIPT_DAILY_LIMIT`).
- `users/{uid}/notifications/{id}` — written only by Cloud Functions; the app reads them and sets `read`. Ids: `items-{listId}-{actorUid}` (grouped while unread, 30 min window) and `prices-{listId}-{fileDate}`.
- `users/{uid}/fcmTokens/{token}` — one doc per device with push enabled; written by the app, dead tokens deleted by the functions.
- `users/{uid}.notifications` — `{ itemsAdded, priceIncreases }` preferences (missing = on).
- `meta/ceasa` — import status (`lastRunAt`, `lastStatus`, `lastError`, `latestFileDate`), shown in Settings; clients need read access.
- `sharedLists` — `name`, `ownerId`, `members` (array of uids; queried with `array-contains`). A default "Minha Lista" is auto-created only after the **server** confirms the user has none (an empty cache snapshot is ignored). Only the owner sees "Excluir lista" (deleting also batch-deletes its items); other members get "Sair da lista". The selected list id is remembered in `localStorage`.
- `sharedLists/{listId}/items` — `productId`, `price`, `previousPrice`, `amount`, `fileDate`, `isCustom`, `checked`, `recipes` (names of recipes the item was added for, shown as "Para: …"), `addedBy` (uid; drives "item added" notifications), `restored` (set by undo so it doesn't notify again), `swappedFrom` ({ productId, name } after a cheaper swap), `swapDismissed` (product ids the user chose not to swap to), `storeId` (store the user plans to buy at; set by the store picker or when reporting a price). **Lists show the product's live price** via `getItemPricing(item, product)` — the item's chosen store, else the cheapest store, else `latestPrice`; the item's own price fields are a snapshot taken when it was added and only used as a fallback. Adding a product already on the list increments `amount` — unless that item is checked (already bought): then it's replaced by a new item (delete + create, so members are notified) with amount 1 and no recipes/swap state; recipes do the same with their amount. A manually entered price (products CEASA doesn't quote) updates the product's `latestPrice` and `storePrices` too, so every user sees it. User prices older than 7 days (`needsPriceUpdate`, `STORE_PRICE_MAX_AGE_DAYS`) show an "atualizar?" prompt on the item and a count in `ListSummary` (in-app only, no push). Client dates use `getLocalIsoDate` (the device's day), never `toISOString`.

### CEASA price import (`functions/`)

Prices come from CEASA/RS's public Google Drive folder (year → `MM/AAAA Mês` → one `Cotacao DD/MM/AAAA.pdf` per business day). A scheduled Cloud Function (`syncCeasaPricesDaily`, `southamerica-east1`, 9h/12h/16h Mon–Sat São Paulo time) and the admin-only callable `refreshCeasaPrices` ("Atualizar preços agora" in Settings) both run `syncCeasaPrices`:

- `ceasa/drive.js` lists folders via Drive's public embedded-folder page and downloads via the public link — no API key, but unofficial; it throws on an empty root listing or a non-PDF download rather than silently importing nothing. Swapping to the Drive API only touches this file.
- `ceasa/parseQuote.js` reads the PDF with `pdfjs-dist`: each table cell is one text item, so rows are rebuilt by y-coordinate; a price row has exactly 5 cells (`Produto, UND, MAX, MAIS FREQUENTE, MÍNIMO`) and a single uppercase cell is a category. Rows with R$ 0.00 (no trade that day) are skipped so a product keeps its last real price (the list then shows "cotação de dd/mm").
- `ceasa/syncPrices.js` — first run backfills 90 days, later runs look back 10 days and skip dates already in `ceasaImports`. History is written per file; product summaries (`mergeQuote`, order-independent) and import markers are written last, so an interrupted run is simply redone. Product ids come from `normalizeProductId` — keep it byte-for-byte stable or new imports will create duplicate products.
- The admin is a hardcoded email in both `functions/src/index.js` (enforced) and `MainScreen` (UI only).

### Notifications

Created server-side in `functions/src/notifications/` (texts in `messages.js` are pure and tested):
- `notifyListItemAdded` (Firestore trigger on new items): notifies the **other** members of a shared list; a transaction groups bursts (a recipe adds many items) into one notification per list + person.
- After a CEASA import, `notifyPriceIncreases` notifies members of lists with **unchecked** items whose price rose ≥ 5% (`PRICE_INCREASE_THRESHOLD`) in the newest quote; skipped for quotes older than 3 days (backfills).
- `deliver.js` stores the doc and sends a data-only FCM web push with a `tag` (same tag replaces the device notification instead of stacking).

Client: `useNotifications` (feed, unread badge, toast for news while open), `usePushNotifications` (permission + FCM token; needs `FCM_VAPID_KEY` in `services/firebase.js`, otherwise the Settings switch is hidden), `useNotificationPrefs`. `public/push-sw.js` is imported into the Workbox service worker (`vite.config.js` → `workbox.importScripts`): it skips the system notification when the app is in front (except iOS, which requires one per push) and routes taps via `postMessage` → `useServiceWorkerMessages`. Links are `/main?list={id}`; `MainScreen` selects the list and clears the param. iOS web push only works for the app installed on the home screen.

### Receipts ("Ler nota fiscal")

From the list's ⋮ menu or the bottom of the list. It opens the live camera first (`QrScanner` + `useQrScanner`: `getUserMedia`, needs HTTPS; frames decoded by `createQrReader` — `BarcodeDetector`, else lazy-loaded `jsqr` — and only RS NFC-e codes accepted, `isNfceQrCode`); a scanned code calls `readReceipt` with the QR text and **no photo**, and if SEFAZ then fails the function throws `failed-precondition` (quota refunded) and the app asks for a photo. "Usar uma foto da nota" opens the file picker instead: `useReceiptScan.scan` loads the photo, looks for the QR code in it (`findQrCode`), and calls `readReceipt` with a JPEG (long edge 2400 px), the QR text, the priceable products (no `category`; list items marked) and known store names. The function (`functions/src/receipts/`) counts the daily quota (refunded when the read fails), then: `nfce.js` fetches SEFAZ-RS's consultation page (RS access keys only, SEFAZ/SVRS hosts only, follows the page's iframe) and parses items by the SVRS layout's classes (`txtTit`, `Rqtd`, `RUN`, `RvlUnit`, `valor`); if that fails, Claude (`claude.js`, `claude-opus-5-5`, JSON schema output, server-side `fallbacks: 'default'`) reads the photo. Claude always does the matching to product ids (validated against the ids sent) and the store's chain name; NFC-e numbers are never replaced by the model's. Nothing is saved server-side: `ReceiptDialog` shows each line (produce defaults to excluded — CEASA prices those), the user fixes matches/prices/store/date, and `useReceiptScan.save` writes through `buildManualPrice` (shared with `setItemPrice`), which never lets an older receipt overwrite a newer `latestPrice` or store price. The NFC-e parser was checked against a real page (`dfe-portal.svrs.rs.gov.br/Dfe/QrCodeNFce`, Nov 2026; the test fixture copies its markup with made-up values — note the literal no-break space before unit prices): if SEFAZ changes the layout, photo reads silently fall back to Claude and QR-only reads ask for a photo.

### Cheaper swaps

`utils/swapHelpers.findSwap` suggests, per unchecked item, a cheaper product with similar nutrition. Candidates come only from the curated groups in `src/data/swapGroups.js` (products that work alike in the kitchen; each has a TabNut id and a cooking note). Nutrition (`src/data/nutrition.js`, generated from TabNut/USDA SR25 by `scripts/build-nutrition.mjs` and committed — never fetched at runtime) is similar when every main nutrient per 100 g (kcal, protein, carbs, fat, fiber, with small-value floors) differs by ≤ 35%. The alternative must also share the CEASA unit, be ≥ 10% cheaper with fresh prices, and not already be on the list or dismissed. Items added for a recipe show a "Muda a receita" warning with the alternative's cooking note. Beef isn't covered: TabNut has no Brazilian cuts. `npm test` checks every group product exists in the CEASA quote (including R$ 0,00 rows, via `parseQuotePdf().skippedRows`), has nutrition data, and that each group has a single unit.

### Seasonal produce

`src/data/seasons.js` holds the season calendar (foods by everyday name) and `FOOD_PRODUCTS` (food → CEASA product names; imported products deliberately excluded, "cebolinha" → "Tempero Verde"). `utils/seasonHelpers.getSeason` uses southern-hemisphere boundaries (Dec 21 / Mar 21 / Jun 21 / Sep 23) so shared months aren't ambiguous. `MainScreen` computes the season once at load; `SeasonBadge` ("da estação") shows on list items and in the add-item search, whose empty state lists in-season products first. `npm test` validates every mapped name against the CEASA quote.

### Recipes

Curated, versioned in the repo: `src/data/recipes.js` (format documented at the top of the file); the app has a **Receitas** tab (`?tab=recipes`). Each ingredient maps to the list either as an exact CEASA product name (`list.ceasa`, live price, amount in the product's unit — kg, or units for DZ/UND/MOL/BDJ products) or as an off-CEASA product by name. `utils/recipeHelpers.js` scales servings and amounts (kg rounds to 50 g; only lata/caixinha/pacote quantities scale for off-CEASA products), estimates cost, and never name-matches an off-CEASA ingredient to a CEASA product (CEASA's "Mostarda" is mustard greens). Pantry (`pantry: true`) and "opcional" ingredients start unchecked. `useShoppingItems.addRecipeItems` writes everything in one batch, summing into existing items. `npm test` checks every `ceasa` name against the real quote in `functions/test/fixtures/` — add a recipe, run the tests.

`utils/productIds.js` is the client copy of the CEASA product-id rule; a test keeps it identical to `functions/src/ceasa/syncPrices.js`.

## Conventions

- Group imports under comment headers, in this order: `// React`, `// Third-party`, `// Firebase`, `// Components`, `// Hooks`, `// Services`, `// Utils`.
- Keep components readable; avoid unnecessary abstraction.
- Input fields keep local UI state separate from persisted data ("input is not data"): e.g. quantity is edited freely and saved on `onBlur`, validated only when persisted.
