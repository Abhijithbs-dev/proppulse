import React, { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { PropPulseTheme } from '@proppulse/shared';

export interface NotificationDto {
  id: string;
  user_id: string;
  channel: 'EMAIL' | 'SMS';
  recipient: string;
  subject: string;
  message: string;
  event_type: string;
  status: string;
  created_at: string;
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function NotificationsPanel({
  bffBaseUrl,
  token,
}: {
  bffBaseUrl: string;
  token: string;
}) {
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [channelFilter, setChannelFilter] = useState<'ALL' | 'EMAIL' | 'SMS'>('ALL');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadNotifications = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/notifications`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const data = (await resp.json()) as {
        notifications?: NotificationDto[];
        error?: string;
      };
      if (!resp.ok) {
        setErrorMsg(data.error ?? 'Failed loading notifications');
        return;
      }
      setNotifications(data.notifications ?? []);
    } catch {
      setErrorMsg('Cannot reach /bff/notifications');
    } finally {
      setLoading(false);
    }
  }, [bffBaseUrl, token]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const filtered = notifications.filter(
    (n) => channelFilter === 'ALL' || n.channel === channelFilter,
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>EMAIL & SMS DISPATCH LOG</Text>
          <Text style={styles.heading}>Alerts & Notifications ({notifications.length})</Text>
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          disabled={loading}
          onPress={() => void loadNotifications()}
        >
          <Text style={styles.refreshText}>{loading ? 'Refreshing...' : 'Refresh'}</Text>
        </TouchableOpacity>
      </View>

      {errorMsg ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      ) : null}

      <View style={styles.bezelOuter}>
        <View style={styles.bezelInner}>
          <Text style={styles.cardTitle}>Delivery Feed (Email & SMS)</Text>
          <Text style={styles.subtitle}>
            Real-time alerts for guest gate arrivals/exits, ticket auto-assignments, and repairs.
          </Text>

          <View style={styles.row}>
            {(['ALL', 'EMAIL', 'SMS'] as const).map((ch) => (
              <TouchableOpacity
                key={ch}
                style={[styles.chip, channelFilter === ch && styles.chipActive]}
                onPress={() => setChannelFilter(ch)}
              >
                <Text style={[styles.chipText, channelFilter === ch && styles.chipTextActive]}>
                  {ch}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {filtered.length === 0 ? (
            <Text style={styles.meta}>
              No {channelFilter === 'ALL' ? '' : `${channelFilter} `}notifications recorded yet.
            </Text>
          ) : null}

          {filtered.map((n) => (
            <View key={n.id} style={styles.notifCard}>
              <View style={styles.rowBetween}>
                <View style={styles.row}>
                  <Text
                    style={[
                      styles.channelBadge,
                      n.channel === 'SMS' ? styles.channelSms : styles.channelEmail,
                    ]}
                  >
                    {n.channel}
                  </Text>
                  <Text style={styles.statusBadge}>{n.status}</Text>
                </View>
                <Text style={styles.meta}>{new Date(n.created_at).toLocaleString()}</Text>
              </View>

              <Text style={styles.subject}>{n.subject}</Text>
              <Text style={styles.message}>{n.message}</Text>
              <Text style={styles.meta}>
                To: {n.recipient} • Event: {n.event_type}
              </Text>
            </View>
          ))}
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
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  flex1: { flex: 1 },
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
    alignItems: 'center',
    borderRadius: R.pill,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  refreshText: { color: C.textSecondary, fontSize: 12, fontWeight: '700' },
  errorBanner: {
    backgroundColor: C.dangerSubtle,
    borderWidth: 1,
    borderColor: C.danger,
    padding: 12,
    borderRadius: R.control,
  },
  errorText: { color: C.dangerText, fontSize: 13, fontWeight: '600' },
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
  },
  subtitle: { color: C.textMuted, fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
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
  notifCard: {
    backgroundColor: C.bgInput,
    padding: 14,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 6,
  },
  channelBadge: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  channelEmail: { backgroundColor: C.accentSubtle, color: C.accent },
  channelSms: { backgroundColor: C.warningSubtle, color: C.warningText },
  statusBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: C.successText,
    backgroundColor: C.successSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  subject: { color: C.textPrimary, fontSize: 14, fontWeight: '700' },
  message: { color: C.textSecondary, fontSize: 13, lineHeight: 19 },
  meta: { color: C.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
});
