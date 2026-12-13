import { beforeEach, describe, expect, it } from 'vitest';
import {
  FakeTelegram, GROUP, HOUR, OWNER, T0, callback, groupMessage, heartbeatAt, onboard, privateText, q, resetDb, send, testEnv, user, video,
} from './helpers';

let tg: FakeTelegram;
const ADMIN = user(OWNER, 'Anastasia');

beforeEach(async () => {
  await resetDb();
  tg = new FakeTelegram();
  await onboard(tg, user(200, 'Maria'));
  await send(tg, groupMessage(user(200, 'Maria'), video(120)));
  tg.reset();
});

describe('authorization', () => {
  it('non-admins cannot open the admin menu', async () => {
    await send(tg, privateText(user(300), '/admin'));
    expect(tg.dmsTo(300)[0]).toContain('doar pentru administratori');
  });

  it('non-admins cannot use admin buttons, even crafted ones', async () => {
    for (const data of ['ad:ex:200:30', 'ad:do:live:0', 'ad:do:void:200', 'ad:xp:participants', 'ad:rmpause']) {
      await send(tg, callback(user(300), data, { chat: 300, id: 1 }));
    }
    expect(tg.of('answerCallbackQuery').every((c) => c.params.show_alert === true)).toBe(true);
    expect((await q('SELECT exempt_until FROM memberships WHERE user_id = 200'))[0].exempt_until).toBeNull();
    expect(await q("SELECT * FROM settings WHERE key IN ('removal_mode', 'removals_paused')")).toHaveLength(0);
    expect(await q("SELECT * FROM submissions WHERE status = 'voided'")).toHaveLength(0);
    expect(tg.of('sendDocument')).toHaveLength(0);
  });

  it('admins listed in ADMIN_USER_IDS are accepted', async () => {
    const env2 = { ...testEnv, ADMIN_USER_IDS: '777, 888' };
    await send(tg, privateText(user(888), '/admin'), T0, env2);
    expect(tg.dmsTo(888)[0]).toContain('Administrare Talk Gym');
  });
});

describe('admin menu', () => {
  it('opens the home menu for the owner', async () => {
    await send(tg, privateText(ADMIN, '/admin'));
    const kb = JSON.stringify(tg.of('sendMessage')[0].params.reply_markup);
    for (const s of ['ad:stats', 'ad:l:all:0', 'ad:l:inactive:0', 'ad:l:deadline:0', 'ad:search', 'ad:rm', 'ad:set', 'ad:x', 'ad:err', 'ad:health']) {
      expect(kb).toContain(s);
    }
  });

  it('shows community statistics', async () => {
    await send(tg, callback(ADMIN, 'ad:stats', { chat: OWNER, id: 1 }));
    const text = String(tg.of('editMessageText')[0].params.text);
    expect(text).toContain('Membri în grup: 1');
    expect(text).toContain('Înregistrări: 1');
  });

  it('lists participants and opens a profile', async () => {
    await send(tg, callback(ADMIN, 'ad:l:all:0', { chat: OWNER, id: 1 }));
    expect(JSON.stringify(tg.of('editMessageText')[0].params.reply_markup)).toContain('ad:u:200');
    await send(tg, callback(ADMIN, 'ad:u:200', { chat: OWNER, id: 1 }));
    expect(String(tg.of('editMessageText')[1].params.text)).toContain('Maria');
  });

  it('search by name', async () => {
    await send(tg, callback(ADMIN, 'ad:search', { chat: OWNER, id: 1 }));
    await send(tg, privateText(ADMIN, 'mar'));
    expect(JSON.stringify(tg.of('sendMessage').at(-1)!.params.reply_markup)).toContain('ad:u:200');
  });

  it('manual corrections need confirmation, then apply', async () => {
    await send(tg, callback(ADMIN, 'ad:cf:void:200', { chat: OWNER, id: 1 }));
    expect(String(tg.of('editMessageText')[0].params.text)).toContain('Confirmi?');
    expect(await q("SELECT * FROM submissions WHERE status = 'voided'")).toHaveLength(0);
    await send(tg, callback(ADMIN, 'ad:do:void:200', { chat: OWNER, id: 1 }));
    expect(await q("SELECT * FROM submissions WHERE status = 'voided'")).toHaveLength(1);
    expect((await q('SELECT contributions, last_contribution_at FROM memberships WHERE user_id = 200'))[0]).toEqual({ contributions: 0, last_contribution_at: null });
    await send(tg, callback(ADMIN, 'ad:do:add:200', { chat: OWNER, id: 1 }), T0 + 5 * HOUR);
    expect((await q('SELECT contributions, last_activity_at FROM memberships WHERE user_id = 200'))[0]).toEqual({ contributions: 1, last_activity_at: T0 + 5 * HOUR });
  });

  it('changes the minimum duration and validates input', async () => {
    await send(tg, callback(ADMIN, 'ad:sv:min_duration_sec', { chat: OWNER, id: 1 }));
    await send(tg, privateText(ADMIN, 'abc'));
    expect(tg.dmsTo(OWNER).at(-1)).toContain('Valoare invalidă');
    await send(tg, callback(ADMIN, 'ad:sv:min_duration_sec', { chat: OWNER, id: 1 }));
    await send(tg, privateText(ADMIN, '90'));
    expect((await q("SELECT value FROM settings WHERE key = 'min_duration_sec'"))[0].value).toBe('90');
    await send(tg, groupMessage(user(200), video(80)));
    expect((await q('SELECT status FROM submissions ORDER BY id DESC LIMIT 1'))[0].status).toBe('rejected');
  });

  it('refuses thresholds in the wrong order', async () => {
    await send(tg, callback(ADMIN, 'ad:sv:reminder2_hours', { chat: OWNER, id: 1 }));
    await send(tg, privateText(ADMIN, '130'));
    expect(await q("SELECT * FROM settings WHERE key = 'reminder2_hours'")).toHaveLength(0);
  });

  it('live removal requires an explicit confirmation', async () => {
    await send(tg, callback(ADMIN, 'ad:cf:live:0', { chat: OWNER, id: 1 }));
    expect(await q("SELECT * FROM settings WHERE key = 'removal_mode'")).toHaveLength(0);
    await send(tg, callback(ADMIN, 'ad:do:live:0', { chat: OWNER, id: 1 }));
    expect((await q("SELECT value FROM settings WHERE key = 'removal_mode'"))[0].value).toBe('"live"');
    await send(tg, callback(ADMIN, 'ad:rmdry', { chat: OWNER, id: 1 }));
    expect((await q("SELECT value FROM settings WHERE key = 'removal_mode'"))[0].value).toBe('"dry_run"');
  });

  it('pause and resume removals', async () => {
    await send(tg, callback(ADMIN, 'ad:rmpause', { chat: OWNER, id: 1 }));
    expect((await q("SELECT value FROM settings WHERE key = 'removals_paused'"))[0].value).toBe('true');
    await send(tg, callback(ADMIN, 'ad:rmpause', { chat: OWNER, id: 1 }));
    expect((await q("SELECT value FROM settings WHERE key = 'removals_paused'"))[0].value).toBe('false');
  });

  it('toggles optional features', async () => {
    await send(tg, callback(ADMIN, 'ad:tg:daily_prompts_enabled', { chat: OWNER, id: 1 }));
    expect((await q("SELECT value FROM settings WHERE key = 'daily_prompts_enabled'"))[0].value).toBe('true');
  });

  it('exports CSV files', async () => {
    await send(tg, callback(user(200), 'st:research', { chat: 200, id: 1 }));
    for (const k of ['participants', 'submissions', 'aggregate', 'research']) {
      await send(tg, callback(ADMIN, `ad:xp:${k}`, { chat: OWNER, id: 1 }));
    }
    const docs = tg.of('sendDocument');
    expect(docs).toHaveLength(4);
    expect(String(docs[0].params.document)).toContain('Maria');
    expect(String(docs[2].params.document)).toContain('retentie');
    const research = String(docs[3].params.document);
    expect(research).not.toContain('Maria');
    expect(research).not.toContain('200,');
    expect(research).toMatch(/p_[0-9a-f]{12}/);
  });

  it('research export excludes people without consent', async () => {
    await send(tg, callback(ADMIN, 'ad:xp:research', { chat: OWNER, id: 1 }));
    expect(String(tg.of('sendDocument')[0].params.document).trim().split('\n')).toHaveLength(1);
  });

  it('health check reports the system state', async () => {
    await heartbeatAt(T0 - 30);
    await send(tg, callback(ADMIN, 'ad:health', { chat: OWNER, id: 1 }));
    const text = String(tg.of('editMessageText')[0].params.text);
    expect(text).toContain('totul funcționează');
    expect(text).toContain(`Webhook Telegram: setat`);
    void GROUP;
  });

  it('shows recent errors', async () => {
    await testEnv.DB.prepare(`INSERT INTO error_log (at, scope, message) VALUES (?, 'notify', 'test error')`).bind(T0).run();
    await send(tg, callback(ADMIN, 'ad:err', { chat: OWNER, id: 1 }));
    expect(String(tg.of('editMessageText')[0].params.text)).toContain('test error');
  });
});
