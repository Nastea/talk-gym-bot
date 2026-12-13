import { beforeEach, describe, expect, it } from 'vitest';
import {
  FakeTelegram, HOUR, OWNER, T0, TgError, callback, chatMember, cron, groupMessage, heartbeatAt, joinRequest, membership,
  onboard, privateText, q, resetDb, send, setSettings, testEnv, user, video,
} from './helpers';

let tg: FakeTelegram;
const U = user(100, 'Ion');

/** Runs the cron at a time, keeping the heartbeat fresh (no downtime). */
async function at(hours: number, minutes = 0) {
  const now = T0 + hours * HOUR + minutes * 60;
  await heartbeatAt(now - (now % 300) - 60);
  return cron(tg, now);
}

beforeEach(async () => {
  await resetDb();
  tg = new FakeTelegram();
  await onboard(tg, U);
  await send(tg, groupMessage(U, video(90), T0), T0); // contribution at T0
  tg.reset();
});

describe('reminders', () => {
  it('sends the 3-day reminder once, then the 4-day reminder once', async () => {
    await at(71);
    expect(tg.dmsTo(100)).toHaveLength(0);
    await at(72);
    expect(tg.dmsTo(100)).toEqual(['Au trecut trei zile de la ultima ta contribuție. Poate astăzi găsești un minut pentru tine și vocea ta. Nu trebuie să fie ceva perfect.']);
    await at(73);
    await at(80);
    expect(tg.dmsTo(100)).toHaveLength(1); // no duplicates
    await at(96);
    expect(tg.dmsTo(100)[1]).toBe('A trecut ceva timp de la ultima ta filmare. Dacă vrei să rămâi în comunitate, mai ai aproximativ 24 de ore pentru a trimite o nouă contribuție.');
    await at(97);
    expect(tg.dmsTo(100)).toHaveLength(2);
    expect(await membership(100)).toMatchObject({ reminder_stage: 2 });
  });

  it('a new contribution resets the reminder state', async () => {
    await at(72);
    await send(tg, groupMessage(U, video(90), T0 + 75 * HOUR), T0 + 75 * HOUR);
    expect(await membership(100)).toMatchObject({ reminder_stage: 0, last_activity_at: T0 + 75 * HOUR });
    tg.reset();
    await at(96);
    expect(tg.dmsTo(100)).toHaveLength(0);
  });

  it('new members get a first-recording reminder', async () => {
    const n = user(101);
    await onboard(tg, n, T0);
    tg.reset();
    await at(72);
    expect(tg.dmsTo(101)[0]).toContain('de când ai intrat în comunitate');
  });

  it('failed private notifications do not break anything', async () => {
    tg.overrides.set('sendMessage', () => { throw new TgError(403, 'Forbidden: bot was blocked by the user'); });
    await at(72);
    expect(await membership(100)).toMatchObject({ reminder_stage: 1 });
    expect((await q('SELECT can_dm FROM users WHERE id = 100'))[0].can_dm).toBe(0);
    expect(await q("SELECT * FROM events WHERE type = 'reminder1_not_delivered'")).toHaveLength(1);
    expect(await q("SELECT * FROM error_log WHERE scope = 'update'")).toHaveLength(0);
  });
});

describe('removal (dry run is the default)', () => {
  it('dry run reports but removes nobody', async () => {
    await at(72); await at(96); await at(120);
    expect(tg.of('banChatMember')).toHaveLength(0);
    const m = await membership(100);
    expect(m.status).toBe('active');
    expect(m.dry_run_flagged_at).not.toBeNull();
    expect(await q("SELECT * FROM events WHERE type = 'removal_dry_run'")).toHaveLength(1);
    await at(121);
    expect(await q("SELECT * FROM events WHERE type = 'removal_dry_run'")).toHaveLength(1); // reported once
  });
});

describe('live removal', () => {
  beforeEach(async () => { await setSettings({ removal_mode: 'live' }); });

  it('removes after 120 h, unbans so they can return, and tells them kindly', async () => {
    await at(72); await at(96);
    await at(119, 55);
    expect(tg.of('banChatMember')).toHaveLength(0);
    await at(120);
    expect(tg.of('getChatMember').length).toBeGreaterThan(0); // membership verified first
    expect(tg.of('banChatMember')).toHaveLength(1);
    expect(tg.of('unbanChatMember')).toHaveLength(1);
    expect(await membership(100)).toMatchObject({ status: 'ended', end_reason: 'removed_inactivity', unban_pending: 0 });
    expect(tg.dmsTo(100).at(-1)).toBe('Te-am scos momentan din grup, pentru că au trecut cinci zile fără o contribuție. Poți reveni oricând simți că vrei să reiei practica. Progresul tău de până acum rămâne salvat.');
    // the bot's own kick update must not be recorded as a voluntary departure
    await send(tg, chatMember(U, 'member', 'kicked', T0 + 120 * HOUR, { by: 999000 }), T0 + 120 * HOUR);
    expect(await membership(100)).toMatchObject({ end_reason: 'removed_inactivity' });
  });

  it('a removed member can rejoin; the timer restarts and history is kept', async () => {
    await at(72); await at(96); await at(120);
    const back = T0 + 200 * HOUR;
    await send(tg, callback(U, 'ob:join', { chat: 100, id: 5 }), back);
    expect(tg.of('createChatInviteLink').length).toBeGreaterThan(0);
    await send(tg, joinRequest(U, back), back);
    await send(tg, chatMember(U, 'left', 'member', back, { viaJoinRequest: true }), back);
    expect(await membership(100)).toMatchObject({ status: 'active', last_activity_at: back, reminder_stage: 0 });
    expect(await q("SELECT * FROM events WHERE type = 'rejoined_after_removal'")).toHaveLength(1);
    expect((await q("SELECT COUNT(*) AS n FROM submissions WHERE user_id = 100 AND status = 'counted'"))[0].n).toBe(1);
  });

  it('a contribution just before the deadline prevents removal', async () => {
    await at(72); await at(96);
    await send(tg, groupMessage(U, video(61), T0 + 119 * HOUR + 59 * 60), T0 + 119 * HOUR + 59 * 60);
    await at(120);
    expect(tg.of('banChatMember')).toHaveLength(0);
    expect((await membership(100)).status).toBe('active');
  });

  it('a contribution arriving during the removal check wins (race condition)', async () => {
    await at(72); await at(96);
    tg.overrides.set('getChatMember', async (p) => {
      // The recording lands exactly while the removal is being verified.
      tg.overrides.delete('getChatMember');
      await send(tg, groupMessage(U, video(90), T0 + 120 * HOUR - 10), T0 + 120 * HOUR);
      return { status: 'member', user: { id: Number(p.user_id), is_bot: false, first_name: 'Ion' } };
    });
    await at(120);
    expect(tg.of('banChatMember')).toHaveLength(0);
    expect((await membership(100)).status).toBe('active');
  });

  it('a recording processed after removal (sent before it) undoes the removal', async () => {
    await at(72); await at(96); await at(120);
    tg.reset();
    // Sent 5 s before the removal, delivered late.
    await send(tg, groupMessage(U, video(90), T0 + 120 * HOUR - 5), T0 + 120 * HOUR + 30);
    expect(await q("SELECT * FROM events WHERE type = 'removal_reverted'")).toHaveLength(1);
    expect(tg.dmsTo(100)[0]).toContain('Îmi pare rău');
    expect(tg.of('createChatInviteLink')).toHaveLength(1);
  });

  it('never removes administrators', async () => {
    tg.members.set(100, 'administrator');
    await at(72); await at(96); await at(120); await at(130);
    expect(tg.of('banChatMember')).toHaveLength(0);
    expect((await membership(100)).tg_role).toBe('administrator');
  });

  it('respects temporary exemptions set by an admin', async () => {
    await send(tg, callback(user(OWNER), 'ad:ex:100:7', { chat: OWNER, id: 1 }), T0 + 50 * HOUR);
    await at(72); await at(96); await at(120);
    expect(tg.dmsTo(100)).toHaveLength(0);
    expect(tg.of('banChatMember')).toHaveLength(0);
    // after the exemption ends (T0+50h+7d), the rules apply again
    await at(50 + 7 * 24 + 1);
    expect(tg.dmsTo(100).length).toBeGreaterThan(0);
  });

  it('does nothing while removals are paused', async () => {
    await setSettings({ removals_paused: true });
    await at(72); await at(96); await at(120);
    expect(tg.dmsTo(100)).toHaveLength(2); // reminders still go out
    expect(tg.of('banChatMember')).toHaveLength(0);
  });

  it('records a member who already left (missed update) instead of removing', async () => {
    await at(72); await at(96);
    tg.members.set(100, 'left');
    await at(120);
    expect(tg.of('banChatMember')).toHaveLength(0);
    expect(await membership(100)).toMatchObject({ status: 'ended', end_reason: 'missing' });
  });

  it('Telegram error on ban: member stays, error is logged', async () => {
    tg.overrides.set('banChatMember', () => { throw new TgError(400, 'Bad Request: not enough rights'); });
    await at(72); await at(96); await at(120);
    expect((await membership(100)).status).toBe('active');
    expect(await q("SELECT * FROM error_log WHERE scope = 'removal'")).toHaveLength(1);
  });

  it('failed unban is retried so nobody stays banned', async () => {
    tg.overrides.set('unbanChatMember', () => { throw new TgError(500, 'Internal'); });
    await at(72); await at(96); await at(120);
    expect((await membership(100)).unban_pending).toBe(1);
    tg.overrides.delete('unbanChatMember');
    await at(120, 5);
    expect((await membership(100)).unban_pending).toBe(0);
  });
});

describe('safety: suspend removals when something looks wrong', () => {
  beforeEach(async () => { await setSettings({ removal_mode: 'live' }); });

  it('after scheduler downtime, removals are held', async () => {
    await at(72); await at(96);
    await heartbeatAt(T0 + 100 * HOUR); // last run long ago → downtime
    await cron(tg, T0 + 120 * HOUR);
    expect(tg.of('banChatMember')).toHaveLength(0);
    expect(await q("SELECT * FROM events WHERE type = 'downtime_detected'")).toHaveLength(1);
    expect((await q("SELECT value FROM system_state WHERE key = 'last_removal_block'"))[0].value).toBe('hold_after_downtime');
  });

  it('pending (undelivered) Telegram updates hold removals', async () => {
    tg.webhook.pending_update_count = 3;
    await at(72); await at(96); await at(120);
    expect(tg.of('banChatMember')).toHaveLength(0);
  });

  it('recent processing errors hold removals', async () => {
    await testEnv.DB.prepare(`INSERT INTO error_log (at, scope, message) VALUES (?, 'update', 'boom')`).bind(T0 + 118 * HOUR).run();
    await at(72); await at(96); await at(120);
    expect(tg.of('banChatMember')).toHaveLength(0);
  });

  it('bot downtime and recovery: once healthy again, removal resumes', async () => {
    tg.webhook.pending_update_count = 3;
    await at(72); await at(96); await at(120);
    expect(tg.of('banChatMember')).toHaveLength(0);
    tg.webhook.pending_update_count = 0;
    await at(120, 10);
    expect(tg.of('banChatMember')).toHaveLength(1);
  });
});

describe('error handling in the webhook', () => {
  it('database unavailable → 503 so Telegram retries later', async () => {
    const broken = { ...testEnv, DB: { prepare() { throw new Error('D1 down'); }, batch() { throw new Error('D1 down'); } } as unknown as D1Database };
    const res = await send(tg, privateText(user(5), '/start'), T0, broken);
    expect(res.status).toBe(503);
  });

  it('a failing update is retried, then given up after 3 attempts', async () => {
    tg.overrides.set('sendMessage', () => { throw new Error('unexpected crash'); });
    const upd = privateText(user(6), '/progres');
    expect((await send(tg, upd)).status).toBe(500);
    expect((await send(tg, upd)).status).toBe(500);
    expect((await send(tg, upd)).status).toBe(200);
    expect((await send(tg, upd)).status).toBe(200); // now marked processed
    expect((await q("SELECT COUNT(*) AS n FROM error_log WHERE scope = 'update'"))[0].n).toBe(3);
  });
});

describe('test mode', () => {
  it('uses minutes instead of hours when allowed', async () => {
    await setSettings({ test_mode: true, test_mode_until: T0 + 10 * HOUR, removal_mode: 'live' });
    const now = (m: number) => T0 + m * 60;
    const run = async (m: number) => { await heartbeatAt(now(m) - 60); return (await import('./helpers')).cron(tg, now(m)); };
    // test mode sweeps every minute; cron() aligns to 5 min, so call runScheduled at exact minutes
    const { runScheduled } = await import('../src/services/inactivity');
    const { ctxAt } = await import('./helpers');
    for (const m of [72, 96, 120]) { await heartbeatAt(now(m) - 60); await runScheduled(await ctxAt(tg, now(m))); }
    expect(tg.dmsTo(100).some((t) => t.includes('72 de minute'))).toBe(true);
    expect(tg.of('banChatMember')).toHaveLength(1);
    void run;
  });

  it('is ignored when ALLOW_TEST_MODE is not true (production)', async () => {
    await setSettings({ test_mode: true, test_mode_until: T0 + 10 * HOUR });
    const prod = { ...testEnv, ALLOW_TEST_MODE: 'false' };
    const { runScheduled } = await import('../src/services/inactivity');
    const { ctxAt } = await import('./helpers');
    await heartbeatAt(T0 + 72 * 60 - 60);
    await runScheduled(await ctxAt(tg, T0 + 72 * 60, prod));
    expect(tg.dmsTo(100)).toHaveLength(0);
  });

  it('switches itself off when its time is up', async () => {
    await setSettings({ test_mode: true, test_mode_until: T0 + HOUR });
    await at(2);
    expect((await q("SELECT value FROM settings WHERE key = 'test_mode'"))[0].value).toBe('false');
  });
});
