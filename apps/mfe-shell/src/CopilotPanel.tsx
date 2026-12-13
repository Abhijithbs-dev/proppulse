import React, { useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { PropPulseTheme, type JwtUserContext } from '@proppulse/shared';
import { QrCodeView } from '@proppulse/mfe-gatepass';

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

interface CopilotTurn {
  id: string;
  query: string;
  answer: string;
  toolExecuted: string | null;
  data?: Record<string, unknown> | null;
}

function maskIdentifier(val: unknown): string {
  const s = typeof val === 'string' ? val.trim() : '';
  if (!s) return '••••';
  if (s.length <= 8) return `${s.slice(0, 3)}••••`;
  return `${s.slice(0, 8)}••••`;
}

function getQuickPrompts(role: JwtUserContext['role']): string[] {
  if (role === 'GUARD') {
    return [
      'Show recent gate entry logs',
      'Check waiting package bays',
      'Show top rated technicians',
    ];
  }
  if (role === 'TECHNICIAN') {
    return [
      'Show my repair ticket status',
      'Set my availability tomorrow 10:00-12:00',
      'Show top rated technicians',
    ];
  }
  return [
    'Create a 2-hour delivery pass for Amazon',
    'Create a guest pass for my friend Rahul',
    'Report a leaking bathroom tap',
    'Check my waiting packages',
    'Show my unpaid rent invoices',
    'Analyze unnecessary payments in Dec 2026',
    'Set my availability today 18:00-20:00',
    'Show top rated technicians',
  ];
}

function renderStructuredPayload(tool: string | null, data?: Record<string, unknown> | null) {
  if (!data) return null;

  if (tool === 'createGatePass') {
    const token = typeof data.token === 'string' ? data.token : null;
    const jti = maskIdentifier(data.jti);
    const visitor =
      typeof data.subjectName === 'string'
        ? data.subjectName
        : typeof data.visitorName === 'string'
          ? data.visitorName
          : 'Single-Use Pass';
    const passType = typeof data.passType === 'string' ? data.passType : 'SINGLE-USE';

    return (
      <View style={styles.structuredCard}>
        <View style={styles.metaRow}>
          <Text style={styles.metaPill}>PASS ID: {jti}</Text>
          <Text style={styles.metaPill}>{passType}</Text>
        </View>
        {token ? (
          <QrCodeView
            value={token}
            label={`Scannable Gate QR • ${visitor}`}
            downloadName="proppulse-copilot-pass.png"
            allowRawToggle={false}
          />
        ) : null}
      </View>
    );
  }

  if (tool === 'getMyPackageBay') {
    const group = data.group as Record<string, unknown> | null | undefined;
    const groups = Array.isArray(data.groups) ? (data.groups as Array<Record<string, unknown>>) : [];
    const items = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];

    if (group) {
      const pickupToken = typeof group.pickup_qr_token === 'string' ? group.pickup_qr_token : null;
      return (
        <View style={styles.structuredCard}>
          <View style={styles.metaRow}>
            <Text style={styles.metaPill}>BIN: {String(group.bin_code ?? 'BAY')}</Text>
            <Text style={styles.metaPill}>{String(group.package_count ?? items.length)} PARCEL(S)</Text>
          </View>
          {items.slice(0, 5).map((item, idx) => (
            <Text key={String(item.id ?? idx)} style={styles.listRowText}>
              • {String(item.carrier ?? 'Courier')} ({String(item.tracking_code ?? 'N/A')})
            </Text>
          ))}
          {pickupToken ? (
            <QrCodeView
              value={pickupToken}
              label={`Consolidated Pickup QR • ${String(group.bin_code ?? 'BAY')}`}
              downloadName="proppulse-pickup-qr.png"
              allowRawToggle={false}
            />
          ) : null}
        </View>
      );
    }

    if (groups.length > 0) {
      return (
        <View style={styles.structuredCard}>
          {groups.slice(0, 5).map((g, idx) => (
            <View key={String(g.id ?? idx)} style={styles.detailRow}>
              <Text style={styles.detailTitle}>{String(g.bin_code ?? 'BAY')}</Text>
              <Text style={styles.metaPill}>{String(g.package_count ?? 0)} parcel(s)</Text>
            </View>
          ))}
        </View>
      );
    }
    return null;
  }

  if (tool === 'createRepairTicket') {
    const ticket = data.ticket as Record<string, unknown> | undefined;
    const triage = data.triage as Record<string, unknown> | undefined;
    const matched = data.autoMatched as Record<string, unknown> | undefined;
    if (!ticket && !triage) return null;
    return (
      <View style={styles.structuredCard}>
        <View style={styles.metaRow}>
          <Text style={styles.metaPill}>{String(triage?.category ?? ticket?.category ?? 'GENERAL')}</Text>
          <Text style={styles.metaPill}>{String(triage?.severity ?? ticket?.severity ?? 'MEDIUM')}</Text>
          <Text style={styles.metaPill}>{String(ticket?.status ?? 'OPEN')}</Text>
        </View>
        {matched?.matched ? (
          <Text style={styles.listRowText}>
            Scheduled: {String(matched.scheduledDate ?? '')} {String(matched.scheduledTimeSlot ?? '')}
          </Text>
        ) : null}
      </View>
    );
  }

  if (tool === 'getMyTickets') {
    const tickets = Array.isArray(data.tickets) ? (data.tickets as Array<Record<string, unknown>>) : [];
    if (tickets.length === 0) return null;
    return (
      <View style={styles.structuredCard}>
        {tickets.slice(0, 5).map((t, idx) => (
          <View key={String(t.id ?? idx)} style={styles.detailRow}>
            <Text style={styles.detailTitle} numberOfLines={1}>
              {String(t.title ?? 'Repair Ticket')}
            </Text>
            <Text style={styles.metaPill}>
              {String(t.severity ?? 'MEDIUM')} • {String(t.status ?? 'OPEN')}
            </Text>
          </View>
        ))}
      </View>
    );
  }

  if (tool === 'getUnpaidInvoices') {
    const invoices = Array.isArray(data.invoices) ? (data.invoices as Array<Record<string, unknown>>) : [];
    if (invoices.length === 0) return null;
    return (
      <View style={styles.structuredCard}>
        {invoices.slice(0, 5).map((inv, idx) => (
          <View key={String(inv.id ?? idx)} style={styles.detailRow}>
            <Text style={styles.detailTitle}>{String(inv.billing_month ?? 'Invoice')}</Text>
            <Text style={styles.metaPill}>₹{Number(inv.total_amount ?? 0).toFixed(0)} • UNPAID</Text>
          </View>
        ))}
      </View>
    );
  }

  if (tool === 'analyzeMonthlyPayments' || tool === 'getExpenseSummary') {
    const inflow = data.totalInflow ?? data.totalIntake ?? data.yearlyIntake;
    const outflow = data.totalOutflow ?? data.totalOutake ?? data.yearlyOutake;
    const alerts = Array.isArray(data.unnecessaryPayments)
      ? (data.unnecessaryPayments as Array<Record<string, unknown>>)
      : [];
    if (inflow === undefined && outflow === undefined && alerts.length === 0) return null;
    return (
      <View style={styles.structuredCard}>
        <View style={styles.metaRow}>
          {inflow !== undefined ? <Text style={styles.metaPill}>INFLOW: ₹{Number(inflow).toFixed(0)}</Text> : null}
          {outflow !== undefined ? <Text style={styles.metaPill}>OUTFLOW: ₹{Number(outflow).toFixed(0)}</Text> : null}
        </View>
        {alerts.slice(0, 4).map((a, idx) => (
          <Text key={idx} style={styles.listRowText}>
            • {String(a.reason ?? a.category ?? 'Flagged item')}: ₹{Number(a.amount ?? 0).toFixed(0)}
          </Text>
        ))}
      </View>
    );
  }

  if (tool === 'setAvailabilitySlot') {
    return (
      <View style={styles.structuredCard}>
        <View style={styles.metaRow}>
          <Text style={styles.metaPill}>DATE: {String(data.slotDate ?? '')}</Text>
          <Text style={styles.metaPill}>
            {String(data.startTime ?? '')} – {String(data.endTime ?? '')}
          </Text>
        </View>
      </View>
    );
  }

  if (tool === 'getTechnicianRatings') {
    const techs = Array.isArray(data.technicians) ? (data.technicians as Array<Record<string, unknown>>) : [];
    if (techs.length === 0) return null;
    return (
      <View style={styles.structuredCard}>
        {techs.slice(0, 5).map((tech, idx) => (
          <View key={String(tech.technician_id ?? idx)} style={styles.detailRow}>
            <Text style={styles.detailTitle}>
              {String(tech.technician_name ?? 'Technician')} ({String(tech.specialty ?? 'GENERAL')})
            </Text>
            <Text style={styles.metaPill}>★ {String(tech.avg_rating ?? '5')}</Text>
          </View>
        ))}
      </View>
    );
  }

  if (tool === 'getGateLogs') {
    const logs = Array.isArray(data.logs) ? (data.logs as Array<Record<string, unknown>>) : [];
    if (logs.length === 0) return null;
    return (
      <View style={styles.structuredCard}>
        {logs.slice(0, 6).map((log, idx) => (
          <View key={String(log.jti ?? log._id ?? idx)} style={styles.detailRow}>
            <Text style={styles.detailTitle} numberOfLines={1}>
              [{String(log.passType ?? 'PASS')}] {String(log.subjectName ?? 'Visitor')}
            </Text>
            <Text style={styles.metaPill}>{String(log.status ?? 'VERIFIED')}</Text>
          </View>
        ))}
      </View>
    );
  }

  return null;
}

export function CopilotPanel({
  bffBaseUrl,
  token,
  userRole,
}: {
  bffBaseUrl: string;
  token: string;
  userRole: JwtUserContext['role'];
}) {
  const quickPrompts = getQuickPrompts(userRole);
  const [query, setQuery] = useState(quickPrompts[0] ?? 'Create a 2-hour delivery pass for Amazon');
  const [turns, setTurns] = useState<CopilotTurn[]>([]);
  const [loading, setLoading] = useState(false);

  async function askCopilot(promptText?: string) {
    const q = (promptText ?? query).trim();
    if (!q || loading) return;
    setLoading(true);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/copilot/query`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query: q }),
      });
      const res = (await resp.json()) as {
        answer?: string;
        toolExecuted?: string | null;
        data?: Record<string, unknown> | null;
        error?: string;
      };
      const turn: CopilotTurn = res.error
        ? { id: `${Date.now()}`, query: q, answer: `Error: ${res.error}`, toolExecuted: null, data: null }
        : {
            id: `${Date.now()}`,
            query: q,
            answer: res.answer ?? '',
            toolExecuted: res.toolExecuted ?? null,
            data: res.data ?? null,
          };
      setTurns((prev) => [turn, ...prev].slice(0, 10));
    } catch {
      setTurns((prev) => [
        { id: `${Date.now()}`, query: q, answer: 'Copilot request failed.', toolExecuted: null, data: null },
        ...prev,
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
      <View style={styles.bezelOuter}>
        <View style={styles.bezelInner}>
          <View style={styles.headerRow}>
            <View style={styles.flex1}>
              <Text style={styles.eyebrow}>ZERO-TRUST JWT BOUND</Text>
              <Text style={styles.panelTitle}>PropPulse AI Copilot</Text>
            </View>
            {turns.length > 0 ? (
              <TouchableOpacity style={styles.clearBtn} onPress={() => setTurns([])}>
                <Text style={styles.clearBtnText}>Clear History</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <Text style={styles.muted}>
            Natural-language actions execute strictly within your authenticated unit and role scope.
          </Text>

          <Text style={styles.inputLabel}>COMMAND PROMPT</Text>
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => void askCopilot()}
            returnKeyType="send"
            placeholder="Ask PropPulse Copilot..."
            placeholderTextColor={C.textPlaceholder}
          />
          <TouchableOpacity
            style={styles.primaryBtn}
            disabled={loading}
            onPress={() => void askCopilot()}
          >
            <Text style={styles.primaryBtnText}>
              {loading ? 'EXECUTING...' : 'RUN COPILOT ACTION  →'}
            </Text>
          </TouchableOpacity>

          <View style={styles.quickSection}>
            <Text style={styles.inputLabel}>QUICK ACTIONS</Text>
            <View style={styles.chipGroup}>
              {quickPrompts.map((chip) => (
                <TouchableOpacity
                  key={chip}
                  style={styles.promptChip}
                  onPress={() => {
                    setQuery(chip);
                    void askCopilot(chip);
                  }}
                >
                  <Text style={styles.promptChipText}>{chip}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {turns.map((turn, idx) => (
            <View key={turn.id} style={[styles.responseBox, idx > 0 && styles.responseBoxPrevious]}>
              <View style={styles.headerRow}>
                <Text style={styles.eyebrow} numberOfLines={1}>
                  {turn.query}
                </Text>
                {turn.toolExecuted ? <Text style={styles.toolBadge}>{turn.toolExecuted}</Text> : null}
              </View>
              <Text style={styles.responseText}>{turn.answer}</Text>
              {renderStructuredPayload(turn.toolExecuted, turn.data)}
            </View>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1, backgroundColor: 'transparent' },
  panelContent: {
    padding: 20,
    gap: 18,
    paddingBottom: 36,
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  flex1: { flex: 1 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  bezelOuter: {
    borderRadius: R.card,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    shadowColor: '#220C13',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
  },
  bezelInner: { padding: 20, gap: 14 },
  quickSection: {
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: C.borderSubtle,
  },
  eyebrow: { color: C.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.4, flex: 1 },
  panelTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.textPrimary,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.2,
  },
  muted: { color: C.textMuted, fontSize: 13.5, lineHeight: 20 },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
    backgroundColor: C.bgCanvas,
  },
  clearBtnText: { color: C.textSecondary, fontSize: 11, fontWeight: '700' },
  chipGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  promptChip: {
    minHeight: 36,
    justifyContent: 'center',
    backgroundColor: C.bgCanvas,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  promptChipText: { color: C.textSecondary, fontSize: 12, fontWeight: '600' },
  inputLabel: { color: C.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 1.0 },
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
    paddingHorizontal: 16,
    borderRadius: R.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: C.textInverse, fontWeight: '700', fontSize: 12, letterSpacing: 1.0 },
  responseBox: {
    backgroundColor: C.bgCanvas,
    padding: 16,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.accentBorder,
    gap: 12,
  },
  responseBoxPrevious: { opacity: 0.88, borderColor: C.borderSubtle },
  responseText: { color: C.textPrimary, fontSize: 13.5, lineHeight: 20, fontWeight: '500' },
  toolBadge: {
    color: C.accent,
    fontSize: 10,
    fontWeight: '700',
    backgroundColor: C.accentSubtle,
    borderWidth: 1,
    borderColor: C.borderDefault,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  structuredCard: { gap: 8, paddingTop: 4 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  metaPill: {
    color: C.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: R.control,
    overflow: 'hidden',
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    borderRadius: R.control,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  detailTitle: { color: C.textPrimary, fontSize: 12.5, fontWeight: '600', flex: 1 },
  listRowText: { color: C.textSecondary, fontSize: 12.5, lineHeight: 18 },
});
