import { beforeEach, describe, expect, it } from 'vitest';
import {
  BOT_ID, FakeTelegram, GROUP, HOUR, OWNER, T0, TgError, callback, chatMember, ctxAt, groupMessage, joinRequest, membership,
  onboard, privateText, q, resetDb, send, setSettings, testEnv, user, video, videoNote, voice,
} from './helpers';
import { computeProgress } from '../src/services/progress';

let tg: FakeTelegram;
beforeEach(async () => {
  await resetDb();
  tg = new FakeTelegram();
});

describe('webhook security', () => {
  it('rejects requests without the secret header', async () => {
    const req = new Request('https://bot.example/telegram', { method: 'POST', body: JSON.stringify(privateText(user(1), '/start')) });
    const { handleWebhook } = await import('../src/index');
    const res = await handleWebhook(req, testEnv, { fetchFn: tg.fetch });
    expect(res.status).toBe(401);
    expect(tg.calls).toHaveLength(0);
  });
  it('ignores messages from groups other than the community group', async () => {
    const u = user(7);
    await send(tg, { ...groupMessage(u, video(90)), message: { ...groupMessage(u, video(90)).message!, chat: { id: -100999, type: 'supergroup', title: 'Other' } } });
    expect(await q('SELECT * FROM submissions')).toHaveLength(0);
  });
});

describe('onboarding', () => {
  it('first-time /start shows the welcome, rules and the accept button', async () => {
    const u = user(10, 'Ana');
    await send(tg, privateText(u, '/start'));
    const texts = tg.dmsTo(10);
    expect(texts[0]).toContain('Bună, Ana!');
    expect(texts[0]).toContain('Talk Gym');
    expect(texts[1]).toContain('Regulile comunității');
    const rulesMsg = tg.of('sendMessage')[1];
    expect(JSON.stringify(rulesMsg.params.reply_markup)).toContain('ob:accept');
    expect((await q('SELECT * FROM registrations WHERE user_id = 10'))[0].rules_accepted_at).toBeNull();
  });

  it('accepting the rules gives a personal, expiring join-request link', async () => {
    const u = user(11);
    await send(tg, privateText(u, '/start'));
    await send(tg, callback(u, 'ob:accept', { chat: 11, id: 1 }));
    const link = tg.of('createChatInviteLink')[0].params;
    expect(link.creates_join_request).toBe(true);
    expect(link.expire_date).toBe(T0 + 24 * HOUR);
    expect(link.chat_id).toBe(GROUP);
    expect(JSON.stringify(tg.of('sendMessage').at(-1)!.params.reply_markup)).toContain('https://t.me/+link1');
  });

  it('registered people are approved and tracking starts on join', async () => {
    const u = user(12);
    await onboard(tg, u);
    expect(tg.of('approveChatJoinRequest')).toHaveLength(1);
    const m = await membership(12);
    expect(m).toMatchObject({ status: 'active', registered: 1, join_source: 'join_request', last_activity_at: T0 });
    expect(await q('SELECT * FROM memberships WHERE user_id = 12')).toHaveLength(1); // no duplicate period
    expect(tg.dmsTo(12).some((t) => t.includes('Bine ai venit în Talk Gym'))).toBe(true);
  });

  it('unregistered join requests are declined and pointed to the bot', async () => {
    const u = user(13);
    await send(tg, joinRequest(u));
    expect(tg.of('declineChatJoinRequest')).toHaveLength(1);
    expect(tg.of('approveChatJoinRequest')).toHaveLength(0);
    expect(tg.dmsTo(13)[0]).toContain('citește regulile');
    expect(await q('SELECT * FROM memberships')).toHaveLength(0);
  });

  it('people added directly by an admin are tracked but marked unregistered', async () => {
    const u = user(14);
    await send(tg, chatMember(u, 'left', 'member', T0, { by: OWNER }));
    expect(await membership(14)).toMatchObject({ registered: 0, join_source: 'added' });
  });

  it('/setup by the group owner connects the group', async () => {
    await resetDb({ group: false });
    tg.members.set(OWNER, 'creator');
    await send(tg, groupMessage(user(OWNER), { text: '/setup' }));
    const s = await q<{ key: string; value: string }>('SELECT key, value FROM settings');
    expect(s.find((r) => r.key === 'group_chat_id')?.value).toBe(String(GROUP));
    expect(s.find((r) => r.key === 'owner_user_id')?.value).toBe(String(OWNER));
    expect(String(tg.of('sendMessage').at(-1)!.params.text)).toContain('Grupul este conectat');
  });

  it('/setup by a non-owner is refused', async () => {
    await resetDb({ group: false });
    tg.members.set(55, 'member');
    await send(tg, groupMessage(user(55), { text: '/setup' }));
    expect((await q("SELECT * FROM settings WHERE key = 'group_chat_id'"))).toHaveLength(0);
  });
});

describe('participation tracking', () => {
  beforeEach(async () => { await onboard(tg, user(20)); tg.reset(); });

  it('counts a valid video, replies with feedback buttons and confirms privately', async () => {
    await send(tg, groupMessage(user(20), video(75), T0 + HOUR), T0 + HOUR);
    const [s] = await q('SELECT * FROM submissions');
    expect(s).toMatchObject({ status: 'counted', duration_sec: 75, media_type: 'video', feedback_pref: 'pending' });
    expect(s.feedback_message_id).not.toBeNull();
    const groupReplies = tg.of('sendMessage').filter((c) => c.params.chat_id === GROUP);
    expect(groupReplies).toHaveLength(1);
    expect(JSON.stringify(groupReplies[0].params.reply_markup)).toContain('Vreau feedback');
    expect(tg.dmsTo(20).some((t) => t.includes('Am numărat'))).toBe(true);
    expect(await membership(20)).toMatchObject({ last_activity_at: T0 + HOUR, contributions: 1, reminder_stage: 0 });
  });

  it('exactly 60 seconds counts; 59 does not (and the author is told privately)', async () => {
    await send(tg, groupMessage(user(20), voice(60)), T0 + 10);
    await send(tg, groupMessage(user(20), videoNote(59)), T0 + 20);
    const rows = await q<{ status: string; reject_reason: string | null }>('SELECT status, reject_reason FROM submissions ORDER BY id');
    expect(rows).toEqual([{ status: 'counted', reject_reason: null }, { status: 'rejected', reject_reason: 'too_short' }]);
    expect(tg.dmsTo(20).some((t) => t.includes('59 s'))).toBe(true);
    // no public message for the rejected one
    expect(tg.of('sendMessage').filter((c) => c.params.chat_id === GROUP)).toHaveLength(1);
  });

  it('forwarded recordings do not count', async () => {
    await send(tg, groupMessage(user(20), { ...video(300), forward_origin: { type: 'user', date: 1, sender_user: { id: 99 } } }));
    expect((await q('SELECT status, reject_reason FROM submissions'))[0]).toEqual({ status: 'rejected', reject_reason: 'forwarded' });
    expect((await membership(20)).contributions).toBe(0);
  });

  it('text, photos and links are ignored and not stored', async () => {
    await send(tg, groupMessage(user(20), { text: 'Super video! https://youtu.be/x' }));
    await send(tg, groupMessage(user(20), { photo: [{ file_id: 'p', file_unique_id: 'p', width: 1, height: 1 }] }));
    expect(await q('SELECT * FROM submissions')).toHaveLength(0);
    expect(tg.calls).toHaveLength(0);
  });

  it('duplicate webhook deliveries are processed once', async () => {
    const upd = groupMessage(user(20), video(90));
    await send(tg, upd);
    await send(tg, upd);
    // same message delivered again under a new update id (repeated processing)
    await send(tg, { ...upd, update_id: upd.update_id + 100000 });
    expect(await q('SELECT * FROM submissions')).toHaveLength(1);
    expect(tg.of('sendMessage').filter((c) => c.params.chat_id === GROUP)).toHaveLength(1);
    expect((await membership(20)).contributions).toBe(1);
  });

  it('re-uploading the same file is not counted twice', async () => {
    await send(tg, groupMessage(user(20), video(90, 'same-file')), T0 + 10);
    await send(tg, groupMessage(user(20), video(90, 'same-file')), T0 + 20);
    expect(await q('SELECT status, reject_reason FROM submissions ORDER BY id')).toEqual([
      { status: 'counted', reject_reason: null }, { status: 'rejected', reject_reason: 'duplicate_file' },
    ]);
  });

  it('several recordings on one day count in totals but give no extra immunity', async () => {
    await send(tg, groupMessage(user(20), video(90), T0 + 1 * HOUR), T0 + 1 * HOUR);
    await send(tg, groupMessage(user(20), video(100), T0 + 2 * HOUR), T0 + 2 * HOUR);
    await send(tg, groupMessage(user(20), video(110), T0 + 3 * HOUR), T0 + 3 * HOUR);
    const m = await membership(20);
    expect(m.contributions).toBe(3);
    expect(m.last_activity_at).toBe(T0 + 3 * HOUR); // clock = latest recording only
    const p = await computeProgress(await ctxAt(tg, T0 + 4 * HOUR), 20);
    expect(p.total).toBe(3);
    expect(p.practicedDays).toBe(1);
    expect(p.totalSec).toBe(300);
    expect(p.removeAt).toBe(T0 + 3 * HOUR + 120 * HOUR);
  });

  it('out-of-order deliveries never move the clock backwards', async () => {
    await send(tg, groupMessage(user(20), video(90), T0 + 5 * HOUR), T0 + 5 * HOUR);
    await send(tg, groupMessage(user(20), video(90), T0 + 2 * HOUR), T0 + 6 * HOUR);
    expect((await membership(20)).last_activity_at).toBe(T0 + 5 * HOUR);
  });

  it('edited messages are ignored', async () => {
    const upd = groupMessage(user(20), video(30));
    await send(tg, upd);
    await send(tg, { update_id: upd.update_id + 1, edited_message: { ...upd.message!, ...video(120), edit_date: T0 } } as never);
    expect((await q('SELECT status FROM submissions'))).toEqual([{ status: 'rejected' }]);
  });

  it('private confirmations can be turned off', async () => {
    await send(tg, callback(user(20), 'st:conf', { chat: 20, id: 3 }));
    tg.reset();
    await send(tg, groupMessage(user(20), video(90)));
    expect(tg.dmsTo(20).some((t) => t.includes('Am numărat'))).toBe(false);
  });

  it('time zone: a recording at 23:30 UTC counts for the next Chisinau day', async () => {
    const at = Date.UTC(2026, 11, 14, 23, 30) / 1000;
    await send(tg, groupMessage(user(20), video(90), at), at);
    expect((await q('SELECT local_day FROM submissions'))[0].local_day).toBe('2026-12-15');
  });
});

describe('feedback preference per recording', () => {
  let subId: number;
  let fbMsg: number;
  beforeEach(async () => {
    await onboard(tg, user(30, 'Dana'));
    await send(tg, groupMessage(user(30, 'Dana'), video(90)));
    const [s] = await q<{ id: number; feedback_message_id: number }>('SELECT id, feedback_message_id FROM submissions');
    subId = s.id;
    fbMsg = s.feedback_message_id;
    tg.reset();
  });
  const press = (who: number, action: string) => send(tg, callback(user(who, 'Dana'), `fb:${subId}:${action}`, { chat: GROUP, id: fbMsg }));
  const pref = async () => (await q<{ feedback_pref: string; feedback_from: string | null }>('SELECT feedback_pref, feedback_from FROM submissions'))[0];

  it('default is no corrective feedback, with a single "Vreau feedback" button', async () => {
    await resetDb(); tg = new FakeTelegram();
    await onboard(tg, user(30)); tg.reset();
    await send(tg, groupMessage(user(30), video(90)));
    const reply = tg.of('sendMessage').find((c) => c.params.chat_id === GROUP)!;
    expect(reply.params.text).toContain('fără feedback corectiv');
    const kb = JSON.stringify(reply.params.reply_markup);
    expect(kb).toContain('Vreau feedback');
    expect(kb).not.toContain('Anastasia');
    expect((await pref()).feedback_pref).toBe('pending');
  });

  it('the author can ask the group; the bot edits its own message', async () => {
    await press(30, 'g');
    expect(await pref()).toEqual({ feedback_pref: 'feedback_requested', feedback_from: 'group' });
    const edit = tg.of('editMessageText')[0].params;
    expect(edit.message_id).toBe(fbMsg);
    expect(edit.text).toContain('Deschis(ă) la feedback');
    expect(tg.of('sendMessage')).toHaveLength(0); // no new messages
  });

  it('optional admin button: asking the admin notifies them privately with a link', async () => {
    await setSettings({ feedback_admin_option: true });
    await press(30, 'a');
    expect(await pref()).toEqual({ feedback_pref: 'feedback_requested', feedback_from: 'admin' });
    expect(tg.of('editMessageText')[0].params.text).toContain('Feedback cerut de la Anastasia');
    const notice = tg.dmsTo(OWNER)[0];
    expect(notice).toContain('Dana');
    expect(notice).toContain('https://t.me/c/1234567890/');
    await press(30, 'a'); // pressing again does not spam the admin
    expect(tg.dmsTo(OWNER)).toHaveLength(1);
  });

  it('change of mind back to no feedback', async () => {
    await press(30, 'g');
    await press(30, 'c');
    expect(JSON.stringify(tg.of('editMessageText')[1].params.reply_markup)).toContain(`fb:${subId}:p`);
    await press(30, 'p');
    expect(await pref()).toEqual({ feedback_pref: 'practice_only', feedback_from: null });
    expect(tg.of('editMessageText')[2].params.text).toContain('Doar practic');
  });

  it('two buttons when the admin option is switched on', async () => {
    await setSettings({ feedback_admin_option: true });
    await send(tg, groupMessage(user(30), video(90)));
    const kb = JSON.stringify(tg.of('sendMessage').find((c) => c.params.chat_id === GROUP)!.params.reply_markup);
    expect(kb).toContain('Feedback de la grup');
    expect(kb).toContain('Feedback de la Anastasia');
  });

  it('other members cannot change the preference', async () => {
    await press(31, 'g');
    expect((await pref()).feedback_pref).toBe('pending');
    const ans = tg.of('answerCallbackQuery')[0].params;
    expect(ans.show_alert).toBe(true);
    expect(ans.text).toContain('Doar autorul');
    expect(tg.of('editMessageText')).toHaveLength(0);
  });

  it('duplicate callbacks are harmless', async () => {
    tg.overrides.set('editMessageText', () => { throw new TgError(400, 'Bad Request: message is not modified'); });
    await press(30, 'g');
    await press(30, 'g');
    expect(await q("SELECT * FROM events WHERE type = 'feedback_pref_set'")).toHaveLength(1);
    expect(await q('SELECT * FROM error_log')).toHaveLength(0);
  });

  it('deleted bot message is handled gracefully', async () => {
    tg.overrides.set('editMessageText', () => { throw new TgError(400, 'Bad Request: message to edit not found'); });
    const res = await press(30, 'p');
    expect(res.status).toBe(200);
    expect(tg.of('answerCallbackQuery')[0].params.text).toContain('nu mai este disponibilă');
  });

  it('feedback buttons can be switched off', async () => {
    await setSettings({ feedback_buttons_enabled: false });
    await send(tg, groupMessage(user(30), video(90)));
    expect(tg.of('sendMessage').filter((c) => c.params.chat_id === GROUP)).toHaveLength(0);
  });
});

describe('leaving and returning', () => {
  it('voluntary departure is recorded separately from removals', async () => {
    await onboard(tg, user(40));
    await send(tg, chatMember(user(40), 'member', 'left', T0 + HOUR), T0 + HOUR);
    expect(await membership(40)).toMatchObject({ status: 'ended', end_reason: 'left' });
  });

  it('removal by an admin is recorded as such', async () => {
    await onboard(tg, user(41));
    await send(tg, chatMember(user(41), 'member', 'kicked', T0 + HOUR, { by: OWNER }), T0 + HOUR);
    expect(await membership(41)).toMatchObject({ end_reason: 'removed_admin' });
  });

  it('a returning member gets a new period; history is preserved', async () => {
    const u = user(42);
    await onboard(tg, u);
    await send(tg, groupMessage(u, video(90), T0 + HOUR), T0 + HOUR);
    await send(tg, chatMember(u, 'member', 'left', T0 + 2 * HOUR), T0 + 2 * HOUR);
    tg.members.set(42, 'left');
    const back = T0 + 30 * 24 * HOUR;
    await send(tg, privateText(u, '/start', back), back);
    expect(tg.dmsTo(42).some((t) => t.includes('Mă bucur să te revăd'))).toBe(true);
    await send(tg, joinRequest(u, back), back);
    await send(tg, chatMember(u, 'left', 'member', back, { viaJoinRequest: true }), back);
    const periods = await q('SELECT * FROM memberships WHERE user_id = 42 ORDER BY id');
    expect(periods).toHaveLength(2);
    expect(periods[1]).toMatchObject({ status: 'active', last_activity_at: back, contributions: 0 });
    const p = await computeProgress(await ctxAt(tg, back + HOUR), 42);
    expect(p.total).toBe(1);
    expect(p.periods).toBe(2);
  });
});

describe('privacy', () => {
  it('a member can delete all their data', async () => {
    await onboard(tg, user(50));
    await send(tg, groupMessage(user(50), video(90)));
    await send(tg, callback(user(50), 'st:delete!', { chat: 50, id: 9 }));
    for (const t of ['users', 'registrations', 'memberships', 'submissions']) {
      expect(await q(`SELECT * FROM ${t} WHERE ${t === 'users' ? 'id' : 'user_id'} = 50`)).toHaveLength(0);
    }
    expect(tg.of('banChatMember')).toHaveLength(1);
    expect(tg.of('unbanChatMember')).toHaveLength(1); // removed, not banned
    // the kick notification arriving afterwards must not recreate personal data
    await send(tg, chatMember(user(50), 'member', 'kicked', T0, { by: BOT_ID }));
    await send(tg, chatMember(user(50), 'kicked', 'left', T0, { by: BOT_ID }));
    expect(await q('SELECT * FROM users WHERE id = 50')).toHaveLength(0);
  });

  it('research consent is separate and off by default', async () => {
    await onboard(tg, user(51));
    expect((await q('SELECT research_consent FROM registrations WHERE user_id = 51'))[0].research_consent).toBe(0);
    await send(tg, callback(user(51), 'st:research', { chat: 51, id: 9 }));
    expect((await q('SELECT research_consent FROM registrations WHERE user_id = 51'))[0].research_consent).toBe(1);
  });
});

describe('participant menu', () => {
  it('progress, rules, prompts and settings answer in private', async () => {
    await onboard(tg, user(60));
    tg.reset();
    for (const text of ['Progresul meu', 'Regulile comunității', 'Inspiră-mă', 'Setări notificări', 'Intră în comunitate']) {
      await send(tg, privateText(user(60), text));
    }
    const texts = tg.dmsTo(60);
    expect(texts[0]).toContain('Progresul tău');
    expect(texts[1]).toContain('Regulile');
    expect(texts[2]).toContain('Pentru început');
    expect(texts[3]).toContain('Setări');
    expect(texts[4]).toContain('Ești deja în grup');
    expect(tg.of('sendMessage').every((c) => Number(c.params.chat_id) > 0)).toBe(true);
  });
});

describe('introduction video as first topic', () => {
  it('new members are asked to introduce themselves first; later they get random ideas', async () => {
    await onboard(tg, user(70));
    expect(tg.dmsTo(70).some((t) => t.includes('Prima ta înregistrare e o prezentare'))).toBe(true);
    tg.reset();
    await send(tg, privateText(user(70), 'Inspiră-mă'));
    expect(tg.dmsTo(70)[0]).toContain('cine ești, de ce ai venit');
    await send(tg, groupMessage(user(70), video(90)));
    tg.reset();
    await send(tg, privateText(user(70), 'Inspiră-mă'));
    expect(tg.dmsTo(70)[0]).toContain('O idee pentru azi');
  });
});
