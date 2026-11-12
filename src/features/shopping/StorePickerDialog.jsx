// Third-party
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  Typography
} from '@mui/material'

import AddIcon from '@mui/icons-material/Add'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'

// Utils
import {
  formatCurrency,
  formatPriceAge,
  getDisplayUnit,
  getEffectivePrice,
  getPriceAgeDays,
  getProductLabel,
  getStorePrices,
  STORE_PRICE_MAX_AGE_DAYS
} from '../../utils/shoppingHelpers'


// The prices found for one product at each store, cheapest first.
// `selectedStoreId` is marked; choosing a row calls onSelect(storeId).
// `onAddStore` (optional) offers entering the price at another store.
function StorePickerDialog({
  open,
  onClose,
  product,
  selectedStoreId,
  onSelect,
  onAddStore
}) {
  const storePrices = getStorePrices(product)
  const displayUnit = getDisplayUnit(product?.unit)

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle sx={{ pb: 0.5 }}>
        Onde comprar
      </DialogTitle>

      <DialogContent sx={{ px: 1 }}>
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ px: 2, mb: 1 }}
        >
          {getProductLabel(product)} · preços informados pelos usuários
        </Typography>

        <List disablePadding>
          {storePrices.map((entry, index) => {
            const days = getPriceAgeDays(entry.fileDate)
            const outdated = days > STORE_PRICE_MAX_AGE_DAYS
            const selected = entry.storeId === selectedStoreId

            return (
              <ListItemButton
                key={entry.storeId}
                selected={selected}
                onClick={() => onSelect(entry.storeId)}
                sx={{ borderRadius: '14px' }}
              >
                <ListItemText
                  primary={entry.storeName}
                  secondary={
                    <Box
                      component="span"
                      sx={{ color: outdated ? 'warning.dark' : undefined }}
                    >
                      {[
                        index === 0 && storePrices.length > 1 && 'mais barato',
                        formatPriceAge(days)
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Box>
                  }
                  slotProps={{
                    primary: { sx: { fontWeight: 600 } }
                  }}
                />

                <Typography
                  sx={{
                    fontWeight: 800,
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap',
                    ml: 1
                  }}
                >
                  {formatCurrency(getEffectivePrice(product?.unit, entry.price))}
                  {displayUnit && (
                    <Typography
                      component="span"
                      variant="body2"
                      color="text.secondary"
                    >
                      /{displayUnit}
                    </Typography>
                  )}
                </Typography>

                {selected && (
                  <CheckCircleIcon
                    color="success"
                    fontSize="small"
                    sx={{ ml: 1 }}
                  />
                )}
              </ListItemButton>
            )
          })}
        </List>
      </DialogContent>

      <DialogActions sx={{ justifyContent: onAddStore ? 'space-between' : 'flex-end' }}>
        {onAddStore && (
          <Button startIcon={<AddIcon />} onClick={onAddStore}>
            Preço em outra loja
          </Button>
        )}

        <Button onClick={onClose}>
          Fechar
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export default StorePickerDialog
