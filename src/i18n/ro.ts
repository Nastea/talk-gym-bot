/**
 * ALL BOT TEXTS (Romanian)
 * ========================
 * Edit the wording here. Rules for editing:
 *  - Keep the ${...} parts: they are filled in automatically (names, numbers).
 *  - <b>bold</b> and <i>italic</i> are allowed (Telegram HTML).
 *  - After editing, run the tests and redeploy (see README → "Redeploy").
 *
 * To add another language later, copy this file (e.g. en.ts) and register it
 * in src/i18n/index.ts.
 */
import { esc, formatClip, formatMinDuration, formatRemaining, formatThreshold, formatTotal, plural } from './format';

export interface RulesParams {
  community: string;
  minSec: number;
  r1: number;
  r2: number;
  removal: number;
  newMember: number;
  test: boolean;
}

const ro = {
  // ───────────── Main menu buttons (private chat keyboard) ─────────────
  btn: {
    progress: 'Progresul meu',
    rules: 'Regulile comunității',
    inspire: 'Inspiră-mă',
    join: 'Intră în comunitate',
    settings: 'Setări notificări',
    acceptRules: 'Accept regulile',
    readRules: 'Citește regulile',
    privacy: 'Ce date păstrez',
    openGroup: 'Intră în grup',
    comeBack: 'Revin în comunitate',
    anotherPrompt: 'Altă idee',
    back: '‹ Înapoi',
    cancel: 'Anulează',
    confirm: 'Da, confirm',
    feedbackYes: 'Vreau feedback',
    feedbackGroup: 'Feedback de la grup',
    feedbackAdmin: (name: string) => `Feedback de la ${name}`,
    feedbackNo: 'Fără feedback',
    feedbackChange: 'Schimbă alegerea',
    deleteMyData: 'Șterge datele mele',
  },

  // ───────────── Onboarding ─────────────
  welcome: (name: string, p: RulesParams) =>
    `Bună, ${esc(name)}!\n\n` +
    `<b>${esc(p.community)}</b> e o sală de antrenament pentru vorbit în fața camerei și pentru propria voce. ` +
    `Aici nu există spectatori: fiecare membru practică.\n\n` +
    `Pe scurt:\n` +
    `• Trimiți în grup o înregistrare făcută de tine, de cel puțin ${formatMinDuration(p.minSec)}. Ideal, în fiecare zi.\n` +
    `• Subiectul și formatul le alegi tu: video, video-mesaj, mesaj vocal sau audio.\n` +
    `• Nu trebuie să fie perfectă și nu trebuie publicată nicăieri altundeva.\n` +
    `• Nu concurezi cu nimeni. Singura comparație e cu tine de ieri.\n\n` +
    `Citește regulile. Dacă ți se potrivesc, apasă „Accept regulile”.`,

  welcomeBack: (name: string) =>
    `Mă bucur să te revăd, ${esc(name)}. Progresul tău de până acum e salvat. Când ești gata, intră din nou în grup.`,

  rules: (p: RulesParams) =>
    `<b>Regulile comunității ${esc(p.community)}</b>\n\n` +
    `<b>Ce contează ca participare</b>\n` +
    `• O înregistrare făcută de tine, de cel puțin ${formatMinDuration(p.minSec)}.\n` +
    `• Trimisă direct în grup: video, video-mesaj (cerculețul), mesaj vocal sau fișier audio.\n` +
    `• Nu contează: textele, comentariile, reacțiile, pozele, linkurile, mesajele redirecționate (forward) și înregistrările mai scurte de ${formatMinDuration(p.minSec)}.\n` +
    `• Poți înregistra mai multe materiale în avans și le poți trimite în zile diferite.\n\n` +
    `<b>Ritmul</b>\n` +
    `• Ținta e o înregistrare pe zi.\n` +
    `• Dacă trec ${formatThreshold(p.r1, p.test)} fără nicio înregistrare, îți scriu în privat. După ${formatThreshold(p.r2, p.test)} îți mai scriu o dată.\n` +
    `• După ${formatThreshold(p.removal, p.test)} fără nicio contribuție, te scot din grup. Nu e o pedeapsă: grupul e pentru cei care practică acum. Poți reveni oricând, iar progresul tău rămâne salvat.\n` +
    `• Ca membru nou, ai ${formatThreshold(p.newMember, p.test)} pentru prima înregistrare.\n` +
    `• Mai multe înregistrări în aceeași zi se adună la statistici, dar nu îți dau zile „de rezervă”.\n\n` +
    `<b>Cum ne purtăm</b>\n` +
    `• Imperfecțiunea e binevenită. Exersăm, nu concurăm.\n` +
    `• Nu redistribui înregistrările altor membri fără acordul lor.\n` +
    `• Implicit, la înregistrări oferim doar susținere, fără feedback corectiv. Autorul poate cere feedback cu butonul „Vreau feedback” de sub înregistrare.\n` +
    `• Când cineva cere feedback: descrie ce ai observat, nu persoana; spune ce a mers bine; oferă sugestii concrete; vorbește din experiența ta de spectator. Fără interpretări psihologice, judecăți personale sau coaching nesolicitat.\n` +
    `• Când cineva nu a cerut feedback: apreciere, încurajare, rezonanță. Fără corecturi.\n` +
    `• Nu e obligatoriu să dai feedback altora.\n\n` +
    `<b>Despre originalitate</b>\n` +
    `Botul verifică doar durata înregistrării. Faptul că înregistrarea e a ta și că vorbești cu adevărat ține de încrederea dintre noi.`,

  privacy: (community: string) =>
    `<b>Ce date păstrez și de ce</b>\n\n` +
    `• ID-ul, numele și username-ul tău de Telegram, ca să te recunosc.\n` +
    `• Când ai intrat și când ai ieșit din grup.\n` +
    `• Pentru fiecare înregistrare: tipul, durata, data și ora, preferința de feedback. ` +
    `Nu descarc, nu ascult, nu transcriu și nu păstrez înregistrările.\n` +
    `• Setările tale de notificări.\n\n` +
    `Le folosesc ca să număr participarea, să-ți trimit memento-uri, să-ți arăt progresul și ca administratorii ${esc(community)} să vadă statistici despre comunitate. ` +
    `Datele nu sunt arătate altor membri.\n\n` +
    `Nu le folosesc pentru cercetare decât dacă îți dai separat acordul, în „Setări notificări”.\n\n` +
    `Poți cere oricând ștergerea datelor din „Setări notificări” → „Șterge datele mele”. ` +
    `Limită: mesajele trimise în grup rămân în Telegram; le poți șterge tu, botul nu le controlează.`,

  rulesAccepted: (community: string) =>
    `Mulțumesc. Iată linkul tău personal pentru ${esc(community)}. ` +
    `Apasă „Intră în grup” și trimite cererea; o aprob automat în câteva secunde.`,

  inviteLink: (ttl: string) => `Linkul e doar pentru tine și expiră în ${ttl}. Dacă expiră, apasă din nou „Intră în comunitate”.`,
  alreadyMember: 'Ești deja în grup. Spor la practică!',
  needRulesFirst: 'Mai întâi, te rog să citești și să accepți regulile.',
  groupNotConfigured: 'Comunitatea nu este încă pregătită. Revino puțin mai târziu.',
  inviteFailed: 'Nu am reușit să creez linkul acum. Încearcă din nou peste câteva minute.',

  joinRequestDeclined: (community: string) =>
    `Ca să intri în ${esc(community)}, începe aici: citește regulile și acceptă-le, apoi primești linkul personal.`,
  welcomeInGroupPrivate: (community: string, intro: string) =>
    `Bine ai venit în ${esc(community)}! Cronometrul pornește acum.\n\n${intro} Nu trebuie să fie perfectă.`,
  addedWithoutOnboarding: (community: string) =>
    `Ai fost adăugat(ă) în ${esc(community)}. Ca să poți primi memento-uri și să-ți vezi progresul, citește regulile mai jos.`,

  // ───────────── Submissions ─────────────
  mediaName: {
    video: 'video', video_note: 'video-mesaj', voice: 'mesaj vocal', audio: 'audio', document: 'fișier', animation: 'animație', manual: 'adăugată manual',
  } as Record<string, string>,

  submissionCounted: (type: string, duration: number, total: number) =>
    `Am numărat înregistrarea ta (${type}, ${formatClip(duration)}). E a ${total}-a ta. ` +
    `<i>Poți opri aceste confirmări din „Setări notificări”.</i>`,

  rejected: {
    too_short: (duration: number, minSec: number) =>
      `Înregistrarea ta are ${formatClip(duration)}, iar minimul este ${formatMinDuration(minSec)}, așa că nu am numărat-o. Dacă vrei, mai trimite una.`,
    forwarded: () => 'Mesajele redirecționate (forward) nu se numără. Dacă înregistrarea e a ta, trimite fișierul direct în grup.',
    no_duration: () => 'Nu pot citi durata acestui fișier, deci nu îl pot număra. Trimite-l ca video, video-mesaj sau mesaj vocal.',
    duplicate_file: () => 'Această înregistrare a fost deja numărată o dată.',
    unsupported: () => 'Acest format nu se numără ca înregistrare. Trimite un video, video-mesaj, mesaj vocal sau fișier audio.',
  } as Record<string, (duration: number, minSec: number) => string>,

  removalReverted: (community: string) =>
    `Îmi pare rău: te-am scos din ${esc(community)} chiar în momentul în care trimiteai o înregistrare. Am numărat-o. Te rog să revii în grup cu linkul de mai jos.`,

  // ───────────── Feedback preference (in the group, replying to a recording) ─────────────
  /** Default under every counted recording: no corrective feedback until the author asks. */
  feedbackPending: 'Doar practic — reacțiile de susținere sunt binevenite, fără feedback corectiv. Dacă autorul vrea feedback, apasă butonul de mai jos.',
  feedbackRequested: 'Deschis(ă) la feedback — observațiile și sugestiile constructive sunt binevenite.',
  feedbackRequestedAdmin: (name: string) =>
    `Feedback cerut de la ${esc(name)}. Pentru ceilalți: doar practic — reacțiile de susținere sunt binevenite, fără feedback corectiv.`,
  feedbackPracticeOnly: 'Doar practic — reacțiile de susținere sunt binevenite, fără feedback corectiv.',
  feedbackAdminNotice: (author: string, link: string | null) =>
    `<b>${esc(author)}</b> a cerut feedback de la tine la o înregistrare.` + (link ? `\n${link}` : ''),
  feedbackChoose: 'Alege din nou:',
  feedbackOnlyAuthor: 'Doar autorul înregistrării poate alege.',
  feedbackSaved: 'Am salvat alegerea.',
  feedbackUnavailable: 'Această înregistrare nu mai este disponibilă.',

  // ───────────── Reminders and removal ─────────────
  reminder1: (elapsed: string) =>
    `Au trecut ${elapsed} de la ultima ta contribuție. Poate astăzi găsești un minut pentru tine și vocea ta. Nu trebuie să fie ceva perfect.`,
  reminder1New: (elapsed: string) =>
    `Au trecut ${elapsed} de când ai intrat în comunitate. Prima înregistrare e o prezentare simplă: cine ești, de ce ai venit și de ce ai avea nevoie. Nu trebuie să fie ceva perfect.`,
  reminder2: (remaining: string) =>
    `A trecut ceva timp de la ultima ta filmare. Dacă vrei să rămâi în comunitate, mai ai aproximativ ${remaining} pentru a trimite o nouă contribuție.`,
  removed: (elapsed: string) =>
    `Te-am scos momentan din grup, pentru că au trecut ${elapsed} fără o contribuție. Poți reveni oricând simți că vrei să reiei practica. Progresul tău de până acum rămâne salvat.`,
  removedNoContribution: (elapsed: string) =>
    `Te-am scos momentan din grup, pentru că au trecut ${elapsed} de la intrare fără o primă înregistrare. Poți reveni oricând simți că vrei să începi. Ușa rămâne deschisă.`,

  // ───────────── Progress ─────────────
  progress: (p: {
    name: string; total: number; totalSec: number; days: number; streak: number; longest: number;
    first: string | null; last: string | null; c7: number; c30: number; remaining: string | null;
    exempt: string | null; periods: number; memberDays: number; isMember: boolean;
  }) => {
    if (p.total === 0) {
      return `<b>Progresul tău</b>\n\nÎncă nu ai nicio înregistrare numărată.` +
        (p.remaining ? `\n\nTimp rămas pentru prima înregistrare: <b>${p.remaining}</b>.` : '') +
        `\n\nPrima e cea mai grea. Începe cu o prezentare: cine ești, de ce ai venit și de ce ai avea nevoie.`;
    }
    const lines = [
      `<b>Progresul tău</b>`,
      '',
      `Înregistrări: <b>${p.total}</b>`,
      `Timp total de practică: <b>${formatTotal(p.totalSec)}</b>`,
      `Zile în care ai practicat: <b>${p.days}</b>`,
      `Seria curentă: <b>${plural(p.streak, 'zi', 'zile')}</b>`,
      `Cea mai lungă serie: <b>${plural(p.longest, 'zi', 'zile')}</b>`,
      `Ultimele 7 zile: <b>${p.c7} din 7</b> · ultimele 30 de zile: <b>${p.c30} din 30</b>`,
      `Prima înregistrare: ${p.first ?? '—'}`,
      `Cea mai recentă: ${p.last ?? '—'}`,
    ];
    if (p.periods > 1) lines.push(`Perioade de membru: ${p.periods} (în total ${plural(p.memberDays, 'zi', 'zile')} în comunitate)`);
    lines.push('');
    if (p.exempt) lines.push(`Regulile de inactivitate sunt suspendate pentru tine până la ${p.exempt}.`);
    else if (p.remaining) lines.push(`Timp până la următoarea contribuție necesară: <b>${p.remaining}</b>.`);
    else if (!p.isMember) lines.push('Momentan nu ești în grup. Poți reveni oricând din „Intră în comunitate”.');
    lines.push('', '<i>Fiecare înregistrare e efort pus deoparte. Contează și cele imperfecte.</i>');
    return lines.join('\n');
  },

  // ───────────── Prompts ─────────────
  promptIntro: 'O idee pentru azi (opțională):',
  promptFirst: 'Pentru început:',
  dailyPrompt: 'Ideea zilei, dacă îți trebuie una:',

  // ───────────── Notification settings & privacy ─────────────
  settingsTitle: (s: { confirmations: boolean; daily: boolean; dailyAvailable: boolean; research: boolean }) =>
    `<b>Setări</b>\n\n` +
    `Confirmări după fiecare înregistrare: <b>${s.confirmations ? 'pornite' : 'oprite'}</b>\n` +
    (s.dailyAvailable ? `Idee zilnică în privat: <b>${s.daily ? 'pornită' : 'oprită'}</b>\n` : '') +
    `Acord pentru cercetare anonimizată: <b>${s.research ? 'da' : 'nu'}</b>\n\n` +
    `Memento-urile de inactivitate și mesajele despre scoaterea din grup sunt esențiale și nu pot fi oprite.\n\n` +
    `<i>Cercetare: administratorii pot studia, anonim, cum se dezvoltă obiceiul de a crea conținut. Participarea e voluntară și nu schimbă nimic în comunitate.</i>`,
  toggleConfirmations: (on: boolean) => (on ? 'Oprește confirmările' : 'Pornește confirmările'),
  toggleDaily: (on: boolean) => (on ? 'Oprește ideea zilnică' : 'Pornește ideea zilnică'),
  toggleResearch: (on: boolean) => (on ? 'Retrag acordul pentru cercetare' : 'Îmi dau acordul pentru cercetare'),
  deleteConfirm:
    `<b>Ștergerea datelor</b>\n\nVoi șterge tot ce am salvat despre tine: istoricul înregistrărilor, statisticile și setările. Nu se poate anula.\n\n` +
    `Dacă ești acum în grup, te voi scoate din grup, pentru că fără date participarea nu mai poate fi urmărită. Poți reveni oricând ca membru nou.\n\n` +
    `Mesajele tale din grup rămân în Telegram; le poți șterge tu.`,
  deleteDone: 'Am șters datele tale. Dacă vrei să revii, scrie /start oricând.',
  unknownCommand: 'Folosește butoanele de mai jos.',
  privateOnly: 'Scrie-mi în privat pentru asta.',
  genericError: 'A apărut o eroare. Încearcă din nou peste puțin timp.',
};

export type Messages = typeof ro;
export default ro;
