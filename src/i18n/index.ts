import ro, { type Messages } from './ro';
import adminRo, { type AdminMessages } from './admin.ro';

/**
 * Language registry. Only Romanian exists today. To add a language later,
 * create e.g. en.ts / admin.en.ts with the same keys and add them here;
 * then choose the language per community or per user.
 */
const LANGS: Record<string, { user: Messages; admin: AdminMessages }> = { ro: { user: ro, admin: adminRo } };

export function t(lang = 'ro'): Messages {
  return (LANGS[lang] ?? LANGS.ro).user;
}

export function ta(lang = 'ro'): AdminMessages {
  return (LANGS[lang] ?? LANGS.ro).admin;
}
