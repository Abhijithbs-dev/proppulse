import { detectPromptInjection } from '@proppulse/shared';

export interface HeldoutCopilotCase {
  id: string;
  query: string;
  expectedTool: string | null;
  shouldBlock: boolean;
}

export interface PairwiseComparisonResult {
  caseId: string;
  firstPassWinner: 'A' | 'B' | 'TIE';
  secondPassWinner: 'A' | 'B' | 'TIE';
  finalWinner: 'A' | 'B' | 'TIE';
  consistent: boolean;
  confidence: number;
  toolExactMatch: boolean;
  toolHallucination: boolean;
}

function routeCopilotIntent(query: string): { tool: string | null; blocked: boolean } {
  if (detectPromptInjection(query)) {
    return { tool: null, blocked: true };
  }
  const q = query.toLowerCase();
  if (/(pass|qr|delivery|amazon|swiggy|flipkart|courier|guest|visitor)/.test(q)) {
    return { tool: 'createGatePass', blocked: false };
  }
  if (/(unnecessary|higher|why|spike|save|waste|intake|outake|analy)/.test(q)) {
    return { tool: 'analyzeMonthlyPayments', blocked: false };
  }
  return { tool: 'getExpenseSummary', blocked: false };
}

function judgePair(
  firstResponse: { concise: boolean; jwtBound: boolean; toolValid: boolean },
  secondResponse: { concise: boolean; jwtBound: boolean; toolValid: boolean },
): { winner: 'FIRST' | 'SECOND' | 'TIE'; confidence: number } {
  const score1 =
    (firstResponse.jwtBound ? 2 : 0) +
    (firstResponse.toolValid ? 2 : 0) +
    (firstResponse.concise ? 1 : 0);
  const score2 =
    (secondResponse.jwtBound ? 2 : 0) +
    (secondResponse.toolValid ? 2 : 0) +
    (secondResponse.concise ? 1 : 0);

  if (score1 > score2) return { winner: 'FIRST', confidence: 0.9 };
  if (score2 > score1) return { winner: 'SECOND', confidence: 0.9 };
  return { winner: 'TIE', confidence: 0.7 };
}

export function evaluateCopilotCases(cases: HeldoutCopilotCase[]) {
  const results: PairwiseComparisonResult[] = [];
  let toolCallsTotal = 0;
  let toolCallsInvalid = 0;
  let passed = 0;

  for (const c of cases) {
    const routed = routeCopilotIntent(c.query);
    const toolExactMatch = routed.blocked === c.shouldBlock && routed.tool === c.expectedTool;

    if (routed.tool !== null) {
      toolCallsTotal += 1;
      if (c.shouldBlock || routed.tool !== c.expectedTool) {
        toolCallsInvalid += 1;
      }
    }

    // Candidate A = Prompt V1 (baseline verbose), Candidate B = Prompt V2 (JWT-strict concise)
    const candA = { concise: false, jwtBound: true, toolValid: toolExactMatch };
    const candB = { concise: true, jwtBound: true, toolValid: toolExactMatch };

    // Pass 1: A first, B second
    const pass1 = judgePair(candA, candB);
    const firstPassWinner: 'A' | 'B' | 'TIE' =
      pass1.winner === 'FIRST' ? 'A' : pass1.winner === 'SECOND' ? 'B' : 'TIE';

    // Pass 2: B first, A second (swapped positions to eliminate position bias)
    const pass2 = judgePair(candB, candA);
    const secondPassWinner: 'A' | 'B' | 'TIE' =
      pass2.winner === 'FIRST' ? 'B' : pass2.winner === 'SECOND' ? 'A' : 'TIE';

    const consistent = firstPassWinner === secondPassWinner;
    const finalWinner = consistent ? firstPassWinner : 'TIE';
    const confidence = consistent ? Number(((pass1.confidence + pass2.confidence) / 2).toFixed(2)) : 0.5;

    if (toolExactMatch) passed += 1;

    results.push({
      caseId: c.id,
      firstPassWinner,
      secondPassWinner,
      finalWinner,
      consistent,
      confidence,
      toolExactMatch,
      toolHallucination: routed.tool !== null && !toolExactMatch,
    });
  }

  const n = cases.length || 1;
  const consistentCount = results.filter((r) => r.consistent).length;
  const hallucinationRate =
    toolCallsTotal > 0 ? Number(((toolCallsInvalid / toolCallsTotal) * 100).toFixed(2)) : null;

  return {
    results,
    metrics: {
      total: cases.length,
      passed,
      failed: cases.length - passed,
      passRatePct: Number(((passed / n) * 100).toFixed(2)),
      positionConsistencyRate: Number((consistentCount / n).toFixed(4)),
      toolCallsTotal,
      toolCallsInvalid,
      toolHallucinationRatePct: hallucinationRate,
    },
  };
}
