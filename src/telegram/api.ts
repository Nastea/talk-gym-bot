import type {
  ChatInviteLink, ChatMember, InlineKeyboardMarkup, Message, ReplyKeyboardMarkup, User, WebhookInfo,
} from '@grammyjs/types';

/** Error returned by the Telegram Bot API (or a network failure, code 0). */
export class TelegramError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    readonly description: string,
    readonly retryAfter?: number,
  ) {
    super(`Telegram ${method} failed (${code}): ${description}`);
  }
  /** The user blocked the bot or never started it. */
  get cannotMessageUser(): boolean {
    return this.code === 403 || /chat not found|user is deactivated|bot can't initiate/i.test(this.description);
  }
  get notModified(): boolean {
    return /message is not modified/i.test(this.description);
  }
  get messageGone(): boolean {
    return /message to edit not found|message can't be edited|message to delete not found|MESSAGE_ID_INVALID/i.test(this.description);
  }
}

type Markup = InlineKeyboardMarkup | ReplyKeyboardMarkup | { remove_keyboard: true };

export interface SendOptions {
  reply_markup?: Markup;
  reply_to_message_id?: number;
  disable_notification?: boolean;
}

/**
 * Minimal Telegram Bot API client using fetch (no dependencies).
 * - Retries once on HTTP 429 when Telegram asks to wait ≤ 3 s.
 * - Counts calls so scheduled jobs can respect Cloudflare's subrequest limit.
 */
export class TelegramApi {
  calls = 0;
  constructor(
    private readonly token: string,
    private readonly base = 'https://api.telegram.org',
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  async call<T>(method: string, params: Record<string, unknown> = {}, attempt = 0): Promise<T> {
    this.calls++;
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      });
    } catch (e) {
      throw new TelegramError(method, 0, `network error: ${(e as Error).message}`);
    }
    let body: { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } };
    try {
      body = await res.json();
    } catch {
      throw new TelegramError(method, res.status, `invalid response (HTTP ${res.status})`);
    }
    if (body.ok) return body.result as T;
    const retryAfter = body.parameters?.retry_after;
    if ((body.error_code ?? res.status) === 429 && attempt === 0 && retryAfter !== undefined && retryAfter <= 3) {
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      return this.call<T>(method, params, attempt + 1);
    }
    throw new TelegramError(method, body.error_code ?? res.status, body.description ?? 'unknown error', retryAfter);
  }

  getMe() { return this.call<User>('getMe'); }

  sendMessage(chatId: number, text: string, opts: SendOptions = {}) {
    const { reply_to_message_id, ...rest } = opts;
    return this.call<Message>('sendMessage', {
      chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
      ...(reply_to_message_id ? { reply_parameters: { message_id: reply_to_message_id, allow_sending_without_reply: false } } : {}),
      ...rest,
    });
  }

  editMessageText(chatId: number, messageId: number, text: string, reply_markup?: InlineKeyboardMarkup) {
    return this.call<Message | true>('editMessageText', {
      chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup,
    });
  }

  answerCallbackQuery(id: string, text?: string, showAlert = false) {
    return this.call<true>('answerCallbackQuery', { callback_query_id: id, text, show_alert: showAlert });
  }

  createChatInviteLink(chatId: number, name: string, expireDate: number) {
    return this.call<ChatInviteLink>('createChatInviteLink', {
      chat_id: chatId, name: name.slice(0, 32), expire_date: expireDate, creates_join_request: true,
    });
  }

  revokeChatInviteLink(chatId: number, link: string) {
    return this.call<ChatInviteLink>('revokeChatInviteLink', { chat_id: chatId, invite_link: link });
  }

  approveChatJoinRequest(chatId: number, userId: number) {
    return this.call<true>('approveChatJoinRequest', { chat_id: chatId, user_id: userId });
  }

  declineChatJoinRequest(chatId: number, userId: number) {
    return this.call<true>('declineChatJoinRequest', { chat_id: chatId, user_id: userId });
  }

  getChatMember(chatId: number, userId: number) {
    return this.call<ChatMember>('getChatMember', { chat_id: chatId, user_id: userId });
  }

  /** Removes a member. Followed by unban so the person can rejoin later. */
  banChatMember(chatId: number, userId: number, untilDate: number) {
    return this.call<true>('banChatMember', { chat_id: chatId, user_id: userId, until_date: untilDate, revoke_messages: false });
  }

  unbanChatMember(chatId: number, userId: number) {
    return this.call<true>('unbanChatMember', { chat_id: chatId, user_id: userId, only_if_banned: true });
  }

  getWebhookInfo() { return this.call<WebhookInfo>('getWebhookInfo'); }

  leaveChat(chatId: number) { return this.call<true>('leaveChat', { chat_id: chatId }); }

  setMyCommands(commands: { command: string; description: string }[], scope?: Record<string, unknown>) {
    return this.call<true>('setMyCommands', { commands, scope });
  }

  /** Sends a text file (CSV export) as a document. */
  async sendDocument(chatId: number, filename: string, content: string, caption?: string): Promise<Message> {
    this.calls++;
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (caption) form.append('caption', caption);
    // BOM so that Excel opens Romanian diacritics correctly.
    form.append('document', new Blob(['﻿' + content], { type: 'text/csv' }), filename);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}/bot${this.token}/sendDocument`, { method: 'POST', body: form });
    } catch (e) {
      throw new TelegramError('sendDocument', 0, `network error: ${(e as Error).message}`);
    }
    const body = (await res.json()) as { ok: boolean; result?: Message; description?: string; error_code?: number };
    if (!body.ok) throw new TelegramError('sendDocument', body.error_code ?? res.status, body.description ?? 'unknown');
    return body.result as Message;
  }
}
