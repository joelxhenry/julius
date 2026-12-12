import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema/index';
import { CANONICAL_PAYMENT_TYPES, CANONICAL_METHOD_BY_TYPE } from '../../shared/constants/payments';

/**
 * Ensures the canonical payment methods (Cash, Bank Transfer, Cheque,
 * Credit/Debit Card, Store Credit) exist and are active in `payment_methods`.
 *
 * A background seeder used to do this on every startup but was removed after
 * its one-time legacy-data normalization had already run everywhere (see
 * repairPaymentMethods.ts). Without it, a database that never had these rows
 * seeded (e.g. provisioned before Store Credit was added) silently renders
 * every payment-method picker without Store Credit and "Use Max Credit"
 * stays unavailable, with no error anywhere. Runs on every startup; only
 * inserts/reactivates the canonical rows by code, never touches other rows.
 */
export async function seedPaymentMethods(db: NodePgDatabase<typeof schema>): Promise<void> {
  for (const type of CANONICAL_PAYMENT_TYPES) {
    const { code, name } = CANONICAL_METHOD_BY_TYPE[type];
    await db
      .insert(schema.paymentMethods)
      .values({ code, name, active: true })
      .onConflictDoUpdate({
        target: schema.paymentMethods.code,
        set: { name, active: true },
      });
  }
}
