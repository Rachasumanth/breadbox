import { describe, expect, it } from 'vitest';
import { formatScorecard, scorePilot } from './pilot.js';

describe('pilot scoring (go / no-go)', () => {
  it('pilot1: passes when completion/time/learning/safety thresholds are met', () => {
    const card = scorePilot({
      pilot: 'pilot1',
      date: '2027-01-10',
      teams: [
        { team: 'A', project: 'line-follower', completed: true, timeMinutes: 22, mentorInterventions: 0, rulesExplained: 4, safetyIncidents: 0 },
        { team: 'B', project: 'weather-station', completed: true, timeMinutes: 28, mentorInterventions: 1, rulesExplained: 3, safetyIncidents: 0 },
        { team: 'C', project: 'line-follower', completed: true, timeMinutes: 26, mentorInterventions: 1, rulesExplained: 2, safetyIncidents: 0 },
        { team: 'D', project: 'weather-station', completed: true, timeMinutes: 24, mentorInterventions: 0, rulesExplained: 3, safetyIncidents: 0 },
        { team: 'E', project: 'line-follower', completed: false, timeMinutes: 40, mentorInterventions: 2, rulesExplained: 1, safetyIncidents: 0 },
      ],
    });
    expect(card.verdict).toBe('go');
    expect(card.medianTimeMin).toBe(26);
    expect(card.criteria.every((c) => c.pass)).toBe(true);
  });

  it('pilot1: no-go when median time is too long or learning is low', () => {
    const card = scorePilot({
      pilot: 'pilot1',
      date: '2027-01-10',
      teams: [
        { team: 'A', project: 'line-follower', completed: true, timeMinutes: 45, mentorInterventions: 1, rulesExplained: 1, safetyIncidents: 0 },
        { team: 'B', project: 'line-follower', completed: false, timeMinutes: 50, mentorInterventions: 2, rulesExplained: 1, safetyIncidents: 0 },
      ],
    });
    expect(card.verdict).toBe('no-go');
    expect(card.criteria.find((c) => c.id === 'time')!.pass).toBe(false);
    expect(card.criteria.find((c) => c.id === 'learning')!.pass).toBe(false);
  });

  it('pilot2: passes with <=1 mentor intervention, explained mismatches and zero safety incidents', () => {
    const card = scorePilot({
      pilot: 'pilot2',
      date: '2027-02-01',
      teams: [
        {
          team: 'A',
          project: 'line-follower',
          completed: true,
          timeMinutes: 55,
          mentorInterventions: 1,
          rulesExplained: 4,
          aiProposed: true,
          aiAccepted: true,
          simRealMismatches: [{ kit: 'line-follower', behavior: 'Turn left', sim: 'L=0.24 R=0.71', real: 'L=0.2 R=0.68', cause: 'tolerance', resolved: true }],
          safetyIncidents: 0,
        },
        {
          team: 'B',
          project: 'weather-station',
          completed: true,
          timeMinutes: 48,
          mentorInterventions: 0,
          rulesExplained: 3,
          aiProposed: true,
          aiAccepted: false,
          safetyIncidents: 0,
        },
      ],
    });
    expect(card.verdict).toBe('go');
    expect(card.mismatchesTotal).toBe(1);
    expect(card.unexplainedMismatches).toBe(0);
  });

  it('pilot2: no-go on safety incident, unresolved design mismatch or too many interventions', () => {
    const card = scorePilot({
      pilot: 'pilot2',
      date: '2027-02-01',
      teams: [
        {
          team: 'A',
          project: 'line-follower',
          completed: true,
          mentorInterventions: 3,
          rulesExplained: 1,
          simRealMismatches: [{ kit: 'line-follower', behavior: 'Pump on', sim: 'off', real: 'on', cause: 'design_error', resolved: false }],
          safetyIncidents: 1,
        },
        { team: 'B', project: 'weather-station', completed: false, mentorInterventions: 2, rulesExplained: 1, safetyIncidents: 0 },
      ],
    });
    expect(card.verdict).toBe('no-go');
    expect(card.criteria.find((c) => c.id === 'mentor')!.pass).toBe(false);
    expect(card.criteria.find((c) => c.id === 'mismatch')!.pass).toBe(false);
    expect(card.criteria.find((c) => c.id === 'safety')!.pass).toBe(false);
  });
});

describe('scorecard formatter', () => {
  it('formats a human-readable scorecard', () => {
    const text = formatScorecard(scorePilot({ pilot: 'pilot1', date: 'x', teams: [] }));
    expect(text).toContain('VERDICT: NO-GO');
    expect(text).toContain('Completion rate');
  });
});
