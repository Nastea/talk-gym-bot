/**
 * ADMIN TEXTS (Romanian). Same editing rules as ro.ts.
 */
import { esc } from './format';

const adminRo = {
  notAdmin: 'Această comandă este doar pentru administratori.',
  home: (community: string) => `<b>Administrare ${esc(community)}</b>\nAlege o secțiune:`,
  btn: {
    stats: 'Statistici', participants: 'Participanți', inactive: 'Inactivi', deadline: 'Aproape de eliminare',
    recent: 'Noi (7 zile)', search: 'Caută', removals: 'Eliminări automate', settings: 'Setări',
    export: 'Export CSV', errors: 'Erori recente', health: 'Starea sistemului', home: '‹ Meniu admin',
    prev: '‹ Anterioare', next: 'Următoarele ›', exempt7: 'Scutire 7 zile', exempt30: 'Scutire 30 de zile',
    exemptForever: 'Scutire nelimitată', exemptClear: 'Anulează scutirea', addManual: 'Adaugă contribuție manuală',
    voidLast: 'Anulează ultima contribuție', resetTimer: 'Repornește cronometrul', pause: 'Pune pe pauză', resume: 'Reia',
    dryRunReport: 'Cine ar fi scos (simulare)', goLive: 'Activează eliminarea reală', goDry: 'Revino la simulare',
    clearHold: 'Ridică suspendarea de siguranță', exportParticipants: 'Participanți', exportSubmissions: 'Înregistrări',
    exportAggregate: 'Statistici agregate', exportResearch: 'Cercetare (anonim, cu acord)', testOn: 'Pornește modul test (3 ore)',
    testOff: 'Oprește modul test', editName: 'Numele comunității', moveWipe: 'Mută și șterge datele de test',
    moveKeep: 'Mută și păstrează datele', dryRunList: 'Listă simulare',
  },
  listTitle: {
    all: 'Participanți activi', recent: 'Intrați în ultimele 7 zile', inactive: 'Inactivi (au trecut de primul memento)',
    deadline: 'Aproape de eliminare (au primit memento-ul final)', dryrun: 'Ar fi scoși (simulare)', exempt: 'Scutiți',
    search: 'Rezultatele căutării',
  } as Record<string, string>,
  listEmpty: 'Nu e nimeni în această listă.',
  listLegend: '<i>ultima = ultima contribuție · rămas = timp până la eliminare</i>',
  searchPrompt: 'Scrie numele, username-ul sau ID-ul persoanei:',
  valuePrompt: (label: string, current: string) => `Scrie noua valoare pentru <b>${label}</b> (acum: ${current}):`,
  namePrompt: 'Scrie noul nume al comunității (max. 64 de caractere):',
  feedbackNamePrompt: 'Scrie numele care apare pe butonul „Feedback de la …” (max. 24 de caractere):',
  invalidValue: (min: number, max: number) => `Valoare invalidă. Trimite un număr între ${min} și ${max}.`,
  thresholdOrder: 'Pragurile trebuie să fie în ordinea: memento 1 < memento 2 < eliminare, iar timpul pentru membri noi trebuie să permită ambele memento-uri. Nu am salvat.',
  saved: 'Am salvat.',
  done: 'Gata.',
  cancelled: 'Am anulat.',
  userNotFound: 'Nu am găsit persoana.',
  confirmQuestion: (what: string) => `<b>Confirmi?</b>\n\n${what}`,
  confirmText: {
    addManual: 'Adaug o contribuție manuală pentru această persoană (cu data de acum). Cronometrul de inactivitate repornește.',
    voidLast: 'Anulez ultima contribuție numărată a acestei persoane. Cronometrul se recalculează.',
    resetTimer: 'Repornesc cronometrul de inactivitate de acum, fără să adaug o contribuție.',
    exemptForever: 'Persoana nu va mai primi memento-uri și nu va fi scoasă pentru inactivitate, până anulezi scutirea.',
    goLive:
      '⚠️ Activez <b>eliminarea reală</b>. De acum, membrii care depășesc termenul vor fi scoși efectiv din grup (pot reveni oricând). ' +
      'Verifică întâi lista din simulare.',
    clearHold: 'Ridic suspendarea de siguranță a eliminărilor (pusă după o întrerupere a sistemului).',
    testOn: 'Pornesc modul test: toate pragurile în „ore” vor fi citite ca MINUTE, timp de 3 ore. Folosește-l doar în grupul de test.',
    move: (keep: boolean) =>
      keep ? 'Conectez botul la acest grup nou. Calitatea de membru în vechiul grup se încheie; istoricul rămâne.'
        : 'Conectez botul la acest grup nou și ȘTERG toate datele de participare (înregistrări, perioade, evenimente). Acceptarea regulilor rămâne.',
  },
  profile: (p: {
    name: string; id: number; registered: boolean; status: string; joined: string; source: string; contributionsPeriod: number;
    total: number; totalTime: string; last: string; remaining: string; reminder: string; exempt: string; periods: string; recent: string; dm: boolean;
  }) =>
    `<b>${esc(p.name)}</b>\nID: <code>${p.id}</code>\n` +
    `A acceptat regulile: ${p.registered ? 'da' : 'nu'} · Mesaje private: ${p.dm ? 'da' : 'nu'}\n` +
    `Stare: ${p.status}\nIntrat: ${p.joined} (${p.source})\n` +
    `Contribuții în perioada curentă: ${p.contributionsPeriod} · total: ${p.total} (${p.totalTime})\n` +
    `Ultima contribuție: ${p.last}\nTimp rămas: ${p.remaining}\nMemento-uri: ${p.reminder}\nScutire: ${p.exempt}\n\n` +
    `<b>Perioade de membru</b>\n${p.periods}\n\n<b>Ultimele înregistrări</b>\n${p.recent}`,
  statusLabel: { active: 'în grup', removing: 'se scoate', ended: 'nu e în grup', none: 'nu a intrat niciodată' } as Record<string, string>,
  endReason: {
    left: 'a ieșit singur(ă)', removed_inactivity: 'scos(ă) pentru inactivitate', removed_admin: 'scos(ă) de un admin',
    data_deleted: 'date șterse', missing: 'nu mai era în grup', group_changed: 'grup schimbat',
  } as Record<string, string>,
  sourceLabel: {
    join_request: 'link personal', invite_link: 'link de invitație', added: 'adăugat de admin', pre_existing: 'era deja în grup', unknown: 'necunoscut',
  } as Record<string, string>,
  subStatus: { counted: '✓', rejected: '✗', voided: 'anulată' } as Record<string, string>,
  rejectReason: {
    too_short: 'prea scurtă', forwarded: 'redirecționată', no_duration: 'fără durată', duplicate_file: 'repetată',
  } as Record<string, string>,
  removals: (p: { mode: string; paused: boolean; hold: string | null; block: string | null; flagged: number; test: boolean }) =>
    `<b>Eliminări automate</b>\n\n` +
    `Mod: <b>${p.mode === 'live' ? 'REAL (membrii sunt scoși)' : 'SIMULARE (nimeni nu e scos)'}</b>\n` +
    `Pauză: ${p.paused ? 'da' : 'nu'}\n` +
    (p.hold ? `Suspendare de siguranță până la: ${p.hold}\n` : '') +
    (p.block ? `Ultima verificare a oprit eliminările: ${p.block}\n` : '') +
    (p.test ? `<b>Modul test este pornit</b> (pragurile sunt în minute).\n` : '') +
    `Persoane care ar fi scoase acum (simulare): ${p.flagged}\n\n` +
    `<i>Eliminarea reală rămâne oprită până o activezi tu, explicit.</i>`,
  blockReason: {
    no_group: 'grupul nu e conectat', paused: 'pauză', hold_after_downtime: 'suspendare după o întrerupere',
    recent_errors: 'au fost erori recente', no_webhook: 'webhook nesetat', pending_updates: 'mesaje Telegram încă neprocesate',
    webhook_errors: 'erori recente de livrare Telegram', telegram_unreachable: 'Telegram nu răspunde',
  } as Record<string, string>,
  settings: (lines: string) => `<b>Setări</b>\n\n${lines}\n\n<i>Apasă pe o setare ca s-o modifici.</i>`,
  settingLabel: {
    community_name: 'Numele comunității', feedback_admin_name: 'Nume pe butonul de feedback', feedback_admin_option: 'Buton „Feedback de la …”', min_duration_sec: 'Durata minimă (secunde)', reminder1_hours: 'Primul memento (ore)',
    reminder2_hours: 'Memento final (ore)', removal_hours: 'Eliminare (ore)', new_member_hours: 'Timp pentru membri noi (ore)',
    min_notice_hours: 'Preaviz minim după memento final (ore)', daily_prompt_hour: 'Ora ideii zilnice (0–23)',
    invite_ttl_hours: 'Valabilitatea linkului (ore)', max_removals_per_run: 'Eliminări maxime per rulare',
    reminders_enabled: 'Memento-uri', feedback_buttons_enabled: 'Butoane de feedback', private_confirmations_enabled: 'Confirmări private',
    daily_prompts_enabled: 'Idei zilnice (opțional pentru membri)',
  } as Record<string, string>,
  on: 'pornit', off: 'oprit',
  exportMenu: '<b>Export CSV</b>\n\n• Participanți și Înregistrări: date operaționale, cu nume (doar pentru administrare).\n• Statistici agregate: cifre pe comunitate, fără persoane.\n• Cercetare: doar membrii care și-au dat acordul, cu ID-uri pseudonime.',
  exportCaption: (what: string) => `Export: ${what}`,
  exportFailed: 'Nu am reușit să trimit fișierul. Vezi „Erori recente”.',
  errors: (lines: string) => `<b>Erori recente</b>\n\n${lines || 'Nicio eroare. 👍'}`,
  health: (lines: string, ok: boolean) => `<b>Starea sistemului</b>: ${ok ? 'totul funcționează ✅' : 'atenție ⚠️'}\n\n${lines}`,
  setupDone: (community: string) => `Gata. Grupul este conectat la ${esc(community)}. Participarea se urmărește de acum.`,
  setupMissingRights: (missing: string) =>
    `Grupul e conectat, dar botului îi lipsesc drepturi de administrator: ${missing}. Fă botul administrator cu aceste drepturi și scrie din nou /setup.`,
  setupNotAllowed: 'Doar proprietarul grupului poate conecta botul.',
  setupMoveAsk: 'Botul este deja conectat la alt grup. Ți-am scris în privat ca să confirmi mutarea.',
  setupMovePrivate: (title: string) => `Vrei să muți comunitatea în grupul „${esc(title)}”?`,
  yourId: (id: number) => `ID-ul tău Telegram este <code>${id}</code>.`,
  stats: (s: string) => `<b>Statistici</b>\n\n${s}`,
};

export type AdminMessages = typeof adminRo;
export default adminRo;
