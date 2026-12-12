export type UserRole = 'RESIDENT' | 'GUARD' | 'TECHNICIAN' | 'ADMIN';
export type Specialty = 'PLUMBING' | 'ELECTRICAL' | 'GENERAL';
export type WorkLifeProfile = 'WORKING_PROFESSIONAL' | 'NON_WORKING_DAYTIME' | 'HYBRID_WFH';
export type TicketCategory = 'PLUMBING' | 'ELECTRICAL' | 'GENERAL';
export type TicketSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT_OUTAGE';
export type TicketStatus = 'OPEN' | 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED';
export type PackageGroupStatus = 'OPEN_COLLECTION' | 'COLLECTED';
export type ExpenseEntryType = 'INTAKE' | 'OUTAKE';
export type ExpenseCategory = 'RENT' | 'MAINTENANCE' | 'UTILITY' | 'REPAIR' | 'REFUND' | 'DEPOSIT' | 'OTHER';

export interface JwtUserContext {
  sub: string;
  name: string;
  role: UserRole;
  unitId: string | null;
  specialty: Specialty | null;
}

export interface AiTriageResult {
  category: TicketCategory;
  severity: TicketSeverity;
  isUrgentOutage: boolean;
  summary: string;
  recommendedAction: string;
  fallbackUsed: boolean;
}

export interface UnnecessaryPaymentFlag {
  entryId: string;
  category: ExpenseCategory;
  amount: number;
  expenseDate: string;
  reason: string;
  potentialMonthlySavings: number;
  confidence: 'HIGH' | 'MEDIUM';
}

export interface MonthlyPaymentAnalysis {
  year: number;
  month: number;
  intakeTotal: number;
  outakeTotal: number;
  netCashflow: number;
  unnecessaryPayments: UnnecessaryPaymentFlag[];
  totalPotentialSavings: number;
  summary: string;
  recommendations: string[];
  fallbackUsed: boolean;
}

export interface SlotRecommendation {
  slotDate: string;
  startTime: string;
  endTime: string;
  score: number;
  reason: string;
}

export interface QrTokenPayload {
  jti: string;
  passType: 'GUEST' | 'COURIER' | 'PACKAGE_PICKUP';
  unitId: string;
  residentId: string;
  subjectName: string;
  exp: number;
}
