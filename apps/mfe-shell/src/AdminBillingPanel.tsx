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
} from 'react-native';
import { PropPulseTheme } from '@proppulse/shared';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

interface AdminInvoiceDto {
  id: string;
  unit_id: string;
  unit_number?: string | null;
  resident_id: string;
  resident_name?: string | null;
  on_vacation?: boolean;
  vacation_note?: string | null;
  billing_month: string;
  rent_amount: string;
  maintenance_amount: string;
  utility_amount: string;
  water_amount?: string;
  electricity_amount?: string;
  repair_amount: string;
  tax_amount: string;
  total_amount: string;
  status: 'PAID' | 'UNPAID';
  receipt_number: string | null;
  is_vacation_adjusted?: boolean;
  admin_adjustment_note?: string | null;
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function AdminBillingPanel({
  bffBaseUrl,
  token,
  onNotify,
}: {
  bffBaseUrl: string;
  token: string;
  onNotify?: (msg: string) => void;
}) {
  const [invoices, setInvoices] = useState<AdminInvoiceDto[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Filter state
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UNPAID' | 'PAID' | 'VACATION'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Auto-Generate Monthly Bills form state
  const [showGenerateForm, setShowGenerateForm] = useState(true);
  const [billingMonth, setBillingMonth] = useState(new Date().toISOString().slice(0, 7));
  const [defaultWater, setDefaultWater] = useState('450');
  const [defaultElectricity, setDefaultElectricity] = useState('1200');
  const [defaultTax, setDefaultTax] = useState('250');

  // Inline Modify Bill editor state
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [editWater, setEditWater] = useState('');
  const [editElectricity, setEditElectricity] = useState('');
  const [editMaintenance, setEditMaintenance] = useState('');
  const [editTax, setEditTax] = useState('');
  const [editVacationAdjusted, setEditVacationAdjusted] = useState(false);
  const [editAdminNote, setEditAdminNote] = useState('');

  const loadInvoices = useCallback(async () => {
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/invoices`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const data = (await resp.json()) as { invoices?: AdminInvoiceDto[]; error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed loading invoices');
        return;
      }
      setInvoices(data.invoices ?? []);
    } catch {
      setStatusMsg('Failed reaching /bff/invoices');
    }
  }, [bffBaseUrl, token]);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  async function generateMonthlyBills() {
    if (!/^\d{4}-\d{2}$/.test(billingMonth.trim())) {
      setStatusMsg('Billing month must be in YYYY-MM format.');
      return;
    }
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/admin/invoices/generate`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          billingMonth: billingMonth.trim(),
          waterAmount: Number(defaultWater) || 0,
          electricityAmount: Number(defaultElectricity) || 0,
          taxAmount: Number(defaultTax) || 0,
        }),
      });
      const data = (await resp.json()) as {
        generatedCount?: number;
        skippedCount?: number;
        vacationAdjustedCount?: number;
        error?: string;
      };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed generating monthly bills');
        return;
      }
      const msg = `Generated ${data.generatedCount ?? 0} bill(s) for ${billingMonth.trim()} (${data.vacationAdjustedCount ?? 0} vacation-adjusted, ${data.skippedCount ?? 0} already billed).`;
      setStatusMsg(msg);
      onNotify?.(msg);
      await loadInvoices();
    } catch {
      setStatusMsg('Network error generating monthly bills');
    } finally {
      setSubmitting(false);
    }
  }

  function startEditInvoice(inv: AdminInvoiceDto) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setEditingInvoiceId(inv.id);
    setEditWater(String(inv.water_amount ?? '0'));
    setEditElectricity(String(inv.electricity_amount ?? '0'));
    setEditMaintenance(String(inv.maintenance_amount ?? '0'));
    setEditTax(String(inv.tax_amount ?? '0'));
    setEditVacationAdjusted(Boolean(inv.is_vacation_adjusted));
    setEditAdminNote(inv.admin_adjustment_note ?? '');
  }

  async function saveInvoiceAdjustment(invoiceId: string) {
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/admin/invoices/${invoiceId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          waterAmount: Number(editWater) || 0,
          electricityAmount: Number(editElectricity) || 0,
          maintenanceAmount: Number(editMaintenance) || 0,
          taxAmount: Number(editTax) || 0,
          isVacationAdjusted: editVacationAdjusted,
          adminAdjustmentNote: editAdminNote.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as { invoice?: AdminInvoiceDto; error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed updating invoice');
        return;
      }
      const msg = `Updated bill ${data.invoice?.billing_month ?? ''} (New Total: ₹${data.invoice?.total_amount ?? ''}) & notified resident.`;
      setStatusMsg(msg);
      onNotify?.(msg);
      setEditingInvoiceId(null);
      await loadInvoices();
    } catch {
      setStatusMsg('Network error updating invoice');
    } finally {
      setSubmitting(false);
    }
  }

  const filteredInvoices = invoices.filter((inv) => {
    if (statusFilter === 'PAID' && inv.status !== 'PAID') return false;
    if (statusFilter === 'UNPAID' && inv.status !== 'UNPAID') return false;
    if (statusFilter === 'VACATION' && !inv.on_vacation && !inv.is_vacation_adjusted) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = `${inv.unit_number ?? ''} ${inv.resident_name ?? ''} ${inv.billing_month}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const unpaidCount = invoices.filter((i) => i.status === 'UNPAID').length;
  const vacationCount = invoices.filter((i) => i.on_vacation).length;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>ADMIN UTILITY & RENT LEDGER</Text>
          <Text style={styles.heading}>Bills & Utilities Management</Text>
        </View>
        <TouchableOpacity style={styles.refreshBtn} onPress={() => void loadInvoices()}>
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {statusMsg ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusMsg}</Text>
        </View>
      ) : null}

      <View style={styles.bentoGrid}>
        {/* Auto-Generate Monthly Bills Card */}
        <View style={styles.bezelOuter}>
          <View style={styles.bezelInner}>
            <Pressable
              style={styles.rowBetween}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setShowGenerateForm((v) => !v);
              }}
            >
              <View style={styles.flex1}>
                <Text style={styles.eyebrow}>AUTOMATED CYCLE</Text>
                <Text style={styles.cardTitle}>Auto-Generate Monthly Bills</Text>
              </View>
              <View style={[styles.chevronPill, showGenerateForm && styles.chevronPillOpen]}>
                <Text style={[styles.chevron, showGenerateForm && styles.chevronActive]}>
                  {showGenerateForm ? '▴' : '▾'}
                </Text>
              </View>
            </Pressable>

            {showGenerateForm ? (
              <View style={styles.formBody}>
                <Text style={styles.muted}>
                  Generates bills for all active resident units not yet billed for the selected
                  month. Units flagged on vacation automatically receive ₹0 Water & Electricity.
                </Text>

                <View style={styles.row}>
                  <View style={styles.fieldFlex}>
                    <Text style={styles.inputLabel}>Billing Month (YYYY-MM)</Text>
                    <TextInput
                      style={styles.input}
                      value={billingMonth}
                      onChangeText={setBillingMonth}
                      placeholder="2026-12"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                  <View style={styles.fieldSmall}>
                    <Text style={styles.inputLabel}>Water (₹)</Text>
                    <TextInput
                      style={styles.input}
                      value={defaultWater}
                      onChangeText={setDefaultWater}
                      keyboardType="numeric"
                      placeholder="450"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                  <View style={styles.fieldSmall}>
                    <Text style={styles.inputLabel}>Electricity (₹)</Text>
                    <TextInput
                      style={styles.input}
                      value={defaultElectricity}
                      onChangeText={setDefaultElectricity}
                      keyboardType="numeric"
                      placeholder="1200"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                  <View style={styles.fieldSmall}>
                    <Text style={styles.inputLabel}>Tax (₹)</Text>
                    <TextInput
                      style={styles.input}
                      value={defaultTax}
                      onChangeText={setDefaultTax}
                      keyboardType="numeric"
                      placeholder="250"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                </View>

                <Pressable
                  style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressedScale]}
                  disabled={submitting}
                  onPress={() => void generateMonthlyBills()}
                >
                  <Text style={styles.primaryBtnText}>
                    {submitting ? 'GENERATING...' : 'GENERATE MONTHLY BILLS'}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </View>

        {/* Resident Bills Ledger */}
        <View style={styles.bezelOuter}>
          <View style={styles.bezelInner}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={styles.eyebrow}>RESIDENT INVOICES</Text>
                <Text style={styles.cardTitle}>
                  All Resident Bills ({filteredInvoices.length})
                </Text>
              </View>
              <Text style={styles.muted}>
                {unpaidCount} unpaid • {vacationCount} on vacation
              </Text>
            </View>

            <TextInput
              style={styles.input}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Filter by unit number, resident name, or YYYY-MM..."
              placeholderTextColor={C.textMuted}
            />

            <View style={styles.row}>
              {(['ALL', 'UNPAID', 'PAID', 'VACATION'] as const).map((f) => (
                <TouchableOpacity
                  key={f}
                  style={[styles.chip, statusFilter === f && styles.chipActive]}
                  onPress={() => setStatusFilter(f)}
                >
                  <Text style={[styles.chipText, statusFilter === f && styles.chipTextActive]}>
                    {f}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {filteredInvoices.length === 0 ? (
              <Text style={styles.muted}>No bills match the current filter.</Text>
            ) : null}

            {filteredInvoices.map((inv) => {
              const isEditing = editingInvoiceId === inv.id;
              return (
                <View key={inv.id} style={styles.invRow}>
                  <View style={styles.rowBetween}>
                    <View style={styles.flex1}>
                      <Text style={styles.invTitle}>
                        Unit {inv.unit_number ?? '—'} • {inv.resident_name ?? 'Resident'}
                      </Text>
                      <Text style={styles.invMonth}>
                        {inv.billing_month} • Total ₹{inv.total_amount}
                      </Text>
                    </View>
                    <View style={styles.row}>
                      {inv.on_vacation ? (
                        <Text style={[styles.badge, styles.badgeVacation]}>ON VACATION</Text>
                      ) : null}
                      {inv.is_vacation_adjusted ? (
                        <Text style={[styles.badge, styles.badgeAdjusted]}>VACATION ADJUSTED</Text>
                      ) : null}
                      <Text
                        style={[
                          styles.badge,
                          inv.status === 'PAID' ? styles.badgePaid : styles.badgeUnpaid,
                        ]}
                      >
                        {inv.status}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.meta}>
                    Water ₹{inv.water_amount ?? '0.00'} • Electricity ₹
                    {inv.electricity_amount ?? '0.00'} • Rent ₹{inv.rent_amount} • Maint ₹
                    {inv.maintenance_amount} • Repair ₹{inv.repair_amount} • Tax ₹{inv.tax_amount}
                  </Text>

                  {inv.on_vacation && inv.vacation_note ? (
                    <Text style={styles.noteText}>Resident Vacation Note: {inv.vacation_note}</Text>
                  ) : null}

                  {inv.admin_adjustment_note ? (
                    <Text style={styles.adminNoteText}>
                      Admin Note: {inv.admin_adjustment_note}
                    </Text>
                  ) : null}

                  {inv.status === 'UNPAID' ? (
                    <View style={styles.row}>
                      <TouchableOpacity
                        style={styles.actionBtn}
                        onPress={() =>
                          isEditing ? setEditingInvoiceId(null) : startEditInvoice(inv)
                        }
                      >
                        <Text style={styles.actionBtnText}>
                          {isEditing ? 'Close Editor' : 'Modify Bill'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}

                  {isEditing ? (
                    <View style={styles.editDrawer}>
                      <View style={styles.row}>
                        <View style={styles.fieldSmall}>
                          <Text style={styles.inputLabel}>Water (₹)</Text>
                          <TextInput
                            style={styles.input}
                            value={editWater}
                            onChangeText={setEditWater}
                            keyboardType="numeric"
                          />
                        </View>
                        <View style={styles.fieldSmall}>
                          <Text style={styles.inputLabel}>Electricity (₹)</Text>
                          <TextInput
                            style={styles.input}
                            value={editElectricity}
                            onChangeText={setEditElectricity}
                            keyboardType="numeric"
                          />
                        </View>
                        <View style={styles.fieldSmall}>
                          <Text style={styles.inputLabel}>Maint (₹)</Text>
                          <TextInput
                            style={styles.input}
                            value={editMaintenance}
                            onChangeText={setEditMaintenance}
                            keyboardType="numeric"
                          />
                        </View>
                        <View style={styles.fieldSmall}>
                          <Text style={styles.inputLabel}>Tax (₹)</Text>
                          <TextInput
                            style={styles.input}
                            value={editTax}
                            onChangeText={setEditTax}
                            keyboardType="numeric"
                          />
                        </View>
                      </View>

                      <TouchableOpacity
                        style={[
                          styles.toggleBtn,
                          editVacationAdjusted && styles.toggleBtnActive,
                        ]}
                        onPress={() => setEditVacationAdjusted((v) => !v)}
                      >
                        <Text
                          style={[
                            styles.toggleBtnText,
                            editVacationAdjusted && styles.toggleBtnTextActive,
                          ]}
                        >
                          Vacation Adjusted: {editVacationAdjusted ? 'YES' : 'NO'}
                        </Text>
                      </TouchableOpacity>

                      <Text style={styles.inputLabel}>Admin Adjustment Note</Text>
                      <TextInput
                        style={styles.input}
                        value={editAdminNote}
                        onChangeText={setEditAdminNote}
                        placeholder="Reason for utility or vacation adjustment..."
                        placeholderTextColor={C.textMuted}
                      />

                      <View style={styles.row}>
                        <TouchableOpacity
                          style={styles.primaryBtn}
                          disabled={submitting}
                          onPress={() => void saveInvoiceAdjustment(inv.id)}
                        >
                          <Text style={styles.primaryBtnText}>
                            {submitting ? 'SAVING...' : 'SAVE & NOTIFY RESIDENT'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.refreshBtn}
                          onPress={() => setEditingInvoiceId(null)}
                        >
                          <Text style={styles.refreshText}>Cancel</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>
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
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  eyebrow: { color: C.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 },
  heading: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 22,
    lineHeight: 28,
    color: C.textPrimary,
    letterSpacing: -0.2,
  },
  muted: { color: C.textMuted, fontSize: 13, lineHeight: 19 },
  flex1: { flex: 1 },
  fieldFlex: { flex: 1, minWidth: 140, gap: 4 },
  fieldSmall: { flex: 1, minWidth: 105, gap: 4 },
  refreshBtn: {
    minHeight: 38,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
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
  bezelInner: { padding: 20, gap: 14 },
  formBody: { gap: 10, paddingTop: 4 },
  cardTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 18,
    color: C.textPrimary,
  },
  inputLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  chevronPill: {
    width: 32,
    height: 32,
    borderRadius: R.pill,
    backgroundColor: C.bgSurfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chevronPillOpen: { backgroundColor: C.accentSubtle },
  chevron: { color: C.textMuted, fontSize: 14, fontWeight: '700' },
  chevronActive: { color: C.accent },
  chip: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  chipActive: { backgroundColor: C.accentSolid, borderColor: C.accent },
  chipText: { fontSize: 11, color: C.textSecondary, fontWeight: '600' },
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
  primaryBtnText: { color: C.textInverse, fontWeight: '700', fontSize: 12, letterSpacing: 0.9 },
  invRow: {
    backgroundColor: C.bgInput,
    padding: 14,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 8,
  },
  invTitle: { color: C.textPrimary, fontSize: 14, fontWeight: '700' },
  invMonth: { color: C.textSecondary, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  meta: { color: C.textMuted, fontSize: 12, fontVariant: ['tabular-nums'], lineHeight: 18 },
  noteText: { color: C.accent, fontSize: 12, fontWeight: '600' },
  adminNoteText: { color: C.textSecondary, fontSize: 12, fontStyle: 'italic' },
  badge: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: R.pill,
    overflow: 'hidden',
    letterSpacing: 0.5,
  },
  badgePaid: { backgroundColor: C.successSubtle, color: C.successText },
  badgeUnpaid: { backgroundColor: C.warningSubtle, color: C.warningText },
  badgeVacation: { backgroundColor: C.accentSubtle, color: C.accent },
  badgeAdjusted: { backgroundColor: C.bgSurfaceElevated, color: C.textPrimary },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: R.pill,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  actionBtnText: { color: C.textSecondary, fontSize: 11, fontWeight: '700' },
  editDrawer: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: C.borderDefault,
    gap: 10,
  },
  toggleBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    justifyContent: 'center',
    backgroundColor: C.bgSurface,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  toggleBtnActive: {
    backgroundColor: C.accentSubtle,
    borderColor: C.accent,
  },
  toggleBtnText: { color: C.textSecondary, fontSize: 12, fontWeight: '700' },
  toggleBtnTextActive: { color: C.accent },
  pressedScale: { transform: [{ scale: 0.985 }], opacity: 0.92 },
});
