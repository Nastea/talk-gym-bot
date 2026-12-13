/**
 * Administrator interface (private chat with the bot, /admin).
 * EVERY entry point re-checks isAdmin() — callback buttons included.
 */
import type { CallbackQuery, InlineKeyboardMarkup, Message, User } from '@grammyjs/types';
import {
  BOOLEAN_FEATURES, NUMERIC_EDITABLE, saveSetting, saveSettingStmt, validateThresholds, type SettingKey,
} from '../config/settings';
import { COMMUNITY_ID, isAdmin, testMode, unit, type Ctx } from '../context';
import { displayName, eventStmt, getOpenMembership, getState, getUser, logEvent, setChatState, type MembershipRow } from '../db/repo';
import { evaluate } from '../domain/inactivity';
import { esc, formatClip, formatRemaining, formatTotal } from '../i18n/format';
import { t, ta } from '../i18n';
import { formatDateTime, localDay } from '../time';
import { computeStats, exportAggregate, exportFilename, exportParticipants, exportResearch, exportSubmissions, renderStats } from './analytics';
import { TelegramError } from '../telegram/api';
import { logError } from '../db/repo';
import { moveGroup } from './setup';

type Row = [string, string][];
const PAGE = 8;
const FOREVER = 9_999_999_999;

function kb(rows: Row[]): InlineKeyboardMarkup {
  return { inline_keyboard: rows.map((r) => r.map(([text, callback_data]) => ({ text, callback_data }))) };
}

/** Shows a screen: edits the message the button was on, or sends a new one. */
async function show(ctx: Ctx, chatId: number, text: string, rows: Row[], editId?: number): Promise<void> {
  if (editId) {
    try {
      await ctx.tg.editMessageText(chatId, editId, text, kb(rows));
      return;
    } catch (e) {
      if (e instanceof TelegramError && e.notModified) return;
    }
  }
  await ctx.tg.sendMessage(chatId, text, { reply_markup: kb(rows) });
}

const homeBtn = (): Row => [[ta().btn.home, 'ad:home']];

export async function showHome(ctx: Ctx, chatId: number, editId?: number): Promise<void> {
  const b = ta().btn;
  await show(ctx, chatId, ta().home(ctx.settings.community_name), [
    [[b.stats, 'ad:stats'], [b.participants, 'ad:l:all:0']],
    [[b.inactive, 'ad:l:inactive:0'], [b.deadline, 'ad:l:deadline:0']],
    [[b.recent, 'ad:l:recent:0'], [b.search, 'ad:search']],
    [[b.removals, 'ad:rm'], [b.settings, 'ad:set']],
    [[b.export, 'ad:x'], [b.errors, 'ad:err']],
    [[b.health, 'ad:health']],
  ], editId);
}

/** /admin command. */
export async function handleAdminCommand(ctx: Ctx, msg: Message, from: User): Promise<void> {
  if (!isAdmin(ctx, from.id)) {
    await ctx.tg.sendMessage(msg.chat.id, ta().notAdmin);
    return;
  }
  await showHome(ctx, msg.chat.id);
}

// ───────────── Lists ─────────────

async function listMembers(ctx: Ctx, filter: string, page: number, chatId: number, editId?: number, query?: string): Promise<void> {
  const u = unit(ctx);
  const s = ctx.settings;
  let where = `m.community_id = ${COMMUNITY_ID} AND m.status = 'active'`;
  const params: unknown[] = [];
  let order = 'm.joined_at DESC';
  if (filter === 'recent') { where += ' AND m.joined_at >= ?'; params.push(ctx.now - 7 * 86400); }
  if (filter === 'inactive') { where += ' AND m.reminder_stage >= 1'; order = 'm.last_activity_at ASC'; }
  if (filter === 'deadline') { where += ' AND m.reminder_stage >= 2'; order = 'm.last_activity_at ASC'; }
  if (filter === 'dryrun') { where += ' AND m.dry_run_flagged_at IS NOT NULL'; order = 'm.last_activity_at ASC'; }
  if (filter === 'exempt') { where += ' AND m.exempt_until > ?'; params.push(ctx.now); }
  let sql = `SELECT m.*, u.first_name, u.username FROM memberships m JOIN users u ON u.id = m.user_id WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`;
  if (filter === 'search') {
    const q = (query ?? '').trim().replace(/^@/, '');
    const asId = /^\d+$/.test(q) ? Number(q) : -1;
    sql = `SELECT u.id AS user_id, u.first_name, u.username, m.* FROM users u
           LEFT JOIN memberships m ON m.id = (SELECT id FROM memberships WHERE user_id = u.id ORDER BY id DESC LIMIT 1)
           WHERE u.is_bot = 0 AND (u.id = ? OR u.first_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\') ORDER BY u.updated_at DESC LIMIT ? OFFSET ?`;
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    params.push(asId, like, like);
  }
  params.push(PAGE + 1, page * PAGE);
  const rows = await ctx.db.all<MembershipRow & { first_name: string; username: string | null }>(sql, ...params);
  const more = rows.length > PAGE;
  const list = rows.slice(0, PAGE);
  const b = ta().btn;
  const buttons: Row[] = list.map((r) => {
    let label = displayName({ id: r.user_id, first_name: r.first_name, username: r.username });
    if (r.status === 'active') {
      const ev = evaluate(r, s, u, ctx.now);
      const last = r.last_contribution_at ? `ultima ${formatRemaining(ctx.now - r.last_contribution_at)}` : 'fără contribuții';
      label += ev.exempt ? ` · ${last} · scutit` : ` · ${last} · rămas ${formatRemaining((r.reminder2_at ? ev.removeAt : ev.deadline) - ctx.now)}`;
    }
    return [[label.slice(0, 60), `ad:u:${r.user_id}`]];
  });
  const nav: Row = [];
  if (filter !== 'search') {
    if (page > 0) nav.push([b.prev, `ad:l:${filter}:${page - 1}`]);
    if (more) nav.push([b.next, `ad:l:${filter}:${page + 1}`]);
  }
  if (nav.length) buttons.push(nav);
  buttons.push(homeBtn());
  const title = `<b>${ta().listTitle[filter] ?? ''}</b>\n` + (list.length ? ta().listLegend : ta().listEmpty);
  await show(ctx, chatId, title, buttons, editId);
}

// ───────────── Participant profile ─────────────

async function showProfile(ctx: Ctx, userId: number, chatId: number, editId?: number): Promise<void> {
  const a = ta();
  const user = await getUser(ctx, userId);
  if (!user) { await show(ctx, chatId, a.userNotFound, [homeBtn()], editId); return; }
  const [reg, periods, totals, recent] = await Promise.all([
    ctx.db.first<{ rules_accepted_at: number | null }>('SELECT rules_accepted_at FROM registrations WHERE community_id = ? AND user_id = ?', COMMUNITY_ID, userId),
    ctx.db.all<MembershipRow>('SELECT * FROM memberships WHERE community_id = ? AND user_id = ? ORDER BY id DESC LIMIT 6', COMMUNITY_ID, userId),
    ctx.db.first<{ n: number; sec: number | null }>(`SELECT COUNT(*) AS n, SUM(duration_sec) AS sec FROM submissions WHERE community_id = ? AND user_id = ? AND status = 'counted'`, COMMUNITY_ID, userId),
    ctx.db.all<{ sent_at: number; media_type: string; duration_sec: number | null; status: string; reject_reason: string | null }>(
      'SELECT sent_at, media_type, duration_sec, status, reject_reason FROM submissions WHERE community_id = ? AND user_id = ? ORDER BY sent_at DESC LIMIT 6', COMMUNITY_ID, userId),
  ]);
  const open = periods.find((p) => p.status !== 'ended') ?? null;
  let remaining = '—';
  let exempt = 'nu';
  if (open) {
    const ev = evaluate(open, ctx.settings, unit(ctx), ctx.now);
    if (ev.exempt) exempt = open.tg_role === 'administrator' || open.tg_role === 'creator' ? 'administrator al grupului'
      : open.exempt_until! >= FOREVER ? 'nelimitată' : `până la ${formatDateTime(open.exempt_until!)}`;
    else remaining = formatRemaining((open.reminder2_at ? ev.removeAt : ev.deadline) - ctx.now);
  }
  const periodLines = periods.map((p) =>
    `• ${formatDateTime(p.joined_at)} → ${p.ended_at ? `${formatDateTime(p.ended_at)} (${a.endReason[p.end_reason ?? ''] ?? p.end_reason})` : 'acum'} · ${p.contributions} contribuții`,
  ).join('\n') || '—';
  const recentLines = recent.map((r) =>
    `• ${formatDateTime(r.sent_at)} · ${r.media_type} · ${r.duration_sec !== null ? formatClip(r.duration_sec) : '—'} · ${a.subStatus[r.status]}${r.reject_reason ? ` (${a.rejectReason[r.reject_reason] ?? r.reject_reason})` : ''}`,
  ).join('\n') || '—';
  const text = a.profile({
    name: displayName(user), id: user.id, registered: !!reg?.rules_accepted_at, dm: !!user.can_dm,
    status: a.statusLabel[open ? open.status : periods.length ? 'ended' : 'none'],
    joined: open ? formatDateTime(open.joined_at) : '—', source: open ? a.sourceLabel[open.join_source] ?? open.join_source : '—',
    contributionsPeriod: open?.contributions ?? 0, total: totals?.n ?? 0, totalTime: formatTotal(totals?.sec ?? 0),
    last: open?.last_contribution_at ? formatDateTime(open.last_contribution_at) : '—', remaining,
    reminder: open ? (open.reminder_stage === 0 ? 'niciunul' : open.reminder_stage === 1 ? 'primul trimis' : 'final trimis') : '—',
    exempt, periods: periodLines, recent: recentLines,
  });
  const b = a.btn;
  const rows: Row[] = [];
  if (open) {
    rows.push([[b.exempt7, `ad:ex:${userId}:7`], [b.exempt30, `ad:ex:${userId}:30`]]);
    rows.push([[b.exemptForever, `ad:cf:exf:${userId}`], [b.exemptClear, `ad:ex:${userId}:0`]]);
    rows.push([[b.addManual, `ad:cf:add:${userId}`]], [[b.voidLast, `ad:cf:void:${userId}`]], [[b.resetTimer, `ad:cf:reset:${userId}`]]);
  }
  rows.push(homeBtn());
  await show(ctx, chatId, text, rows, editId);
}

// ───────────── Participant corrections ─────────────

/** Recomputes a membership's clock from its counted submissions (after corrections). */
function recomputeStmt(ctx: Ctx, membershipId: number) {
  return ctx.db.prepare(
    `UPDATE memberships SET
       last_contribution_at = (SELECT MAX(sent_at) FROM submissions WHERE membership_id = ?1 AND status = 'counted'),
       last_activity_at = MAX(joined_at, COALESCE((SELECT MAX(sent_at) FROM submissions WHERE membership_id = ?1 AND status = 'counted'), 0)),
       contributions = (SELECT COUNT(*) FROM submissions WHERE membership_id = ?1 AND status = 'counted'),
       reminder_stage = 0, reminder1_at = NULL, reminder2_at = NULL, dry_run_flagged_at = NULL
     WHERE id = ?1`, membershipId,
  );
}

async function setExemption(ctx: Ctx, adminId: number, userId: number, days: number): Promise<void> {
  const open = await getOpenMembership(ctx, userId);
  if (!open) return;
  const until = days === 0 ? null : days < 0 ? FOREVER : ctx.now + days * 86400;
  await ctx.db.batch([
    ctx.db.prepare('UPDATE memberships SET exempt_until = ?, exempt_note = ?, dry_run_flagged_at = NULL WHERE id = ?', until, `admin ${adminId}`, open.id),
    eventStmt(ctx, until ? 'exemption_set' : 'exemption_cleared', userId, open.id, { by: adminId, days }),
  ]);
}

async function addManual(ctx: Ctx, adminId: number, userId: number): Promise<void> {
  const open = await getOpenMembership(ctx, userId);
  if (!open) return;
  await ctx.db.batch([
    ctx.db.prepare(
      `INSERT INTO submissions (community_id, user_id, membership_id, media_type, duration_sec, sent_at, processed_at, local_day, status, note)
       VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, 'counted', ?)`,
      COMMUNITY_ID, userId, open.id, ctx.settings.min_duration_sec, ctx.now, ctx.now, localDay(ctx.now), `adăugată de admin ${adminId}`,
    ),
    recomputeStmt(ctx, open.id),
    eventStmt(ctx, 'admin_manual_contribution', userId, open.id, { by: adminId }),
  ]);
}

async function voidLast(ctx: Ctx, adminId: number, userId: number): Promise<void> {
  const last = await ctx.db.first<{ id: number; membership_id: number | null }>(
    `SELECT id, membership_id FROM submissions WHERE community_id = ? AND user_id = ? AND status = 'counted' ORDER BY sent_at DESC, id DESC LIMIT 1`,
    COMMUNITY_ID, userId,
  );
  if (!last) return;
  const stmts = [
    ctx.db.prepare(`UPDATE submissions SET status = 'voided', note = ? WHERE id = ?`, `anulată de admin ${adminId}`, last.id),
    eventStmt(ctx, 'admin_voided_contribution', userId, last.membership_id, { by: adminId, submission: last.id }),
  ];
  if (last.membership_id) stmts.push(recomputeStmt(ctx, last.membership_id));
  await ctx.db.batch(stmts);
}

async function resetTimer(ctx: Ctx, adminId: number, userId: number): Promise<void> {
  const open = await getOpenMembership(ctx, userId);
  if (!open) return;
  await ctx.db.batch([
    ctx.db.prepare(
      'UPDATE memberships SET last_activity_at = ?, reminder_stage = 0, reminder1_at = NULL, reminder2_at = NULL, dry_run_flagged_at = NULL WHERE id = ?',
      ctx.now, open.id,
    ),
    eventStmt(ctx, 'admin_timer_reset', userId, open.id, { by: adminId }),
  ]);
}

// ───────────── Removals panel ─────────────

async function showRemovals(ctx: Ctx, chatId: number, editId?: number): Promise<void> {
  const a = ta();
  const s = ctx.settings;
  const [flagged, block] = await Promise.all([
    ctx.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM memberships WHERE community_id = ? AND status = 'active' AND dry_run_flagged_at IS NOT NULL`, COMMUNITY_ID),
    getState(ctx, 'last_removal_block'),
  ]);
  const text = a.removals({
    mode: s.removal_mode, paused: s.removals_paused, hold: s.removals_hold_until > ctx.now ? formatDateTime(s.removals_hold_until) : null,
    block: block ? a.blockReason[block] ?? block : null, flagged: flagged?.n ?? 0, test: testMode(ctx),
  });
  const b = a.btn;
  const rows: Row[] = [[[s.removals_paused ? b.resume : b.pause, 'ad:rmpause']], [[b.dryRunList, 'ad:l:dryrun:0']]];
  rows.push(s.removal_mode === 'live' ? [[b.goDry, 'ad:rmdry']] : [[b.goLive, 'ad:cf:live:0']]);
  if (s.removals_hold_until > ctx.now) rows.push([[b.clearHold, 'ad:cf:hold:0']]);
  rows.push(homeBtn());
  await show(ctx, chatId, text, rows, editId);
}

// ───────────── Settings ─────────────

function fmtValue(v: unknown): string {
  if (typeof v === 'boolean') return v ? ta().on : ta().off;
  return esc(String(v));
}

async function showSettingsAdmin(ctx: Ctx, chatId: number, editId?: number): Promise<void> {
  const a = ta();
  const s = ctx.settings as unknown as Record<string, unknown>;
  const keys = ['community_name', 'feedback_admin_name', ...Object.keys(NUMERIC_EDITABLE)];
  const lines = [...keys, ...BOOLEAN_FEATURES].map((k) => `${a.settingLabel[k] ?? k}: <b>${fmtValue(s[k])}</b>`);
  if (testMode(ctx)) lines.push(`\n<b>Mod test pornit</b> până la ${formatDateTime(ctx.settings.test_mode_until)}: pragurile în ore sunt citite ca minute.`);
  const rows: Row[] = [[[a.btn.editName, 'ad:sv:community_name'], [a.settingLabel.feedback_admin_name, 'ad:sv:feedback_admin_name']]];
  const numeric = Object.keys(NUMERIC_EDITABLE);
  for (let i = 0; i < numeric.length; i += 2) {
    rows.push(numeric.slice(i, i + 2).map((k) => [a.settingLabel[k] ?? k, `ad:sv:${k}`] as [string, string]));
  }
  for (const k of BOOLEAN_FEATURES) rows.push([[`${a.settingLabel[k]}: ${fmtValue(s[k])}`, `ad:tg:${k}`]]);
  if (ctx.allowTestMode) rows.push(testMode(ctx) ? [[a.btn.testOff, 'ad:testoff']] : [[a.btn.testOn, 'ad:cf:test:0']]);
  rows.push(homeBtn());
  await show(ctx, chatId, a.settings(lines.join('\n')), rows, editId);
}

/** Text typed by an admin after pressing a "change value" button. */
export async function handleAdminInput(ctx: Ctx, from: User, state: string, data: string | null, text: string): Promise<void> {
  if (!isAdmin(ctx, from.id)) return;
  const a = ta();
  if (state === 'admin_search') {
    await listMembers(ctx, 'search', 0, from.id, undefined, text.slice(0, 64));
    return;
  }
  if (state === 'admin_set' && data) {
    const key = data as SettingKey;
    if (key === 'community_name' || key === 'feedback_admin_name') {
      const name = text.trim().slice(0, key === 'community_name' ? 64 : 24);
      if (!name) { await ctx.tg.sendMessage(from.id, a.cancelled); return; }
      await saveSetting(ctx.db, key, name, ctx.now, from.id);
      (ctx.settings as unknown as Record<string, unknown>)[key] = name;
    } else {
      const range = NUMERIC_EDITABLE[key];
      const n = Number(text.trim().replace(',', '.'));
      if (!range || !Number.isInteger(n) || n < range.min || n > range.max) {
        await ctx.tg.sendMessage(from.id, range ? a.invalidValue(range.min, range.max) : a.cancelled);
        return;
      }
      const next = { ...ctx.settings, [key]: n };
      if (validateThresholds(next)) { await ctx.tg.sendMessage(from.id, a.thresholdOrder); return; }
      await saveSetting(ctx.db, key, n, ctx.now, from.id);
      (ctx.settings as unknown as Record<string, unknown>)[key] = n;
    }
    await logEvent(ctx, 'setting_changed', from.id, null, { key });
    await ctx.tg.sendMessage(from.id, a.saved);
    await showSettingsAdmin(ctx, from.id);
  }
}

// ───────────── Exports / errors / health / stats ─────────────

async function doExport(ctx: Ctx, chatId: number, kind: string): Promise<void> {
  const b = ta().btn;
  const map: Record<string, [() => Promise<string>, string]> = {
    participants: [() => exportParticipants(ctx), b.exportParticipants],
    submissions: [() => exportSubmissions(ctx), b.exportSubmissions],
    aggregate: [() => exportAggregate(ctx), b.exportAggregate],
    research: [() => exportResearch(ctx), b.exportResearch],
  };
  const entry = map[kind];
  if (!entry) return;
  try {
    const content = await entry[0]();
    await ctx.tg.sendDocument(chatId, exportFilename(kind, ctx.now), content, ta().exportCaption(entry[1]));
    await logEvent(ctx, 'export', null, null, { kind });
  } catch (e) {
    await logError(ctx, 'export', e, { kind });
    await ctx.tg.sendMessage(chatId, ta().exportFailed);
  }
}

async function showErrors(ctx: Ctx, chatId: number, editId?: number): Promise<void> {
  const rows = await ctx.db.all<{ at: number; scope: string; message: string }>('SELECT at, scope, message FROM error_log ORDER BY id DESC LIMIT 12');
  const lines = rows.map((r) => `• ${formatDateTime(r.at)} [${esc(r.scope)}] ${esc(r.message.slice(0, 160))}`).join('\n');
  await show(ctx, chatId, ta().errors(lines), [homeBtn()], editId);
}

export async function healthReport(ctx: Ctx): Promise<{ ok: boolean; lines: string[] }> {
  const lines: string[] = [];
  let ok = true;
  const lastCron = Number((await getState(ctx, 'last_cron_at')) ?? 0);
  const cronOk = lastCron > ctx.now - 180;
  ok &&= cronOk;
  lines.push(`${cronOk ? '✅' : '⚠️'} Planificator (cron): ultima rulare ${lastCron ? formatDateTime(lastCron) : 'niciodată'}`);
  try {
    const info = await ctx.tg.getWebhookInfo();
    const whOk = !!info.url && info.pending_update_count < 50 && !(info.last_error_date && info.last_error_date > ctx.now - 3600);
    ok &&= whOk;
    lines.push(`${whOk ? '✅' : '⚠️'} Webhook Telegram: ${info.url ? 'setat' : 'NESETAT'}, în așteptare: ${info.pending_update_count}` +
      (info.last_error_date ? `, ultima eroare: ${formatDateTime(info.last_error_date)} (${esc(info.last_error_message ?? '')})` : ''));
  } catch (e) {
    ok = false;
    lines.push(`⚠️ Telegram nu răspunde: ${esc((e as Error).message)}`);
  }
  const gid = ctx.settings.group_chat_id;
  if (!gid) {
    ok = false;
    lines.push('⚠️ Grupul nu este conectat. Adaugă botul ca administrator în grup și scrie /setup acolo.');
  } else {
    try {
      const me = await ctx.tg.getChatMember(gid, Number(ctx.env.TELEGRAM_BOT_TOKEN.split(':')[0])) as { status: string; can_invite_users?: boolean; can_restrict_members?: boolean };
      const rightsOk = me.status === 'administrator' && !!me.can_invite_users && !!me.can_restrict_members;
      ok &&= rightsOk;
      lines.push(`${rightsOk ? '✅' : '⚠️'} Drepturile botului în grup: ${me.status}, invitații: ${me.can_invite_users ? 'da' : 'nu'}, eliminare membri: ${me.can_restrict_members ? 'da' : 'nu'}`);
    } catch (e) {
      ok = false;
      lines.push(`⚠️ Nu pot verifica grupul: ${esc((e as Error).message)}`);
    }
  }
  const errs = await ctx.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM error_log WHERE at > ?', ctx.now - 86400);
  lines.push(`${(errs?.n ?? 0) === 0 ? '✅' : 'ℹ️'} Erori în ultimele 24 de ore: ${errs?.n ?? 0}`);
  const sweep = await getState(ctx, 'last_sweep');
  if (sweep) {
    const sw = JSON.parse(sweep) as { at: number; reminders1: number; reminders2: number; removed: number; dryRun: number };
    lines.push(`ℹ️ Ultima verificare de inactivitate: ${formatDateTime(sw.at)} (memento-uri: ${sw.reminders1 + sw.reminders2}, scoși: ${sw.removed}, simulare: ${sw.dryRun})`);
  }
  lines.push(`ℹ️ Eliminări: ${ctx.settings.removal_mode === 'live' ? 'REALE' : 'simulare'}${ctx.settings.removals_paused ? ' (pauză)' : ''}${testMode(ctx) ? ' · MOD TEST' : ''}`);
  return { ok, lines };
}

// ───────────── Callback router ─────────────

export async function handleAdminCallback(ctx: Ctx, cq: CallbackQuery, data: string): Promise<void> {
  const from = cq.from;
  if (!isAdmin(ctx, from.id)) {
    await ctx.tg.answerCallbackQuery(cq.id, ta().notAdmin, true);
    return;
  }
  const chatId = from.id;
  const editId = cq.message?.message_id;
  const parts = data.split(':');
  const cmd = parts[1];
  const a = ta();
  await ctx.tg.answerCallbackQuery(cq.id).catch(() => undefined);

  switch (cmd) {
    case 'home': return showHome(ctx, chatId, editId);
    case 'stats': {
      const stats = await computeStats(ctx);
      return show(ctx, chatId, a.stats(renderStats(stats)), [homeBtn()], editId);
    }
    case 'l': return listMembers(ctx, parts[2], Number(parts[3]) || 0, chatId, editId);
    case 'u': return showProfile(ctx, Number(parts[2]), chatId, editId);
    case 'search':
      await setChatState(ctx, from.id, 'admin_search');
      await ctx.tg.sendMessage(chatId, a.searchPrompt, { reply_markup: { force_reply: true } as never });
      return;
    case 'ex':
      await setExemption(ctx, from.id, Number(parts[2]), Number(parts[3]));
      return showProfile(ctx, Number(parts[2]), chatId, editId);
    case 'rm': return showRemovals(ctx, chatId, editId);
    case 'rmpause': {
      const next = !ctx.settings.removals_paused;
      await ctx.db.batch([saveSettingStmt(ctx.db, 'removals_paused', next, ctx.now, from.id), eventStmt(ctx, next ? 'removals_paused' : 'removals_resumed', from.id, null)]);
      ctx.settings.removals_paused = next;
      return showRemovals(ctx, chatId, editId);
    }
    case 'rmdry':
      await ctx.db.batch([saveSettingStmt(ctx.db, 'removal_mode', 'dry_run', ctx.now, from.id), eventStmt(ctx, 'removal_mode_dry_run', from.id, null)]);
      ctx.settings.removal_mode = 'dry_run';
      return showRemovals(ctx, chatId, editId);
    case 'set': return showSettingsAdmin(ctx, chatId, editId);
    case 'sv': {
      const key = parts[2] as SettingKey;
      const isText = key === 'community_name' || key === 'feedback_admin_name';
      if (!isText && !NUMERIC_EDITABLE[key]) return;
      await setChatState(ctx, from.id, 'admin_set', key);
      const prompt = isText ? (key === 'community_name' ? a.namePrompt : a.feedbackNamePrompt) : a.valuePrompt(a.settingLabel[key] ?? key, String(ctx.settings[key]));
      await ctx.tg.sendMessage(chatId, prompt, { reply_markup: { force_reply: true } as never });
      return;
    }
    case 'tg': {
      const key = parts[2] as SettingKey;
      if (!BOOLEAN_FEATURES.includes(key)) return;
      const next = !ctx.settings[key];
      await ctx.db.batch([saveSettingStmt(ctx.db, key, next, ctx.now, from.id), eventStmt(ctx, 'setting_changed', from.id, null, { key, value: next })]);
      (ctx.settings as unknown as Record<string, unknown>)[key] = next;
      return showSettingsAdmin(ctx, chatId, editId);
    }
    case 'testoff':
      await saveSetting(ctx.db, 'test_mode', false, ctx.now, from.id);
      ctx.settings.test_mode = false;
      return showSettingsAdmin(ctx, chatId, editId);
    case 'x': {
      const b = a.btn;
      return show(ctx, chatId, a.exportMenu, [
        [[b.exportParticipants, 'ad:xp:participants'], [b.exportSubmissions, 'ad:xp:submissions']],
        [[b.exportAggregate, 'ad:xp:aggregate']], [[b.exportResearch, 'ad:xp:research']], homeBtn(),
      ], editId);
    }
    case 'xp': return doExport(ctx, chatId, parts[2]);
    case 'err': return showErrors(ctx, chatId, editId);
    case 'health': {
      const h = await healthReport(ctx);
      return show(ctx, chatId, a.health(h.lines.join('\n'), h.ok), [[[a.btn.health, 'ad:health']], homeBtn()], editId);
    }
    case 'cf': return confirmScreen(ctx, chatId, editId, parts[2], parts.slice(3).join(':'));
    case 'do': return doConfirmed(ctx, from, chatId, editId, parts[2], parts.slice(3).join(':'));
    default: return;
  }
}

async function confirmScreen(ctx: Ctx, chatId: number, editId: number | undefined, action: string, arg: string): Promise<void> {
  const a = ta();
  const c = a.confirmText;
  const what: Record<string, string> = {
    add: c.addManual, void: c.voidLast, reset: c.resetTimer, exf: c.exemptForever, live: c.goLive, hold: c.clearHold, test: c.testOn,
  };
  if (!what[action]) return;
  const back = ['add', 'void', 'reset', 'exf'].includes(action) ? `ad:u:${arg}` : action === 'test' ? 'ad:set' : 'ad:rm';
  await show(ctx, chatId, a.confirmQuestion(what[action]), [[[t().btn.confirm, `ad:do:${action}:${arg}`], [t().btn.cancel, back]]], editId);
}

async function doConfirmed(ctx: Ctx, from: User, chatId: number, editId: number | undefined, action: string, arg: string): Promise<void> {
  const userId = Number(arg);
  switch (action) {
    case 'add': await addManual(ctx, from.id, userId); return showProfile(ctx, userId, chatId, editId);
    case 'void': await voidLast(ctx, from.id, userId); return showProfile(ctx, userId, chatId, editId);
    case 'reset': await resetTimer(ctx, from.id, userId); return showProfile(ctx, userId, chatId, editId);
    case 'exf': await setExemption(ctx, from.id, userId, -1); return showProfile(ctx, userId, chatId, editId);
    case 'live':
      await ctx.db.batch([saveSettingStmt(ctx.db, 'removal_mode', 'live', ctx.now, from.id), eventStmt(ctx, 'removal_mode_live', from.id, null)]);
      ctx.settings.removal_mode = 'live';
      return showRemovals(ctx, chatId, editId);
    case 'hold':
      await saveSetting(ctx.db, 'removals_hold_until', 0, ctx.now, from.id);
      ctx.settings.removals_hold_until = 0;
      return showRemovals(ctx, chatId, editId);
    case 'test':
      if (!ctx.allowTestMode) return;
      await ctx.db.batch([
        saveSettingStmt(ctx.db, 'test_mode', true, ctx.now, from.id),
        saveSettingStmt(ctx.db, 'test_mode_until', ctx.now + 3 * 3600, ctx.now, from.id),
        eventStmt(ctx, 'test_mode_on', from.id, null),
      ]);
      ctx.settings.test_mode = true;
      ctx.settings.test_mode_until = ctx.now + 3 * 3600;
      return showSettingsAdmin(ctx, chatId, editId);
    case 'move': {
      const [gid, mode] = arg.split(':');
      await moveGroup(ctx, from, Number(gid), mode === 'keep');
      return;
    }
    default: return;
  }
}
