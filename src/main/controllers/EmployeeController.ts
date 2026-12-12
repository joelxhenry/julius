import { BaseController } from './BaseController';
import { EmployeeService, EmployeeQueryParams } from '../services/EmployeeService';
import * as schema from '../database/schema';

export class EmployeeController extends BaseController<EmployeeService> {
  constructor(service: EmployeeService) {
    super(service);
  }

  /**
   * Every path that returns an employee row must go through this: passwordHash
   * must never reach the renderer, since any signed-in user can call these
   * channels and an exposed hash is a working credential (sign-in also
   * accepts the hash itself as the password).
   */
  private sanitize<T extends { passwordHash?: unknown } | null | undefined>(
    employee: T
  ): Omit<NonNullable<T>, 'passwordHash'> | null {
    if (!employee) return null;
    const { passwordHash, ...safe } = employee as any;
    return safe;
  }

  private sanitizeList<T extends { passwordHash?: unknown }>(employees: T[]): Array<Omit<T, 'passwordHash'>> {
    return employees.map((e) => this.sanitize(e)!);
  }

  async getAll() {
    try {
      const employees = await this.service.findAll();
      return this.wrapSuccess(this.sanitizeList(employees));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async generateNextCode() {
    try {
      const code = await this.service.generateNextCode();
      return this.wrapSuccess({ code });
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getPaginated(params: EmployeeQueryParams = {}) {
    try {
      const result = await this.service.findPaginated(params);
      return this.wrapSuccess({ ...result, data: this.sanitizeList(result.data) });
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getById(id: number) {
    try {
      const employee = await this.service.findById(id);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getByUsername(username: string) {
    try {
      const employee = await this.service.findByUsername(username);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getByEmployeeCode(employeeCode: string) {
    try {
      const employee = await this.service.findByEmployeeCode(employeeCode);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getByBranch(branchId: number) {
    try {
      const employees = await this.service.findByBranch(branchId);
      return this.wrapSuccess(this.sanitizeList(employees));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getActive() {
    try {
      const employees = await this.service.findActive();
      return this.wrapSuccess(this.sanitizeList(employees));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getSalespeople() {
    try {
      const salespeople = await this.service.findSalespeople();
      return this.wrapSuccess(this.sanitizeList(salespeople));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async search(query: string) {
    try {
      const employees = await this.service.search(query);
      return this.wrapSuccess(this.sanitizeList(employees));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async searchForSelect(query: string, limit = 20, activeOnly = true, requireUsername = false) {
    try {
      const employees = await this.service.searchForSelect(query, limit, activeOnly, requireUsername);
      return this.wrapSuccess(employees);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async create(data: schema.InsertEmployee) {
    try {
      if (!data.firstName?.trim() || !data.lastName?.trim()) {
        return { success: false, error: 'First name and last name are required' };
      }
      const employee = await this.service.create({
        ...data,
        firstName: data.firstName.trim(),
        lastName: data.lastName.trim(),
      });
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async update(id: number, data: Partial<schema.InsertEmployee>) {
    try {
      if (data.firstName !== undefined && !data.firstName?.trim()) {
        return { success: false, error: 'First name is required' };
      }
      if (data.lastName !== undefined && !data.lastName?.trim()) {
        return { success: false, error: 'Last name is required' };
      }
      const trimmed = {
        ...data,
        ...(data.firstName !== undefined ? { firstName: data.firstName.trim() } : {}),
        ...(data.lastName !== undefined ? { lastName: data.lastName.trim() } : {}),
      };
      const employee = await this.service.update(id, trimmed);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      // Resolve effective (role + direct) permissions, same as authenticate(),
      // so a profile/employee save doesn't hand back just the direct `{}` map
      // and collapse the signed-in user's sidebar to whatever that implies.
      const withPermissions = await this.service.withEffectivePermissions(this.sanitize(employee)!);
      return this.wrapSuccess(withPermissions);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async delete(id: number) {
    try {
      await this.service.delete(id);
      return this.wrapSuccess({ deleted: true });
    } catch (error) {
      return this.handleError(error);
    }
  }

  async authenticate(username: string, password: string) {
    try {
      const result = await this.service.authenticate(username, password);
      if (result.success) {
        return this.wrapSuccess({
          employee: result.employee,
        });
      }
      return { success: false, error: result.error };
    } catch (error) {
      return this.handleError(error);
    }
  }

  async updatePassword(id: number, newPassword: string) {
    try {
      const employee = await this.service.updatePasswordSecure(id, newPassword);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      // Don't return the passwordHash
      const { passwordHash, ...safeEmployee } = employee;
      return this.wrapSuccess(safeEmployee);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async deactivate(id: number, endDate: string) {
    try {
      const employee = await this.service.deactivate(id, endDate);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async activate(id: number) {
    try {
      const employee = await this.service.activate(id);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async updatePermissions(id: number, permissions: Record<string, any>) {
    try {
      const employee = await this.service.updatePermissions(id, permissions);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  async assignRole(id: number, roleId: number | null) {
    try {
      const employee = await this.service.assignRole(id, roleId);
      if (!employee) {
        return { success: false, error: 'Employee not found' };
      }
      return this.wrapSuccess(this.sanitize(employee));
    } catch (error) {
      return this.handleError(error);
    }
  }

  // ==================== Activity Methods ====================

  async getEmployeeInvoices(employeeId: number, params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}) {
    try {
      const result = await this.service.getEmployeeInvoices(employeeId, params);
      return this.wrapSuccess(result);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getEmployeeQuotations(employeeId: number, params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}) {
    try {
      const result = await this.service.getEmployeeQuotations(employeeId, params);
      return this.wrapSuccess(result);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getEmployeeCreditNotes(employeeId: number, params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}) {
    try {
      const result = await this.service.getEmployeeCreditNotes(employeeId, params);
      return this.wrapSuccess(result);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getEmployeePayments(employeeId: number, params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}) {
    try {
      const result = await this.service.getEmployeePayments(employeeId, params);
      return this.wrapSuccess(result);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getEmployeeAttendance(employeeId: number, params: { page?: number; pageSize?: number; startDate?: string; endDate?: string } = {}) {
    try {
      const result = await this.service.getEmployeeAttendance(employeeId, params);
      return this.wrapSuccess(result);
    } catch (error) {
      return this.handleError(error);
    }
  }

  async getEmployeeActivitySummary(employeeId: number, params: { startDate?: string; endDate?: string } = {}) {
    try {
      const result = await this.service.getEmployeeActivitySummary(employeeId, params);
      return this.wrapSuccess(result);
    } catch (error) {
      return this.handleError(error);
    }
  }
}
