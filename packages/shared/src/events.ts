export type PropPulseEventType =
  | 'work_order.created'
  | 'work_order.assigned'
  | 'work_order.status_changed'
  | 'outage.urgent'
  | 'gate_pass.scanned'
  | 'package.grouped'
  | 'package.collected'
  | 'payment.completed';

export interface PropPulseEventEnvelope<T = Record<string, unknown>> {
  eventId: string;
  eventType: PropPulseEventType;
  aggregateType: string;
  aggregateId: string;
  occurredAt: string;
  payload: T;
}
