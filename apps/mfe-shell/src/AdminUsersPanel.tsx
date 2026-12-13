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
  address?: string | null;
  role: UserRole;
  specialty: Specialty | null;
  unit_id: string | null;
  unit_number: string | null;
  is_active?: boolean;
  work_hours_start?: string | null;
  work_hours_end?: string | null;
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
  mode = 'ALL',
  onNotify,
}: {
  bffBaseUrl: string;
  token: string;
  mode?: 'ALL' | 'PEOPLE' | 'SCHEDULE';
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
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('RESIDENT');
  const [specialty, setSpecialty] = useState<Specialty>('GENERAL');
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);

  // Inline Edit User State
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('RESIDENT');
  const [editSpecialty, setEditSpecialty] = useState<Specialty>('GENERAL');
  const [editUnitId, setEditUnitId] = useState<string | null>(null);
  const [editUnitOpen, setEditUnitOpen] = useState(false);

  // World Schedule Editor State
  const [scheduleTargetUserId, setScheduleTargetUserId] = useState<string>('');
  const [workHoursStart, setWorkHoursStart] = useState('09:00');
  const [workHoursEnd, setWorkHoursEnd] = useState('18:00');
  const [slotDate, setSlotDate] = useState(new Date().toISOString().slice(0, 10));
  const [slotStartTime, setSlotStartTime] = useState('10:00');
  const [slotEndTime, setSlotEndTime] = useState('13:00');
  const [includeShiftSlot, setIncludeShiftSlot] = useState(true);
  const [savingSchedule, setSavingSchedule] = useState(false);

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
          address: address.trim() || undefined,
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
      setPhone('');
      setAddress('');
      setPassword('');
      await loadDirectory();
    } catch {
      setStatusMsg('Network error creating user');
    } finally {
      setSubmitting(false);
    }
  }

  function startEditUser(u: DirectoryUser) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setEditingUserId(u.id);
    setEditName(u.name);
    setEditEmail(u.email);
    setEditPhone(u.phone);
    setEditAddress(u.address ?? '');
    setEditRole(u.role);
    setEditSpecialty(u.specialty ?? 'GENERAL');
    setEditUnitId(u.unit_id ?? units[0]?.id ?? null);
    setEditUnitOpen(false);
  }

  async function saveEditUser(userId: string) {
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/admin/users/${userId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: editName.trim(),
          email: editEmail.trim(),
          phone: editPhone.trim(),
          address: editAddress.trim() || null,
          role: editRole,
          specialty: editRole === 'TECHNICIAN' ? editSpecialty : null,
          unitId: editRole === 'RESIDENT' ? editUnitId : null,
        }),
      });
      const data = (await resp.json()) as { user?: DirectoryUser; error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed updating user');
        return;
      }
      const msg = `Updated account: ${data.user?.name ?? editName}`;
      setStatusMsg(msg);
      onNotify?.(msg);
      setEditingUserId(null);
      await loadDirectory();
    } catch {
      setStatusMsg('Network error updating user');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleUserAccess(u: DirectoryUser) {
    const currentlyActive = u.is_active !== false;
    const nextActive = !currentlyActive;
    setSubmitting(true);
    setStatusMsg(null);
    try {
      const resp = await fetch(`${bffBaseUrl}/bff/admin/users/${u.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const data = (await resp.json()) as { error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed updating access status');
        return;
      }
      const msg = nextActive
        ? `Restored portal access for ${u.name} (ACTIVE)`
        : `Revoked portal access for ${u.name} (REVOKED)`;
      setStatusMsg(msg);
      onNotify?.(msg);
      await loadDirectory();
    } catch {
      setStatusMsg('Network error toggling access');
    } finally {
      setSubmitting(false);
    }
  }

  async function saveWorldSchedule() {
    setSavingSchedule(true);
    setStatusMsg(null);
    try {
      const payload: Record<string, unknown> = {
        workHoursStart: workHoursStart.trim(),
        workHoursEnd: workHoursEnd.trim(),
      };
      if (scheduleTargetUserId) {
        payload.userId = scheduleTargetUserId;
      }
      if (includeShiftSlot && scheduleTargetUserId) {
        payload.slots = [
          {
            slotDate: slotDate.trim(),
            startTime: slotStartTime.trim(),
            endTime: slotEndTime.trim(),
          },
        ];
      }

      const resp = await fetch(`${bffBaseUrl}/bff/admin/schedule`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as { message?: string; error?: string };
      if (!resp.ok) {
        setStatusMsg(data.error ?? 'Failed updating world schedule');
        return;
      }
      const targetUser = users.find((u) => u.id === scheduleTargetUserId);
      const msg = targetUser
        ? `Updated schedule & shift for ${targetUser.name} (${workHoursStart}–${workHoursEnd})`
        : `Updated global community work hours (${workHoursStart}–${workHoursEnd})`;
      setStatusMsg(data.message ?? msg);
      onNotify?.(msg);
      await loadDirectory();
    } catch {
      setStatusMsg('Network error updating world schedule');
    } finally {
      setSavingSchedule(false);
    }
  }

  const q = searchQuery.trim().toLowerCase();
  const filteredUsers = users.filter((u) => {
    if (filterRole !== 'ALL' && u.role !== filterRole) return false;
    if (!q) return true;
    return (
      u.name.toLowerCase().includes(q) ||
      (u.username ?? '').toLowerCase().includes(q) ||
      (u.unit_number ?? '').toLowerCase().includes(q) ||
      (u.address ?? '').toLowerCase().includes(q)
    );
  });
  const visibleUsers = filteredUsers.slice(0, pageLimit);
  const selectedUnit = units.find((u) => u.id === selectedUnitId) ?? units[0];
  const editSelectedUnit = units.find((u) => u.id === editUnitId) ?? units[0];
  const staffAndResidents = users.filter(
    (u) => u.role === 'TECHNICIAN' || u.role === 'RESIDENT',
  );

  const showPeople = mode === 'ALL' || mode === 'PEOPLE';
  const showSchedule = mode === 'ALL' || mode === 'SCHEDULE';

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.sectionHeader}>
        <View style={styles.flex1}>
          <Text style={styles.eyebrow}>
            {mode === 'SCHEDULE' ? 'GLOBAL OPERATIONS & SHIFTS' : 'ADMIN DIRECTORY & ACCESS'}
          </Text>
          <Text style={styles.heading}>
            {mode === 'SCHEDULE'
              ? 'World Schedule & Shift Planner'
              : `People & Access (${users.length})`}
          </Text>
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
        {showSchedule ? (
          <View style={styles.bezelOuter}>
            <View style={styles.bezelInner}>
              <Text style={styles.eyebrow}>WORLD SCHEDULE EDITOR</Text>
              <Text style={styles.cardTitle}>
                Community Work Hours & Technician / Resident Shift Slots
              </Text>
              <Text style={styles.muted}>
                Update global property hours or select a specific Technician/Resident to assign
                their work window and shift slot.
              </Text>

              <Text style={styles.inputLabel}>Target Scope</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={styles.row}>
                  <TouchableOpacity
                    style={[styles.chip, scheduleTargetUserId === '' && styles.chipActive]}
                    onPress={() => setScheduleTargetUserId('')}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        scheduleTargetUserId === '' && styles.chipTextActive,
                      ]}
                    >
                      GLOBAL (All Users)
                    </Text>
                  </TouchableOpacity>
                  {staffAndResidents.map((u) => (
                    <TouchableOpacity
                      key={u.id}
                      style={[styles.chip, scheduleTargetUserId === u.id && styles.chipActive]}
                      onPress={() => {
                        setScheduleTargetUserId(u.id);
                        if (u.work_hours_start) setWorkHoursStart(u.work_hours_start);
                        if (u.work_hours_end) setWorkHoursEnd(u.work_hours_end);
                      }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          scheduleTargetUserId === u.id && styles.chipTextActive,
                        ]}
                      >
                        {u.name} ({u.role === 'TECHNICIAN' ? u.specialty ?? 'TECH' : u.unit_number ?? 'RES'})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              <View style={styles.row}>
                <View style={styles.fieldFlex}>
                  <Text style={styles.inputLabel}>Work Hours Start</Text>
                  <TextInput
                    style={styles.input}
                    value={workHoursStart}
                    onChangeText={setWorkHoursStart}
                    placeholder="09:00"
                    placeholderTextColor={C.textMuted}
                  />
                </View>
                <View style={styles.fieldFlex}>
                  <Text style={styles.inputLabel}>Work Hours End</Text>
                  <TextInput
                    style={styles.input}
                    value={workHoursEnd}
                    onChangeText={setWorkHoursEnd}
                    placeholder="18:00"
                    placeholderTextColor={C.textMuted}
                  />
                </View>
              </View>

              {scheduleTargetUserId ? (
                <View style={styles.shiftBox}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.inputLabel}>Assign Specific Shift Slot</Text>
                    <TouchableOpacity
                      style={[styles.chip, includeShiftSlot && styles.chipActive]}
                      onPress={() => setIncludeShiftSlot((v) => !v)}
                    >
                      <Text
                        style={[styles.chipText, includeShiftSlot && styles.chipTextActive]}
                      >
                        {includeShiftSlot ? 'Include Slot: ON' : 'Include Slot: OFF'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  {includeShiftSlot ? (
                    <View style={styles.row}>
                      <View style={styles.fieldFlex}>
                        <Text style={styles.inputLabel}>Date</Text>
                        <TextInput
                          style={styles.input}
                          value={slotDate}
                          onChangeText={setSlotDate}
                          placeholder="YYYY-MM-DD"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                      <View style={styles.fieldSmall}>
                        <Text style={styles.inputLabel}>Slot Start</Text>
                        <TextInput
                          style={styles.input}
                          value={slotStartTime}
                          onChangeText={setSlotStartTime}
                          placeholder="10:00"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                      <View style={styles.fieldSmall}>
                        <Text style={styles.inputLabel}>Slot End</Text>
                        <TextInput
                          style={styles.input}
                          value={slotEndTime}
                          onChangeText={setSlotEndTime}
                          placeholder="13:00"
                          placeholderTextColor={C.textMuted}
                        />
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}

              <Pressable
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressedScale]}
                disabled={savingSchedule}
                onPress={() => void saveWorldSchedule()}
              >
                <Text style={styles.primaryBtnText}>
                  {savingSchedule ? 'Saving Schedule...' : 'Save World Schedule'}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {showPeople ? (
          <>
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

                    <Text style={styles.inputLabel}>Residential / Staff Address</Text>
                    <TextInput
                      style={styles.input}
                      value={address}
                      onChangeText={setAddress}
                      placeholder="e.g. Tower A, Apt 402, Crestwood Residency, Kochi"
                      placeholderTextColor={C.textMuted}
                    />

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
                  placeholder="Search name, username, unit, or address..."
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

                {visibleUsers.map((u) => {
                  const isActive = u.is_active !== false;
                  const isEditing = editingUserId === u.id;
                  return (
                    <View key={u.id} style={styles.userRow}>
                      <View style={styles.rowBetween}>
                        <View style={styles.row}>
                          <Text style={styles.userName}>{u.name}</Text>
                          <Text style={styles.roleBadge}>{u.role}</Text>
                          <Text
                            style={[
                              styles.statusBadge,
                              isActive ? styles.statusActive : styles.statusRevoked,
                            ]}
                          >
                            {isActive ? 'ACTIVE' : 'REVOKED'}
                          </Text>
                        </View>
                        <View style={styles.row}>
                          <TouchableOpacity
                            style={styles.actionBtn}
                            onPress={() =>
                              isEditing ? setEditingUserId(null) : startEditUser(u)
                            }
                          >
                            <Text style={styles.actionBtnText}>
                              {isEditing ? 'Close' : 'Edit'}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.actionBtn,
                              isActive ? styles.revokeBtn : styles.restoreBtn,
                            ]}
                            disabled={submitting}
                            onPress={() => void toggleUserAccess(u)}
                          >
                            <Text
                              style={[
                                styles.actionBtnText,
                                isActive ? styles.revokeBtnText : styles.restoreBtnText,
                              ]}
                            >
                              {isActive ? 'Revoke Access' : 'Restore Access'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      <Text style={styles.userMeta}>
                        @{u.username ?? '—'} • Email: {u.email} • Phone: {u.phone}
                      </Text>
                      <Text style={styles.userMeta}>
                        {u.unit_number ? `Unit ${u.unit_number}` : ''}
                        {u.specialty ? `${u.unit_number ? ' • ' : ''}${u.specialty}` : ''}
                        {u.address
                          ? `${u.unit_number || u.specialty ? ' • ' : ''}Address: ${u.address}`
                          : ''}
                        {u.work_hours_start && u.work_hours_end
                          ? ` • Hours: ${u.work_hours_start}–${u.work_hours_end}`
                          : ''}
                      </Text>

                      {isEditing ? (
                        <View style={styles.editDrawer}>
                          <Text style={styles.eyebrow}>EDIT ACCOUNT DETAILS</Text>
                          <View style={styles.row}>
                            <View style={styles.fieldFlex}>
                              <Text style={styles.inputLabel}>Full Name</Text>
                              <TextInput
                                style={styles.input}
                                value={editName}
                                onChangeText={setEditName}
                                placeholderTextColor={C.textMuted}
                              />
                            </View>
                            <View style={styles.fieldFlex}>
                              <Text style={styles.inputLabel}>Phone</Text>
                              <TextInput
                                style={styles.input}
                                value={editPhone}
                                onChangeText={setEditPhone}
                                placeholderTextColor={C.textMuted}
                              />
                            </View>
                          </View>

                          <Text style={styles.inputLabel}>Email</Text>
                          <TextInput
                            style={styles.input}
                            value={editEmail}
                            onChangeText={setEditEmail}
                            autoCapitalize="none"
                            placeholderTextColor={C.textMuted}
                          />

                          <Text style={styles.inputLabel}>Address</Text>
                          <TextInput
                            style={styles.input}
                            value={editAddress}
                            onChangeText={setEditAddress}
                            placeholder="Residential or staff address"
                            placeholderTextColor={C.textMuted}
                          />

                          <Text style={styles.inputLabel}>Role</Text>
                          <View style={styles.row}>
                            {(['RESIDENT', 'GUARD', 'TECHNICIAN', 'ADMIN'] as UserRole[]).map((r) => (
                              <TouchableOpacity
                                key={r}
                                style={[styles.chip, editRole === r && styles.chipActive]}
                                onPress={() => setEditRole(r)}
                              >
                                <Text
                                  style={[styles.chipText, editRole === r && styles.chipTextActive]}
                                >
                                  {r}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>

                          {editRole === 'RESIDENT' ? (
                            <View style={styles.dropWrap}>
                              <Text style={styles.inputLabel}>Apartment Unit</Text>
                              <Pressable
                                style={styles.dropTrigger}
                                onPress={() => setEditUnitOpen((v) => !v)}
                              >
                                <Text style={styles.dropValue}>
                                  {editSelectedUnit
                                    ? `${editSelectedUnit.unit_number} (${editSelectedUnit.tower})`
                                    : 'Select Unit...'}
                                </Text>
                                <Text style={styles.chevron}>{editUnitOpen ? '▴' : '▾'}</Text>
                              </Pressable>
                              {editUnitOpen ? (
                                <View style={styles.dropMenu}>
                                  <ScrollView nestedScrollEnabled style={styles.dropScroll}>
                                    {units.map((un) => (
                                      <Pressable
                                        key={un.id}
                                        style={[
                                          styles.dropOption,
                                          editUnitId === un.id && styles.dropOptionActive,
                                        ]}
                                        onPress={() => {
                                          setEditUnitId(un.id);
                                          setEditUnitOpen(false);
                                        }}
                                      >
                                        <Text style={styles.dropOptionText}>
                                          {un.unit_number} ({un.tower})
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </ScrollView>
                                </View>
                              ) : null}
                            </View>
                          ) : null}

                          {editRole === 'TECHNICIAN' ? (
                            <View style={styles.row}>
                              {(['PLUMBING', 'ELECTRICAL', 'GENERAL'] as Specialty[]).map((sp) => (
                                <TouchableOpacity
                                  key={sp}
                                  style={[styles.chip, editSpecialty === sp && styles.chipActive]}
                                  onPress={() => setEditSpecialty(sp)}
                                >
                                  <Text
                                    style={[
                                      styles.chipText,
                                      editSpecialty === sp && styles.chipTextActive,
                                    ]}
                                  >
                                    {sp}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </View>
                          ) : null}

                          <View style={styles.row}>
                            <TouchableOpacity
                              style={[styles.primaryBtn, styles.flex1]}
                              disabled={submitting}
                              onPress={() => void saveEditUser(u.id)}
                            >
                              <Text style={styles.primaryBtnText}>Save Changes</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.refreshBtn}
                              onPress={() => setEditingUserId(null)}
                            >
                              <Text style={styles.refreshText}>Cancel</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  );
                })}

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
          </>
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
  fieldSmall: { width: 100, gap: 4 },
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
  shiftBox: {
    backgroundColor: C.bgInput,
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 10,
  },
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
    padding: 14,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 6,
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
  statusBadge: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  statusActive: { backgroundColor: C.successSubtle, color: C.successText },
  statusRevoked: { backgroundColor: C.dangerSubtle, color: C.dangerText },
  actionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: R.pill,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  actionBtnText: { color: C.textSecondary, fontSize: 11, fontWeight: '700' },
  revokeBtn: { backgroundColor: C.dangerSubtle, borderColor: C.danger },
  revokeBtnText: { color: C.dangerText },
  restoreBtn: { backgroundColor: C.successSubtle, borderColor: C.success },
  restoreBtnText: { color: C.successText },
  userMeta: { color: C.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
  editDrawer: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: C.borderDefault,
    gap: 10,
  },
  pressedScale: { transform: [{ scale: 0.985 }], opacity: 0.92 },
});
