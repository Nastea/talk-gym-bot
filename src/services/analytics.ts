/**
 * Community analytics. Metric definitions are documented in docs/ANALYTICS.md.
 * Everything is computed on demand with SQL from operational tables, so no
 * extra writes are needed and nothing is double-counted.
 */
import { COMMUNITY_ID, type Ctx } from '../context';
import { formatClip, formatTotal, percent } from '../i18n/format';
import { formatDateTime, localDay } from '../time';

export const RETENTION_DAYS = [5, 7, 14, 30, 60, 90];
const DAY = 86400;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export interface CommunityStats {
  startedBot: number; acceptedRules: number; activeMembers: number; everJoined: number; periods: number;
  madeFirst: number; medianHoursToFirst: number | null; recordings: number; totalSec: number; avgSec: number | null; medianSec: number | null;
  active7: number; recordings7: number; endReasons: Record<string, number>; returnedAfterRemoval: number; removedUsers: number;
  retention: { days: number; cohort: number; retained: number }[];
  stopStages: Record<string, number>;
  consistencyFirst: number | null; consistencyReturn: number | null;
  monthly: { month: string; recordings: number; people: number; sec: number }[];
}

export async function computeStats(ctx: Ctx): Promise<CommunityStats> {
  const c = COMMUNITY_ID;
  const now = ctx.now;
  const retentionCols = RETENTION_DAYS.map((d) =>
    `SUM(CASE WHEN joined_at <= ${now - d * DAY} THEN 1 ELSE 0 END) AS c${d},
     SUM(CASE WHEN joined_at <= ${now - d * DAY} AND (ended_at IS NULL OR ended_at - joined_at >= ${d * DAY}) THEN 1 ELSE 0 END) AS r${d}`,
  ).join(',');
  const [reg, mem, firstDelays, subs, recent, ends, returned, removed, retention, stops, periods, monthly] = await Promise.all([
    ctx.db.first<{ started: number; accepted: number }>(
      'SELECT COUNT(*) AS started, COUNT(rules_accepted_at) AS accepted FROM registrations WHERE community_id = ?', c),
    ctx.db.first<{ active: number; users: number; periods: number }>(
      `SELECT SUM(CASE WHEN status != 'ended' THEN 1 ELSE 0 END) AS active, COUNT(DISTINCT user_id) AS users, COUNT(*) AS periods
       FROM memberships WHERE community_id = ?`, c),
    ctx.db.all<{ delta: number }>(
      `SELECT MIN(s.sent_at) - f.first_join AS delta
       FROM (SELECT user_id, MIN(joined_at) AS first_join FROM memberships WHERE community_id = ? GROUP BY user_id) f
       JOIN submissions s ON s.user_id = f.user_id AND s.community_id = ? AND s.status = 'counted'
       GROUP BY f.user_id`, c, c),
    ctx.db.first<{ n: number; sec: number | null; avg: number | null }>(
      `SELECT COUNT(*) AS n, SUM(duration_sec) AS sec, AVG(duration_sec) AS avg FROM submissions WHERE community_id = ? AND status = 'counted'`, c),
    ctx.db.first<{ people: number; n: number }>(
      `SELECT COUNT(DISTINCT user_id) AS people, COUNT(*) AS n FROM submissions WHERE community_id = ? AND status = 'counted' AND sent_at > ?`, c, now - 7 * DAY),
    ctx.db.all<{ reason: string; n: number }>(
      `SELECT end_reason AS reason, COUNT(*) AS n FROM memberships WHERE community_id = ? AND status = 'ended' GROUP BY end_reason`, c),
    ctx.db.first<{ n: number }>(
      `SELECT COUNT(DISTINCT user_id) AS n FROM events WHERE community_id = ? AND type = 'rejoined_after_removal'`, c),
    ctx.db.first<{ n: number }>(
      `SELECT COUNT(DISTINCT user_id) AS n FROM memberships WHERE community_id = ? AND end_reason = 'removed_inactivity'`, c),
    ctx.db.first<Record<string, number>>(
      `SELECT ${retentionCols} FROM memberships WHERE id IN (SELECT MIN(id) FROM memberships WHERE community_id = ? GROUP BY user_id)`, c),
    ctx.db.all<{ bucket: string; n: number }>(
      `SELECT CASE WHEN contributions = 0 THEN '0' WHEN contributions = 1 THEN '1' WHEN contributions <= 4 THEN '2-4'
         WHEN contributions <= 9 THEN '5-9' WHEN contributions <= 29 THEN '10-29' ELSE '30+' END AS bucket, COUNT(*) AS n
       FROM memberships WHERE community_id = ? AND end_reason IN ('left', 'removed_inactivity') GROUP BY bucket`, c),
    ctx.db.all<{ id: number; is_first: number; secs: number; days: number }>(
      `SELECT m.id, (m.id = (SELECT MIN(m2.id) FROM memberships m2 WHERE m2.user_id = m.user_id AND m2.community_id = m.community_id)) AS is_first,
         COALESCE(m.ended_at, ?) - m.joined_at AS secs,
         (SELECT COUNT(DISTINCT s.local_day) FROM submissions s WHERE s.membership_id = m.id AND s.status = 'counted') AS days
       FROM memberships m WHERE m.community_id = ?`, now, c),
    ctx.db.all<{ month: string; recordings: number; people: number; sec: number }>(
      `SELECT substr(local_day, 1, 7) AS month, COUNT(*) AS recordings, COUNT(DISTINCT user_id) AS people, COALESCE(SUM(duration_sec), 0) AS sec
       FROM submissions WHERE community_id = ? AND status = 'counted' GROUP BY month ORDER BY month`, c),
  ]);

  const n = subs?.n ?? 0;
  let medianSec: number | null = null;
  if (n > 0) {
    const mids = await ctx.db.all<{ d: number }>(
      `SELECT duration_sec AS d FROM submissions WHERE community_id = ? AND status = 'counted' ORDER BY duration_sec LIMIT ? OFFSET ?`,
      c, n % 2 ? 1 : 2, Math.floor((n - 1) / 2),
    );
    medianSec = median(mids.map((r) => r.d));
  }
  // Consistency = practiced days per week of membership (periods of at least 1 day).
  const rate = (rows: typeof periods) => {
    const r = rows.filter((p) => p.secs >= DAY).map((p) => p.days / Math.max(1, p.secs / (7 * DAY)));
    return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
  };
  const md = median(firstDelays.map((r) => r.delta));
  return {
    startedBot: reg?.started ?? 0, acceptedRules: reg?.accepted ?? 0, activeMembers: mem?.active ?? 0, everJoined: mem?.users ?? 0,
    periods: mem?.periods ?? 0, madeFirst: firstDelays.length, medianHoursToFirst: md === null ? null : md / 3600,
    recordings: n, totalSec: subs?.sec ?? 0, avgSec: subs?.avg ?? null, medianSec,
    active7: recent?.people ?? 0, recordings7: recent?.n ?? 0,
    endReasons: Object.fromEntries(ends.map((e) => [e.reason, e.n])), returnedAfterRemoval: returned?.n ?? 0, removedUsers: removed?.n ?? 0,
    retention: RETENTION_DAYS.map((d) => ({ days: d, cohort: Number(retention?.[`c${d}`] ?? 0), retained: Number(retention?.[`r${d}`] ?? 0) })),
    stopStages: Object.fromEntries(stops.map((s) => [s.bucket, s.n])),
    consistencyFirst: rate(periods.filter((p) => p.is_first)), consistencyReturn: rate(periods.filter((p) => !p.is_first)),
    monthly,
  };
}

export function renderStats(s: CommunityStats): string {
  const r = (x: number | null, digits = 1) => (x === null ? '—' : x.toFixed(digits));
  const lines = [
    `<b>Acum</b>`,
    `Membri în grup: ${s.activeMembers}`,
    `Au practicat în ultimele 7 zile: ${s.active7} (${s.recordings7} înregistrări)`,
    '',
    `<b>Pâlnia de intrare</b>`,
    `Au pornit botul: ${s.startedBot} · au acceptat regulile: ${s.acceptedRules}`,
    `Au intrat în grup (persoane): ${s.everJoined} · perioade de membru: ${s.periods}`,
    `Au făcut prima înregistrare: ${s.madeFirst} (${percent(s.madeFirst, s.everJoined)})`,
    `Timp median până la prima înregistrare: ${s.medianHoursToFirst === null ? '—' : r(s.medianHoursToFirst) + ' h'}`,
    '',
    `<b>Practică</b>`,
    `Înregistrări: ${s.recordings} · timp total: ${formatTotal(s.totalSec)}`,
    `Durată medie: ${s.avgSec === null ? '—' : formatClip(Math.round(s.avgSec))} · mediană: ${s.medianSec === null ? '—' : formatClip(Math.round(s.medianSec))}`,
    `Zile de practică pe săptămână: prima perioadă ${r(s.consistencyFirst)} · după revenire ${r(s.consistencyReturn)}`,
    '',
    `<b>Retenție</b> (prima perioadă de membru)`,
    ...s.retention.map((x) => `După ${x.days} zile: ${x.cohort ? `${percent(x.retained, x.cohort)} (${x.retained}/${x.cohort})` : '—'}`),
    '',
    `<b>Plecări</b>`,
    `Ieșiri voluntare: ${s.endReasons.left ?? 0} · scoși pentru inactivitate: ${s.endReasons.removed_inactivity ?? 0} · scoși de admin: ${s.endReasons.removed_admin ?? 0}`,
    `Au revenit după eliminare: ${s.returnedAfterRemoval} din ${s.removedUsers}`,
    `Câte înregistrări aveau la plecare: ${['0', '1', '2-4', '5-9', '10-29', '30+'].map((b) => `${b}: ${s.stopStages[b] ?? 0}`).join(' · ')}`,
  ];
  return lines.join('\n');
}

// ───────────── CSV exports ─────────────

export function csv(rows: (string | number | null | undefined)[][]): string {
  return rows.map((r) => r.map((v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(',')).join('\r\n') + '\r\n';
}

const ts = (v: number | null) => (v ? formatDateTime(v) : '');

/** Operational export with names (admin only). */
export async function exportParticipants(ctx: Ctx): Promise<string> {
  const rows = await ctx.db.all<Record<string, number | string | null>>(
    `SELECT u.id, u.first_name, u.username, r.rules_accepted_at, r.research_consent,
       (SELECT status FROM memberships m WHERE m.user_id = u.id AND m.community_id = ? ORDER BY m.id DESC LIMIT 1) AS status,
       (SELECT joined_at FROM memberships m WHERE m.user_id = u.id AND m.community_id = ? ORDER BY m.id DESC LIMIT 1) AS joined_at,
       (SELECT COUNT(*) FROM memberships m WHERE m.user_id = u.id AND m.community_id = ?) AS periods,
       COUNT(s.id) AS recordings, COALESCE(SUM(s.duration_sec), 0) AS seconds, COUNT(DISTINCT s.local_day) AS days,
       MIN(s.sent_at) AS first_at, MAX(s.sent_at) AS last_at
     FROM users u LEFT JOIN registrations r ON r.user_id = u.id AND r.community_id = ?
     LEFT JOIN submissions s ON s.user_id = u.id AND s.community_id = ? AND s.status = 'counted'
     WHERE u.is_bot = 0 GROUP BY u.id ORDER BY u.id`, COMMUNITY_ID, COMMUNITY_ID, COMMUNITY_ID, COMMUNITY_ID, COMMUNITY_ID,
  );
  return csv([
    ['user_id', 'nume', 'username', 'reguli_acceptate', 'acord_cercetare', 'stare', 'intrat_ultima_data', 'perioade', 'inregistrari', 'minute', 'zile_practica', 'prima', 'ultima'],
    ...rows.map((r) => [r.id, r.first_name, r.username, ts(r.rules_accepted_at as number), r.research_consent ? 'da' : 'nu',
      r.status ?? 'niciodata', ts(r.joined_at as number), r.periods, r.recordings, Math.round(Number(r.seconds) / 60), r.days,
      ts(r.first_at as number), ts(r.last_at as number)]),
  ]);
}

export async function exportSubmissions(ctx: Ctx): Promise<string> {
  const rows = await ctx.db.all<Record<string, number | string | null>>(
    `SELECT s.id, s.user_id, u.first_name, s.sent_at, s.local_day, s.media_type, s.duration_sec, s.status, s.reject_reason, s.feedback_pref
     FROM submissions s LEFT JOIN users u ON u.id = s.user_id WHERE s.community_id = ? ORDER BY s.id LIMIT 20000`, COMMUNITY_ID,
  );
  return csv([
    ['id', 'user_id', 'nume', 'trimis', 'zi', 'tip', 'durata_sec', 'stare', 'motiv', 'feedback'],
    ...rows.map((r) => [r.id, r.user_id, r.first_name, ts(r.sent_at as number), r.local_day, r.media_type, r.duration_sec, r.status, r.reject_reason, r.feedback_pref]),
  ]);
}

/** Aggregated numbers only — no individuals. */
export async function exportAggregate(ctx: Ctx): Promise<string> {
  const s = await computeStats(ctx);
  const rows: (string | number | null)[][] = [['sectiune', 'indicator', 'valoare']];
  const add = (sec: string, k: string, v: number | null) => rows.push([sec, k, v === null ? '' : Math.round(v * 100) / 100]);
  add('palnie', 'au_pornit_botul', s.startedBot);
  add('palnie', 'au_acceptat_regulile', s.acceptedRules);
  add('palnie', 'au_intrat_in_grup', s.everJoined);
  add('palnie', 'au_facut_prima_inregistrare', s.madeFirst);
  add('palnie', 'ore_mediane_pana_la_prima', s.medianHoursToFirst);
  add('practica', 'inregistrari', s.recordings);
  add('practica', 'secunde_total', s.totalSec);
  add('practica', 'secunde_medie', s.avgSec);
  add('practica', 'secunde_mediana', s.medianSec);
  add('practica', 'zile_pe_saptamana_prima_perioada', s.consistencyFirst);
  add('practica', 'zile_pe_saptamana_dupa_revenire', s.consistencyReturn);
  for (const r of s.retention) { add('retentie', `cohorta_${r.days}z`, r.cohort); add('retentie', `retinuti_${r.days}z`, r.retained); }
  for (const [k, v] of Object.entries(s.endReasons)) add('plecari', k, v);
  add('plecari', 'revenit_dupa_eliminare', s.returnedAfterRemoval);
  for (const [k, v] of Object.entries(s.stopStages)) add('inregistrari_la_plecare', k, v);
  for (const m of s.monthly) {
    add('lunar', `${m.month}_inregistrari`, m.recordings);
    add('lunar', `${m.month}_persoane_active`, m.people);
    add('lunar', `${m.month}_minute`, Math.round(m.sec / 60));
  }
  return csv(rows);
}

async function pseudonym(secret: string, userId: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret + ':research'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(userId))));
  return 'p_' + [...sig.slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Research export: ONLY people who gave research consent; pseudonymous ids, relative days, no names. */
export async function exportResearch(ctx: Ctx): Promise<string> {
  const periods = await ctx.db.all<{
    user_id: number; joined_at: number; ended_at: number | null; end_reason: string | null; first_join: number;
    n: number; days: number; sec: number | null; first: number | null;
  }>(
    `SELECT m.user_id, m.joined_at, m.ended_at, m.end_reason,
       (SELECT MIN(m3.joined_at) FROM memberships m3 WHERE m3.user_id = m.user_id AND m3.community_id = m.community_id) AS first_join,
       COUNT(s.id) AS n, COUNT(DISTINCT s.local_day) AS days, SUM(s.duration_sec) AS sec, MIN(s.sent_at) AS first
     FROM memberships m
     JOIN registrations r ON r.user_id = m.user_id AND r.community_id = m.community_id AND r.research_consent = 1
     LEFT JOIN submissions s ON s.membership_id = m.id AND s.status = 'counted'
     WHERE m.community_id = ? GROUP BY m.id ORDER BY m.user_id, m.id`, COMMUNITY_ID,
  );
  const rows: (string | number | null)[][] = [['participant', 'perioada', 'zi_relativa_intrare', 'zile_ca_membru', 'motiv_iesire', 'inregistrari', 'zile_practica', 'secunde_total', 'ore_pana_la_prima']];
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(ctx.env.TELEGRAM_BOT_TOKEN + ':research'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  let lastUser = -1;
  let pid = '';
  let i = 0;
  for (const m of periods) {
    if (m.user_id !== lastUser) {
      const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(m.user_id))));
      pid = 'p_' + [...sig.slice(0, 6)].map((b) => b.toString(16).padStart(2, '0')).join('');
      lastUser = m.user_id;
      i = 0;
    }
    i++;
    rows.push([pid, i, Math.floor((m.joined_at - m.first_join) / DAY), Math.floor(((m.ended_at ?? ctx.now) - m.joined_at) / DAY),
      m.end_reason ?? 'activ', m.n, m.days, m.sec ?? 0, m.first ? Math.round(((m.first - m.joined_at) / 3600) * 10) / 10 : null]);
  }
  return csv(rows);
}

export function exportFilename(kind: string, now: number): string {
  return `talk-gym-${kind}-${localDay(now)}.csv`;
}
