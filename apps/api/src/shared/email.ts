/**
 * Outgoing email behind a small provider switch (EMAIL_PROVIDER):
 *   log    – nothing is sent; the caller records the message as LOGGED (development default)
 *   resend – sent through the Resend HTTP API (RESEND_API_KEY, EMAIL_FROM)
 *
 * Never throws: the result says what happened, so a failing provider never breaks a request or job.
 */
import { env } from '../config/env.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Reply-to (e.g. the company's own address). */
  replyTo?: string | null;
}

export type EmailResult = { status: 'SENT' } | { status: 'LOGGED' } | { status: 'FAILED'; error: string };

type Sender = (m: EmailMessage) => Promise<EmailResult>;

const logSender: Sender = async () => ({ status: 'LOGGED' });

const resendSender: Sender = async (m) => {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [m.to],
        subject: m.subject,
        text: m.text,
        html: m.html,
        ...(m.replyTo ? { reply_to: m.replyTo } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { status: 'SENT' };
    return { status: 'FAILED', error: `Resend ${res.status}: ${(await res.text()).slice(0, 300)}` };
  } catch (err) {
    return { status: 'FAILED', error: err instanceof Error ? err.message : 'Email request failed' };
  }
};

let override: Sender | null = null;

/** Tests can replace the sender. */
export function setEmailSenderForTests(sender: Sender | null) {
  override = sender;
}

export function sendEmail(m: EmailMessage): Promise<EmailResult> {
  if (override) return override(m);
  return env.EMAIL_PROVIDER === 'resend' ? resendSender(m) : logSender(m);
}

export const emailConfigured = () => env.EMAIL_PROVIDER !== 'log';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);
