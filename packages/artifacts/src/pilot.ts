/**
 * Pilot scoring: turns pilot observation sheets into the go / no-go decision defined in
 * docs/implementation-plan.md §10 and docs/pilot/pilot-script.md.
 */

export type MismatchCause = 'tolerance' | 'calibration' | 'design_error' | 'assembly_error';

export interface PilotTeamResult {
  team: string;
  project: string;
  completed: boolean;
  timeMinutes?: number;
  mentorInterventions: number;
  /** Number of learning-check questions answered correctly (0–5). */
  rulesExplained: number;
  aiProposed?: boolean;
  aiAccepted?: boolean;
  simRealMismatches?: Array<{
    kit: string;
    behavior: string;
    sim: string;
    real: string;
    cause: MismatchCause;
    resolved: boolean;
  }>;
  safetyIncidents: number;
}

export interface PilotResults {
  pilot: 'pilot1' | 'pilot2';
  date: string;
  teams: PilotTeamResult[];
  notes?: string;
}

export interface PilotCriterion {
  id: string;
  label: string;
  target: string;
  actual: string;
  pass: boolean;
}

export interface PilotScorecard {
  pilot: 'pilot1' | 'pilot2';
  date: string;
  teams: number;
  completionRate: number;
  medianTimeMin: number | null;
  avgMentorInterventions: number;
  rulesExplainedRate: number;
  aiAcceptanceRate: number | null;
  mismatchesTotal: number;
  unexplainedMismatches: number;
  safetyIncidents: number;
  criteria: PilotCriterion[];
  verdict: 'go' | 'no-go';
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function scorePilot(results: PilotResults): PilotScorecard {
  const teams = results.teams;
  const n = teams.length;
  const completed = teams.filter((t) => t.completed).length;
  const completionRate = n ? completed / n : 0;
  const times = teams.map((t) => t.timeMinutes).filter((v): v is number => typeof v === 'number');
  const medianTimeMin = median(times);
  const avgMentor = n ? teams.reduce((a, t) => a + (t.mentorInterventions ?? 0), 0) / n : 0;
  const rulesOk = teams.filter((t) => (t.rulesExplained ?? 0) >= 2).length;
  const rulesExplainedRate = n ? rulesOk / n : 0;
  const aiProposed = teams.filter((t) => t.aiProposed);
  const aiAcceptanceRate = aiProposed.length ? aiProposed.filter((t) => t.aiAccepted).length / aiProposed.length : null;
  const mismatches = teams.flatMap((t) => t.simRealMismatches ?? []);
  const unexplainedMismatches = mismatches.filter((m) => !m.resolved && (m.cause === 'design_error' || m.cause === 'assembly_error')).length;
  const safetyIncidents = teams.reduce((a, t) => a + (t.safetyIncidents ?? 0), 0);

  const criteria: PilotCriterion[] = [];
  const add = (id: string, label: string, target: string, actual: string, pass: boolean) =>
    criteria.push({ id, label, target, actual, pass });

  if (results.pilot === 'pilot1') {
    add('completion', 'Completion rate', '>= 80%', `${(completionRate * 100).toFixed(0)}%`, completionRate >= 0.8);
    add('time', 'Median time to passing checks', '<= 30 min', medianTimeMin === null ? 'n/a' : `${medianTimeMin} min`, medianTimeMin !== null && medianTimeMin <= 30);
    add('learning', 'Students explaining >= 2 rules', '>= 70%', `${(rulesExplainedRate * 100).toFixed(0)}%`, rulesExplainedRate >= 0.7);
  } else {
    add('completion', 'Teams completing a working kit', '>= 70%', `${(completionRate * 100).toFixed(0)}%`, completionRate >= 0.7);
    add('mentor', 'Average mentor interventions per team', '<= 1', avgMentor.toFixed(2), avgMentor <= 1);
    add('mismatch', 'Unexplained design/assembly sim-vs-real mismatches', '0', String(unexplainedMismatches), unexplainedMismatches === 0);
    add('learning', 'Students explaining >= 2 rules', '>= 70%', `${(rulesExplainedRate * 100).toFixed(0)}%`, rulesExplainedRate >= 0.7);
  }
  add('safety', 'Safety incidents', '0', String(safetyIncidents), safetyIncidents === 0);

  return {
    pilot: results.pilot,
    date: results.date,
    teams: n,
    completionRate,
    medianTimeMin,
    avgMentorInterventions: avgMentor,
    rulesExplainedRate,
    aiAcceptanceRate,
    mismatchesTotal: mismatches.length,
    unexplainedMismatches,
    safetyIncidents,
    criteria,
    verdict: criteria.every((c) => c.pass) ? 'go' : 'no-go',
  };
}

export function formatScorecard(card: PilotScorecard): string {
  const lines: string[] = [];
  lines.push(`Breadbox pilot scorecard — ${card.pilot} (${card.date})`);
  lines.push(`Teams: ${card.teams} | completion ${(card.completionRate * 100).toFixed(0)}% | median time ${card.medianTimeMin ?? 'n/a'} min | mentor interventions avg ${card.avgMentorInterventions.toFixed(2)}`);
  lines.push(`Rules explained >= 2: ${(card.rulesExplainedRate * 100).toFixed(0)}% | AI acceptance ${card.aiAcceptanceRate === null ? 'n/a' : (card.aiAcceptanceRate * 100).toFixed(0) + '%'} | sim-vs-real mismatches ${card.mismatchesTotal} (unexplained design/assembly: ${card.unexplainedMismatches}) | safety incidents ${card.safetyIncidents}`);
  lines.push('');
  for (const c of card.criteria) {
    lines.push(`  [${c.pass ? 'PASS' : 'FAIL'}] ${c.label}: ${c.actual} (target ${c.target})`);
  }
  lines.push('');
  lines.push(`VERDICT: ${card.verdict.toUpperCase()}`);
  return lines.join('\n');
}
