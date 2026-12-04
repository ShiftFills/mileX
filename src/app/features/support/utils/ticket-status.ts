import { BadgeTone } from '@shared/components/badge/badge';

// CHANGED (new): a support ticket's TICKET_STATUS as shown on Help & Support (customer and seller) and on the Admin
// Help & Support screen (moved unchanged from the Help & Support page, so both screens name and colour it alike).

/**
 * The statuses an Admin can set (TICKET_STATUS of PUT support/status): Open, In Progress and Resolved. Only
 * "IN_PROGRESS" appears in the backend's examples; the other two are spelt the same way. Confirm them with the backend.
 */
// CHANGED (new)
export const TICKET_STATUSES: readonly string[] = ['OPEN', 'IN_PROGRESS', 'RESOLVED'];

/** TICKET_STATUS as words: "IN_PROGRESS" → "In Progress". */
export function ticketStatusLabel(status: string): string {
  return status
    ? status.toLowerCase().replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
    : 'Submitted';
}

/** The badge colour of a TICKET_STATUS (any other status is neutral). */
export function ticketTone(status: string): BadgeTone {
  const value = status.toUpperCase();
  if (/RESOLV|CLOS|COMPLET|DONE/.test(value)) return 'success';
  if (/REJECT|CANCEL|FAIL/.test(value)) return 'danger';
  if (/PROGRESS|PENDING|HOLD|REVIEW|WAIT/.test(value)) return 'warning';
  if (/OPEN|NEW|SUBMIT/.test(value)) return 'info';
  return 'neutral';
}
