// React
import { forwardRef, useMemo, useState } from 'react'

// Third-party
import {
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  Dialog,
  IconButton,
  Slide,
  Stack,
  TextField,
  Typography,
  useMediaQuery
} from '@mui/material'
import { useTheme } from '@mui/material/styles'

import CloseIcon from '@mui/icons-material/Close'
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined'
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner'
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined'

// Components
import QrScanner from './QrScanner'
import ReceiptLineRow from './ReceiptLineRow'

// Utils
import {
  buildReviewRows,
  clampReceiptDate,
  planReceiptSave
} from '../../utils/receiptHelpers'
import {
  cleanStoreName,
  getLocalIsoDate
} from '../../utils/shoppingHelpers'


const SlideUp = forwardRef(function SlideUp(props, ref) {
  return <Slide direction="up" ref={ref} {...props} />
})


function Reading({ step, fromQr }) {
  return (
    <Box sx={{ textAlign: 'center', py: 10, px: 3 }}>
      <CircularProgress />

      <Typography sx={{ mt: 2, fontWeight: 600 }}>
        {step === 'qr'
          ? 'Procurando o QR code…'
          : fromQr
            ? 'Consultando a nota na SEFAZ…'
            : 'Lendo a nota…'}
      </Typography>

      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        Isso leva alguns segundos.
      </Typography>
    </Box>
  )
}


// After a scanned QR code fails, a photo is the way forward; after a
// photo fails, scanning the QR code may still work.
function Failure({ message, fromQr, onScan, onPickPhoto }) {
  const scanButton = (
    <Button
      key="scan"
      variant={fromQr ? 'outlined' : 'contained'}
      startIcon={<QrCodeScannerIcon />}
      onClick={onScan}
    >
      Escanear QR code
    </Button>
  )

  const photoButton = (
    <Button
      key="photo"
      variant={fromQr ? 'contained' : 'outlined'}
      startIcon={<PhotoLibraryOutlinedIcon />}
      onClick={onPickPhoto}
    >
      Usar uma foto
    </Button>
  )

  return (
    <Box sx={{ textAlign: 'center', py: 10, px: 3 }}>
      <ReceiptLongOutlinedIcon sx={{ fontSize: 48, color: 'text.disabled' }} />

      <Typography sx={{ mt: 1.5, mb: 3, maxWidth: 320, mx: 'auto' }}>
        {message}
      </Typography>

      <Stack spacing={1.25} sx={{ maxWidth: 280, mx: 'auto' }}>
        {fromQr ? [photoButton, scanButton] : [scanButton, photoButton]}
      </Stack>
    </Box>
  )
}


// Local review state; remounted for each new result (key).
function Review({ result, products, productsById, stores, onSave }) {
  const [rows, setRows] = useState(() =>
    buildReviewRows(result.lines, productsById)
  )

  const [storeName, setStoreName] = useState(result.storeName ?? '')

  const [date, setDate] = useState(() =>
    clampReceiptDate(result.purchaseDate)
  )

  const count = planReceiptSave(rows, products).length
  const hasStore = !!cleanStoreName(storeName)

  const updateRow = updated =>
    setRows(current =>
      current.map(row => (row.key === updated.key ? updated : row))
    )

  return (
    <>
      <Box sx={{ flex: 1, overflowY: 'auto', px: 2, pt: 2, pb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {result.source === 'nfce'
            ? 'Dados oficiais da nota (SEFAZ). Confira os produtos antes de salvar.'
            : 'Lido da foto. Confira os produtos e os preços antes de salvar.'}
        </Typography>

        <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
          <Autocomplete
            freeSolo
            options={stores.map(store => store.name)}
            inputValue={storeName}
            onInputChange={(_event, value) => setStoreName(value)}
            renderInput={params => (
              <TextField
                {...params}
                label="Loja"
                size="small"
                required
                error={!hasStore}
                slotProps={{
                  htmlInput: {
                    ...params.inputProps,
                    maxLength: 40,
                    autoCapitalize: 'words'
                  }
                }}
              />
            )}
            sx={{ flex: 1, minWidth: 0 }}
          />

          <TextField
            label="Data"
            type="date"
            size="small"
            value={date}
            onChange={event => setDate(clampReceiptDate(event.target.value))}
            slotProps={{
              htmlInput: { max: getLocalIsoDate() },
              inputLabel: { shrink: true }
            }}
            sx={{ width: 160, flexShrink: 0 }}
          />
        </Box>

        <Stack spacing={1}>
          {rows.map(row => (
            <ReceiptLineRow
              key={row.key}
              row={row}
              products={products}
              productsById={productsById}
              onChange={updateRow}
            />
          ))}
        </Stack>

        {typeof result.remaining === 'number' && (
          <Typography
            variant="caption"
            color="text.disabled"
            sx={{ display: 'block', textAlign: 'center', mt: 2 }}
          >
            {result.remaining === 1
              ? 'Você pode ler mais 1 nota hoje.'
              : `Você pode ler mais ${result.remaining} notas hoje.`}
          </Typography>
        )}
      </Box>

      <Box
        sx={{
          px: 2,
          pt: 1.5,
          pb: 'calc(12px + env(safe-area-inset-bottom))',
          borderTop: 1,
          borderColor: 'divider'
        }}
      >
        <Button
          variant="contained"
          size="large"
          fullWidth
          disabled={count === 0 || !hasStore}
          onClick={() => onSave({ rows, storeName, date })}
        >
          {count === 1 ? 'Salvar 1 preço' : `Salvar ${count} preços`}
        </Button>
      </Box>
    </>
  )
}


// "Ler nota fiscal": the QR scanner, progress, errors and the review of
// a read receipt. `scan` is useReceiptScan's state and actions;
// `onPickPhoto` opens the photo picker. Only products users can price
// are offered as matches.
function ReceiptDialog({
  scan,
  products,
  productsById,
  stores,
  onClose,
  onPickPhoto,
  onSave
}) {
  const theme = useTheme()
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'))

  const pricedProducts = useMemo(
    () => products.filter(product => product.name && !product.category),
    [products]
  )

  return (
    <Dialog
      open={scan.status !== 'idle'}
      onClose={onClose}
      fullScreen={fullScreen}
      fullWidth
      maxWidth="sm"
      slots={{ transition: SlideUp }}
      slotProps={{
        paper: {
          sx: {
            bgcolor: 'background.default',
            height: { sm: '85vh' }
          }
        }
      }}
    >
      <Box
        sx={{
          px: 2,
          pt: fullScreen ? 'calc(12px + env(safe-area-inset-top))' : 2,
          pb: 1.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: 1,
          borderColor: 'divider'
        }}
      >
        <Typography variant="h6" component="h2">
          Nota fiscal
        </Typography>

        <IconButton aria-label="Fechar" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </Box>

      {scan.status === 'scanning' && (
        <QrScanner onQrCode={scan.scanQr} onPickPhoto={onPickPhoto} />
      )}

      {scan.status === 'reading' && (
        <Reading step={scan.step} fromQr={scan.fromQr} />
      )}

      {scan.status === 'error' && (
        <Failure
          message={scan.message}
          fromQr={scan.fromQr}
          onScan={scan.start}
          onPickPhoto={onPickPhoto}
        />
      )}

      {scan.status === 'review' && (
        <Review
          key={scan.result.id}
          result={scan.result}
          products={pricedProducts}
          productsById={productsById}
          stores={stores}
          onSave={onSave}
        />
      )}
    </Dialog>
  )
}

export default ReceiptDialog
