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

export { QrCodeView };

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
  id?: string;
  _id?: string;
  visitor_name?: string;
  visitorName?: string;
  visitor_type?: string;
  visitorType?: string;
  unit_number?: string | null;
  resident_name?: string | null;
  phone?: string | null;
  vehicle_details?: string | null;
  entry_time?: string | null;
  exit_time?: string | null;
  scannedAt?: string | null;
  status: string;
}

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function GatePassMfe({
  bffBaseUrl,
  token,
  user,
  mode = 'ALL',
  onNotify,
}: GatePassMfeProps & { mode?: 'ALL' | 'CHECKPOINT' | 'PACKAGES' }) {
  const { width } = useWindowDimensions();
  const isWide = width >= 1100;
  const [section, setSection] = useState<'PASSES' | 'PACKAGES'>(
    mode === 'PACKAGES' ? 'PACKAGES' : 'PASSES',
  );

  // Resident Gate Pass Creation State (default 60 min)
  const [visitorName, setVisitorName] = useState('Guest Visitor');
  const [visitorType, setVisitorType] = useState<'GUEST' | 'COURIER'>('GUEST');
  const [ttlMinutes, setTtlMinutes] = useState('60');
  const [guestPhone, setGuestPhone] = useState('');
  const [vehicleDetails, setVehicleDetails] = useState('');
  const [generatedToken, setGeneratedToken] = useState<string | null>(null);

  // Guard QR Verification State
  const [verifyTokenInput, setVerifyTokenInput] = useState('');
  const [verifyPhone, setVerifyPhone] = useState('');
  const [verifyVehicle, setVerifyVehicle] = useState('');
  const [verifyResult, setVerifyResult] = useState<string | null>(null);

  // Guard Walk-In Guest Check-In State
  const [walkInUnit, setWalkInUnit] = useState('A-402');
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [walkInVehicle, setWalkInVehicle] = useState('');
  const [walkInType, setWalkInType] = useState<'GUEST' | 'COURIER'>('GUEST');

  // Package Bay State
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

  useEffect(() => {
    if (mode === 'CHECKPOINT') setSection('PASSES');
    else if (mode === 'PACKAGES') setSection('PACKAGES');
  }, [mode]);

  const loadData = useCallback(async () => {
    try {
      if (user.role === 'GUARD' || user.role === 'ADMIN') {
        const [pkgRes, logRes] = await Promise.all([
          gatePassFetch<{ groups: Array<PackageGroupDto & { items: PackageItemDto[] }> }>(
            bffBaseUrl,
            token,
            '/bff/packages/my-group',
          ),
          gatePassFetch<{ visits?: GateLogDto[]; logs?: GateLogDto[] }>(
            bffBaseUrl,
            token,
            '/bff/gate-passes/logs',
          ),
        ]);
        setGuardGroups(pkgRes.groups ?? []);
        const combinedLogs =
          logRes.visits && logRes.visits.length > 0 ? logRes.visits : (logRes.logs ?? []);
        setLogs(combinedLogs);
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
    const parsedTtl = Number(ttlMinutes) || 60;
    const effectiveTtl = visitorType === 'GUEST' ? Math.min(60, Math.max(1, parsedTtl)) : parsedTtl;
    try {
      const res = await gatePassFetch<{ token: string; expiresAt: string }>(
        bffBaseUrl,
        token,
        '/bff/gate-passes',
        {
          method: 'POST',
          body: JSON.stringify({
            visitorName: visitorName.trim(),
            visitorType,
            ttlMinutes: effectiveTtl,
            ...(guestPhone.trim() ? { guestPhone: guestPhone.trim() } : {}),
            ...(vehicleDetails.trim() ? { vehicleDetails: vehicleDetails.trim() } : {}),
          }),
        },
      );
      setGeneratedToken(res.token);
      if (visitorType === 'GUEST' && parsedTtl > 60) {
        setTtlMinutes('60');
      }
      onNotify?.(
        `Single-use ${effectiveTtl}-min QR pass generated for ${visitorName.trim()}`,
      );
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
        body: JSON.stringify({
          token: tokenToVerify,
          ...(verifyPhone.trim() ? { phone: verifyPhone.trim() } : {}),
          ...(verifyVehicle.trim() ? { vehicleDetails: verifyVehicle.trim() } : {}),
        }),
      });
      const msg = `VALID ENTRY: ${res.visitorName} (${res.visitorType}) — Single-use Redis key consumed`;
      setVerifyResult(msg);
      setVerifyPhone('');
      setVerifyVehicle('');
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setVerifyResult(
        `BLOCKED: ${err instanceof Error ? err.message : 'QR already used or expired'}`,
      );
    }
  }

  async function checkInWalkInGuest() {
    if (!walkInName.trim() || !walkInPhone.trim() || !walkInUnit.trim()) {
      setVerifyResult('Unit Number, Visitor Name, and Phone are required for Walk-In Check-In.');
      return;
    }
    try {
      await gatePassFetch(bffBaseUrl, token, '/bff/gate-passes/walk-in', {
        method: 'POST',
        body: JSON.stringify({
          unitNumber: walkInUnit.trim(),
          visitorName: walkInName.trim(),
          phone: walkInPhone.trim(),
          visitorType: walkInType,
          ...(walkInVehicle.trim() ? { vehicleDetails: walkInVehicle.trim() } : {}),
        }),
      });
      const msg = `Walk-In ${walkInType} checked in: ${walkInName.trim()} → Unit ${walkInUnit.trim()}`;
      setVerifyResult(msg);
      setWalkInName('');
      setWalkInPhone('');
      setWalkInVehicle('');
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setVerifyResult(err instanceof Error ? err.message : 'Walk-in check-in failed');
    }
  }

  async function markGuestExit(visitId: string) {
    try {
      await gatePassFetch(bffBaseUrl, token, `/bff/gate-passes/visits/${visitId}/exit`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const msg = 'Guest marked EXITED and resident notified.';
      setVerifyResult(msg);
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setVerifyResult(err instanceof Error ? err.message : 'Failed marking exit');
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

  const showPassesColumn =
    mode === 'CHECKPOINT' || (mode === 'ALL' && (isWide || section === 'PASSES'));
  const showPackagesColumn =
    mode === 'PACKAGES' || (mode === 'ALL' && (isWide || section === 'PACKAGES'));

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>ZERO-TRUST ACCESS & LOGISTICS</Text>
          <Text style={styles.heading}>
            {mode === 'CHECKPOINT'
              ? 'Security Gate Checkpoint'
              : mode === 'PACKAGES'
                ? 'Smart Package Bay'
                : 'Gate Passes & Smart Package Bay'}
          </Text>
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

      {mode === 'ALL' && !isWide ? (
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

      <View style={[styles.bentoGrid, isWide && mode === 'ALL' && styles.bentoRow]}>
        {/* Left Column: Visitor QR Passes & Checkpoint */}
        {showPassesColumn ? (
          <View style={[styles.column, isWide && mode === 'ALL' && styles.flex1]}>
            {user.role === 'RESIDENT' || user.role === 'ADMIN' ? (
              <View style={styles.bezelOuter}>
                <View style={styles.bezelInner}>
                  <Text style={styles.eyebrow}>1-HOUR GUEST PASS • HMAC-SHA256</Text>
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
                    {(['GUEST', 'COURIER'] as const).map((vt) => (
                      <TouchableOpacity
                        key={vt}
                        style={[styles.chip, visitorType === vt && styles.chipActive]}
                        onPress={() => {
                          setVisitorType(vt);
                          if (vt === 'GUEST' && (Number(ttlMinutes) || 60) > 60) {
                            setTtlMinutes('60');
                          }
                        }}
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
                        onChangeText={(v) => {
                          if (visitorType === 'GUEST' && Number(v) > 60) {
                            setTtlMinutes('60');
                          } else {
                            setTtlMinutes(v);
                          }
                        }}
                        keyboardType="numeric"
                        placeholder="60 min"
                        placeholderTextColor={C.textMuted}
                      />
                    </View>
                  </View>
                  {visitorType === 'GUEST' ? (
                    <Text style={styles.meta}>
                      Guest passes are capped at 60 minutes (1 hour) for single-use gate entry.
                    </Text>
                  ) : null}

                  <View style={styles.row}>
                    <View style={styles.flexInput}>
                      <Text style={styles.inputLabel}>Guest Phone (Optional)</Text>
                      <TextInput
                        style={styles.input}
                        value={guestPhone}
                        onChangeText={setGuestPhone}
                        placeholder="+91-9876543210"
                        placeholderTextColor={C.textMuted}
                      />
                    </View>
                    <View style={styles.flexInput}>
                      <Text style={styles.inputLabel}>Vehicle Details (Optional)</Text>
                      <TextInput
                        style={styles.input}
                        value={vehicleDetails}
                        onChangeText={setVehicleDetails}
                        placeholder="KL-07-AB-1234"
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
                      label={`Active Single-Use QR Pass (${visitorType === 'GUEST' ? Math.min(60, Number(ttlMinutes) || 60) : Number(ttlMinutes) || 60}m TTL)`}
                      downloadName="proppulse-gate-pass.png"
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {user.role === 'GUARD' || user.role === 'ADMIN' ? (
              <>
                <View style={styles.bezelOuter}>
                  <View style={styles.bezelInner}>
                    <Text style={styles.eyebrow}>GATE CHECKPOINT • SECURITY ONLY</Text>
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
                    <View style={styles.row}>
                      <View style={styles.flexInput}>
                        <Text style={styles.inputLabel}>Guest Phone (Verify/Log)</Text>
                        <TextInput
                          style={styles.input}
                          value={verifyPhone}
                          onChangeText={setVerifyPhone}
                          placeholder="+91-9876501122"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                      <View style={styles.flexInput}>
                        <Text style={styles.inputLabel}>Vehicle # (Verify/Log)</Text>
                        <TextInput
                          style={styles.input}
                          value={verifyVehicle}
                          onChangeText={setVerifyVehicle}
                          placeholder="KL-07-CD-4567"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                    </View>
                    <TouchableOpacity style={styles.primaryBtn} onPress={() => void verifyGatePass()}>
                      <Text style={styles.primaryBtnText}>Verify & Consume QR (Single-Use)</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.bezelOuter}>
                  <View style={styles.bezelInner}>
                    <Text style={styles.eyebrow}>WALK-IN CHECK-IN</Text>
                    <Text style={styles.cardTitle}>Manual Walk-In Guest Entry</Text>
                    <View style={styles.row}>
                      {(['GUEST', 'COURIER'] as const).map((vt) => (
                        <TouchableOpacity
                          key={vt}
                          style={[styles.chip, walkInType === vt && styles.chipActive]}
                          onPress={() => setWalkInType(vt)}
                        >
                          <Text
                            style={[styles.chipText, walkInType === vt && styles.chipTextActive]}
                          >
                            {vt}
                          </Text>
                        </TouchableOpacity>
                      ))}
                      <View style={styles.unitWrap}>
                        <TextInput
                          style={styles.input}
                          value={walkInUnit}
                          onChangeText={setWalkInUnit}
                          placeholder="A-402"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                    </View>
                    <TextInput
                      style={styles.input}
                      value={walkInName}
                      onChangeText={setWalkInName}
                      placeholder="Visitor full name"
                      placeholderTextColor={C.textMuted}
                    />
                    <View style={styles.row}>
                      <View style={styles.flexInput}>
                        <TextInput
                          style={styles.input}
                          value={walkInPhone}
                          onChangeText={setWalkInPhone}
                          placeholder="Phone (+91-...)"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                      <View style={styles.flexInput}>
                        <TextInput
                          style={styles.input}
                          value={walkInVehicle}
                          onChangeText={setWalkInVehicle}
                          placeholder="Vehicle # (optional)"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                    </View>
                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      onPress={() => void checkInWalkInGuest()}
                    >
                      <Text style={styles.secondaryBtnText}>Log Walk-In Entry & Notify Resident</Text>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.bezelOuter}>
                  <View style={styles.bezelInner}>
                    <Text style={styles.eyebrow}>GATE ENTRY / EXIT REGISTER</Text>
                    <Text style={styles.cardTitle}>Live Guest Visits ({logs.length})</Text>
                    {logs.length === 0 ? (
                      <Text style={styles.meta}>No gate visits recorded yet.</Text>
                    ) : null}
                    {logs.slice(0, 12).map((l, idx) => {
                      const visitId = l.id ?? l._id ?? String(idx);
                      const vName = l.visitor_name ?? l.visitorName ?? 'Visitor';
                      const vType = l.visitor_type ?? l.visitorType ?? 'GUEST';
                      const entryTs = l.entry_time ?? l.scannedAt;
                      const isInside = l.status === 'INSIDE';
                      return (
                        <View key={visitId} style={styles.visitCard}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.visitTitle}>
                              [{vType}] {vName}
                              {l.unit_number ? ` → Unit ${l.unit_number}` : ''}
                            </Text>
                            <Text
                              style={[
                                styles.logStatus,
                                isInside ? styles.statusInside : styles.statusExited,
                              ]}
                            >
                              {l.status}
                            </Text>
                          </View>
                          <Text style={styles.meta}>
                            {l.resident_name ? `Host: ${l.resident_name} • ` : ''}
                            {l.phone ? `Phone: ${l.phone}` : 'No phone'}
                            {l.vehicle_details ? ` • Vehicle: ${l.vehicle_details}` : ''}
                          </Text>
                          <Text style={styles.meta}>
                            Entry: {entryTs ? new Date(entryTs).toLocaleString() : '—'}
                            {l.exit_time
                              ? ` • Exit: ${new Date(l.exit_time).toLocaleString()}`
                              : ''}
                          </Text>
                          {isInside && l.id ? (
                            <TouchableOpacity
                              style={styles.exitBtn}
                              onPress={() => void markGuestExit(l.id!)}
                            >
                              <Text style={styles.exitBtnText}>Mark Exit</Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </View>
              </>
            ) : null}
          </View>
        ) : null}

        {/* Right Column: Smart Package Bay */}
        {showPackagesColumn ? (
          <View style={[styles.column, isWide && mode === 'ALL' && styles.flex1]}>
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
  content: {
    padding: 20,
    gap: 18,
    paddingBottom: 36,
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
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

  bentoGrid: { gap: 18 },
  bentoRow: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { gap: 18 },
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
  bezelInner: { padding: 20, gap: 12 },
  cardTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 18,
    color: C.textPrimary,
    letterSpacing: -0.2,
  },
  inputLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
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
  visitCard: {
    backgroundColor: C.bgInput,
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 6,
  },
  visitTitle: { color: C.textPrimary, fontSize: 13, fontWeight: '700', flex: 1 },
  logStatus: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  statusInside: { backgroundColor: C.warningSubtle, color: C.warningText },
  statusExited: { backgroundColor: C.successSubtle, color: C.successText },
  exitBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    backgroundColor: C.accentSolid,
    borderWidth: 1,
    borderColor: C.accentBrass,
  },
  exitBtnText: { color: C.textInverse, fontSize: 11, fontWeight: '700' },
  itemRow: { color: C.textSecondary, fontSize: 13, fontVariant: ['tabular-nums'] },
  meta: { color: C.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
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
