import { pgTable, serial, varchar, timestamp, index } from 'drizzle-orm/pg-core';

// MACHINES table - presence tracking for every install that has ever
// reported in. Each machine upserts its own row on a heartbeat interval so
// the host can tell which machines are currently online.
export const machines = pgTable('machines', {
  id: serial('id').primaryKey(),

  machineId: varchar('machine_id', { length: 64 }).notNull().unique(),
  machineName: varchar('machine_name', { length: 120 }).notNull(),
  // 'host' | 'client'
  role: varchar('role', { length: 10 }).notNull(),
  appVersion: varchar('app_version', { length: 20 }),

  lastSeenAt: timestamp('last_seen_at').notNull().defaultNow(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (table) => [
  index('idx_machines_last_seen').on(table.lastSeenAt),
]);

// MACHINE_COMMANDS table - a command queue the host writes to and each
// target machine polls on its own heartbeat tick, since there is no direct
// network channel between installs (only the shared database).
export const machineCommands = pgTable('machine_commands', {
  id: serial('id').primaryKey(),

  targetMachineId: varchar('target_machine_id', { length: 64 }).notNull(),
  // 'check_update'
  commandType: varchar('command_type', { length: 30 }).notNull(),
  // 'pending' | 'completed' | 'failed'
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  resultMessage: varchar('result_message', { length: 255 }),

  createdAt: timestamp('created_at').notNull().defaultNow(),
  completedAt: timestamp('completed_at'),
}, (table) => [
  index('idx_machine_commands_target_status').on(table.targetMachineId, table.status),
]);

// Export types
export type Machine = typeof machines.$inferSelect;
export type InsertMachine = typeof machines.$inferInsert;
export type MachineCommand = typeof machineCommands.$inferSelect;
export type InsertMachineCommand = typeof machineCommands.$inferInsert;
