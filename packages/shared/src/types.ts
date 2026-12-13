export type UserRole = 'RESIDENT' | 'GUARD' | 'TECHNICIAN' | 'ADMIN';
export type Specialty = 'PLUMBING' | 'ELECTRICAL' | 'GENERAL';
export type WorkLifeProfile = 'WORKING_PROFESSIONAL' | 'NON_WORKING_DAYTIME' | 'HYBRID_WFH';
export type TicketCategory = 'PLUMBING' | 'ELECTRICAL' | 'GENERAL';
export type TicketSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT_OUTAGE';
export type TicketStatus = 'OPEN' | 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED';
export type PackageGroupStatus = 'OPEN_COLLECTION' | 'COLLECTED';
export type ExpenseEntryType = 'INTAKE' | 'OUTAKE';
export type ExpenseCategory = 'RENT' | 'MAINTENANCE' | 'UTILITY' | 'REPAIR' | 'REFUND' | 'DEPOSIT' | 'OTHER';
export type VisitorType = 'GUEST' | 'COURIER';
export type GuestVisitStatus = 'INSIDE' | 'EXITED';
export type NoticeCategory = 'GENERAL' | 'MAINTENANCE' | 'SECURITY' | 'URGENT';
export type NotificationChannel = 'EMAIL' | 'SMS';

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

export interface GuestVisit {
  id: string;
  jti: string | null;
  unitId: string;
  residentId: string;
  guardId: string | null;
  visitorName: string;
  visitorType: VisitorType;
  phone: string | null;
  vehicleDetails: string | null;
  entryTime: string;
  exitTime: string | null;
  expiresAt: string | null;
  status: GuestVisitStatus;
  createdAt: string;
}

export interface CommunityNotice {
  id: string;
  authorId: string;
  title: string;
  body: string;
  category: NoticeCategory;
  isPinned: boolean;
  createdAt: string;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  channel: NotificationChannel;
  recipient: string;
  subject: string;
  message: string;
  eventType: string;
  status: string;
  createdAt: string;
}

export interface VacationStatus {
  onVacation: boolean;
  vacationNote: string | null;
}

export interface RentInvoice {
  id: string;
  unitId: string;
  residentId: string;
  billingMonth: string;
  rentAmount: number;
  maintenanceAmount: number;
  utilityAmount: number;
  waterAmount: number;
  electricityAmount: number;
  repairAmount: number;
  taxAmount: number;
  totalAmount: number;
  isVacationAdjusted: boolean;
  adminAdjustmentNote: string | null;
  status: 'UNPAID' | 'PAID';
  dueDate: string;
  createdAt: string;
}
