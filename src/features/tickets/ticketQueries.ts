import { query, transaction } from '../../shared/db/pool';
import { AppError, NotFoundError } from '../../shared/lib/errors';
import { parseTicketCode } from '../../shared/lib/tickets';
import { normalizeMobile } from '../../shared/lib/validation';
import { REGISTRATION_WITH_EVENT_SQL, cancelLockedRegistration, waitlistPosition } from '../../shared/registrations/rules';
import type { RegistrationRow, RegistrationWithEvent } from '../../shared/types';

/** Ticket page data for a private ticket link (/t/<token>). */
export async function getTicketByAccessToken(token: string): Promise<RegistrationWithEvent | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const { rows } = await query<RegistrationWithEvent>(`${REGISTRATION_WITH_EVENT_SQL} WHERE r.access_token = $1`, [token]);
  if (!rows[0]) return null;
  return { ...rows[0], position: await waitlistPosition(rows[0]) };
}

/**
 * Ticket lookup by code + email or mobile. Any mismatch (wrong code, wrong
 * email, forged code) returns null, so the page shows one generic
 * "Ticket not found" message that reveals nothing about other attendees.
 */
export async function lookupTicket(rawCode: string, rawContact: string): Promise<RegistrationRow | null> {
  const code = parseTicketCode(rawCode);
  const contact = rawContact.trim().toLowerCase();
  if (!code || !contact) return null;
  const { rows } = await query<RegistrationRow>('SELECT * FROM registrations WHERE ticket_code = $1', [code]);
  const reg = rows[0];
  if (!reg) return null;
  const emailMatch = reg.email.toLowerCase() === contact;
  const mobileMatch = /^\+?[\d\s().-]+$/.test(contact) && reg.mobile === normalizeMobile(contact);
  return emailMatch || mobileMatch ? reg : null;
}

/** Attendee cancels their own ticket; they must confirm the email on the ticket. */
export async function cancelOwnTicket(accessToken: string, email: string): Promise<RegistrationRow> {
  return transaction(async (client) => {
    const { rows } = await client.query<RegistrationRow>('SELECT * FROM registrations WHERE access_token = $1 FOR UPDATE', [accessToken]);
    const reg = rows[0];
    if (!reg) throw new NotFoundError('Ticket not found.');
    if (email.trim().toLowerCase() !== reg.email.toLowerCase()) {
      throw new AppError('That email does not match this ticket.', { fields: { email: 'Enter the email address you registered with.' } });
    }
    return cancelLockedRegistration(client, reg, null);
  });
}
