// React
import { useRef, useState } from 'react'

// Third-party
import { Box, Button, CircularProgress, Typography } from '@mui/material'

import NoPhotographyOutlinedIcon from '@mui/icons-material/NoPhotographyOutlined'
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined'

// Hooks
import useQrScanner from '../../hooks/useQrScanner'

// Utils
import { isNfceQrCode } from '../../utils/receiptHelpers'


const CAMERA_MESSAGES = {
  denied:
    'Permita o acesso à câmera nas configurações do navegador para ler o QR code, ou use uma foto da nota.',
  unavailable:
    'Não foi possível abrir a câmera neste aparelho. Use uma foto da nota.'
}


// The live camera for the receipt's QR code, with a way out to a photo
// (gallery or camera) for receipts whose QR code won't scan.
function QrScanner({ onQrCode, onPickPhoto }) {
  const videoRef = useRef(null)
  const [wrongCode, setWrongCode] = useState(false)

  const status = useQrScanner({
    videoRef,
    onCode: text => {
      if (!isNfceQrCode(text)) {
        setWrongCode(true)
        return false
      }

      onQrCode(text)
      return true
    }
  })

  const failed = status === 'denied' || status === 'unavailable'

  return (
    <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Box
        sx={{
          position: 'relative',
          flex: 1,
          minHeight: 280,
          bgcolor: '#000',
          overflow: 'hidden'
        }}
      >
        <Box
          component="video"
          ref={videoRef}
          muted
          playsInline
          autoPlay
          sx={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: failed ? 'none' : 'block'
          }}
        />

        {status === 'scanning' && (
          <Box
            aria-hidden
            sx={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              width: 'min(64vw, 260px)',
              aspectRatio: '1',
              transform: 'translate(-50%, -50%)',
              border: '3px solid #FFD400',
              borderRadius: '18px',
              boxShadow: '0 0 0 100vmax rgba(0, 0, 0, 0.45)'
            }}
          />
        )}

        {status === 'starting' && (
          <CircularProgress
            sx={{ position: 'absolute', top: '50%', left: '50%', mt: -2.5, ml: -2.5, color: '#fff' }}
          />
        )}

        {failed && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              px: 4,
              color: '#fff'
            }}
          >
            <NoPhotographyOutlinedIcon sx={{ fontSize: 44, opacity: 0.7, mb: 1.5 }} />
            <Typography sx={{ maxWidth: 320 }}>{CAMERA_MESSAGES[status]}</Typography>
          </Box>
        )}
      </Box>

      <Box
        sx={{
          px: 2,
          pt: 2,
          pb: 'calc(16px + env(safe-area-inset-bottom))',
          textAlign: 'center'
        }}
      >
        {!failed && (
          <Typography sx={{ fontWeight: 600 }}>
            {wrongCode
              ? 'Esse QR code não é de uma nota fiscal do RS.'
              : 'Aponte a câmera para o QR code da nota'}
          </Typography>
        )}

        {!failed && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
            Os preços vêm direto da SEFAZ, sem precisar fotografar a nota.
          </Typography>
        )}

        <Button
          variant={failed ? 'contained' : 'outlined'}
          size="large"
          fullWidth
          startIcon={<PhotoLibraryOutlinedIcon />}
          onClick={onPickPhoto}
        >
          Usar uma foto da nota
        </Button>
      </Box>
    </Box>
  )
}

export default QrScanner
