// Browser-only helpers for receipt photos.

// Long edge of the photo sent for reading: receipts are long and
// narrow, so a smaller image makes the print unreadable.
export const RECEIPT_MAX_SIDE = 2400
const JPEG_QUALITY = 0.82

// QR codes are tried at these sizes (a small QR in a big photo needs
// the larger one; the smaller is faster).
const QR_SIDES = [1600, 2600]


// File -> drawable image, upright (EXIF rotation applied).
export async function loadImage(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      // Older Safari: fall back to an <img>, which also honors EXIF.
    }
  }

  const url = URL.createObjectURL(file)

  try {
    const image = new Image()

    image.src = url
    await image.decode()

    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}


// Works for images, bitmaps and <video> frames.
const sizeOf = image => ({
  width: image.videoWidth || image.naturalWidth || image.width,
  height: image.videoHeight || image.naturalHeight || image.height
})

// Draws the image with its long edge at most `maxSide` (on `canvas`
// when given, so a camera loop reuses one).
export function drawScaled(image, maxSide, canvas = document.createElement('canvas')) {
  const { width, height } = sizeOf(image)
  const scale = Math.min(1, maxSide / Math.max(width, height))

  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)

  canvas
    .getContext('2d', { willReadFrequently: true })
    .drawImage(image, 0, 0, canvas.width, canvas.height)

  return canvas
}

// Base64 JPEG without the "data:" prefix.
export const toJpegBase64 = canvas =>
  canvas.toDataURL('image/jpeg', JPEG_QUALITY).split(',')[1]


const newBarcodeDetector = async () => {
  if (!('BarcodeDetector' in window)) return null

  try {
    const formats = await window.BarcodeDetector.getSupportedFormats?.()

    if (formats && !formats.includes('qr_code')) return null

    return new window.BarcodeDetector({ formats: ['qr_code'] })
  } catch {
    return null
  }
}

const readWithJsQr = (jsQR, image, side, canvas) => {
  drawScaled(image, side, canvas)

  const { data, width, height } = canvas
    .getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, canvas.width, canvas.height)

  return jsQR(data, width, height, { inversionAttempts: 'dontInvert' })?.data || null
}


// The QR code's text in a photo, or null. Uses the browser's detector
// when it has one (Android Chrome) and jsQR otherwise (iOS Safari).
export async function findQrCode(image) {
  const detector = await newBarcodeDetector()

  if (detector) {
    try {
      const [code] = await detector.detect(image)

      if (code?.rawValue) return code.rawValue
    } catch {
      // Unsupported image: try jsQR.
    }
  }

  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')

  for (const side of QR_SIDES) {
    const text = readWithJsQr(jsQR, image, side, canvas)

    if (text) return text

    // The photo is already smaller than this size.
    if (Math.max(canvas.width, canvas.height) < side) break
  }

  return null
}


// Long edge of the camera frames decoded by jsQR (it's slow on big
// frames; a receipt's QR code fills the viewfinder anyway).
const VIDEO_QR_SIDE = 960

// For the live camera: a function frame (<video>) -> QR text or null.
export async function createQrReader() {
  const detector = await newBarcodeDetector()

  if (detector) {
    return async video => (await detector.detect(video))[0]?.rawValue || null
  }

  const { default: jsQR } = await import('jsqr')
  const canvas = document.createElement('canvas')

  return async video => readWithJsQr(jsQR, video, VIDEO_QR_SIDE, canvas)
}
