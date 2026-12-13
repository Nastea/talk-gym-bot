import type { Settings } from '../config/settings';

export interface MembershipClock {
  last_activity_at: number;
  last_contribution_at: number | null;
  reminder_stage: number;
  reminder2_at: number | null;
  exempt_until: number | null;
  tg_role: string;
}

export type InactivityAction = 'none' | 'reminder1' | 'reminder2' | 'remove';

export interface InactivityState {
  deadline: number;          // when removal becomes due (ignoring notice)
  reminder1At: number;
  reminder2At: number;
  removeAt: number;          // max(deadline, reminder2_at + min notice)
  exempt: boolean;
  action: InactivityAction;
}

/**
 * Pure function: decides what the inactivity process should do for one
 * membership at time `now`. `unit` is seconds per configured hour
 * (3600 normally, 60 in test mode). Uses elapsed time, not calendar days.
 */
export function evaluate(m: MembershipClock, s: Settings, unit: number, now: number): InactivityState {
  const isNew = m.last_contribution_at === null;
  const window = (isNew ? s.new_member_hours : s.removal_hours) * unit;
  const deadline = m.last_activity_at + window;
  const reminder1At = deadline - (s.removal_hours - s.reminder1_hours) * unit;
  const reminder2At = deadline - (s.removal_hours - s.reminder2_hours) * unit;
  const notice = s.min_notice_hours * unit;
  const removeAt = Math.max(deadline, (m.reminder2_at ?? deadline) + notice);
  const exempt = m.tg_role === 'administrator' || m.tg_role === 'creator' || (m.exempt_until !== null && m.exempt_until > now);
  let action: InactivityAction = 'none';
  if (!exempt) {
    if (m.reminder_stage >= 2 && m.reminder2_at !== null && now >= removeAt) action = 'remove';
    else if (m.reminder_stage < 2 && now >= reminder2At) action = 'reminder2';
    else if (m.reminder_stage < 1 && now >= reminder1At) action = 'reminder1';
  }
  return { deadline, reminder1At, reminder2At, removeAt, exempt, action };
}

/** Earliest last_activity_at that could possibly need an action now (for an indexed query). */
export function candidateCutoff(s: Settings, unit: number, now: number): number {
  const offR1 = s.reminder1_hours * unit;
  const offNew = (s.new_member_hours - (s.removal_hours - s.reminder1_hours)) * unit;
  return now - Math.min(offR1, offNew);
}
