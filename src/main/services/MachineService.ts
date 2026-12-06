import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, isNull, asc } from 'drizzle-orm';
import * as schema from '../database/schema';
import { BaseService } from './BaseService';
import { MachineRole } from '../config/types';

export interface MachineWithCurrentUser extends schema.Machine {
  currentUser: string | null;
}

/**
 * Tracks which machines have reported in (heartbeats) and the command queue
 * the host uses to ask a specific machine to do something (e.g. check for
 * updates) — the shared database is the only channel between installs, so
 * presence and commands are both done by polling it.
 */
export class MachineService extends BaseService<
  typeof schema.machines,
  schema.Machine,
  schema.InsertMachine
> {
  constructor(db: NodePgDatabase<typeof schema>) {
    super(db, schema.machines);
  }

  async upsertHeartbeat(data: {
    machineId: string;
    machineName: string;
    role: MachineRole;
    appVersion: string;
  }): Promise<void> {
    await this.db
      .insert(schema.machines)
      .values(data)
      .onConflictDoUpdate({
        target: schema.machines.machineId,
        set: {
          machineName: data.machineName,
          role: data.role,
          appVersion: data.appVersion,
          lastSeenAt: new Date(),
        },
      });
  }

  /** All known machines, with whoever's currently logged in on each (if anyone). */
  async listWithCurrentUser(): Promise<MachineWithCurrentUser[]> {
    const machines = await this.db
      .select()
      .from(schema.machines)
      .orderBy(asc(schema.machines.machineName));

    const openSessions = await this.db
      .select({
        machineId: schema.userSessions.machineId,
        employeeName: schema.userSessions.employeeName,
      })
      .from(schema.userSessions)
      .where(isNull(schema.userSessions.logoutAt));

    const currentUserByMachine = new Map<string, string>();
    for (const session of openSessions) {
      if (session.machineId && session.employeeName) {
        currentUserByMachine.set(session.machineId, session.employeeName);
      }
    }

    return machines.map((machine) => ({
      ...machine,
      currentUser: currentUserByMachine.get(machine.machineId) ?? null,
    }));
  }

  async enqueueCommand(targetMachineId: string, commandType: string): Promise<schema.MachineCommand> {
    const results = await this.db
      .insert(schema.machineCommands)
      .values({ targetMachineId, commandType })
      .returning();
    return results[0];
  }

  async getPendingCommands(machineId: string): Promise<schema.MachineCommand[]> {
    return this.db
      .select()
      .from(schema.machineCommands)
      .where(
        and(
          eq(schema.machineCommands.targetMachineId, machineId),
          eq(schema.machineCommands.status, 'pending')
        )
      );
  }

  async completeCommand(id: number, resultMessage?: string): Promise<void> {
    await this.db
      .update(schema.machineCommands)
      .set({ status: 'completed', completedAt: new Date(), resultMessage })
      .where(eq(schema.machineCommands.id, id));
  }
}
