/**
 * Tracks which employee the main process currently considers signed in, so
 * IPC handlers can check a permission before acting instead of trusting
 * whatever the renderer sends. This mirrors the renderer's own session (one
 * employee per app window) rather than implementing multi-session auth -
 * the goal is to stop a casual bypass (DevTools, a crafted IPC call, a
 * hand-edited localStorage permissions map), not to withstand a user who
 * also has the database credentials every client already holds.
 */
export interface MainSession {
  employeeId: number;
  permissions: Record<string, boolean>;
}

let currentSession: MainSession | null = null;

export function setSession(session: MainSession | null): void {
  currentSession = session;
}

export function clearSession(): void {
  currentSession = null;
}

export function getSession(): MainSession | null {
  return currentSession;
}

/** ADMIN bypasses every check, matching the renderer's own hasPermission rule. */
export function hasPermission(code: string): boolean {
  if (!currentSession) return false;
  if (currentSession.permissions.ADMIN) return true;
  return !!currentSession.permissions[code];
}
