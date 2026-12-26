// React
import { useEffect, useRef, useState } from 'react'

// Utils
import { createQrReader } from '../utils/imageUtils'


const SCAN_INTERVAL_MS = 250

const CAMERA_CONSTRAINTS = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 }
  }
}


// Live QR scanning with the rear camera into `videoRef`'s <video>.
// `onCode(text)` returns true to accept a code (the camera then stops)
// or false to keep scanning. The camera runs while the component that
// uses this is mounted.
//
// status: 'starting' | 'scanning' | 'denied' (permission refused) |
// 'unavailable' (no camera, or not HTTPS).
function useQrScanner({ videoRef, onCode }) {
  const [status, setStatus] = useState('starting')

  const onCodeRef = useRef(onCode)

  useEffect(() => {
    onCodeRef.current = onCode
  })


  useEffect(() => {
    let stopped = false
    let stream = null
    let timer = null

    const stopCamera = () => {
      stream?.getTracks().forEach(track => track.stop())
      stream = null
    }

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('unavailable')
        return
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS)
      } catch (error) {
        if (!stopped) {
          setStatus(error.name === 'NotAllowedError' ? 'denied' : 'unavailable')
        }

        return
      }

      const video = videoRef.current

      if (stopped || !video) {
        stopCamera()
        return
      }

      video.srcObject = stream
      await video.play().catch(() => {})

      const read = await createQrReader()

      if (stopped) return

      setStatus('scanning')

      const tick = async () => {
        if (stopped) return

        const text = video.readyState >= 2
          ? await read(video).catch(() => null)
          : null

        if (stopped) return

        if (text && onCodeRef.current(text)) {
          stopCamera()
          return
        }

        timer = setTimeout(tick, SCAN_INTERVAL_MS)
      }

      tick()
    }

    start()

    return () => {
      stopped = true
      clearTimeout(timer)
      stopCamera()
    }
  }, [videoRef])


  return status
}

export default useQrScanner
