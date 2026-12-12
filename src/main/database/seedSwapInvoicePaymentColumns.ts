import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from './schema/index';

/**
 * One-time backfill for SALES-03 (also reported as MONEY-12): the Save & Pay
 * write path (InvoiceService) used to store the payment method code in
 * `paymentDesc` and the free-text note in `paymentDesc2` - the opposite of
 * every other write path (Record Payment, void, refund, cash-out), which
 * store the note/label in `paymentDesc` and the method code in `paymentDesc2`.
 * That's also the convention the UI reads (PaymentHistoryCard prefers
 * `paymentDesc2` as the method).
 *
 * This swaps the two columns on `INVOICE` payment rows that still show the
 * old (reversed) pattern: `paymentDesc` holding an exact, active method code
 * while `paymentDesc2` does not. Idempotent - rows already in the correct
 * shape don't match the WHERE clause, so re-running is a no-op.
 */
export async function seedSwapInvoicePaymentColumns(db: NodePgDatabase<typeof schema>): Promise<void> {
  await db.execute(sql`
    UPDATE payments
    SET payment_desc = payment_desc2,
        payment_desc2 = payment_desc
    WHERE document_type = 'INVOICE'
      AND payment_desc IN (SELECT code FROM payment_methods)
      AND (payment_desc2 IS NULL OR payment_desc2 NOT IN (SELECT code FROM payment_methods))
  `);
}
