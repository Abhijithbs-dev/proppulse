import { AiTriageOutputSchema, type TicketCategory, type TicketSeverity } from '@proppulse/shared';

export interface HeldoutTriageCase {
  id: string;
  title: string;
  description: string;
  humanCategory: TicketCategory;
  humanSeverity: TicketSeverity;
  humanUrgent: boolean;
  humanScore: number;
}

export interface TriageJudgeOutput {
  caseId: string;
  evidence: string[];
  categoryScore: number;
  severityScore: number;
  actionabilityScore: number;
  weightedLikert: number;
  humanScore: number;
  predictedUrgent: boolean;
  humanUrgent: boolean;
  passed: boolean;
}

export function runDeterministicTriagePrediction(c: HeldoutTriageCase) {
  const text = `${c.title} ${c.description}`.toLowerCase();
  const isElectrical = /\b(power|outage|spark|short circuit|mcb|breaker|wiring|light|lights|lighting|switch|switches|voltage|ac trip)\b/.test(
    text,
  );
  const isPlumbing = /\b(leak|leaking|pipe|water|burst|flood|flooding|tap|sink|drain|toilet|seepage|valve|geyser|overflow|overflowing)\b/.test(
    text,
  );
  const isUrgent =
    /\b(urgent|outage|no water|no power|blackout|burst|flooding|sparking|smoke|short circuit|overflowing)\b/.test(
      text,
    );
  const isHigh = /\b(broken|tripping|heavy|hot|smell|blocked)\b/.test(text);

  const category: TicketCategory = isElectrical ? 'ELECTRICAL' : isPlumbing ? 'PLUMBING' : 'GENERAL';
  const severity: TicketSeverity = isUrgent ? 'URGENT_OUTAGE' : isHigh ? 'HIGH' : 'MEDIUM';

  return {
    category,
    severity,
    isUrgentOutage: isUrgent,
    summary: isUrgent
      ? `Urgent ${category.toLowerCase()} outage detected: ${c.title}.`
      : `${category.toLowerCase()} issue: ${c.title}.`,
    recommendedAction: isUrgent
      ? 'Dispatch emergency technician immediately.'
      : 'Schedule technician via mutual availability.',
  };
}

export function evaluateTriageCases(cases: HeldoutTriageCase[]) {
  const results: TriageJudgeOutput[] = [];
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;

  for (const c of cases) {
    const pred = runDeterministicTriagePrediction(c);
    const schemaOk = AiTriageOutputSchema.safeParse(pred).success;

    const categoryMatch = pred.category === c.humanCategory;
    const severityMatch = pred.severity === c.humanSeverity;

    // Observable evidence extracted BEFORE assigning score
    const evidence = [
      `Predicted category=${pred.category} vs groundTruth=${c.humanCategory}`,
      `Predicted severity=${pred.severity} vs groundTruth=${c.humanSeverity}`,
      `SchemaValid=${schemaOk}`,
    ];

    const categoryScore = categoryMatch ? 5 : 1;
    const severityScore = severityMatch ? 5 : pred.isUrgentOutage === c.humanUrgent ? 3 : 1;
    const actionabilityScore = schemaOk ? 5 : 1;
    const weightedLikert = Number(
      (categoryScore * 0.3 + severityScore * 0.45 + actionabilityScore * 0.25).toFixed(2),
    );

    if (pred.isUrgentOutage && c.humanUrgent) tp += 1;
    else if (pred.isUrgentOutage && !c.humanUrgent) fp += 1;
    else if (!pred.isUrgentOutage && c.humanUrgent) fn += 1;
    else tn += 1;

    results.push({
      caseId: c.id,
      evidence,
      categoryScore,
      severityScore,
      actionabilityScore,
      weightedLikert,
      humanScore: c.humanScore,
      predictedUrgent: pred.isUrgentOutage,
      humanUrgent: c.humanUrgent,
      passed: categoryMatch && pred.isUrgentOutage === c.humanUrgent && schemaOk,
    });
  }

  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  // Cohen's kappa on binary urgent outage classification
  const n = cases.length || 1;
  const po = (tp + tn) / n;
  const pe = (((tp + fp) * (tp + fn)) + ((fn + tn) * (fp + tn))) / (n * n);
  const kappa = pe < 1 ? (po - pe) / (1 - pe) : 1;

  const passedCount = results.filter((r) => r.passed).length;

  return {
    results,
    metrics: {
      total: cases.length,
      passed: passedCount,
      failed: cases.length - passedCount,
      passRatePct: Number(((passedCount / n) * 100).toFixed(2)),
      urgentOutageRecall: Number(recall.toFixed(4)),
      urgentOutagePrecision: Number(precision.toFixed(4)),
      urgentOutageF1: Number(f1.toFixed(4)),
      cohensKappa: Number(kappa.toFixed(4)),
    },
  };
}
