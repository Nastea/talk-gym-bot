import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, validateThresholds } from '../src/config/settings';
import { evaluate } from '../src/domain/inactivity';
import { streakStats } from '../src/domain/streaks';
import { formatMinDuration, formatThreshold, plural } from '../src/i18n/format';
import { csv, median } from '../src/services/analytics';
import { classify, judge } from '../src/services/submissions';
import { addDays, localDay, localHour } from '../src/time';
import type { Message } from '@grammyjs/types';

const H = 3600;

describe('time zone (Europe/Chisinau)', () => {
  it('uses the local calendar day, not UTC', () => {
    // 2026-12-12 23:30 UTC = 2026-12-13 01:30 in Chisinau (UTC+2 in winter)
    expect(localDay(Date.UTC(2026, 11, 12, 23, 30) / 1000)).toBe('2026-12-13');
    expect(localDay(Date.UTC(2026, 11, 12, 21, 59) / 1000)).toBe('2026-12-12');
  });
  it('handles summer time (UTC+3)', () => {
    expect(localDay(Date.UTC(2026, 6, 1, 21, 30) / 1000)).toBe('2026-07-02');
    expect(localHour(Date.UTC(2026, 6, 1, 9, 0) / 1000)).toBe(12);
  });
  it('adds days across month boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });
});

describe('streaks', () => {
  it('counts current and longest streaks', () => {
    const s = streakStats(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-10', '2026-12-11'], '2026-12-12');
    expect(s.practicedDays).toBe(5);
    expect(s.longestStreak).toBe(3);
    expect(s.currentStreak).toBe(2); // alive: last practice was yesterday
    expect(s.last7).toBe(2);
    expect(s.last30).toBe(5);
  });
  it('breaks the current streak after a missed day', () => {
    expect(streakStats(['2026-12-09', '2026-12-10'], '2026-12-12').currentStreak).toBe(0);
  });
  it('multiple recordings on one day count as one practiced day', () => {
    const s = streakStats(['2026-12-12', '2026-12-12', '2026-12-12'], '2026-12-12');
    expect(s.practicedDays).toBe(1);
    expect(s.currentStreak).toBe(1);
  });
  it('empty history', () => {
    expect(streakStats([], '2026-12-12')).toEqual({ practicedDays: 0, currentStreak: 0, longestStreak: 0, last7: 0, last30: 0 });
  });
});

describe('recording rules', () => {
  const base = { message_id: 1, date: 0, chat: { id: -1, type: 'supergroup', title: 't' } } as unknown as Message;
  const msg = (extra: object) => ({ ...base, ...extra }) as Message;
  it('accepts exactly 60 seconds', () => {
    const m = msg({ video: { file_id: 'a', file_unique_id: 'u', width: 1, height: 1, duration: 60 } });
    expect(judge(m, classify(m)!, 60)).toEqual({ ok: true });
  });
  it('rejects 59 seconds', () => {
    const m = msg({ voice: { file_id: 'a', file_unique_id: 'u', duration: 59 } });
    expect(judge(m, classify(m)!, 60)).toEqual({ ok: false, reason: 'too_short' });
  });
  it('rejects forwarded recordings', () => {
    const m = msg({ video_note: { file_id: 'a', file_unique_id: 'u', length: 1, duration: 90 }, forward_origin: { type: 'user', date: 0, sender_user: { id: 5 } } });
    expect(judge(m, classify(m)!, 60)).toEqual({ ok: false, reason: 'forwarded' });
  });
  it('ignores text, photos, links and GIFs', () => {
    expect(classify(msg({ text: 'https://youtube.com/x' }))).toBeNull();
    expect(classify(msg({ photo: [{ file_id: 'a', file_unique_id: 'u', width: 1, height: 1 }] }))).toBeNull();
    expect(classify(msg({ animation: { file_id: 'a', file_unique_id: 'u', width: 1, height: 1, duration: 100 } }))).toBeNull();
  });
  it('video sent as a file has no reliable duration', () => {
    const m = msg({ document: { file_id: 'a', file_unique_id: 'u', mime_type: 'video/mp4' } });
    expect(judge(m, classify(m)!, 60)).toEqual({ ok: false, reason: 'no_duration' });
  });
  it('accepts audio files with duration', () => {
    const m = msg({ audio: { file_id: 'a', file_unique_id: 'u', duration: 120 } });
    expect(classify(m)!.mediaType).toBe('audio');
    expect(judge(m, classify(m)!, 60)).toEqual({ ok: true });
  });
});

describe('inactivity decisions (elapsed hours)', () => {
  const s = { ...DEFAULT_SETTINGS };
  const t0 = 1_800_000_000;
  const m = (over: object = {}) => ({ last_activity_at: t0, last_contribution_at: t0, reminder_stage: 0, reminder2_at: null, exempt_until: null, tg_role: 'member', ...over });
  it('nothing before 72 h', () => expect(evaluate(m(), s, H, t0 + 72 * H - 1).action).toBe('none'));
  it('first reminder at 72 h', () => expect(evaluate(m(), s, H, t0 + 72 * H).action).toBe('reminder1'));
  it('final reminder at 96 h', () => expect(evaluate(m({ reminder_stage: 1 }), s, H, t0 + 96 * H).action).toBe('reminder2'));
  it('removal at 120 h only after the final reminder', () => {
    expect(evaluate(m({ reminder_stage: 2, reminder2_at: t0 + 96 * H }), s, H, t0 + 120 * H).action).toBe('remove');
    expect(evaluate(m({ reminder_stage: 1 }), s, H, t0 + 120 * H).action).toBe('reminder2');
  });
  it('gives minimum notice when the final reminder was late', () => {
    const late = m({ reminder_stage: 2, reminder2_at: t0 + 119 * H });
    expect(evaluate(late, s, H, t0 + 120 * H).action).toBe('none');
    expect(evaluate(late, s, H, t0 + 131 * H).action).toBe('remove');
  });
  it('new members get 120 h for the first recording', () => {
    const n = m({ last_contribution_at: null });
    expect(evaluate(n, s, H, t0 + 72 * H).action).toBe('reminder1');
    expect(evaluate({ ...n, reminder_stage: 2, reminder2_at: t0 + 96 * H }, s, H, t0 + 120 * H).action).toBe('remove');
  });
  it('administrators and exempt members are never actioned', () => {
    expect(evaluate(m({ tg_role: 'administrator' }), s, H, t0 + 500 * H).action).toBe('none');
    expect(evaluate(m({ tg_role: 'creator' }), s, H, t0 + 500 * H).action).toBe('none');
    expect(evaluate(m({ exempt_until: t0 + 1000 * H }), s, H, t0 + 500 * H).action).toBe('none');
  });
  it('expired exemption no longer protects', () => {
    expect(evaluate(m({ exempt_until: t0 + 10 * H }), s, H, t0 + 80 * H).action).toBe('reminder1');
  });
  it('test mode reads hours as minutes', () => {
    expect(evaluate(m(), s, 60, t0 + 72 * 60).action).toBe('reminder1');
  });
  it('threshold validation', () => {
    expect(validateThresholds(s)).toBeNull();
    expect(validateThresholds({ ...s, reminder2_hours: 130 })).toBe('order');
  });
});

describe('Romanian formatting', () => {
  it('plurals', () => {
    expect(plural(1, 'zi', 'zile')).toBe('1 zi');
    expect(plural(5, 'zi', 'zile')).toBe('5 zile');
    expect(plural(20, 'zi', 'zile')).toBe('20 de zile');
    expect(plural(101, 'zi', 'zile')).toBe('101 zile');
  });
  it('thresholds in words', () => {
    expect(formatThreshold(72, false)).toBe('trei zile');
    expect(formatThreshold(120, false)).toBe('cinci zile');
    expect(formatThreshold(24, false)).toBe('o zi');
    expect(formatThreshold(36, false)).toBe('36 de ore');
    expect(formatThreshold(3, true)).toBe('trei minute');
    expect(formatMinDuration(60)).toBe('60 de secunde');
  });
});

describe('analytics helpers', () => {
  it('median', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it('csv escaping', () => {
    expect(csv([['a', 'b,c', 'say "hi"', null]])).toBe('a,"b,c","say ""hi""",\r\n');
  });
});

describe('webhook secret', () => {
  it('matches the value computed by scripts/set-webhook.sh (openssl HMAC)', async () => {
    const { webhookSecret } = await import('../src/index');
    expect(await webhookSecret('999000:TEST')).toBe('42befb7c0fb4e1b100321646eb10f591b9e4582242b9acc6d1f67d56c0e06394');
  });
});
