import { BaseController } from './BaseController';
import { MachineService, MachineWithCurrentUser } from '../services/MachineService';

/** A machine is considered offline if it hasn't heartbeated in this long (3x the 30s interval). */
const OFFLINE_THRESHOLD_MS = 90 * 1000;

export interface MachineListItem extends MachineWithCurrentUser {
  online: boolean;
}

export class MachineController extends BaseController<MachineService> {
  constructor(service: MachineService) {
    super(service);
  }

  async listMachines() {
    try {
      const machines = await this.service.listWithCurrentUser();
      const now = Date.now();
      const items: MachineListItem[] = machines.map((m) => ({
        ...m,
        online: now - m.lastSeenAt.getTime() < OFFLINE_THRESHOLD_MS,
      }));
      return this.wrapSuccess(items);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async triggerUpdateCheck(targetMachineId: string) {
    try {
      const command = await this.service.enqueueCommand(targetMachineId, 'check_update');
      return this.wrapSuccess(command);
    } catch (error) {
      return this.handleError(error);
    }
  }
}
