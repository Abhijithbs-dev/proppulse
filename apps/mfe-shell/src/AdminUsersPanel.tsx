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
import {
  PropPulseTheme,
  type Specialty,
  type UserRole,
} from '@proppulse/shared';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

interface DirectoryUser {
  id: string;
  name: string;
  username: string | null;
  email: string;
  phone: string;
  role: UserRole;
  specialty: Specialty | null;
  unit_id: string | null;
  unit_number: string | null;
}

interface UnitOption {
  id: string;
  unit_number: string;
  tower: string;
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function AdminUsersPanel({
  bffBaseUrl,
  token,
  onNotify,
}: {
  bffBaseUrl: string;
  token: string;
  onNotify?: (msg: string) => void;
}) {
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [filterRole, setFilterRole] = useState<'ALL' | UserRole>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [pageLimit, setPageLimit] = useState(12);
  const [showAddForm, setShowAddForm] = useState(false);
  const [unitDropdownOpen, setUnitDropdownOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add Person Form State
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('RESIDENT');
  const [specialty, setSpecialty] = useState<Specialty>('GENERAL');
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/admin/users`, {
        headers: { authorization: `Bearer ${token}` },
      });
      const data = (await resp.json()) as {
        users?: DirectoryUser[];
        units?: UnitOption[];
        error?: string;
      };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed loading directory');
        return;
      }
      setUsers(data.users ?? []);
      const unitList = data.units ?? [];
      setUnits(unitList);
      setSelectedUnitId((prev) => prev ?? unitList[0]?.id ?? null);
    } catch {
      setStatusMsg('Failed reaching /bff/admin/users');
    }
  }, [bffBaseUrl, token]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  async function createPerson() {
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/admin/users`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name,
          username: username.trim().toLowerCase(),
          email: email.trim(),
          phone: phone.trim(),
          password,
          role,
          specialty: role === 'TECHNICIAN' ? specialty : null,
          unitId: role === 'RESIDENT' ? selectedUnitId : null,
        }),
      });
      const data = (await resp.json()) as { user?: DirectoryUser; error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed adding user');
        return;
      }
      const msg = `Added ${data.user?.role}: ${data.user?.name} (username: ${data.user?.username})`;
      setStatusMsg(msg);
      onNotify?.(msg);
      setName('');
      setUsername('');
      setEmail('');
      await loadDirectory();
    } catch {
      setStatusMsg('Network error creating user');
    } finally {
      setSubmitting(false);
    }
  }

  const q = searchQuery.trim().toLowerCase();
  const filteredUsers = users.filter((u) => {
    if (filterRole !== 'ALL' && u.role !== filterRole) return false;
    if (!q) return true;
    return (
      u.name.toLowerCase().includes(q) ||
      (u.username ?? '').toLowerCase().includes(q) ||
      (u.unit_number ?? '').toLowerCase().includes(q)
    );
  });
  const visibleUsers = filteredUsers.slice(0, pageLimit);
  const selectedUnit = units.find((u) => u.id === selectedUnitId) ?? units[0];

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>ADMIN DIRECTORY & ACCESS</Text>
          <Text style={styles.heading}>People Management ({users.length})</Text>
        </View>
        <TouchableOpacity style={styles.refreshBtn} onPress={() => void loadDirectory()}>
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {statusMsg ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusMsg}</Text>
        </View>
      ) : null}

      <View style={styles.bentoGrid}>
        <View style={styles.bezelOuter}>
          <View style={styles.bezelInner}>
            <Pressable
              style={styles.rowBetween}
              onPress={() => {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                setShowAddForm((v) => !v);
              }}
            >
              <View>
                <Text style={styles.eyebrow}>ONBOARD NEW ACCOUNT</Text>
                <Text style={styles.cardTitle}>+ Add Person (All Categories)</Text>
              </View>
              <View style={[styles.chevronPill, showAddForm && styles.chevronPillOpen]}>
                <Text style={[styles.chevron, showAddForm && styles.chevronActive]}>
                  {showAddForm ? '▴' : '▾'}
                </Text>
              </View>
            </Pressable>

            {showAddForm ? (
              <View style={styles.formBody}>
                <Text style={styles.inputLabel}>Category / Role</Text>
                <View style={styles.row}>
                  {(['RESIDENT', 'GUARD', 'TECHNICIAN', 'ADMIN'] as UserRole[]).map((r) => (
                    <TouchableOpacity
                      key={r}
                      style={[styles.chip, role === r && styles.chipActive]}
                      onPress={() => setRole(r)}
                    >
                      <Text style={[styles.chipText, role === r && styles.chipTextActive]}>
                        {r}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={styles.inputLabel}>Full Name</Text>
                <TextInput
                  style={styles.input}
                  value={name}
                  onChangeText={setName}
                  placeholder="e.g. Priya Menon"
                  placeholderTextColor={C.textMuted}
                />

                <View style={styles.row}>
                  <View style={styles.fieldFlex}>
                    <Text style={styles.inputLabel}>Login Username</Text>
                    <TextInput
                      style={styles.input}
                      value={username}
                      onChangeText={setUsername}
                      autoCapitalize="none"
                      placeholder="priya"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                  <View style={styles.fieldFlex}>
                    <Text style={styles.inputLabel}>Initial Password</Text>
                    <TextInput
                      style={styles.input}
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry
                      placeholder="Min 4 chars"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                </View>

                <View style={styles.row}>
                  <View style={styles.fieldFlex}>
                    <Text style={styles.inputLabel}>Email</Text>
                    <TextInput
                      style={styles.input}
                      value={email}
                      onChangeText={setEmail}
                      autoCapitalize="none"
                      placeholder="priya@proppulse.local"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                  <View style={styles.fieldFlex}>
                    <Text style={styles.inputLabel}>Phone</Text>
                    <TextInput
                      style={styles.input}
                      value={phone}
                      onChangeText={setPhone}
                      placeholder="+91-9876500099"
                      placeholderTextColor={C.textMuted}
                    />
                  </View>
                </View>

                {role === 'RESIDENT' ? (
                  <View style={styles.dropWrap}>
                    <Text style={styles.inputLabel}>Assign Apartment Unit</Text>
                    <Pressable
                      style={styles.dropTrigger}
                      onPress={() => {
                        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                        setUnitDropdownOpen((v) => !v);
                      }}
                    >
                      <Text style={styles.dropValue}>
                        {selectedUnit
                          ? `${selectedUnit.unit_number} (${selectedUnit.tower})`
                          : 'Select Unit...'}
                      </Text>
                      <Text style={styles.chevron}>{unitDropdownOpen ? '▴' : '▾'}</Text>
                    </Pressable>
                    {unitDropdownOpen ? (
                      <View style={styles.dropMenu}>
                        <ScrollView nestedScrollEnabled style={styles.dropScroll}>
                          {units.map((u) => {
                            const active = selectedUnitId === u.id;
                            return (
                              <Pressable
                                key={u.id}
                                style={[styles.dropOption, active && styles.dropOptionActive]}
                                onPress={() => {
                                  LayoutAnimation.configureNext(
                                    LayoutAnimation.Presets.easeInEaseOut,
                                  );
                                  setSelectedUnitId(u.id);
                                  setUnitDropdownOpen(false);
                                }}
                              >
                                <Text
                                  style={[
                                    styles.dropOptionText,
                                    active && styles.dropOptionTextActive,
                                  ]}
                                >
                                  {u.unit_number} ({u.tower})
                                </Text>
                                {active ? <Text style={styles.check}>✓</Text> : null}
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {role === 'TECHNICIAN' ? (
                  <>
                    <Text style={styles.inputLabel}>Technician Specialty</Text>
                    <View style={styles.row}>
                      {(['PLUMBING', 'ELECTRICAL', 'GENERAL'] as Specialty[]).map((sp) => (
                        <TouchableOpacity
                          key={sp}
                          style={[styles.chip, specialty === sp && styles.chipActive]}
                          onPress={() => setSpecialty(sp)}
                        >
                          <Text style={[styles.chipText, specialty === sp && styles.chipTextActive]}>
                            {sp}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                ) : null}

                <Pressable
                  style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressedScale]}
                  disabled={submitting}
                  onPress={() => void createPerson()}
                >
                  <Text style={styles.primaryBtnText}>
                    {submitting ? 'Creating Account...' : `Add ${role} Account`}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.bezelOuter}>
          <View style={styles.bezelInner}>
            <Text style={styles.eyebrow}>
              SHOWING {visibleUsers.length} OF {filteredUsers.length} ACCOUNTS
            </Text>
            <Text style={styles.cardTitle}>Community & Staff Directory</Text>

            <TextInput
              style={styles.input}
              value={searchQuery}
              onChangeText={(txt) => {
                setSearchQuery(txt);
                setPageLimit(12);
              }}
              placeholder="Search name, username, or unit..."
              placeholderTextColor={C.textMuted}
            />

            <View style={styles.row}>
              {(['ALL', 'RESIDENT', 'GUARD', 'TECHNICIAN', 'ADMIN'] as const).map((r) => (
                <TouchableOpacity
                  key={r}
                  style={[styles.chip, filterRole === r && styles.chipActive]}
                  onPress={() => {
                    setFilterRole(r);
                    setPageLimit(12);
                  }}
                >
                  <Text style={[styles.chipText, filterRole === r && styles.chipTextActive]}>
                    {r}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {visibleUsers.map((u) => (
              <View key={u.id} style={styles.userRow}>
                <View style={styles.rowBetween}>
                  <Text style={styles.userName}>{u.name}</Text>
                  <Text style={styles.roleBadge}>{u.role}</Text>
                </View>
                <Text style={styles.userMeta}>
                  @{u.username ?? '—'} • {u.email}
                  {u.unit_number ? ` • Unit ${u.unit_number}` : ''}
                  {u.specialty ? ` • ${u.specialty}` : ''}
                </Text>
              </View>
            ))}

            {filteredUsers.length > visibleUsers.length ? (
              <TouchableOpacity
                style={styles.refreshBtn}
                onPress={() => setPageLimit((n) => n + 15)}
              >
                <Text style={styles.refreshText}>
                  Show More ({filteredUsers.length - visibleUsers.length} remaining)
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'transparent' },
  content: { padding: 14, gap: 10, paddingBottom: 28, maxWidth: 820, width: '100%', alignSelf: 'center' },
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
  colForm: { flex: 0.9 },
  fieldFlex: { flex: 1, minWidth: 140, gap: 4 },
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
    padding: 16,
    gap: 10,
  },
  formBody: { gap: 10, paddingTop: 4 },
  cardTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 18,
    color: C.textPrimary,
  },
  inputLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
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

  dropWrap: { gap: 6 },
  dropTrigger: {
    minHeight: PropPulseTheme.touch.minHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderDefault,
    borderRadius: R.control,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  dropValue: { color: C.textPrimary, fontSize: 13, fontWeight: '600' },
  dropMenu: {
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderDefault,
    borderRadius: R.control,
    overflow: 'hidden',
  },
  dropScroll: { maxHeight: 190 },
  dropOption: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: C.borderSubtle,
  },
  dropOptionActive: { backgroundColor: C.accentSubtle },
  dropOptionText: { color: C.textPrimary, fontSize: 13 },
  dropOptionTextActive: { color: C.accent, fontWeight: '700' },
  check: { color: C.accent, fontSize: 13, fontWeight: '800' },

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
  userRow: {
    backgroundColor: C.bgInput,
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 4,
  },
  userName: { color: C.textPrimary, fontSize: 14, fontWeight: '700' },
  roleBadge: {
    color: C.accent,
    fontSize: 10,
    fontWeight: '800',
    backgroundColor: C.accentSubtle,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  userMeta: { color: C.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
  pressedScale: { transform: [{ scale: 0.985 }], opacity: 0.92 },
});
