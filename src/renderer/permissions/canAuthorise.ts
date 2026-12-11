/**
 * Shared authorisation check used by every override/confirm modal that
 * verifies a second employee's credentials (Admin Override, Stock Override,
 * Access Code Confirm, Request Access, PIN Verification): ADMIN or the
 * specific permission code grants access.
 *
 * An employee with no permission map at all is NOT treated as an admin -
 * an empty map means no rights, not full access. Every account created
 * through the app gets an explicit permission map, so this only matters for
 * never-configured or corrupted rows, and "deny" is the safe default there.
 */
export function canAuthorise(permissions: Record<string, boolean> | null | undefined, code?: string): boolean {
  if (!permissions) return false;
  if (permissions.ADMIN === true || permissions.admin === true) return true;
  if (!code) return false;
  return permissions[code] === true;
}
