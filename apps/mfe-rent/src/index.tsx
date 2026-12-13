import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutAnimation,
  Linking,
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
import { PropPulseTheme, type MonthlyPaymentAnalysis } from '@proppulse/shared';
import { rentFetch, type RentMfeProps } from './api';

interface InvoiceDto {
  id: string;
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
  on_vacation?: boolean;
  vacation_note?: string | null;
}

interface ExpenseBreakdownRow {
  month: number;
  entry_type: 'INTAKE' | 'OUTAKE';
  category: string;
  total: number;
}

interface YearlyTotalRow {
  year: number;
  entry_type: 'INTAKE' | 'OUTAKE';
  total: number;
}

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function RentMfe({ bffBaseUrl, token, onNotify }: RentMfeProps) {
  const { width } = useWindowDimensions();
  const isWide = width >= 1100;

  const [invoices, setInvoices] = useState<InvoiceDto[]>([]);
  const [activeSection, setActiveSection] = useState<'INVOICES' | 'LEDGER'>('INVOICES');
  const [showFlagged, setShowFlagged] = useState(false);
  const [viewMode, setViewMode] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [monthlyRows, setMonthlyRows] = useState<ExpenseBreakdownRow[]>([]);
  const [yearlyRows, setYearlyRows] = useState<YearlyTotalRow[]>([]);
  const [aiAnalysis, setAiAnalysis] = useState<MonthlyPaymentAnalysis | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [onVacation, setOnVacation] = useState(false);
  const [vacationNote, setVacationNote] = useState('');
  const [savingVacation, setSavingVacation] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [invRes, sumRes, aiRes, vacRes] = await Promise.all([
        rentFetch<{ invoices: InvoiceDto[] }>(bffBaseUrl, token, '/bff/invoices'),
        rentFetch<{ monthlyBreakdown: ExpenseBreakdownRow[]; yearlyTotals: YearlyTotalRow[] }>(
          bffBaseUrl,
          token,
          '/bff/expenses/summary?year=2026',
        ),
        rentFetch<MonthlyPaymentAnalysis>(
          bffBaseUrl,
          token,
          '/bff/expenses/ai-analysis?year=2026&month=12',
        ),
        rentFetch<{ onVacation: boolean; vacationNote: string | null }>(
          bffBaseUrl,
          token,
          '/bff/profile/vacation',
        ).catch(() => null),
      ]);
      setInvoices(invRes.invoices);
      if (vacRes) {
        setOnVacation(Boolean(vacRes.onVacation));
        setVacationNote(vacRes.vacationNote ?? '');
      }
      setMonthlyRows(sumRes.monthlyBreakdown);
      setYearlyRows(sumRes.yearlyTotals);
      setAiAnalysis(aiRes);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed loading rent & expense data');
    }
  }, [bffBaseUrl, token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function saveVacationMode(nextState?: boolean) {
    const targetVacation = nextState ?? onVacation;
    setSavingVacation(true);
    try {
      await rentFetch<{ onVacation: boolean; vacationNote: string | null }>(
        bffBaseUrl,
        token,
        '/bff/profile/vacation',
        {
          method: 'PUT',
          body: JSON.stringify({
            onVacation: targetVacation,
            vacationNote: vacationNote.trim() || undefined,
          }),
        },
      );
      setOnVacation(targetVacation);
      const msg = targetVacation
        ? 'Vacation Mode enabled — Admin will see this for utility bill adjustments.'
        : 'Vacation Mode cleared.';
      setStatusMsg(msg);
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed updating vacation mode');
    } finally {
      setSavingVacation(false);
    }
  }

  async function payInvoice(invoiceId: string) {
    try {
      const idempotencyKey = `pay-${invoiceId}-${Date.now()}`;
      const res = await rentFetch<{ payment: { receipt_number: string } }>(
        bffBaseUrl,
        token,
        `/bff/invoices/${invoiceId}/pay`,
        {
          method: 'POST',
          headers: { 'idempotency-key': idempotencyKey },
          body: JSON.stringify({ paymentMethod: 'UPI_SIMULATED' }),
        },
      );
      const msg = `Payment successful! Receipt: ${res.payment.receipt_number}`;
      setStatusMsg(msg);
      onNotify?.(msg);
      await loadData();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Payment failed');
    }
  }

  async function downloadReceipt(invoiceId: string, billingMonth: string) {
    const url = `${bffBaseUrl}/bff/invoices/${invoiceId}/receipt.pdf`;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `PropPulse-Receipt-${billingMonth}.pdf`;
        a.click();
        URL.revokeObjectURL(blobUrl);
        return;
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : 'PDF download failed');
        return;
      }
    }
    await Linking.openURL(url);
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>FINANCIAL LEDGER & AI AUDIT</Text>
          <Text style={styles.heading}>Rent, Cashflow & Spend Insights</Text>
        </View>
        <TouchableOpacity style={styles.refreshBtn} onPress={() => void loadData()}>
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {statusMsg ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusMsg}</Text>
        </View>
      ) : null}

      {/* Compact Vacation Mode Toggle Card */}
      <View style={styles.vacationCard}>
        <View style={styles.rowBetween}>
          <View style={styles.flex1}>
            <Text style={styles.eyebrow}>AWAY FROM HOME</Text>
            <Text style={styles.vacationTitle}>
              Vacation Mode: {onVacation ? 'ACTIVE' : 'OFF'}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.vacationToggleBtn, onVacation && styles.vacationToggleBtnActive]}
            disabled={savingVacation}
            onPress={() => void saveVacationMode(!onVacation)}
          >
            <Text style={[styles.vacationToggleText, onVacation && styles.vacationToggleTextActive]}>
              {onVacation ? 'Clear Vacation' : 'Flag Vacation'}
            </Text>
          </TouchableOpacity>
        </View>
        <View style={styles.row}>
          <TextInput
            style={[styles.input, styles.flex1]}
            value={vacationNote}
            onChangeText={setVacationNote}
            maxLength={200}
            placeholder="Optional travel dates / note (e.g. Away Dec 15–28)"
            placeholderTextColor={C.textMuted}
          />
          <TouchableOpacity
            style={styles.secondaryBtn}
            disabled={savingVacation}
            onPress={() => void saveVacationMode(onVacation)}
          >
            <Text style={styles.secondaryBtnText}>
              {savingVacation ? 'Saving...' : 'Save Note'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Top KPI Strip */}
      {aiAnalysis ? (
        <View style={styles.bezelOuter}>
          <View style={styles.bezelInner}>
            <Text style={styles.eyebrow}>
              AI MONTHLY AUDIT • {aiAnalysis.year}-{String(aiAnalysis.month).padStart(2, '0')}
            </Text>
            <View style={styles.statGrid}>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>TOTAL INFLOW</Text>
                <Text style={styles.statGreen}>₹{aiAnalysis.intakeTotal.toFixed(0)}</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>TOTAL OUTFLOW</Text>
                <Text style={styles.statAmber}>₹{aiAnalysis.outakeTotal.toFixed(0)}</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>POTENTIAL SAVINGS</Text>
                <Text style={styles.statRed}>₹{aiAnalysis.totalPotentialSavings.toFixed(0)}</Text>
              </View>
            </View>
            <Text style={styles.summaryText}>{aiAnalysis.summary}</Text>

            {aiAnalysis.unnecessaryPayments.length > 0 ? (
              <View style={styles.alertList}>
                <Pressable
                  style={styles.rowBetween}
                  onPress={() => {
                    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                    setShowFlagged((v) => !v);
                  }}
                >
                  <Text style={styles.alertHeader}>
                    Flagged Unnecessary Payments ({aiAnalysis.unnecessaryPayments.length})
                  </Text>
                  <Text style={styles.alertHeader}>{showFlagged ? '▴' : '▾'}</Text>
                </Pressable>
                {showFlagged
                  ? aiAnalysis.unnecessaryPayments.map((u) => (
                      <Text key={u.entryId} style={styles.alertItem}>
                        • [{u.confidence}] ₹{u.amount} ({u.category}): {u.reason}
                      </Text>
                    ))
                  : null}
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {!isWide ? (
        <View style={styles.segmentRow}>
          {(
            [
              { id: 'INVOICES', label: `Invoices (${invoices.length})` },
              { id: 'LEDGER', label: 'Cashflow Ledger' },
            ] as const
          ).map((seg) => (
            <Pressable
              key={seg.id}
              style={({ pressed }) => [
                styles.segmentBtn,
                activeSection === seg.id && styles.segmentBtnActive,
                pressed && styles.pressedScale,
              ]}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setActiveSection(seg.id);
              }}
            >
              <Text
                style={[styles.segmentText, activeSection === seg.id && styles.segmentTextActive]}
              >
                {seg.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {/* 2-Column Bento Workspace */}
      <View style={[styles.bentoGrid, isWide && styles.bentoRow]}>
        {/* Primary Column: Invoices & Tax Receipts */}
        {isWide || activeSection === 'INVOICES' ? (
          <View style={[styles.bezelOuter, isWide && styles.flex1]}>
          <View style={styles.bezelInner}>
            <Text style={styles.eyebrow}>IDEMPOTENT BILLING</Text>
            <Text style={styles.cardTitle}>Monthly Invoices & Tax Receipts</Text>
            {invoices.map((inv) => (
              <View key={inv.id} style={styles.invRow}>
                <View style={styles.rowBetween}>
                  <Text style={styles.invTitle}>
                    {inv.billing_month} — ₹{inv.total_amount}
                  </Text>
                  <View style={styles.row}>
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
                  Rent ₹{inv.rent_amount} • Maint ₹{inv.maintenance_amount} • Water ₹
                  {inv.water_amount ?? '0.00'} • Electricity ₹{inv.electricity_amount ?? '0.00'} •
                  Repair ₹{inv.repair_amount} • Tax ₹{inv.tax_amount}
                </Text>
                {inv.admin_adjustment_note ? (
                  <Text style={styles.adminNote}>Admin Note: {inv.admin_adjustment_note}</Text>
                ) : null}
                <View style={styles.row}>
                  {inv.status === 'UNPAID' ? (
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      onPress={() => void payInvoice(inv.id)}
                    >
                      <Text style={styles.primaryBtnText}>Pay Now (Idempotent)</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      onPress={() => void downloadReceipt(inv.id, inv.billing_month)}
                    >
                      <Text style={styles.secondaryBtnText}>Download PDF Tax Receipt</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ))}
          </View>
        </View>
        ) : null}

        {/* Secondary Column: Inflow / Outflow Tracker */}
        {isWide || activeSection === 'LEDGER' ? (
          <View style={[styles.bezelOuter, isWide && styles.flex1]}>
          <View style={styles.bezelInner}>
            <View style={styles.rowBetween}>
              <View>
                <Text style={styles.eyebrow}>CASHFLOW LEDGER</Text>
                <Text style={styles.cardTitle}>Inflow / Outflow Tracker</Text>
              </View>
              <View style={styles.row}>
                {(['MONTHLY', 'YEARLY'] as const).map((mode) => (
                  <TouchableOpacity
                    key={mode}
                    style={[styles.chip, viewMode === mode && styles.chipActive]}
                    onPress={() => setViewMode(mode)}
                  >
                    <Text style={[styles.chipText, viewMode === mode && styles.chipTextActive]}>
                      {mode}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {viewMode === 'MONTHLY'
              ? monthlyRows.map((r, idx) => (
                  <View key={`${r.month}-${r.category}-${idx}`} style={styles.ledgerRow}>
                    <Text style={styles.rowItem}>
                      M{String(r.month).padStart(2, '0')} • {r.entry_type} • {r.category}
                    </Text>
                    <Text
                      style={[
                        styles.ledgerAmt,
                        r.entry_type === 'INTAKE' ? styles.textSuccess : styles.textPrimary,
                      ]}
                    >
                      ₹{r.total.toFixed(2)}
                    </Text>
                  </View>
                ))
              : yearlyRows.map((y, idx) => (
                  <View key={`${y.year}-${y.entry_type}-${idx}`} style={styles.ledgerRow}>
                    <Text style={styles.rowItem}>
                      {y.year} • {y.entry_type}
                    </Text>
                    <Text
                      style={[
                        styles.ledgerAmt,
                        y.entry_type === 'INTAKE' ? styles.textSuccess : styles.textPrimary,
                      ]}
                    >
                      ₹{y.total.toFixed(2)}
                    </Text>
                  </View>
                ))}
          </View>
        </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 20, gap: 18, paddingBottom: 36, maxWidth: 960, width: '100%', alignSelf: 'center' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  eyebrow: { color: C.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 },
  heading: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 22,
    lineHeight: 28,
    color: C.textPrimary,
    letterSpacing: -0.2,
  },
  flex1: { flex: 1 },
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
    padding: 20,
    gap: 12,
  },
  cardTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 18,
    color: C.textPrimary,
    letterSpacing: -0.2,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },

  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statBox: {
    flex: 1,
    minWidth: 120,
    backgroundColor: C.bgInput,
    padding: 14,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 6,
  },
  statLabel: { color: C.textMuted, fontSize: 10, fontWeight: '700', letterSpacing: 1.0 },
  statGreen: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.successText,
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
  statAmber: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.warningText,
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },
  statRed: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.dangerText,
    fontSize: 22,
    fontVariant: ['tabular-nums'],
  },

  summaryText: { color: C.textSecondary, fontSize: 13, lineHeight: 19 },
  alertList: {
    backgroundColor: C.dangerSubtle,
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.danger,
    gap: 4,
  },
  alertHeader: { color: C.dangerText, fontSize: 12, fontWeight: '700' },
  alertItem: {
    color: C.textPrimary,
    fontSize: 12,
    lineHeight: 17,
    fontVariant: ['tabular-nums'],
  },

  chip: {
    minHeight: 38,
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

  ledgerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: C.bgInput,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
  },
  rowItem: { color: C.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] },
  ledgerAmt: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  textSuccess: { color: C.successText },
  textPrimary: { color: C.textPrimary },

  invRow: {
    backgroundColor: C.bgInput,
    padding: 14,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 10,
  },
  invTitle: {
    color: C.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  badge: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: R.pill,
    overflow: 'hidden',
    letterSpacing: 0.6,
  },
  badgePaid: { backgroundColor: C.successSubtle, color: C.successText },
  badgeUnpaid: { backgroundColor: C.warningSubtle, color: C.warningText },
  badgeAdjusted: { backgroundColor: C.accentSubtle, color: C.accent },
  meta: { color: C.textMuted, fontSize: 12, fontVariant: ['tabular-nums'], lineHeight: 17 },
  adminNote: { color: C.textSecondary, fontSize: 12, fontStyle: 'italic' },
  vacationCard: {
    backgroundColor: C.bgSurface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    padding: 14,
    gap: 10,
  },
  vacationTitle: { color: C.textPrimary, fontSize: 14, fontWeight: '700' },
  vacationToggleBtn: {
    minHeight: 36,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: R.pill,
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  vacationToggleBtnActive: {
    backgroundColor: C.accentSolid,
    borderColor: C.accent,
  },
  vacationToggleText: { color: C.textSecondary, fontSize: 12, fontWeight: '700' },
  vacationToggleTextActive: { color: C.textInverse },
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
    paddingVertical: 8,
    fontSize: 13,
    minWidth: 180,
  },
  primaryBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.accentSolid,
    borderWidth: 1,
    borderColor: C.accentBrass,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: R.control,
    justifyContent: 'center',
  },
  primaryBtnText: { color: C.textInverse, fontWeight: '700', fontSize: 12, letterSpacing: 0.7 },
  secondaryBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.bgSurfaceElevated,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
    justifyContent: 'center',
  },
  secondaryBtnText: { color: C.textSecondary, fontWeight: '600', fontSize: 12 },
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
