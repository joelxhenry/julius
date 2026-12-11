import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, like, or, ilike, desc, count, and, sql, gte, lte, sum, isNotNull } from 'drizzle-orm';
import * as schema from '../database/schema';
import { BaseService } from './BaseService';
import { PaginatedResult } from './types';
import { escapeLikeWildcards } from './searchUtils';
import crypto from 'crypto';

const DEFAULT_PASSWORD = '0000';
const MIN_PASSWORD_LENGTH = 4;
const SCRYPT_PREFIX = 'scrypt';
const SCRYPT_KEYLEN = 64;

// Failed-login lockout: in-memory per-username counter. Resets on success or
// after the window expires. Good enough for a single-process desktop app -
// it doesn't need to survive a restart to stop a password-guessing attempt.
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 30_000;
const failedAttempts = new Map<string, { count: number; lockedUntil: number }>();

function legacyHashPassword(password: string): string {
  return crypto.createHash('sha256').update(password).digest('hex');
}

// Salted, slow hash for new/rotated passwords. Format: scrypt$<salt-hex>$<hash-hex>.
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `${SCRYPT_PREFIX}$${salt}$${hash}`;
}

// Accepts the new scrypt format (timing-safe) and, for accounts not yet
// migrated, the legacy unsalted sha256 hash - no plaintext-equality branch.
function verifyPassword(password: string, stored: string): boolean {
  if (stored.startsWith(`${SCRYPT_PREFIX}$`)) {
    const [, salt, hashHex] = stored.split('$');
    if (!salt || !hashHex) return false;
    const candidate = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(hashHex, 'hex');
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  }
  return legacyHashPassword(password) === stored;
}

function isLegacyHash(stored: string): boolean {
  return !stored.startsWith(`${SCRYPT_PREFIX}$`);
}

export interface EmployeeQueryParams {
  page?: number;
  pageSize?: number;
  search?: string;
  salespersonOnly?: boolean;
  activeOnly?: boolean;
  roleId?: number | null;
}

// Safe employee type without sensitive fields
export type SafeEmployee = Omit<schema.Employee, 'passwordHash'>;

export interface AuthResult {
  success: boolean;
  employee?: SafeEmployee;
  error?: string;
  requiresPasswordChange?: boolean;
}

export class EmployeeService extends BaseService<
  typeof schema.employees,
  schema.Employee,
  schema.InsertEmployee
> {
  constructor(db: NodePgDatabase<typeof schema>) {
    super(db, schema.employees);
  }

  /**
   * Generate a unique random employee code (e.g., A7X9K2)
   * Uses uppercase letters and numbers, 6 characters long
   */
  async generateNextCode(): Promise<string> {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excluded I, O, 0, 1 to avoid confusion
    const codeLength = 6;
    const maxAttempts = 10;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      // Generate random code
      let code = '';
      for (let i = 0; i < codeLength; i++) {
        const randomIndex = crypto.randomInt(0, chars.length);
        code += chars[randomIndex];
      }

      // Check if code already exists
      const existing = await this.db
        .select({ code: schema.employees.code })
        .from(schema.employees)
        .where(ilike(schema.employees.code, code))
        .limit(1);

      if (existing.length === 0) {
        return code;
      }
    }

    // Fallback: use timestamp-based code if random generation fails
    const timestamp = Date.now().toString(36).toUpperCase().slice(-6);
    return timestamp;
  }

  async findPaginated(params: EmployeeQueryParams = {}): Promise<PaginatedResult<schema.Employee>> {
    const { page = 1, pageSize = 50, search, salespersonOnly, activeOnly, roleId } = params;
    const offset = (page - 1) * pageSize;

    const conditions = [];

    if (search && search.trim()) {
      const searchTerm = `%${escapeLikeWildcards(search.trim())}%`;
      conditions.push(
        or(
          ilike(schema.employees.firstName, searchTerm),
          ilike(schema.employees.lastName, searchTerm),
          ilike(schema.employees.code, searchTerm),
          ilike(schema.employees.username, searchTerm)
        )
      );
    }

    if (salespersonOnly) {
      conditions.push(eq(schema.employees.isSalesperson, true));
    }

    if (activeOnly) {
      conditions.push(eq(schema.employees.status, 'active'));
    }

    if (roleId != null) {
      conditions.push(eq(schema.employees.roleId, roleId));
    }

    const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

    const countResult = await this.db
      .select({ count: count() })
      .from(schema.employees)
      .where(whereCondition);

    const total = Number(countResult[0]?.count ?? 0);

    const data = await this.db
      .select()
      .from(schema.employees)
      .where(whereCondition)
      .orderBy(desc(schema.employees.id))
      .limit(pageSize)
      .offset(offset);

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async findByCode(code: string): Promise<schema.Employee | null> {
    // Exact (case-insensitive) match only: this backs the public Attendance
    // page, so a bare ilike pattern would let wildcards like "%" or "_" sign
    // in as whichever employee happens to sort first.
    const results = await this.db
      .select()
      .from(schema.employees)
      .where(sql`lower(${schema.employees.code}) = lower(${code.trim()})`)
      .limit(1);
    return results[0] || null;
  }

  async findByUsername(username: string): Promise<schema.Employee | null> {
    const results = await this.db
      .select()
      .from(schema.employees)
      .where(eq(schema.employees.username, username))
      .limit(1);
    return results[0] || null;
  }

  async findSalespeople(): Promise<schema.Employee[]> {
    return this.db
      .select()
      .from(schema.employees)
      .where(eq(schema.employees.isSalesperson, true));
  }

  async findActive(): Promise<schema.Employee[]> {
    return this.db
      .select()
      .from(schema.employees)
      .where(eq(schema.employees.status, 'active'));
  }

  async search(query: string): Promise<schema.Employee[]> {
    const searchTerm = `%${escapeLikeWildcards(query)}%`;
    return this.db
      .select()
      .from(schema.employees)
      .where(
        or(
          like(schema.employees.firstName, searchTerm),
          like(schema.employees.lastName, searchTerm),
          like(schema.employees.code, searchTerm),
          like(schema.employees.username, searchTerm)
        )
      );
  }

  async searchForSelect(
    query: string,
    limit = 20,
    activeOnly = true,
    requireUsername = false
  ): Promise<Array<Pick<schema.Employee, 'id' | 'code' | 'firstName' | 'lastName' | 'username' | 'status' | 'isSalesperson'>>> {
    const conditions = [];

    if (activeOnly) {
      conditions.push(eq(schema.employees.status, 'active'));
    }

    if (requireUsername) {
      conditions.push(isNotNull(schema.employees.username));
    }

    if (query && query.trim()) {
      const searchTerm = `%${escapeLikeWildcards(query.trim())}%`;
      conditions.push(
        or(
          ilike(schema.employees.firstName, searchTerm),
          ilike(schema.employees.lastName, searchTerm),
          ilike(schema.employees.code, searchTerm),
          ilike(schema.employees.username, searchTerm)
        )
      );
    }

    const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

    // Narrow projection: this feeds picker dropdowns in the renderer, so
    // sensitive columns (passwordHash, permissions, accessCodes) never leave the main process.
    return this.db
      .select({
        id: schema.employees.id,
        code: schema.employees.code,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
        username: schema.employees.username,
        status: schema.employees.status,
        isSalesperson: schema.employees.isSalesperson,
      })
      .from(schema.employees)
      .where(whereCondition)
      .orderBy(desc(schema.employees.id))
      .limit(limit);
  }

  async updatePassword(id: number, passwordHash: string): Promise<schema.Employee | null> {
    return this.update(id, { passwordHash });
  }

  async deactivate(id: number, endDate: string): Promise<schema.Employee | null> {
    return this.update(id, { endDate, status: 'inactive' });
  }

  async activate(id: number): Promise<schema.Employee | null> {
    return this.update(id, { endDate: null, status: 'active' });
  }

  async findByEmployeeCode(employeeCode: string): Promise<schema.Employee | null> {
    return this.findByCode(employeeCode);
  }

  async findByBranch(branchId: number): Promise<schema.Employee[]> {
    // Note: branchId filtering would require a branch relationship in the schema
    // For now, return all employees (this can be enhanced when branch support is added)
    return this.findAll();
  }

  async updatePermissions(id: number, permissions: Record<string, any>): Promise<schema.Employee | null> {
    return this.update(id, { permissions });
  }

  /** Assign (or clear, with null) an employee's RBAC role. */
  async assignRole(id: number, roleId: number | null): Promise<schema.Employee | null> {
    return this.update(id, { roleId });
  }

  /**
   * Resolve an employee's EFFECTIVE permissions for access control:
   * the assigned role's permissions, overlaid with any direct per-user
   * permissions, plus a full ADMIN grant when the role is super-admin.
   */
  async resolveEffectivePermissions(employee: {
    roleId?: number | null;
    permissions?: unknown;
  }): Promise<{ permissions: Record<string, boolean>; roleId: number | null; roleName: string | null; isSuperAdmin: boolean }> {
    const direct = (employee.permissions as Record<string, boolean>) || {};
    let rolePerms: Record<string, boolean> = {};
    let roleName: string | null = null;
    let isSuperAdmin = false;
    const roleId = employee.roleId ?? null;

    if (roleId) {
      const roleRows = await this.db
        .select()
        .from(schema.roles)
        .where(eq(schema.roles.id, roleId))
        .limit(1);
      const role = roleRows[0];
      if (role) {
        rolePerms = (role.permissions as Record<string, boolean>) || {};
        roleName = role.name;
        isSuperAdmin = role.isSuperAdmin;
      }
    }

    // Direct overrides win over role defaults.
    const permissions = { ...rolePerms, ...direct };
    if (isSuperAdmin) permissions.ADMIN = true;

    return { permissions, roleId, roleName, isSuperAdmin };
  }

  /**
   * Attach resolved effective permissions (and roleName) to a safe employee
   * object returned by auth flows, so the renderer's permission checks work
   * off the role without any client-side role lookup.
   */
  async withEffectivePermissions<T extends { roleId?: number | null; permissions?: unknown }>(
    safeEmployee: T
  ): Promise<T & { roleName: string | null }> {
    const { permissions, roleName } = await this.resolveEffectivePermissions(safeEmployee);
    return { ...safeEmployee, permissions, roleName };
  }

  async authenticate(username: string, password: string): Promise<AuthResult> {
    const lockKey = username.toLowerCase();
    const lockState = failedAttempts.get(lockKey);
    const now = Date.now();
    if (lockState && lockState.lockedUntil > now) {
      const secondsLeft = Math.ceil((lockState.lockedUntil - now) / 1000);
      return {
        success: false,
        error: `Too many failed attempts. Try again in ${secondsLeft}s.`,
      };
    }

    const recordFailure = () => {
      const prev = failedAttempts.get(lockKey);
      const count = (prev?.count ?? 0) + 1;
      const lockedUntil = count >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0;
      failedAttempts.set(lockKey, { count, lockedUntil });
    };

    // Find employee by username
    const employee = await this.findByUsername(username);

    if (!employee) {
      recordFailure();
      return {
        success: false,
        error: 'Invalid username or password',
      };
    }

    // Check if employee is active
    if (employee.status !== 'active') {
      return {
        success: false,
        error: 'This account has been deactivated',
      };
    }

    // Verify password - no plaintext-equality branch: either the new salted
    // scrypt format or (for not-yet-migrated accounts) the legacy sha256 hash.
    if (!employee.passwordHash || !verifyPassword(password, employee.passwordHash)) {
      recordFailure();
      return {
        success: false,
        error: 'Invalid username or password',
      };
    }

    failedAttempts.delete(lockKey);

    // Transparently upgrade a legacy hash to the salted scheme now that we
    // have the plaintext password in hand.
    if (isLegacyHash(employee.passwordHash)) {
      await this.update(employee.id, { passwordHash: hashPassword(password) });
    }

    // Remove passwordHash from response
    const { passwordHash, ...employeeWithoutPassword } = employee;

    return {
      success: true,
      employee: await this.withEffectivePermissions(employeeWithoutPassword),
      requiresPasswordChange: employee.passwordHash === DEFAULT_PASSWORD,
    };
  }

  async updatePasswordSecure(id: number, newPassword: string): Promise<schema.Employee | null> {
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    }
    const hashedPassword = hashPassword(newPassword);
    return this.update(id, { passwordHash: hashedPassword });
  }

  // Export hash function for use elsewhere
  static hashPassword = hashPassword;

  // ==================== Activity Query Methods ====================

  /**
   * Get invoices created by an employee (as salesperson)
   */
  async getEmployeeInvoices(
    employeeId: number,
    params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}
  ): Promise<PaginatedResult<schema.Invoice>> {
    const { page = 1, pageSize = 20, startDate, endDate } = params;
    const offset = (page - 1) * pageSize;

    const conditions = [eq(schema.invoices.salespersonId, employeeId)];

    if (startDate) {
      conditions.push(gte(schema.invoices.invDate, startDate));
    }
    if (endDate) {
      conditions.push(lte(schema.invoices.invDate, endDate));
    }

    const whereCondition = and(...conditions);

    const countResult = await this.db
      .select({ count: count() })
      .from(schema.invoices)
      .where(whereCondition);

    const total = Number(countResult[0]?.count ?? 0);

    const data = await this.db
      .select()
      .from(schema.invoices)
      .where(whereCondition)
      .orderBy(desc(schema.invoices.invDate), desc(schema.invoices.id))
      .limit(pageSize)
      .offset(offset);

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Get quotations created by an employee (as salesperson)
   */
  async getEmployeeQuotations(
    employeeId: number,
    params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}
  ): Promise<PaginatedResult<schema.Quotation>> {
    const { page = 1, pageSize = 20, startDate, endDate } = params;
    const offset = (page - 1) * pageSize;

    const conditions = [eq(schema.quotations.salespersonId, employeeId)];

    if (startDate) {
      conditions.push(gte(schema.quotations.quoteDate, startDate));
    }
    if (endDate) {
      conditions.push(lte(schema.quotations.quoteDate, endDate));
    }

    const whereCondition = and(...conditions);

    const countResult = await this.db
      .select({ count: count() })
      .from(schema.quotations)
      .where(whereCondition);

    const total = Number(countResult[0]?.count ?? 0);

    const data = await this.db
      .select()
      .from(schema.quotations)
      .where(whereCondition)
      .orderBy(desc(schema.quotations.quoteDate), desc(schema.quotations.id))
      .limit(pageSize)
      .offset(offset);

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Get credit notes created by an employee (as salesperson)
   */
  async getEmployeeCreditNotes(
    employeeId: number,
    params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}
  ): Promise<PaginatedResult<schema.CreditNote>> {
    const { page = 1, pageSize = 20, startDate, endDate } = params;
    const offset = (page - 1) * pageSize;

    const conditions = [eq(schema.creditNotes.salespersonId, employeeId)];

    if (startDate) {
      conditions.push(gte(schema.creditNotes.crDate, startDate));
    }
    if (endDate) {
      conditions.push(lte(schema.creditNotes.crDate, endDate));
    }

    const whereCondition = and(...conditions);

    const countResult = await this.db
      .select({ count: count() })
      .from(schema.creditNotes)
      .where(whereCondition);

    const total = Number(countResult[0]?.count ?? 0);

    const data = await this.db
      .select()
      .from(schema.creditNotes)
      .where(whereCondition)
      .orderBy(desc(schema.creditNotes.crDate), desc(schema.creditNotes.id))
      .limit(pageSize)
      .offset(offset);

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Get payments processed by an employee
   */
  async getEmployeePayments(
    employeeId: number,
    params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}
  ): Promise<PaginatedResult<schema.Payment>> {
    const { page = 1, pageSize = 20, startDate, endDate } = params;
    const offset = (page - 1) * pageSize;

    const conditions = [eq(schema.payments.processedById, employeeId)];

    if (startDate) {
      conditions.push(gte(schema.payments.paymentDate, startDate));
    }
    if (endDate) {
      conditions.push(lte(schema.payments.paymentDate, endDate));
    }

    const whereCondition = and(...conditions);

    const countResult = await this.db
      .select({ count: count() })
      .from(schema.payments)
      .where(whereCondition);

    const total = Number(countResult[0]?.count ?? 0);

    const data = await this.db
      .select()
      .from(schema.payments)
      .where(whereCondition)
      .orderBy(desc(schema.payments.paymentDate), desc(schema.payments.id))
      .limit(pageSize)
      .offset(offset);

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Get attendance records for an employee
   */
  async getEmployeeAttendance(
    employeeId: number,
    params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}
  ): Promise<PaginatedResult<schema.EmployeeAttendance>> {
    const { page = 1, pageSize = 20, startDate, endDate } = params;
    const offset = (page - 1) * pageSize;

    const conditions = [eq(schema.employeeAttendance.employeeId, employeeId)];

    if (startDate) {
      conditions.push(gte(schema.employeeAttendance.logDate, startDate));
    }
    if (endDate) {
      conditions.push(lte(schema.employeeAttendance.logDate, endDate));
    }

    const whereCondition = and(...conditions);

    const countResult = await this.db
      .select({ count: count() })
      .from(schema.employeeAttendance)
      .where(whereCondition);

    const total = Number(countResult[0]?.count ?? 0);

    const data = await this.db
      .select()
      .from(schema.employeeAttendance)
      .where(whereCondition)
      .orderBy(desc(schema.employeeAttendance.logDate), desc(schema.employeeAttendance.id))
      .limit(pageSize)
      .offset(offset);

    return {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Get activity summary for an employee (counts and totals)
   */
  async getEmployeeActivitySummary(
    employeeId: number,
    params: { startDate?: string; endDate?: string } = {}
  ): Promise<{
    invoices: { count: number; totalAmount: number };
    quotations: { count: number; totalAmount: number };
    creditNotes: { count: number; totalAmount: number };
    payments: { count: number; totalAmount: number };
    attendance: { totalDays: number };
  }> {
    const { startDate, endDate } = params;

    // Build conditions for each type
    const buildDateConditions = <T>(
      dateField: any,
      employeeField: any
    ) => {
      const conditions = [eq(employeeField, employeeId)];
      if (startDate) conditions.push(gte(dateField, startDate));
      if (endDate) conditions.push(lte(dateField, endDate));
      return and(...conditions);
    };

    // Invoices summary
    const invoiceResult = await this.db
      .select({
        count: count(),
        totalAmount: sum(schema.invoices.total),
      })
      .from(schema.invoices)
      .where(buildDateConditions(schema.invoices.invDate, schema.invoices.salespersonId));

    // Quotations summary
    const quotationResult = await this.db
      .select({
        count: count(),
        totalAmount: sum(schema.quotations.total),
      })
      .from(schema.quotations)
      .where(buildDateConditions(schema.quotations.quoteDate, schema.quotations.salespersonId));

    // Credit notes summary
    const creditNoteResult = await this.db
      .select({
        count: count(),
        totalAmount: sum(schema.creditNotes.total),
      })
      .from(schema.creditNotes)
      .where(buildDateConditions(schema.creditNotes.crDate, schema.creditNotes.salespersonId));

    // Payments summary
    const paymentResult = await this.db
      .select({
        count: count(),
        totalAmount: sum(schema.payments.amount),
      })
      .from(schema.payments)
      .where(buildDateConditions(schema.payments.paymentDate, schema.payments.processedById));

    // Attendance summary - count distinct days
    const attendanceConditions = [eq(schema.employeeAttendance.employeeId, employeeId)];
    if (startDate) attendanceConditions.push(gte(schema.employeeAttendance.logDate, startDate));
    if (endDate) attendanceConditions.push(lte(schema.employeeAttendance.logDate, endDate));

    const attendanceResult = await this.db
      .select({ count: sql<number>`COUNT(DISTINCT ${schema.employeeAttendance.logDate})` })
      .from(schema.employeeAttendance)
      .where(and(...attendanceConditions));

    return {
      invoices: {
        count: Number(invoiceResult[0]?.count ?? 0),
        totalAmount: Number(invoiceResult[0]?.totalAmount ?? 0),
      },
      quotations: {
        count: Number(quotationResult[0]?.count ?? 0),
        totalAmount: Number(quotationResult[0]?.totalAmount ?? 0),
      },
      creditNotes: {
        count: Number(creditNoteResult[0]?.count ?? 0),
        totalAmount: Number(creditNoteResult[0]?.totalAmount ?? 0),
      },
      payments: {
        count: Number(paymentResult[0]?.count ?? 0),
        totalAmount: Number(paymentResult[0]?.totalAmount ?? 0),
      },
      attendance: {
        totalDays: Number(attendanceResult[0]?.count ?? 0),
      },
    };
  }
}
