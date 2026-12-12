// Transactional email delivery.
//
// EMAIL_TRANSPORT:
//   ethereal  – creates a free Ethereal sandbox inbox automatically; the
//               preview link for every message is logged and stored.
//   smtp      – any SMTP sandbox/provider (Mailtrap, a fixed Ethereal account…)
//   capture   – keeps messages in memory (automated tests only)
//   disabled  – sends nothing; recorded as "skipped"
//
// Every attempt is written to email_logs with its real outcome, so the UI never
// claims an email was delivered when sending failed.
import nodemailer, { type Transporter } from 'nodemailer';
import config from '../config';
import { query } from '../db/pool';
import { buildTicketEmail, type BuiltMessage, type EmailEvent, type EmailRegistration } from './ticketEmails';
import type { EmailKind, EmailLogRow } from '../types';

export interface CapturedEmail extends BuiltMessage {
  kind: EmailKind;
  to: string;
}

/** Messages "sent" with the capture transport (tests). */
export const outbox: CapturedEmail[] = [];

let transportPromise: Promise<Transporter | null> | null = null;

async function createTransport(): Promise<Transporter | null> {
  const timeouts = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };
  switch (config.email.transport) {
    case 'smtp':
      if (!config.email.host) throw new Error('EMAIL_TRANSPORT=smtp but SMTP_HOST is not set');
      return nodemailer.createTransport({
        host: config.email.host,
        port: config.email.port,
        secure: config.email.secure,
        auth: config.email.user ? { user: config.email.user, pass: config.email.pass } : undefined,
        ...timeouts,
      });
    case 'ethereal': {
      const account = await nodemailer.createTestAccount();
      console.log('[email] Ethereal sandbox inbox ready. Log in at https://ethereal.email/login with');
      console.log(`[email]   user: ${account.user}`);
      console.log(`[email]   pass: ${account.pass}`);
      return nodemailer.createTransport({
        host: account.smtp.host,
        port: account.smtp.port,
        secure: account.smtp.secure,
        auth: { user: account.user, pass: account.pass },
        ...timeouts,
      });
    }
    case 'capture':
      return nodemailer.createTransport({ jsonTransport: true });
    default:
      return null;
  }
}

function getTransport(): Promise<Transporter | null> {
  if (!transportPromise) {
    transportPromise = createTransport().catch((err: unknown) => {
      transportPromise = null; // allow a retry on the next email
      throw err;
    });
  }
  return transportPromise;
}

type LogResult = Pick<EmailLogRow, 'status' | 'error'> & Partial<EmailLogRow>;

async function logAttempt(
  reg: EmailRegistration,
  kind: EmailKind,
  status: EmailLogRow['status'],
  { messageId = null, previewUrl = null, error = null }: { messageId?: string | null; previewUrl?: string | null; error?: string | null } = {},
): Promise<EmailLogRow> {
  const { rows } = await query<EmailLogRow>(
    `INSERT INTO email_logs (registration_id, kind, recipient, status, message_id, preview_url, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [reg.id, kind, reg.email, status, messageId, previewUrl, error ? error.slice(0, 500) : null],
  );
  return rows[0];
}

/**
 * Sends one ticket-related email and records the real outcome.
 * Never throws: a registration must succeed even if email delivery fails.
 */
export async function sendTicketEmail(kind: EmailKind, reg: EmailRegistration, event: EmailEvent): Promise<LogResult> {
  try {
    const transport = await getTransport();
    if (!transport) return await logAttempt(reg, kind, 'skipped', { error: 'Email sending is disabled (EMAIL_TRANSPORT=disabled).' });
    const message = await buildTicketEmail(kind, reg, event);
    const info = await transport.sendMail({ from: config.email.from, to: reg.email, ...message });
    if (config.email.transport === 'capture') outbox.push({ kind, to: reg.email, ...message });
    const previewUrl = nodemailer.getTestMessageUrl(info) || null;
    if (previewUrl) console.log(`[email] ${kind} -> ${reg.email}: ${previewUrl}`);
    return await logAttempt(reg, kind, 'sent', { messageId: info.messageId, previewUrl });
  } catch (err) {
    const message = (err as Error).message;
    console.error(`[email] ${kind} to registration ${reg.id} failed: ${message}`);
    try {
      return await logAttempt(reg, kind, 'failed', { error: message });
    } catch (logErr) {
      console.error('[email] could not record failure:', (logErr as Error).message);
      return { status: 'failed', error: message };
    }
  }
}

export async function emailLogsFor(registrationId: number): Promise<EmailLogRow[]> {
  const { rows } = await query<EmailLogRow>('SELECT * FROM email_logs WHERE registration_id = $1 ORDER BY created_at DESC, id DESC', [registrationId]);
  return rows;
}
