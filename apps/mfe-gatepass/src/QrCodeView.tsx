import React, { useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import QRCode from 'qrcode';
import { PropPulseTheme } from '@proppulse/shared';

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function QrCodeView({
  value,
  label,
  downloadName = 'proppulse-qr.png',
  allowRawToggle = true,
}: {
  value: string;
  label: string;
  downloadName?: string;
  allowRawToggle?: boolean;
}) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    let active = true;
    setQrError(false);
    if (!value) {
      setDataUrl(null);
      setQrError(true);
      return;
    }
    QRCode.toDataURL(value, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#220C13', light: '#FAF5EC' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) {
          setDataUrl(null);
          setQrError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [value]);

  function handleDownload() {
    if (Platform.OS !== 'web' || !dataUrl || typeof document === 'undefined') return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = downloadName;
    a.click();
  }

  return (
    <View style={styles.qrBox}>
      <Text style={styles.qrLabel}>{label}</Text>
      {dataUrl ? (
        <View style={styles.qrFrame}>
          <Image source={{ uri: dataUrl }} style={styles.qrImage} resizeMode="contain" />
        </View>
      ) : qrError ? (
        <Text style={styles.meta}>Unable to render QR image; use raw token below.</Text>
      ) : (
        <Text style={styles.meta}>Generating QR code...</Text>
      )}
      <View style={styles.actions}>
        {Platform.OS === 'web' && dataUrl ? (
          <TouchableOpacity style={styles.actionBtn} onPress={handleDownload}>
            <Text style={styles.actionText}>Download QR PNG</Text>
          </TouchableOpacity>
        ) : null}
        {allowRawToggle ? (
          <TouchableOpacity style={styles.actionBtn} onPress={() => setShowRaw((v) => !v)}>
            <Text style={styles.actionText}>{showRaw ? 'Hide Token' : 'Show Raw Token'}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {allowRawToggle && showRaw ? (
        <Text selectable style={styles.tokenText}>
          {value}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  qrBox: {
    backgroundColor: C.bgInput,
    padding: 16,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.success,
    alignItems: 'center',
    gap: 12,
  },
  qrLabel: { color: C.successText, fontSize: 12, fontWeight: '700', alignSelf: 'flex-start' },
  qrFrame: {
    backgroundColor: '#FAF5EC',
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  qrImage: { width: 200, height: 200 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actionBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    backgroundColor: C.bgSurfaceElevated,
    borderWidth: 1,
    borderColor: C.borderDefault,
    justifyContent: 'center',
  },
  actionText: { color: C.textSecondary, fontSize: 11, fontWeight: '700' },
  tokenText: {
    color: C.textMuted,
    fontSize: 10,
    fontFamily: 'monospace',
    lineHeight: 14,
    alignSelf: 'stretch',
  },
  meta: { color: C.textMuted, fontSize: 12 },
});
