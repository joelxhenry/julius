import { app } from 'electron';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../database/schema';
import { ConfigManager } from '../config/ConfigManager';
import { MachineService } from '../services/MachineService';
import { runUpdateCheck } from '../updater/AutoUpdater';

/** How often this machine reports itself in and checks for pending commands. */
const HEARTBEAT_INTERVAL_MS = 30 * 1000;

/**
 * Reports this machine's presence to the shared database and executes any
 * command the host has queued for it (e.g. a remote "check for updates").
 * There is no network channel between installs — the shared database is the
 * only thing every machine can see — so presence and remote commands are
 * both done by polling it on a short interval.
 *
 * Needs the live Drizzle connection, so it's started in `registerDataHandlers()`
 * and stopped in `removeDataHandlers()` (src/main/ipc/handlers.ts), unlike
 * BackupScheduler which runs independently of the DB connection lifecycle.
 */
export class MachineHeartbeatScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private db: NodePgDatabase<typeof schema>) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), HEARTBEAT_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const configManager = new ConfigManager();
      const role = configManager.getRole();
      if (!role) return;

      const identity = configManager.getMachineIdentity();
      const service = new MachineService(this.db);

      await service.upsertHeartbeat({
        machineId: identity.machineId,
        machineName: identity.machineName,
        role,
        appVersion: app.getVersion(),
      });

      const pending = await service.getPendingCommands(identity.machineId);
      for (const command of pending) {
        if (command.commandType === 'check_update') {
          const { status } = runUpdateCheck(false);
          await service.completeCommand(command.id, status.state);
        } else {
          await service.completeCommand(command.id, 'Unknown command type');
        }
      }
    } catch (err) {
      console.error('[MachineHeartbeatScheduler] Heartbeat error:', err);
    } finally {
      this.running = false;
    }
  }
}
