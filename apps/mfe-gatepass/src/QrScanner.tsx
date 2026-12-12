import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import jsQR from 'jsqr';
import { PropPulseTheme } from '@proppulse/shared';

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function QrScanner({
  label,
  onScanned,
}: {
  label: string;
  onScanned: (token: string) => void;
}) {
  const [cameraActive, setCameraActive] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onScannedRef = useRef(onScanned);
  onScannedRef.current = onScanned;

  useEffect(() => {
    if (Platform.OS !== 'web' || !cameraActive) return;

    let stopped = false;
    let stream: MediaStream | null = null;
    let rafId = 0;

    async function startCamera() {
      setScanError(null);
      try {
        if (!navigator?.mediaDevices?.getUserMedia) {
          setScanError('Camera API unavailable in this browser. Use "Scan QR Image" instead.');
          setCameraActive(false);
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (stopped || !videoRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play();

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        const tick = () => {
          if (stopped || !videoRef.current || !ctx) return;
          if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imageData.data, imageData.width, imageData.height);
            if (code?.data) {
              setCameraActive(false);
              onScannedRef.current(code.data);
              return;
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        if (!stopped) {
          setScanError('Camera permission denied or no camera found. Use "Scan QR Image" instead.');
          setCameraActive(false);
        }
      }
    }

    void startCamera();

    return () => {
      stopped = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [cameraActive]);

  function handleImageFile(file: File | undefined) {
    if (!file || typeof document === 'undefined') return;
    if (!file.type.startsWith('image/')) {
      setScanError('Please select a valid image file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setScanError('QR image must be under 10 MB.');
      return;
    }
    setScanError(null);
    const reader = new FileReader();
    reader.onerror = () => setScanError('Failed reading selected image file.');
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setScanError('Could not read image canvas.');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height);
        if (code?.data) {
          onScannedRef.current(code.data);
        } else {
          setScanError('No valid QR code detected in the selected image.');
        }
      };
      img.onerror = () => setScanError('Failed loading selected image.');
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  }

  if (Platform.OS !== 'web') {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.btnRow}>
        <TouchableOpacity
          style={[styles.scanBtn, cameraActive && styles.scanBtnActive]}
          onPress={() => setCameraActive((v) => !v)}
        >
          <Text style={styles.scanBtnText}>
            {cameraActive ? 'Stop Camera' : 'Scan with Camera'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.scanBtn}
          onPress={() => fileInputRef.current?.click()}
        >
          <Text style={styles.scanBtnText}>Scan QR Image</Text>
        </TouchableOpacity>
      </View>

      {React.createElement('input', {
        ref: fileInputRef,
        type: 'file',
        accept: 'image/*',
        style: { display: 'none' },
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
          handleImageFile(e.target.files?.[0]);
          e.target.value = '';
        },
      })}

      {cameraActive ? (
        <View style={styles.videoFrame}>
          {React.createElement('video', {
            ref: videoRef,
            muted: true,
            playsInline: true,
            style: {
              width: '100%',
              maxHeight: 240,
              borderRadius: 10,
              objectFit: 'cover',
              backgroundColor: '#000',
            },
          })}
        </View>
      ) : null}

      {scanError ? <Text style={styles.errorText}>{scanError}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  label: { color: C.textSecondary, fontSize: 12, fontWeight: '600' },
  btnRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  scanBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: R.control,
    backgroundColor: C.bgSurfaceElevated,
    borderWidth: 1,
    borderColor: C.accentBorder,
    justifyContent: 'center',
  },
  scanBtnActive: { backgroundColor: C.dangerSolid, borderColor: C.danger },
  scanBtnText: { color: C.accent, fontSize: 12, fontWeight: '700' },
  videoFrame: {
    borderRadius: R.control,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: C.accentBorder,
  },
  errorText: { color: C.dangerText, fontSize: 12, fontWeight: '600' },
});
