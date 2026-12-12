import { z } from 'zod';

export const UserRoleSchema = z.enum(['RESIDENT', 'GUARD', 'TECHNICIAN', 'ADMIN']);
export const SpecialtySchema = z.enum(['PLUMBING', 'ELECTRICAL', 'GENERAL']);
export const WorkLifeProfileSchema = z.enum([
  'WORKING_PROFESSIONAL',
  'NON_WORKING_DAYTIME',
  'HYBRID_WFH',
]);

export const DemoSwitchSchema = z.object({
  role: UserRoleSchema,
  userId: z.string().uuid().optional(),
});

export const WorkLifeUpdateSchema = z.object({
  householdWorkProfile: WorkLifeProfileSchema,
  hasDaytimeHouseholdMember: z.boolean(),
  workHoursStart: z.string().regex(/^\d{2}:\d{2}$/).default('09:00'),
  workHoursEnd: z.string().regex(/^\d{2}:\d{2}$/).default('18:00'),
});

export const AvailabilitySlotInputSchema = z.object({
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
});

export const UpdateMySlotsSchema = z.object({
  slots: z.array(AvailabilitySlotInputSchema).min(1).max(20),
});

export const CreateTicketSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().min(5).max(2000),
  preferredTechnicianId: z.string().uuid().nullable().optional(),
  photoBase64: z.string().max(7_000_000).optional(),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
});

export const UpdateTicketStatusSchema = z.object({
  status: z.enum(['IN_PROGRESS', 'COMPLETED']),
  completionNote: z.string().max(500).optional(),
});

export const CreateTicketFeedbackSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
  isCommunityVisible: z.boolean().default(true),
});

export const CreateGatePassSchema = z.object({
  visitorName: z.string().min(2).max(100),
  visitorType: z.enum(['GUEST', 'COURIER']),
  ttlMinutes: z.number().int().min(10).max(1440).default(120),
});

export const VerifyQrTokenSchema = z.object({
  token: z.string().min(20).max(4096),
});

export const PackageIntakeSchema = z.object({
  unitNumber: z.string().min(2).max(20),
  carrier: z.string().min(2).max(60),
  trackingCode: z.string().min(3).max(80),
  notes: z.string().max(300).optional(),
});

export const PayInvoiceSchema = z.object({
  paymentMethod: z.enum(['UPI_SIMULATED', 'CARD_SIMULATED', 'NETBANKING_SIMULATED']).default('UPI_SIMULATED'),
});

export const CopilotQuerySchema = z.object({
  query: z.string().min(2).max(500),
});

export const AiTriageOutputSchema = z.object({
  category: z.enum(['PLUMBING', 'ELECTRICAL', 'GENERAL']),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT_OUTAGE']),
  isUrgentOutage: z.boolean(),
  summary: z.string().min(3).max(400),
  recommendedAction: z.string().min(3).max(400),
});

export const LoginSchema = z.object({
  username: z.string().trim().min(2).max(60),
  password: z.string().min(4).max(128),
});

export const CreateUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(60)
    .regex(/^[a-z0-9._-]+$/, 'Username may contain only lowercase letters, numbers, ., _, -'),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().min(6).max(30),
  password: z.string().min(4).max(128),
  role: z.enum(['RESIDENT', 'GUARD', 'TECHNICIAN', 'ADMIN']),
  specialty: z.enum(['PLUMBING', 'ELECTRICAL', 'GENERAL']).nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  householdWorkProfile: z
    .enum(['WORKING_PROFESSIONAL', 'NON_WORKING_DAYTIME', 'HYBRID_WFH'])
    .default('WORKING_PROFESSIONAL'),
  hasDaytimeHouseholdMember: z.boolean().default(false),
});
