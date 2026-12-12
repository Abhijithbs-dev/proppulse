import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutAnimation,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  UIManager,
  View,
  useWindowDimensions,
} from 'react-native';
import { PropPulseTheme } from '@proppulse/shared';
import { gatePassFetch, type GatePassMfeProps } from './api';
import { QrCodeView } from './QrCodeView';
import { QrScanner } from './QrScanner';

interface PackageItemDto {
  id: string;
  carrier: string;
  tracking_code: string;
  notes: string | null;
  received_at: string;
}

interface PackageGroupDto {
  id: string;
  bin_code: string;
  package_count: number;
  status: string;
}

interface GateLogDto {
  _id: string;
  visitorName: string;
  visitorType: string;
  status: string;
  scannedAt: string;
}

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function GatePassMfe({ bffBaseUrl, token, user, onNotify }: GatePassMfeProps) {
  const { width } = useWindowDimensions();
  const isWide = width >= 1100;
  const [section, setSection] = useState<'PASSES' | 'PACKAGES'>('PASSES');

  const [visitorName, setVisitorName] = useState('Amazon Delivery');
  const [visitorType, setVisitorType] = useState<'GUEST' | 'COURIER'>('COURIER');
  const [ttlMinutes, setTtlMinutes] = useState('120');
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);
  const [verifyTokenInput, setVerifyTokenInput] = useState('');
  const [verifyResult, setVerifyResult] = useState<string | null>(null);

  const [myGroup, setMyGroup] = useState<PackageGroupDto | null>(null);
  const [myItems, setMyItems] = useState<PackageItemDto[]>([]);
  const [pickupQrToken, setPickupQrToken] = useState<string | null>(null);
  const [guardGroups, setGuardGroups] = useState<
    Array<PackageGroupDto & { items: PackageItemDto[] }>
  >([]);

  const [unitNumber, setUnitNumber] = useState('A-402');
  const [carrier, setCarrier] = useState('BlueDart');
  const [trackingCode, setTrackingCode] = useState(`BD-${Date.now().toString().slice(-6)}`);
  const [pickupScanToken, setPickupScanToken] = useState('');
  const [logs, setLogs] = useState<GateLogDto[]>([]);

  const loadData = useCallback(async () => {
    try {
      if (user.role === 'GUARD' || user.role === 'ADMIN') {
        const [pkgRes, logRes] = await Promise.all([
          gatePassFetch<{ groups: Array<PackageGroupDto & { items: PackageItemDto[] }> }>(
            bffBaseUrl,
            token,
            '/bff/packages/my-group',
          ),
          gatePassFetch<{ logs: GateLogDto[] }>(bffBaseUrl, token, '/bff/gate-passes/logs'),
        ]);
        setGuardGroups(pkgRes.groups ?? []);
        setLogs(logRes.logs ?? []);
      } else {
        const pkgRes = await gatePassFetch<{
          group: PackageGroupDto | null;
          items: PackageItemDto[];
          pickupQrToken: string | null;
        }>(bffBaseUrl, token, '/bff/packages/my-group');
        setMyGroup(pkgRes.group);
        setMyItems(pkgRes.items ?? []);
        setPickupQrToken(pkgRes.pickupQrToken);
      }
    } catch (err) {
      setVerifyResult(err instanceof Error ? err.message : 'Failed loading gate pass data');
    }
  }, [bffBaseUrl, token, user.role]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function createGatePass() {
    try {
      const res = await gatePassFetch<{ token: string; expiresAt: string }>(
        bffBaseUrl,
        token,
        '/bff/gate-passes',
        {
          method: 'POST',
          body: JSON.stringify({
            visitorName,
            visitorType,
            ttlMinutes: Number(ttlMinutes) || 120,
          }),
        },
      );
      setGeneratedToken(res.token);
      setVerifyTokenInput(res.token);
      onNotify?.(`Single-use QR pass generated for ${visitorName}`);
    } catch (err) {
      setVerifyResult(err instanceof Error ? err.message : 'Failed creating pass');
    }
  }

  async function verifyGatePass(overrideToken?: string) {
    const tokenToVerify = (overrideToken ?? verifyTokenInput).trim();
    if (!tokenToVerify) return;
    try {
      const res = await gatePassFetch<{
        valid: boolean;
        visitorName: string;
        visitorType: string;
      }>(bffBaseUrl, token, '/bff/gate-passes/verify', {
        method: 'POST',
        body: JSON.stringify({ token: tokenToVerify }),
      });
      const msg = `VALID ENTRY: ${res.visitorName} (${res.visitorType}) — Single-use Redis key consumed`;
      setVerifyResult(msg);
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setVerifyResult(
        `BLOCKED: ${err instanceof Error ? err.message : 'QR already used or expired'}`,
      );
    }
  }

  async function logBulkPackageIntake() {
    try {
      const res = await gatePassFetch<{ group: PackageGroupDto }>(
        bffBaseUrl,
        token,
        '/bff/packages/intake',
        {
          method: 'POST',
          body: JSON.stringify({ unitNumber, carrier, trackingCode }),
        },
      );
      const msg = `Grouped ${carrier} (${trackingCode}) into ${res.group.bin_code} (Total: ${res.group.package_count} parcels)`;
      setVerifyResult(msg);
      setTrackingCode(`BD-${Date.now().toString().slice(-6)}`);
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setVerifyResult(err instanceof Error ? err.message : 'Package intake failed');
    }
  }

  async function collectGroupedPackages(overrideToken?: string) {
    const tokenToCollect = (overrideToken ?? pickupScanToken).trim();
    if (!tokenToCollect) return;
    try {
      const res = await gatePassFetch<{ group: PackageGroupDto }>(
        bffBaseUrl,
        token,
        '/bff/packages/collect',
        {
          method: 'POST',
          body: JSON.stringify({ token: tokenToCollect }),
        },
      );
      const msg = `Collected all ${res.group.package_count} parcels from ${res.group.bin_code}!`;
      setVerifyResult(msg);
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setVerifyResult(err instanceof Error ? err.message : 'Collection failed');
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>ZERO-TRUST ACCESS & LOGISTICS</Text>
          <Text style={styles.heading}>Gate Passes & Smart Package Bay</Text>
        </View>
        <TouchableOpacity style={styles.refreshBtn} onPress={() => void loadData()}>
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {verifyResult ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{verifyResult}</Text>
        </View>
      ) : null}

      {!isWide ? (
        <View style={styles.segmentRow}>
          {(
            [
              { id: 'PASSES', label: 'QR Gate Passes' },
              { id: 'PACKAGES', label: 'Smart Package Bay' },
            ] as const
          ).map((seg) => (
            <Pressable
              key={seg.id}
              style={({ pressed }) => [
                styles.segmentBtn,
                section === seg.id && styles.segmentBtnActive,
                pressed && styles.pressedScale,
              ]}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setSection(seg.id);
              }}
            >
              <Text style={[styles.segmentText, section === seg.id && styles.segmentTextActive]}>
                {seg.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      <View style={[styles.bentoGrid, isWide && styles.bentoRow]}>
        {/* Left Column: Visitor QR Passes */}
        {isWide || section === 'PASSES' ? (
          <View style={[styles.column, isWide && styles.flex1]}>
          {user.role === 'RESIDENT' || user.role === 'ADMIN' ? (
            <View style={styles.bezelOuter}>
              <View style={styles.bezelInner}>
                <Text style={styles.eyebrow}>HMAC-SHA256 + REDIS GETDEL</Text>
                <Text style={styles.cardTitle}>Create Single-Use QR Pass</Text>
                <Text style={styles.inputLabel}>Visitor or Courier Name</Text>
                <TextInput
                  style={styles.input}
                  value={visitorName}
                  onChangeText={setVisitorName}
                  placeholder="Visitor or Courier Name"
                  placeholderTextColor={C.textMuted}
                />
                <View style={styles.row}>
                  {(['COURIER', 'GUEST'] as const).map((vt) => (
                    <TouchableOpacity
                      key={vt}
                      style={[styles.chip, visitorType === vt && styles.chipActive]}
                      onPress={() => setVisitorType(vt)}
                    >
                      <Text style={[styles.chipText, visitorType === vt && styles.chipTextActive]}>
                        {vt}
                      </Text>
                    </TouchableOpacity>
                  ))}
                  <View style={styles.ttlWrap}>
                    <TextInput
                      style={styles.input}
                      value={ttlMinutes}
                      onChangeText={setTtlMinutes}
                      placeholder="TTL min"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                </View>
                <TouchableOpacity style={styles.primaryBtn} onPress={() => void createGatePass()}>
                  <Text style={styles.primaryBtnText}>Generate Signed Single-Use QR</Text>
                </TouchableOpacity>

                {generatedToken ? (
                  <QrCodeView
                    value={generatedToken}
                    label="Active Single-Use QR Pass (Redis TTL)"
                    downloadName="proppulse-gate-pass.png"
                  />
                ) : null}
              </View>
            </View>
          ) : null}

          {user.role === 'GUARD' || user.role === 'ADMIN' ? (
            <View style={styles.bezelOuter}>
              <View style={styles.bezelInner}>
                <Text style={styles.eyebrow}>GATE CHECKPOINT</Text>
                <Text style={styles.cardTitle}>Guard Single-Use QR Verifier</Text>
                <QrScanner
                  label="Scan Visitor/Courier QR (Camera or Image)"
                  onScanned={(tok) => {
                    setVerifyTokenInput(tok);
                    void verifyGatePass(tok);
                  }}
                />
                <Text style={styles.inputLabel}>Or Paste QR Token Payload</Text>
                <TextInput
                  style={styles.input}
                  value={verifyTokenInput}
                  onChangeText={setVerifyTokenInput}
                  placeholder="Paste visitor/courier QR token..."
                  placeholderTextColor={C.textMuted}
                />
                <TouchableOpacity style={styles.primaryBtn} onPress={() => void verifyGatePass()}>
                  <Text style={styles.primaryBtnText}>Verify & Consume QR (Single-Use)</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {user.role === 'GUARD' || user.role === 'ADMIN' ? (
            <View style={styles.bezelOuter}>
              <View style={styles.bezelInner}>
                <Text style={styles.eyebrow}>AUDIT TRAIL • MONGODB</Text>
                <Text style={styles.cardTitle}>Live Gate Entry Logs ({logs.length})</Text>
                {logs.length === 0 ? (
                  <Text style={styles.meta}>No gate scans recorded yet.</Text>
                ) : null}
                {logs.slice(0, 6).map((l) => (
                  <View key={l._id} style={styles.logRow}>
                    <Text style={styles.itemRow}>
                      [{l.visitorType}] {l.visitorName}
                    </Text>
                    <Text style={styles.logStatus}>{l.status}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}
          </View>
        ) : null}

        {/* Right Column: Smart Package Bay */}
        {isWide || section === 'PACKAGES' ? (
          <View style={[styles.column, isWide && styles.flex1]}>
          {user.role === 'RESIDENT' ? (
            <View style={styles.bezelOuter}>
              <View style={styles.bezelInner}>
                <Text style={styles.eyebrow}>SMART PACKAGE GROUPER</Text>
                <Text style={styles.cardTitle}>My Grouped Package Bay</Text>
                {myGroup ? (
                  <>
                    <View style={styles.binBanner}>
                      <Text style={styles.binBannerText}>
                        Bin {myGroup.bin_code} • {myGroup.package_count} Waiting Parcel(s)
                      </Text>
                    </View>
                    {myItems.map((item) => (
                      <Text key={item.id} style={styles.itemRow}>
                        • {item.carrier} ({item.tracking_code})
                        {item.notes ? ` — ${item.notes}` : ''}
                      </Text>
                    ))}
                    {pickupQrToken ? (
                      <QrCodeView
                        value={pickupQrToken}
                        label="One-Scan Consolidated Pickup QR"
                        downloadName="proppulse-package-pickup.png"
                      />
                    ) : null}
                  </>
                ) : (
                  <Text style={styles.meta}>No waiting packages at the security bay.</Text>
                )}
              </View>
            </View>
          ) : null}

          {user.role === 'GUARD' || user.role === 'ADMIN' ? (
            <View style={styles.bezelOuter}>
              <View style={styles.bezelInner}>
                <Text style={styles.eyebrow}>BULK PARCEL CONSOLIDATION</Text>
                <Text style={styles.cardTitle}>Package Intake & Collection</Text>
                <View style={styles.row}>
                  <View style={styles.unitWrap}>
                    <Text style={styles.inputLabel}>Unit</Text>
                    <TextInput
                      style={styles.input}
                      value={unitNumber}
                      onChangeText={setUnitNumber}
                      placeholder="A-402"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                  <View style={styles.flexInput}>
                    <Text style={styles.inputLabel}>Carrier</Text>
                    <TextInput
                      style={styles.input}
                      value={carrier}
                      onChangeText={setCarrier}
                      placeholder="Amazon, BlueDart"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                  <View style={styles.flexInput}>
                    <Text style={styles.inputLabel}>Tracking #</Text>
                    <TextInput
                      style={styles.input}
                      value={trackingCode}
                      onChangeText={setTrackingCode}
                      placeholder="Tracking #"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                </View>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  onPress={() => void logBulkPackageIntake()}
                >
                  <Text style={styles.primaryBtnText}>Log Parcel & Auto-Group to Bin</Text>
                </TouchableOpacity>

                {guardGroups.map((g) => (
                  <View key={g.id} style={styles.groupRow}>
                    <Text style={styles.binBannerText}>
                      {g.bin_code} — {g.package_count} Parcel(s)
                    </Text>
                    {g.items.map((it) => (
                      <Text key={it.id} style={styles.itemRow}>
                        • {it.carrier}: {it.tracking_code}
                      </Text>
                    ))}
                  </View>
                ))}

                <QrScanner
                  label="Scan Resident Pickup QR (Camera or Image)"
                  onScanned={(tok) => {
                    setPickupScanToken(tok);
                    void collectGroupedPackages(tok);
                  }}
                />
                <Text style={styles.inputLabel}>Or Paste Consolidated Pickup QR Token</Text>
                <TextInput
                  style={styles.input}
                  value={pickupScanToken}
                  onChangeText={setPickupScanToken}
                  placeholder="Paste resident Consolidated Pickup QR to mark COLLECTED..."
                  placeholderTextColor={C.textMuted}
                />
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => void collectGroupedPackages()}
                >
                  <Text style={styles.secondaryBtnText}>Complete Bulk Pickup</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 14, gap: 10, paddingBottom: 28, maxWidth: 880, width: '100%', alignSelf: 'center' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  eyebrow: { color: C.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 },
  heading: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 22,
    lineHeight: 28,
    color: C.textPrimary,
    letterSpacing: -0.2,
  },
  refreshBtn: {
    minHeight: 38,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: R.pill,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  refreshText: { color: C.textSecondary, fontSize: 12, fontWeight: '700' },

  banner: {
    backgroundColor: C.accentSubtle,
    borderWidth: 1,
    borderColor: C.accentBorder,
    padding: 12,
    borderRadius: R.control,
  },
  bannerText: { color: C.textPrimary, fontSize: 13, fontWeight: '600' },

  bentoGrid: { gap: 16 },
  bentoRow: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { gap: 16 },
  flex1: { flex: 1 },

  bezelOuter: {
    borderRadius: R.card,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    shadowColor: '#220C13',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  bezelInner: {
    padding: 16,
    gap: 10,
  },
  cardTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 18,
    color: C.textPrimary,
    letterSpacing: -0.2,
  },
  inputLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' },
  ttlWrap: { width: 96 },
  unitWrap: { width: 88, gap: 4 },
  flexInput: { flex: 1, minWidth: 120, gap: 4 },

  chip: {
    minHeight: PropPulseTheme.touch.minHeight,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: R.pill,
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  chipActive: { backgroundColor: C.accentSolid, borderColor: C.accent },
  chipText: { fontSize: 12, color: C.textSecondary, fontWeight: '600' },
  chipTextActive: { color: C.textInverse, fontWeight: '700' },

  input: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.bgInput,
    color: C.textPrimary,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    borderBottomWidth: 1.5,
    borderBottomColor: C.borderDefault,
    borderRadius: R.control,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  primaryBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.accentSolid,
    borderWidth: 1,
    borderColor: C.accentBrass,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: R.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: C.textInverse, fontWeight: '700', fontSize: 12, letterSpacing: 0.8 },
  secondaryBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.bgSurfaceElevated,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: R.control,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  secondaryBtnText: { color: C.textSecondary, fontWeight: '600', fontSize: 13 },

  qrBox: {
    backgroundColor: C.bgInput,
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.success,
    gap: 6,
  },
  qrLabel: { color: C.successText, fontSize: 12, fontWeight: '700' },
  tokenText: {
    color: C.textPrimary,
    fontSize: 11,
    fontFamily: 'monospace',
    lineHeight: 16,
  },
  binBanner: {
    backgroundColor: C.successSubtle,
    borderWidth: 1,
    borderColor: C.success,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: R.control,
  },
  binBannerText: {
    color: C.successText,
    fontWeight: '700',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  groupRow: {
    backgroundColor: C.bgInput,
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 6,
  },
  logRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: C.bgInput,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
  },
  logStatus: { color: C.successText, fontSize: 11, fontWeight: '700' },
  itemRow: { color: C.textSecondary, fontSize: 13, fontVariant: ['tabular-nums'] },
  meta: { color: C.textMuted, fontSize: 13 },
  segmentRow: {
    flexDirection: 'row',
    backgroundColor: C.bgSurfaceElevated,
    borderRadius: R.control,
    padding: 4,
    gap: 4,
    borderWidth: 1,
    borderColor: C.borderSubtle,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: R.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: C.bgSurface,
    shadowColor: '#220C13',
    shadowOpacity: 0.08,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  segmentText: { color: C.textMuted, fontSize: 12, fontWeight: '600' },
  segmentTextActive: { color: C.accent, fontWeight: '700' },
  pressedScale: { transform: [{ scale: 0.985 }], opacity: 0.92 },
});
