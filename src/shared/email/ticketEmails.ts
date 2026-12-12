// Email templates for ticket-related notifications (table-based HTML with
// inline styles so they render in common email clients).
import config from '../config';
import { qrPngBuffer } from '../lib/qr';
import { formatLongDate, formatTimeRange } from '../lib/time';
import { esc } from '../view/helpers';
import type { EmailKind, EventRow, RegistrationRow } from '../types';

export type EmailRegistration = Pick<RegistrationRow, 'id' | 'email' | 'full_name' | 'ticket_code' | 'access_token'> & {
  position?: number | null;
};
export type EmailEvent = Pick<EventRow, 'title' | 'starts_at' | 'ends_at' | 'venue'>;

export interface BuiltMessage {
  subject: string;
  html: string;
  text: string;
  attachments: { filename: string; content: Buffer; cid: string }[];
}

function layout({ preheader, heading, intro, body }: { preheader: string; heading: string; intro: string; body: string }): string {
  return `<!doctype html><html><body style="margin:0;background:#f3f6fb;font-family:Inter,Segoe UI,Arial,sans-serif;color:#1b2a41">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6fb;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e3e9f2;border-radius:14px;overflow:hidden">
<tr><td style="background:#0b1f3a;padding:18px 24px;color:#ffffff;font-weight:700;font-size:16px;letter-spacing:.2px">EventPass<span style="color:#5fb4ff">.</span></td></tr>
<tr><td style="padding:28px 24px 8px"><h1 style="margin:0 0 8px;font-size:22px;line-height:1.3;color:#0b1f3a">${esc(heading)}</h1>
<p style="margin:0;font-size:15px;line-height:1.6;color:#46566b">${intro}</p></td></tr>
${body}
<tr><td style="padding:20px 24px 28px;font-size:12px;line-height:1.6;color:#6b7a8f;border-top:1px solid #eef2f7">
All times are Cebu local time (Asia/Manila, UTC+8). This is an automated message about a free event registration.
</td></tr></table></td></tr></table></body></html>`;
}

function detailsTable(reg: EmailRegistration, event: EmailEvent): string {
  const row = (k: string, v: string) =>
    `<tr><td style="padding:6px 0;color:#6b7a8f;font-size:13px;width:110px;vertical-align:top">${k}</td><td style="padding:6px 0;font-size:14px;color:#1b2a41;font-weight:600">${v}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${row('Event', esc(event.title))}
${row('Date', esc(formatLongDate(event.starts_at)))}
${row('Time', esc(formatTimeRange(event.starts_at, event.ends_at)))}
${row('Venue', esc(event.venue))}
${row('Attendee', esc(reg.full_name))}
${row('Ticket code', `<span style="font-family:Consolas,Menlo,monospace;letter-spacing:.5px">${esc(reg.ticket_code)}</span>`)}
</table>`;
}

function button(href: string, label: string): string {
  return `<a href="${esc(href)}" style="display:inline-block;background:#0068ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 20px;border-radius:10px">${esc(label)}</a>`;
}

export function ticketUrl(reg: Pick<RegistrationRow, 'access_token'>): string {
  return `${config.appUrl}/t/${reg.access_token}`;
}

export async function buildTicketEmail(kind: EmailKind, reg: EmailRegistration, event: EmailEvent): Promise<BuiltMessage> {
  const url = ticketUrl(reg);
  const name = esc(reg.full_name);
  const title = esc(event.title);

  if (kind === 'waitlist_joined') {
    const pos = reg.position ?? '?';
    return {
      subject: `You're on the waitlist: ${event.title}`,
      attachments: [],
      html: layout({
        preheader: `You are #${pos} on the waitlist.`,
        heading: `You're #${pos} on the waitlist`,
        intro: `Hi ${name}, <strong>${title}</strong> is full right now. We saved your place in line. If a spot opens and you are promoted, we'll email your confirmed ticket with its QR code.`,
        body: `<tr><td style="padding:20px 24px">${detailsTable(reg, event)}
<p style="margin:16px 0 0;padding:12px 14px;background:#fff6e0;border-radius:10px;font-size:13px;color:#7a4b00">This code is <strong>not a valid ticket yet</strong>. Scanning it at the door shows “On waitlist — not confirmed”.</p></td></tr>
<tr><td style="padding:4px 24px 24px">${button(url, 'Check my waitlist status')}</td></tr>`,
      }),
      text: `You're #${pos} on the waitlist for ${event.title}.\nReference code (not valid yet): ${reg.ticket_code}\nStatus: ${url}`,
    };
  }

  const promoted = kind === 'waitlist_promoted';
  return {
    subject: promoted ? `A spot opened up! Your ticket for ${event.title}` : `Your ticket for ${event.title}`,
    attachments: [{ filename: `ticket-${reg.ticket_code}.png`, content: await qrPngBuffer(reg.ticket_code), cid: 'ticket-qr' }],
    html: layout({
      preheader: `Ticket ${reg.ticket_code} · ${formatLongDate(event.starts_at)}`,
      heading: promoted ? "Good news: you're in!" : "You're registered!",
      intro: promoted
        ? `Hi ${name}, a spot opened up and you've been promoted from the waitlist. Your ticket for <strong>${title}</strong> is now <strong>confirmed</strong>.`
        : `Hi ${name}, your spot at <strong>${title}</strong> is confirmed. Show this QR code at the door.`,
      body: `<tr><td align="center" style="padding:20px 24px 4px"><img src="cid:ticket-qr" width="220" height="220" alt="QR code for ticket ${esc(reg.ticket_code)}" style="display:block;border:1px solid #e3e9f2;border-radius:12px"></td></tr>
<tr><td align="center" style="padding:6px 24px 16px;font-family:Consolas,Menlo,monospace;font-size:16px;font-weight:700;letter-spacing:1px;color:#0b1f3a">${esc(reg.ticket_code)}</td></tr>
<tr><td style="padding:4px 24px 12px">${detailsTable(reg, event)}</td></tr>
<tr><td style="padding:8px 24px 24px">${button(url, 'Open my ticket')}
<p style="margin:12px 0 0;font-size:12px;color:#6b7a8f">Or open this link: <a href="${esc(url)}" style="color:#0068ff">${esc(url)}</a></p></td></tr>`,
    }),
    text: `${promoted ? "A spot opened up and you're in!" : "You're registered!"}\n\n${event.title}\n${formatLongDate(event.starts_at)}, ${formatTimeRange(event.starts_at, event.ends_at)}\n${event.venue}\nAttendee: ${reg.full_name}\nTicket code: ${reg.ticket_code}\n\nOpen your ticket (with QR code): ${url}`,
  };
}
