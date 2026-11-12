// React
import { useState } from 'react'

// Third-party
import {
  Autocomplete,
  Box,
  Button,
  InputAdornment,
  MenuItem,
  TextField,
  Typography
} from '@mui/material'

// Utils
import {
  cleanStoreName,
  parseDecimal
} from '../../utils/shoppingHelpers'


const UNITS = ['kg', 'un', 'L']


const helpText = ({ askBrand, askStore }) => {
  if (askStore) {
    return askBrand
      ? 'Cada marca e cada loja têm seu preço. Ele fica disponível para todos que usam este produto.'
      : 'Cada loja tem seu preço. Ele fica disponível para todos que usam este produto.'
  }

  return 'O preço fica disponível para todos que usam este produto.'
}


// Price entry for items without a CEASA price.
// The unit is only asked when the product doesn't have one yet; the
// brand (optional) only on a user-created product's first price. The
// store is required for user-created products (prices vary by store);
// `stores` are suggestions and `initialStore` prefills an update.
function PriceEditor({
  needsUnit,
  askBrand,
  askStore,
  stores = [],
  initialStore = '',
  onSave
}) {
  const [price, setPrice] = useState('')
  const [unit, setUnit] = useState('')
  const [brand, setBrand] = useState('')
  const [store, setStore] = useState(initialStore)

  const parsedPrice = parseDecimal(price)
  const storeName = cleanStoreName(store)

  const isValid =
    parsedPrice > 0 &&
    (!needsUnit || !!unit) &&
    (!askStore || !!storeName)

  const handleSubmit = event => {
    event.preventDefault()

    if (!isValid) return

    onSave(
      Math.round(parsedPrice * 100) / 100,
      needsUnit ? unit : null,
      (askBrand && brand.trim()) || null,
      askStore ? storeName : null
    )
  }

  // Focus goes to the first field the user still has to fill.
  const focusStore = askStore && !initialStore
  const focusBrand = askBrand && !focusStore

  return (
    <Box component="form" onSubmit={handleSubmit} sx={{ mt: 1.5 }}>
      {askStore && (
        <Autocomplete
          freeSolo
          options={stores.map(option => option.name)}
          inputValue={store}
          onInputChange={(_event, value) => setStore(value)}
          renderInput={params => (
            <TextField
              {...params}
              label="Loja"
              placeholder="Ex.: Zaffari"
              size="small"
              autoFocus={focusStore}
              slotProps={{
                htmlInput: {
                  ...params.inputProps,
                  maxLength: 40,
                  autoCapitalize: 'words',
                  enterKeyHint: 'next'
                }
              }}
            />
          )}
          sx={{ mb: 1 }}
        />
      )}

      {askBrand && (
        <TextField
          label="Marca (opcional)"
          placeholder="Ex.: Ypê"
          size="small"
          fullWidth
          autoFocus={focusBrand}
          value={brand}
          onChange={event => setBrand(event.target.value)}
          slotProps={{
            htmlInput: {
              maxLength: 40,
              autoCapitalize: 'words',
              enterKeyHint: 'next'
            }
          }}
          sx={{ mb: 1 }}
        />
      )}

      <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
        <TextField
          label="Preço"
          placeholder="0,00"
          size="small"
          autoFocus={!focusStore && !focusBrand}
          value={price}
          onChange={event => setPrice(event.target.value)}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">R$</InputAdornment>
              )
            },
            htmlInput: {
              inputMode: 'decimal',
              enterKeyHint: 'done'
            }
          }}
          sx={{ flex: 1, minWidth: 0 }}
        />

        {needsUnit && (
          <TextField
            select
            label="Por"
            size="small"
            value={unit}
            onChange={event => setUnit(event.target.value)}
            sx={{ width: 84, flexShrink: 0 }}
          >
            {UNITS.map(option => (
              <MenuItem key={option} value={option}>
                {option}
              </MenuItem>
            ))}
          </TextField>
        )}

        <Button
          type="submit"
          variant="contained"
          disabled={!isValid}
          sx={{ height: 40, flexShrink: 0 }}
        >
          Salvar
        </Button>
      </Box>

      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: 'block', mt: 0.75 }}
      >
        {helpText({ askBrand, askStore })}
      </Typography>
    </Box>
  )
}

export default PriceEditor
