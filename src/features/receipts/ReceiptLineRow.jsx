// Third-party
import {
  Autocomplete,
  Box,
  Checkbox,
  Chip,
  Collapse,
  createFilterOptions,
  InputAdornment,
  Paper,
  TextField,
  Typography
} from '@mui/material'

// Utils
import {
  formatCurrency,
  formatDecimal,
  getProductLabel
} from '../../utils/shoppingHelpers'
import { toAppUnit } from '../../utils/receiptHelpers'


const filterOptions = createFilterOptions({
  stringify: getProductLabel,
  limit: 50
})


// One receipt line in the review: include it or not, the product it
// prices (an existing one, or a new one typed by name) and the unit
// price, which the user can correct.
function ReceiptLineRow({ row, products, productsById, onChange }) {
  const { line, include, target, price } = row

  const product = target.productId ? productsById.get(target.productId) : null
  const label = product ? getProductLabel(product) : target.name ?? ''

  const update = changes => onChange({ ...row, ...changes })

  const quantity = line.quantity
    ? `${formatDecimal(line.quantity)} ${line.unit?.toLowerCase() ?? ''} × `
    : ''

  return (
    <Paper
      elevation={0}
      sx={{
        p: 1.25,
        pl: 0.5,
        borderRadius: '18px',
        border: 1,
        borderColor: 'divider',
        opacity: include ? 1 : 0.62
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
        <Checkbox
          checked={include}
          onChange={event => update({ include: event.target.checked })}
          slotProps={{ input: { 'aria-label': `Salvar preço de ${line.description}` } }}
          sx={{ mt: -0.75 }}
        />

        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="body2"
            sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}
          >
            {line.description}
          </Typography>

          <Typography variant="caption" color="text.secondary">
            {quantity}
            {line.unitPrice ? formatCurrency(line.unitPrice) : '—'}
            {line.total ? ` = ${formatCurrency(line.total)}` : ''}
            {line.produce && ' · hortifrúti: o preço vem do CEASA'}
          </Typography>

          <Collapse in={include} unmountOnExit>
            <Autocomplete
              freeSolo
              options={products}
              filterOptions={filterOptions}
              getOptionLabel={option =>
                typeof option === 'string' ? option : getProductLabel(option)
              }
              isOptionEqualToValue={(option, value) => option.id === value?.id}
              value={product ?? (target.name || null)}
              inputValue={label}
              onInputChange={(_event, value, reason) => {
                if (reason === 'input') {
                  update({ target: { name: value, brand: target.brand ?? null } })
                }
              }}
              onChange={(_event, value) => {
                if (value && typeof value === 'object') {
                  update({ target: { productId: value.id } })
                } else {
                  update({ target: { name: value ?? '', brand: target.brand ?? null } })
                }
              }}
              renderOption={(props, option) => {
                const { key, ...optionProps } = props

                return (
                  <li key={key} {...optionProps}>
                    {getProductLabel(option)}
                  </li>
                )
              }}
              renderInput={params => (
                <TextField
                  {...params}
                  label="Produto"
                  size="small"
                  slotProps={{
                    input: {
                      ...params.InputProps,
                      endAdornment: (
                        <>
                          {!product && label && (
                            <Chip label="novo" size="small" sx={{ mr: 0.5 }} />
                          )}
                          {params.InputProps.endAdornment}
                        </>
                      )
                    }
                  }}
                />
              )}
              sx={{ mt: 1.25 }}
            />

            <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
              {!product && (
                <TextField
                  label="Marca (opcional)"
                  size="small"
                  value={target.brand ?? ''}
                  onChange={event =>
                    update({ target: { ...target, brand: event.target.value } })
                  }
                  slotProps={{ htmlInput: { maxLength: 40, autoCapitalize: 'words' } }}
                  sx={{ flex: 1, minWidth: 0 }}
                />
              )}

              <TextField
                label="Preço"
                size="small"
                value={price}
                onChange={event => update({ price: event.target.value })}
                slotProps={{
                  input: {
                    startAdornment: <InputAdornment position="start">R$</InputAdornment>,
                    endAdornment: (
                      <InputAdornment position="end">
                        /{product?.unit ?? toAppUnit(line.unit)}
                      </InputAdornment>
                    )
                  },
                  htmlInput: { inputMode: 'decimal' }
                }}
                sx={{ width: product ? '100%' : 150, flexShrink: 0 }}
              />
            </Box>
          </Collapse>
        </Box>
      </Box>
    </Paper>
  )
}

export default ReceiptLineRow
