import React, { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { PropPulseTheme, type UserRole } from '@proppulse/shared';

export type NoticeCategory = 'GENERAL' | 'MAINTENANCE' | 'SECURITY' | 'URGENT';

export interface CommunityNoticeDto {
  id: string;
  author_id?: string;
  author_name?: string | null;
  title: string;
  body: string;
  category: NoticeCategory;
  is_pinned: boolean;
  created_at: string;
}

const CATEGORIES: NoticeCategory[] = ['GENERAL', 'MAINTENANCE', 'SECURITY', 'URGENT'];

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function CommunityForumPanel({
  bffBaseUrl,
  token,
  userRole,
  onNotify,
}: {
  bffBaseUrl: string;
  token: string;
  userRole: UserRole;
  onNotify?: (msg: string) => void;
}) {
  const [notices, setNotices] = useState<CommunityNoticeDto[]>([]);
  const [filterCategory, setFilterCategory] = useState<'ALL' | NoticeCategory>('ALL');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Admin post form state
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<NoticeCategory>('GENERAL');
  const [isPinned, setIsPinned] = useState(false);
  const [posting, setPosting] = useState(false);

  const loadNotices = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/notices`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const data = (await resp.json()) as {
        notices?: CommunityNoticeDto[];
        error?: string;
      };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed loading community notices');
        return;
      }
      setNotices(data.notices ?? []);
    } catch {
      setStatusMsg('Cannot reach /bff/notices');
    } finally {
      setLoading(false);
    }
  }, [bffBaseUrl, token]);

  useEffect(() => {
    void loadNotices();
  }, [loadNotices]);

  async function postNotice() {
    if (title.trim().length < 3 || body.trim().length < 5) {
      setStatusMsg('Title (min 3 chars) and message body (min 5 chars) are required.');
      return;
    }
    setPosting(true);
    setStatusMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/notices`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: title.trim(),
          body: body.trim(),
          category,
          isPinned,
        }),
      });
      const data = (await resp.json()) as { notice?: CommunityNoticeDto; error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed posting notice');
        return;
      }
      const msg = `Published ${category} notice: "${title.trim()}"`;
      setStatusMsg(msg);
      onNotify?.(msg);
      setTitle('');
      setBody('');
      setIsPinned(false);
      await loadNotices();
    } catch {
      setStatusMsg('Network error posting notice');
    } finally {
      setPosting(false);
    }
  }

  async function deleteNotice(id: string) {
    setStatusMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/notices/${id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}` },
      });
      if (!resp.ok) {
        const data = (await resp.json()) as { error?: string };
        setStatusMsg(data.error ?? 'Failed deleting notice');
        return;
      }
      const msg = 'Notice removed from Community Forum.';
      setStatusMsg(msg);
      onNotify?.(msg);
      await loadNotices();
    } catch {
      setStatusMsg('Network error deleting notice');
    }
  }

  const visibleNotices = notices
    .filter((n) => filterCategory === 'ALL' || n.category === filterCategory)
    .sort((a, b) => {
      if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>CRESTWOOD COMMUNITY BOARD</Text>
          <Text style={styles.heading}>Community Forum & Notices ({notices.length})</Text>
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          disabled={loading}
          onPress={() => void loadNotices()}
        >
          <Text style={styles.refreshText}>{loading ? 'Refreshing...' : 'Refresh'}</Text>
        </TouchableOpacity>
      </View>

      {statusMsg ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusMsg}</Text>
        </View>
      ) : null}

      {userRole === 'ADMIN' ? (
        <View style={styles.bezelOuter}>
          <View style={styles.bezelInner}>
            <Text style={styles.eyebrow}>ADMIN BROADCAST</Text>
            <Text style={styles.cardTitle}>Post New Community Notice</Text>

            <Text style={styles.inputLabel}>Category</Text>
            <View style={styles.row}>
              {CATEGORIES.map((cat) => (
                <TouchableOpacity
                  key={cat}
                  style={[styles.chip, category === cat && styles.chipActive]}
                  onPress={() => setCategory(cat)}
                >
                  <Text style={[styles.chipText, category === cat && styles.chipTextActive]}>
                    {cat}
                  </Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={[styles.chip, isPinned && styles.pinChipActive]}
                onPress={() => setIsPinned((v) => !v)}
              >
                <Text style={[styles.chipText, isPinned && styles.pinChipTextActive]}>
                  {isPinned ? '★ PINNED TO TOP' : '☆ PIN NOTICE'}
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.inputLabel}>Notice Title</Text>
            <TextInput
              style={styles.input}
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. Scheduled Water Tank Maintenance — Tower A"
              placeholderTextColor={C.textMuted}
            />

            <Text style={styles.inputLabel}>Message</Text>
            <TextInput
              style={[styles.input, styles.multiline]}
              value={body}
              onChangeText={setBody}
              multiline
              placeholder="Share details, timings, and instructions for residents & staff..."
              placeholderTextColor={C.textMuted}
            />

            <Pressable
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressedScale]}
              disabled={posting}
              onPress={() => void postNotice()}
            >
              <Text style={styles.primaryBtnText}>
                {posting ? 'Publishing Notice...' : 'Publish Notice to All Portals'}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={styles.bezelOuter}>
        <View style={styles.bezelInner}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Official Notices & Announcements</Text>
          </View>

          <View style={styles.row}>
            {(['ALL', ...CATEGORIES] as const).map((cat) => (
              <TouchableOpacity
                key={cat}
                style={[styles.chip, filterCategory === cat && styles.chipActive]}
                onPress={() => setFilterCategory(cat)}
              >
                <Text style={[styles.chipText, filterCategory === cat && styles.chipTextActive]}>
                  {cat}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {visibleNotices.length === 0 ? (
            <Text style={styles.meta}>No community notices posted in this category yet.</Text>
          ) : null}

          {visibleNotices.map((n) => {
            const isUrgent = n.category === 'URGENT';
            const isSecurity = n.category === 'SECURITY';
            return (
              <View
                key={n.id}
                style={[styles.noticeCard, n.is_pinned && styles.noticeCardPinned]}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.row}>
                    {n.is_pinned ? <Text style={styles.pinBadge}>PINNED</Text> : null}
                    <Text
                      style={[
                        styles.catBadge,
                        isUrgent
                          ? styles.catBadgeUrgent
                          : isSecurity
                            ? styles.catBadgeSecurity
                            : styles.catBadgeNormal,
                      ]}
                    >
                      {n.category}
                    </Text>
                  </View>
                  <Text style={styles.meta}>
                    {new Date(n.created_at).toLocaleString()}
                  </Text>
                </View>

                <Text style={styles.noticeTitle}>{n.title}</Text>
                <Text style={styles.noticeBody}>{n.body}</Text>

                <View style={styles.rowBetween}>
                  <Text style={styles.meta}>
                    Posted by {n.author_name ?? 'Management'}
                  </Text>
                  {userRole === 'ADMIN' ? (
                    <TouchableOpacity
                      style={styles.deleteBtn}
                      onPress={() => void deleteNotice(n.id)}
                    >
                      <Text style={styles.deleteBtnText}>Delete</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            );
          })}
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
  banner: {
    backgroundColor: C.accentSubtle,
    borderWidth: 1,
    borderColor: C.accentBorder,
    padding: 12,
    borderRadius: R.control,
  },
  bannerText: { color: C.textPrimary, fontSize: 13, fontWeight: '600' },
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
  inputLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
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
  pinChipActive: { backgroundColor: C.warningSubtle, borderColor: C.accentBrass },
  pinChipTextActive: { color: C.warningText, fontWeight: '700' },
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
  multiline: { minHeight: 84, textAlignVertical: 'top' },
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
  pressedScale: { transform: [{ scale: 0.985 }], opacity: 0.92 },
  noticeCard: {
    backgroundColor: C.bgInput,
    padding: 14,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 8,
  },
  noticeCardPinned: {
    borderColor: C.accentBrass,
    backgroundColor: C.bgSurfaceElevated,
  },
  pinBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: C.warningText,
    backgroundColor: C.warningSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  catBadge: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  catBadgeUrgent: { backgroundColor: C.dangerSolid, color: C.textInverse },
  catBadgeSecurity: { backgroundColor: C.warningSubtle, color: C.warningText },
  catBadgeNormal: { backgroundColor: C.accentSubtle, color: C.accent },
  noticeTitle: { color: C.textPrimary, fontSize: 15, fontWeight: '700' },
  noticeBody: { color: C.textSecondary, fontSize: 13.5, lineHeight: 20 },
  meta: { color: C.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
  deleteBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: R.pill,
    backgroundColor: C.dangerSubtle,
    borderWidth: 1,
    borderColor: C.danger,
  },
  deleteBtnText: { color: C.dangerText, fontSize: 11, fontWeight: '700' },
});
