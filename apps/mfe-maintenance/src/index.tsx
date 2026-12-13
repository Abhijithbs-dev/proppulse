import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { PropPulseTheme, type WorkLifeProfile } from '@proppulse/shared';
import {
  bffFetch,
  type CommunityReviewDto,
  type MfeProps,
  type SlotRecommendationDto,
  type TechnicianRatingDto,
  type WorkOrderDto,
} from './api';
import { CollapsibleCard, TouchDropdown } from './TouchControls';

const SAMPLE_LEAK_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

type ExtendedWorkOrderDto = WorkOrderDto & {
  unit_number?: string | null;
  tower?: string | null;
  floor?: number | null;
};

interface LastAutoAssignDto {
  ticketTitle: string;
  category: string;
  severity: string;
  technicianName: string | null;
  scheduledDate: string | null;
  scheduledTimeSlot: string | null;
  matched: boolean;
}

const C = PropPulseTheme.colors;
const R = PropPulseTheme.radii;

export function MaintenanceMfe({
  bffBaseUrl,
  token,
  user,
  mode = 'ALL',
  onNotify,
}: MfeProps & { mode?: 'ALL' | 'JOBS' | 'AVAILABILITY' }) {
  const [tickets, setTickets] = useState<ExtendedWorkOrderDto[]>([]);
  const [technicians, setTechnicians] = useState<TechnicianRatingDto[]>([]);
  const [reviews, setReviews] = useState<CommunityReviewDto[]>([]);
  const [recommendations, setRecommendations] = useState<SlotRecommendationDto[]>([]);
  const [workProfile, setWorkProfile] = useState<WorkLifeProfile>('WORKING_PROFESSIONAL');
  const [hasDaytimeMember, setHasDaytimeMember] = useState(false);
  const [lastSubmitted, setLastSubmitted] = useState<LastAutoAssignDto | null>(null);

  const [title, setTitle] = useState('Kitchen pipe leaking near sink');
  const [description, setDescription] = useState(
    'Heavy water leak under kitchen sink, urgent repair needed.',
  );
  const [preferredTechId, setPreferredTechId] = useState<string | null>(null);
  const [attachedPhoto, setAttachedPhoto] = useState<{
    base64: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    previewUri: string;
    fileName: string;
    sizeKb: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [slotDate, setSlotDate] = useState(new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('20:00');
  const [ratingTargetId, setRatingTargetId] = useState<string | null>(null);
  const [expandedTicketId, setExpandedTicketId] = useState<string | null>(null);
  const [completionNotes, setCompletionNotes] = useState<Record<string, string>>({});
  const [ratingValue, setRatingValue] = useState(5);
  const [ratingComment, setRatingComment] = useState('Prompt and clean repair.');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [tRes, rRes] = await Promise.all([
        bffFetch<{ tickets: ExtendedWorkOrderDto[] }>(bffBaseUrl, token, '/bff/tickets'),
        bffFetch<{ technicians: TechnicianRatingDto[]; recentReviews: CommunityReviewDto[] }>(
          bffBaseUrl,
          token,
          '/bff/technicians/community-ratings',
        ),
      ]);
      setTickets(tRes.tickets);
      setTechnicians(rRes.technicians);
      setReviews(rRes.recentReviews);

      if (user.role === 'RESIDENT') {
        const recRes = await bffFetch<{
          profile: {
            householdWorkProfile: WorkLifeProfile;
            hasDaytimeHouseholdMember: boolean;
          };
          recommendations: SlotRecommendationDto[];
        }>(bffBaseUrl, token, '/bff/availability/recommendations');
        setWorkProfile(recRes.profile.householdWorkProfile);
        setHasDaytimeMember(recRes.profile.hasDaytimeHouseholdMember);
        setRecommendations(recRes.recommendations);
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed loading maintenance data');
    }
  }, [bffBaseUrl, token, user.role]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveWorkLife(profile: WorkLifeProfile, daytime: boolean) {
    setLoading(true);
    try {
      const res = await bffFetch<{ recommendations: SlotRecommendationDto[] }>(
        bffBaseUrl,
        token,
        '/bff/profile/work-life',
        {
          method: 'PUT',
          body: JSON.stringify({
            householdWorkProfile: profile,
            hasDaytimeHouseholdMember: daytime,
            workHoursStart: '09:00',
            workHoursEnd: '18:00',
          }),
        },
      );
      setWorkProfile(profile);
      setHasDaytimeMember(daytime);
      setRecommendations(res.recommendations);
      setStatusMsg('Updated household work-life profile & re-ranked smart visit slots.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed updating work-life profile');
    } finally {
      setLoading(false);
    }
  }

  async function saveAvailabilitySlot() {
    setLoading(true);
    try {
      const res = await bffFetch<{ updatedCount: number; matchedTickets: string[] }>(
        bffBaseUrl,
        token,
        '/bff/availability/my-slots',
        {
          method: 'PUT',
          body: JSON.stringify({ slots: [{ slotDate, startTime, endTime }] }),
        },
      );
      const msg = `Saved slot ${slotDate} ${startTime}-${endTime}. Auto-matched ${res.matchedTickets.length} ticket(s).`;
      setStatusMsg(msg);
      onNotify?.(msg);
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed saving availability slot');
    } finally {
      setLoading(false);
    }
  }

  function handlePickedFile(file: File | undefined) {
    if (!file) return;
    const allowed: Record<string, 'image/jpeg' | 'image/png' | 'image/webp'> = {
      'image/jpeg': 'image/jpeg',
      'image/jpg': 'image/jpeg',
      'image/png': 'image/png',
      'image/webp': 'image/webp',
    };
    const mime = allowed[file.type];
    if (!mime) {
      setStatusMsg('Unsupported image format. Please choose JPEG, PNG, or WEBP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setStatusMsg('Image exceeds 5 MB limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const base64 = dataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      setAttachedPhoto({
        base64,
        mimeType: mime,
        previewUri: dataUrl,
        fileName: file.name,
        sizeKb: Math.max(1, Math.round(file.size / 1024)),
      });
      setStatusMsg(null);
    };
    reader.readAsDataURL(file);
  }

  function attachSample() {
    setAttachedPhoto({
      base64: SAMPLE_LEAK_PNG_BASE64,
      mimeType: 'image/png',
      previewUri: `data:image/png;base64,${SAMPLE_LEAK_PNG_BASE64}`,
      fileName: 'sample-leak.png',
      sizeKb: 1,
    });
  }

  async function submitTicket() {
    setLoading(true);
    try {
      const res = await bffFetch<{
        ticket: ExtendedWorkOrderDto;
        triage: { category: string; severity: string; isUrgentOutage: boolean };
        autoMatched: {
          matched: boolean;
          technicianName?: string | null;
          scheduledDate?: string;
          scheduledTimeSlot?: string;
        };
      }>(bffBaseUrl, token, '/bff/tickets', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          preferredTechnicianId: preferredTechId,
          ...(attachedPhoto
            ? { photoBase64: attachedPhoto.base64, mimeType: attachedPhoto.mimeType }
            : {}),
        }),
      });
      const techName = res.autoMatched.technicianName ?? res.ticket.technician_name ?? null;
      const schedDate = res.autoMatched.scheduledDate ?? res.ticket.scheduled_date ?? null;
      const schedSlot = res.autoMatched.scheduledTimeSlot ?? res.ticket.scheduled_time_slot ?? null;
      const isAssigned = Boolean(res.autoMatched.matched || techName);

      setLastSubmitted({
        ticketTitle: res.ticket.title ?? title,
        category: res.triage.category,
        severity: res.triage.severity,
        technicianName: techName,
        scheduledDate: schedDate,
        scheduledTimeSlot: schedSlot,
        matched: isAssigned,
      });

      const msg = `Ticket created (${res.triage.category} / ${res.triage.severity})${
        isAssigned
          ? ` → Assigned to ${techName ?? 'Technician'} (${schedDate?.slice(0, 10) ?? ''} ${schedSlot ?? ''})`
          : ' → Waiting for mutual slot'
      }`;
      setStatusMsg(msg);
      setAttachedPhoto(null);
      onNotify?.(msg);
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Ticket submission failed');
    } finally {
      setLoading(false);
    }
  }

  async function updateTicketStatus(ticketId: string, status: 'IN_PROGRESS' | 'COMPLETED') {
    setLoading(true);
    try {
      const note = completionNotes[ticketId]?.trim();
      const res = await bffFetch<{ nextAssignedTicketId: string | null }>(
        bffBaseUrl,
        token,
        `/bff/tickets/${ticketId}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify(
            status === 'COMPLETED'
              ? { status, completionNote: note || 'Verified and resolved.' }
              : { status },
          ),
        },
      );
      const msg =
        status === 'COMPLETED' && res.nextAssignedTicketId
          ? `Marked COMPLETED! Auto-assigned next open ticket: ${res.nextAssignedTicketId.slice(0, 8)}...`
          : `Updated ticket status to ${status}`;
      setStatusMsg(msg);
      onNotify?.(msg);
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Status update failed');
    } finally {
      setLoading(false);
    }
  }

  async function submitFeedback(ticketId: string) {
    setLoading(true);
    try {
      await bffFetch(bffBaseUrl, token, `/bff/tickets/${ticketId}/feedback`, {
        method: 'POST',
        body: JSON.stringify({
          rating: ratingValue,
          comment: ratingComment,
          isCommunityVisible: true,
        }),
      });
      setRatingTargetId(null);
      setStatusMsg('Thank you! Your rating is now live on the Community Technician Board.');
      await loadAll();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Feedback submission failed');
    } finally {
      setLoading(false);
    }
  }

  const urgentCount = tickets.filter((t) => t.is_urgent_outage && t.status !== 'COMPLETED').length;
  const openOrScheduledCount = tickets.filter((t) => t.status !== 'COMPLETED').length;
  const showAvailabilitySection = mode === 'ALL' || mode === 'AVAILABILITY';
  const showJobsSection = mode === 'ALL' || mode === 'JOBS';

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Compact Header & Unified Metric Strip */}
      <View style={styles.sectionHeader}>
        <Text style={styles.heading}>
          {mode === 'JOBS'
            ? 'My Assigned Repair Jobs'
            : mode === 'AVAILABILITY'
              ? 'Shift Availability Window'
              : 'Repairs & Scheduler'}
        </Text>
        <TouchableOpacity style={styles.refreshBtn} onPress={() => void loadAll()}>
          <Text style={styles.refreshText}>Refresh</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.kpiStrip}>
        <View style={styles.kpiCell}>
          <Text style={styles.kpiValue}>{openOrScheduledCount}</Text>
          <Text style={styles.kpiLabel}>Active</Text>
        </View>
        <View style={styles.kpiDivider} />
        <View style={styles.kpiCell}>
          <Text style={[styles.kpiValue, urgentCount > 0 ? styles.textDanger : styles.textSuccess]}>
            {urgentCount}
          </Text>
          <Text style={styles.kpiLabel}>Urgent</Text>
        </View>
        <View style={styles.kpiDivider} />
        <View style={styles.kpiCell}>
          <Text style={styles.kpiValue}>{technicians.length}</Text>
          <Text style={styles.kpiLabel}>Techs</Text>
        </View>
      </View>

      {statusMsg ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{statusMsg}</Text>
        </View>
      ) : null}

      {lastSubmitted ? (
        <View style={styles.autoAssignCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.eyebrow}>INSTANT DISPATCH RECEIPT</Text>
            <Text style={styles.autoAssignBadge}>
              {lastSubmitted.matched ? 'AUTO-ASSIGNED' : 'QUEUED'}
            </Text>
          </View>
          <Text style={styles.ticketTitle}>{lastSubmitted.ticketTitle}</Text>
          <Text style={styles.meta}>
            Triage: {lastSubmitted.category} • {lastSubmitted.severity}
          </Text>
          {lastSubmitted.technicianName ? (
            <View style={styles.slotPill}>
              <Text style={styles.slotPillText}>
                Technician: {lastSubmitted.technicianName}
                {lastSubmitted.scheduledDate
                  ? ` • Slot: ${lastSubmitted.scheduledDate.slice(0, 10)} ${lastSubmitted.scheduledTimeSlot ?? ''}`
                  : ''}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Centered Single-Stream Flow (zero asymmetric dead space) */}
      <View style={styles.bentoGrid}>
        <View style={styles.column}>
          {user.role === 'RESIDENT' || user.role === 'ADMIN' ? (
            <CollapsibleCard
              eyebrow="PRIMARY • AI PHOTO TRIAGE"
              title="Report Repair Issue"
              summary="Submit a ticket with AI triage & preferred technician"
              defaultOpen={user.role === 'RESIDENT'}
            >
              <Text style={styles.inputLabel}>Issue Title</Text>
              <TextInput
                style={styles.input}
                value={title}
                onChangeText={setTitle}
                placeholder="Issue title"
                placeholderTextColor={C.textMuted}
              />

              <Text style={styles.inputLabel}>Description</Text>
              <TextInput
                style={[styles.input, styles.multiline]}
                value={description}
                onChangeText={setDescription}
                multiline
                placeholder="Describe the issue..."
                placeholderTextColor={C.textMuted}
              />

              <TouchDropdown
                label="Preferred Technician (Optional)"
                value={preferredTechId}
                options={[
                  { label: 'Auto Best Match', sublabel: 'Smart mutual-slot dispatch', value: null },
                  ...technicians.map((t) => ({
                    label: `${t.technician_name} (${t.specialty})`,
                    sublabel: `★ ${t.avg_rating} • ${t.completed_jobs} completed`,
                    value: t.technician_id,
                  })),
                ]}
                onSelect={(val) => setPreferredTechId(val)}
              />

              <Text style={styles.inputLabel}>Repair Photo (JPEG / PNG / WEBP, max 5 MB)</Text>
              <View style={styles.row}>
                {Platform.OS === 'web' ? (
                  <>
                    <Pressable
                      style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressedScale]}
                      onPress={() => fileInputRef.current?.click()}
                    >
                      <Text style={styles.secondaryBtnText}>Choose Image File</Text>
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressedScale]}
                      onPress={() => cameraInputRef.current?.click()}
                    >
                      <Text style={styles.secondaryBtnText}>Take Photo</Text>
                    </Pressable>
                    {React.createElement('input', {
                      ref: fileInputRef,
                      type: 'file',
                      accept: 'image/jpeg,image/png,image/webp',
                      style: { display: 'none' },
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        handlePickedFile(e.target.files?.[0]);
                        e.target.value = '';
                      },
                    })}
                    {React.createElement('input', {
                      ref: cameraInputRef,
                      type: 'file',
                      accept: 'image/jpeg,image/png,image/webp',
                      capture: 'environment',
                      style: { display: 'none' },
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
                        handlePickedFile(e.target.files?.[0]);
                        e.target.value = '';
                      },
                    })}
                  </>
                ) : null}
                <Pressable
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressedScale]}
                  onPress={attachSample}
                >
                  <Text style={styles.secondaryBtnText}>Use Sample Leak Photo</Text>
                </Pressable>
              </View>

              {attachedPhoto ? (
                <View style={styles.photoPreviewRow}>
                  <Image
                    source={{ uri: attachedPhoto.previewUri }}
                    style={styles.photoThumb}
                    resizeMode="cover"
                  />
                  <View style={styles.flex1}>
                    <Text style={styles.ticketTitle} numberOfLines={1}>
                      {attachedPhoto.fileName}
                    </Text>
                    <Text style={styles.meta}>
                      {attachedPhoto.mimeType} • {attachedPhoto.sizeKb} KB (EXIF stripped on upload)
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={styles.removePhotoBtn}
                    onPress={() => setAttachedPhoto(null)}
                  >
                    <Text style={styles.removePhotoText}>Remove</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              <Pressable
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressedScale]}
                disabled={loading}
                onPress={() => void submitTicket()}
              >
                <Text style={styles.primaryBtnText}>Submit Ticket & Run AI Triage</Text>
              </Pressable>
            </CollapsibleCard>
          ) : null}

          {showAvailabilitySection ? (
            <CollapsibleCard
              eyebrow="MUTUAL SLOT"
              title={
                user.role === 'TECHNICIAN'
                  ? 'My Technician Availability Window'
                  : 'My Visit Availability Window'
              }
              summary={`${slotDate} • ${startTime}–${endTime}`}
              defaultOpen={user.role === 'TECHNICIAN' || mode === 'AVAILABILITY'}
            >
            <View style={styles.row}>
              <View style={styles.fieldGroupFlex}>
                <Text style={styles.inputLabel}>Date</Text>
                <TextInput
                  style={styles.input}
                  value={slotDate}
                  onChangeText={setSlotDate}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={C.textMuted}
                />
              </View>
              <View style={styles.fieldGroupSmall}>
                <Text style={styles.inputLabel}>Start</Text>
                <TextInput
                  style={styles.input}
                  value={startTime}
                  onChangeText={setStartTime}
                  placeholder="18:00"
                  placeholderTextColor={C.textMuted}
                />
              </View>
              <View style={styles.fieldGroupSmall}>
                <Text style={styles.inputLabel}>End</Text>
                <TextInput
                  style={styles.input}
                  value={endTime}
                  onChangeText={setEndTime}
                  placeholder="20:00"
                  placeholderTextColor={C.textMuted}
                />
              </View>
            </View>
            <Pressable
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressedScale]}
              disabled={loading}
              onPress={() => void saveAvailabilitySlot()}
            >
              <Text style={styles.primaryBtnText}>Save Availability & Auto-Match</Text>
            </Pressable>
          </CollapsibleCard>
          ) : null}

          {user.role === 'RESIDENT' ? (
            <CollapsibleCard
              eyebrow="WORK-LIFE PATTERN"
              title="Household Availability Analyzer"
              summary={`${workProfile.replace(/_/g, ' ')} • ${recommendations.length} smart slots`}
              defaultOpen={false}
            >
              <View style={styles.row}>
                {(
                  ['WORKING_PROFESSIONAL', 'NON_WORKING_DAYTIME', 'HYBRID_WFH'] as WorkLifeProfile[]
                ).map((p) => (
                  <TouchableOpacity
                    key={p}
                    disabled={loading}
                    style={[styles.chip, workProfile === p && styles.chipActive]}
                    onPress={() => void saveWorkLife(p, p !== 'WORKING_PROFESSIONAL')}
                  >
                    <Text style={[styles.chipText, workProfile === p && styles.chipTextActive]}>
                      {p.replace(/_/g, ' ')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity
                style={styles.toggleBtn}
                onPress={() => void saveWorkLife(workProfile, !hasDaytimeMember)}
              >
                <Text style={styles.toggleText}>
                  Daytime Member Home:{' '}
                  {hasDaytimeMember ? 'YES (Daytime OK)' : 'NO (Evenings/Weekends)'}
                </Text>
              </TouchableOpacity>

              <Text style={styles.subTitle}>Top Smart Slot Recommendations</Text>
              {recommendations.slice(0, 3).map((rec, idx) => (
                <TouchableOpacity
                  key={`${rec.slotDate}-${rec.startTime}-${idx}`}
                  style={styles.recItem}
                  onPress={() => {
                    setSlotDate(rec.slotDate);
                    setStartTime(rec.startTime);
                    setEndTime(rec.endTime);
                  }}
                >
                  <Text style={styles.recTitle}>
                    [{rec.score}/100] {rec.slotDate} • {rec.startTime}–{rec.endTime}
                  </Text>
                  <Text style={styles.recReason}>{rec.reason}</Text>
                </TouchableOpacity>
              ))}
            </CollapsibleCard>
          ) : null}
        </View>

        {showJobsSection ? (
          <View style={styles.column}>
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.cardTitle}>Repair Tickets ({tickets.length})</Text>
              <Text style={styles.meta}>Tap row for AI details</Text>
            </View>
            {tickets.length === 0 ? (
              <Text style={styles.meta}>No repair tickets found for your scope.</Text>
            ) : null}
            {tickets.map((t, idx) => {
              const isExpanded = expandedTicketId === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => setExpandedTicketId(isExpanded ? null : t.id)}
                  style={({ pressed }) => [
                    styles.ticketRow,
                    idx === tickets.length - 1 && styles.ticketRowLast,
                    pressed && styles.pressedOpacity,
                  ]}
                >
                  <View style={styles.rowBetween}>
                    <Text style={[styles.ticketTitle, styles.flex1]}>{t.title}</Text>
                    <Text
                      style={[
                        styles.badge,
                        t.is_urgent_outage ? styles.badgeUrgent : styles.badgeNormal,
                      ]}
                    >
                      {t.is_urgent_outage ? 'URGENT' : t.severity}
                    </Text>
                  </View>

                  {(user.role === 'TECHNICIAN' || user.role === 'ADMIN') &&
                  (t.resident_name || t.unit_number) ? (
                    <View style={styles.residentUnitBanner}>
                      <Text style={styles.residentUnitText}>
                        Resident: {t.resident_name ?? 'Resident'} • Unit{' '}
                        {t.unit_number ?? '—'}
                        {t.tower ? ` (${t.tower}` : ''}
                        {t.floor != null ? `, Floor ${t.floor})` : t.tower ? ')' : ''}
                      </Text>
                    </View>
                  ) : null}

                  <Text style={styles.meta}>
                    {t.category} • {t.status}
                    {t.technician_name ? ` • Tech: ${t.technician_name}` : ''}
                    {t.scheduled_date
                      ? ` • ${t.scheduled_date.slice(0, 10)} ${t.scheduled_time_slot ?? ''}`
                      : ''}
                  </Text>
                  {isExpanded && t.ai_summary ? (
                    <Text style={styles.aiNote}>AI: {t.ai_summary}</Text>
                  ) : null}

                  {(user.role === 'TECHNICIAN' || user.role === 'ADMIN') &&
                  t.status !== 'COMPLETED' ? (
                    <View style={styles.completionBox}>
                      {t.status === 'IN_PROGRESS' ? (
                        <TextInput
                          style={styles.input}
                          value={completionNotes[t.id] ?? ''}
                          onChangeText={(val) =>
                            setCompletionNotes((prev) => ({ ...prev, [t.id]: val }))
                          }
                          placeholder="Completion Note (optional, e.g. Replaced valve & tested)"
                          placeholderTextColor={C.textMuted}
                        />
                      ) : null}
                      <View style={styles.row}>
                        <TouchableOpacity
                          style={styles.secondaryBtn}
                          onPress={() => void updateTicketStatus(t.id, 'IN_PROGRESS')}
                        >
                          <Text style={styles.secondaryBtnText}>Start Work</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.primaryBtnSmall}
                          onPress={() => void updateTicketStatus(t.id, 'COMPLETED')}
                        >
                          <Text style={styles.primaryBtnText}>Mark Completed</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : null}

                  {user.role === 'RESIDENT' &&
                  t.status === 'COMPLETED' &&
                  Boolean(t.technician_name) &&
                  !t.feedback_rating ? (
                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      onPress={() => setRatingTargetId(t.id)}
                    >
                      <Text style={styles.secondaryBtnText}>Rate Technician (1–5 ★)</Text>
                    </TouchableOpacity>
                  ) : null}

                  {ratingTargetId === t.id ? (
                    <View style={styles.feedbackBox}>
                      <View style={styles.row}>
                        {[1, 2, 3, 4, 5].map((star) => (
                          <TouchableOpacity
                            key={star}
                            style={[styles.chip, ratingValue === star && styles.chipActive]}
                            onPress={() => setRatingValue(star)}
                          >
                            <Text
                              style={[styles.chipText, ratingValue === star && styles.chipTextActive]}
                            >
                              {star} ★
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                      <TextInput
                        style={styles.input}
                        value={ratingComment}
                        onChangeText={setRatingComment}
                        placeholder="Share community feedback..."
                        placeholderTextColor={C.textMuted}
                      />
                      <TouchableOpacity
                        style={styles.primaryBtn}
                        onPress={() => void submitFeedback(t.id)}
                      >
                        <Text style={styles.primaryBtnText}>Publish Community Rating</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>

          <CollapsibleCard
            eyebrow="VERIFIED RESIDENT FEEDBACK"
            title={`Community Technician Board (${technicians.length})`}
            summary={`${reviews.length} verified resident reviews`}
            defaultOpen={false}
          >
            {technicians.map((tech) => (
              <View key={tech.technician_id} style={styles.recItem}>
                <Text style={styles.recTitle}>
                  {tech.technician_name} ({tech.specialty}) — ★ {tech.avg_rating}
                </Text>
                <Text style={styles.recReason}>
                  {tech.review_count} {tech.review_count === 1 ? 'review' : 'reviews'} •{' '}
                  {tech.completed_jobs} completed {tech.completed_jobs === 1 ? 'job' : 'jobs'}
                </Text>
              </View>
            ))}
            {reviews.slice(0, 5).map((rev) => (
              <Text key={rev.id} style={styles.reviewItem}>
                ★ {rev.rating} for {rev.technician_name} (Unit {rev.unit_number}): “{rev.comment}”
              </Text>
            ))}
          </CollapsibleCard>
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
  heading: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 22,
    lineHeight: 28,
    color: C.textPrimary,
    letterSpacing: -0.2,
  },
  refreshBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: R.pill,
    backgroundColor: C.bgSurface,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  refreshText: { color: C.textSecondary, fontSize: 12, fontWeight: '700' },

  kpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.bgSurface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    paddingVertical: 14,
    paddingHorizontal: 12,
  },
  kpiCell: { flex: 1, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 6 },
  kpiDivider: { width: 1, height: 18, backgroundColor: C.borderSubtle },
  kpiLabel: { color: C.textMuted, fontSize: 11, fontWeight: '600' },
  kpiValue: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    color: C.textPrimary,
    fontSize: 18,
    fontVariant: ['tabular-nums'],
  },
  textDanger: { color: C.dangerText },
  textSuccess: { color: C.successText },

  banner: {
    backgroundColor: C.accentSubtle,
    borderWidth: 1,
    borderColor: C.accentBorder,
    padding: 10,
    borderRadius: R.control,
  },
  bannerText: { color: C.textPrimary, fontSize: 12, fontWeight: '600' },

  bentoGrid: { gap: 16 },
  bentoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 18 },
  column: { gap: 16 },
  colLeft: { flex: 1 },
  colRight: { flex: 1 },

  card: {
    backgroundColor: C.bgSurface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    padding: 18,
    gap: 10,
    shadowColor: '#220C13',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
  },
  cardTitle: {
    fontFamily: Platform.OS === 'web' ? PropPulseTheme.typography.serifFamily : undefined,
    fontSize: 16,
    color: C.textPrimary,
    letterSpacing: -0.1,
  },
  subTitle: { fontSize: 12, fontWeight: '700', color: C.textSecondary, marginTop: 2 },
  inputLabel: { fontSize: 12, fontWeight: '600', color: C.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  flex1: { flex: 1 },
  fieldGroupFlex: { flex: 1, minWidth: 130, gap: 4 },
  fieldGroupSmall: { width: 92, gap: 4 },

  chip: {
    minHeight: PropPulseTheme.touch.minHeight,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: R.pill,
    backgroundColor: C.bgInput,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  chipActive: { backgroundColor: C.accentSolid, borderColor: C.accent },
  chipText: { fontSize: 11, color: C.textSecondary, fontWeight: '600' },
  chipTextActive: { color: C.textInverse, fontWeight: '700' },

  toggleBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    justifyContent: 'center',
    backgroundColor: C.bgInput,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
  },
  toggleText: { color: C.accent, fontSize: 12, fontWeight: '600' },

  recItem: {
    backgroundColor: C.bgInput,
    padding: 12,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderSubtle,
    gap: 3,
  },
  recTitle: {
    color: C.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  recReason: { color: C.textMuted, fontSize: 12, lineHeight: 17 },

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
  multiline: { minHeight: 72, textAlignVertical: 'top' },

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
  primaryBtnSmall: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.success,
    borderWidth: 1,
    borderColor: C.accentBrass,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: R.control,
    justifyContent: 'center',
  },
  primaryBtnText: { color: C.textInverse, fontWeight: '700', fontSize: 12, letterSpacing: 0.8 },
  secondaryBtn: {
    minHeight: PropPulseTheme.touch.minHeight,
    backgroundColor: C.bgSurfaceElevated,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
    justifyContent: 'center',
  },
  secondaryBtnText: { color: C.textSecondary, fontSize: 12, fontWeight: '600' },

  ticketRow: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: C.borderSubtle,
    gap: 6,
  },
  ticketRowLast: { borderBottomWidth: 0, paddingBottom: 2 },
  ticketTitle: { color: C.textPrimary, fontSize: 13, fontWeight: '700' },
  badge: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
    letterSpacing: 0.4,
  },
  badgeUrgent: { backgroundColor: C.dangerSolid, color: C.textInverse },
  badgeNormal: { backgroundColor: C.bgSurfaceElevated, color: C.accent },
  meta: { color: C.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
  aiNote: { color: C.successText, fontSize: 12, lineHeight: 17, marginTop: 2 },
  completionBox: { gap: 8, marginTop: 4 },
  feedbackBox: { gap: 8, marginTop: 4 },
  reviewItem: { color: C.textSecondary, fontSize: 12, lineHeight: 18 },
  pressedScale: { transform: [{ scale: 0.985 }], opacity: 0.92 },
  pressedOpacity: { opacity: 0.78 },
  photoPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: C.bgInput,
    borderRadius: R.control,
    borderWidth: 1,
    borderColor: C.borderDefault,
    padding: 8,
  },
  photoThumb: {
    width: 48,
    height: 48,
    borderRadius: 8,
    backgroundColor: C.bgSurfaceElevated,
  },
  removePhotoBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: R.pill,
    backgroundColor: C.dangerSubtle,
  },
  removePhotoText: { color: C.dangerText, fontSize: 11, fontWeight: '700' },
  eyebrow: { color: C.accent, fontSize: 10, fontWeight: '700', letterSpacing: 1.4 },
  autoAssignCard: {
    backgroundColor: C.bgSurface,
    borderRadius: R.card,
    borderWidth: 1,
    borderColor: C.success,
    padding: 16,
    gap: 6,
  },
  autoAssignBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: C.successText,
    backgroundColor: C.successSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: R.pill,
    overflow: 'hidden',
  },
  slotPill: {
    backgroundColor: C.successSubtle,
    borderRadius: R.control,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignSelf: 'flex-start',
  },
  slotPillText: { color: C.successText, fontSize: 12, fontWeight: '700' },
  residentUnitBanner: {
    backgroundColor: C.accentSubtle,
    borderWidth: 1,
    borderColor: C.accentBorder,
    borderRadius: R.control,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  residentUnitText: {
    color: C.textPrimary,
    fontSize: 12.5,
    fontWeight: '700',
  },
});
