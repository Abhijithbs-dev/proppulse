export interface MfeProps {
  bffBaseUrl: string;
  token: string;
  user: {
    sub: string;
    name: string;
    role: 'RESIDENT' | 'GUARD' | 'TECHNICIAN' | 'ADMIN';
    unitId: string | null;
    specialty: string | null;
  };
  onNotify?: (msg: string) => void;
}

export interface WorkOrderDto {
  id: string;
  title: string;
  description: string;
  category: string;
  severity: string;
  is_urgent_outage: boolean;
  status: string;
  ai_summary: string | null;
  scheduled_date: string | null;
  scheduled_time_slot: string | null;
  technician_name?: string | null;
  resident_name?: string | null;
  feedback_rating?: number | null;
}

export interface TechnicianRatingDto {
  technician_id: string;
  technician_name: string;
  specialty: string;
  completed_jobs: number;
  avg_rating: number;
  review_count: number;
}

export interface CommunityReviewDto {
  id: string;
  technician_name: string;
  rating: number;
  comment: string | null;
  unit_number: string;
}

export interface SlotRecommendationDto {
  slotDate: string;
  startTime: string;
  endTime: string;
  score: number;
  reason: string;
}

export async function bffFetch<T>(
  bffBaseUrl: string,
  token: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${bffBaseUrl}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data;
}
