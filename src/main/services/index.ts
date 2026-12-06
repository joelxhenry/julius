export * from './types';
export * from './BaseService';

// Reference/Lookup Services
export { BranchService } from './BranchService';
export { CategoryService, type CategoryQueryParams } from './CategoryService';

// Master Data Services
export { ClientService, type ClientQueryParams } from './ClientService';
export { SupplierService, type SupplierQueryParams } from './SupplierService';
export { EmployeeService, type EmployeeQueryParams, type AuthResult } from './EmployeeService';

// Inventory Services
export { InventoryService, type InventoryQueryParams } from './InventoryService';
export {
  ProductListService,
  type ProductListWithCount,
  type ProductListWithItems,
  type AddItemInput,
  type AddItemResult,
  type CreateListInput,
} from './ProductListService';
export { VariantService, type VariantQueryParams, type VariantWithInventory } from './VariantService';
export { InventoryAlternateService } from './InventoryAlternateService';
export { InventoryTransactionService, type InventoryTransactionQueryParams } from './InventoryTransactionService';
export { InventoryReceivingService } from './InventoryReceivingService';
export {
  GoodsReceivalService,
  type ReceivalQueryParams,
  type PostReceivalInput,
  type ReceivalLineInput,
  type ReceivalHeaderInput,
} from './GoodsReceivalService';
export { ReceivalImportService } from './ReceivalImportService';
export { ImageStorageService, type SaveImageResult } from './ImageStorageService';
export { InventoryImageService, type UploadImageParams, type UploadImageResult, type ImageWithBase64 } from './InventoryImageService';

// Document Services
export { InvoiceService, type InvoiceQueryParams, type IssueInvoiceParams } from './InvoiceService';
export { QuotationService, type QuotationQueryParams } from './QuotationService';
export { CreditNoteService, type CreditNoteQueryParams } from './CreditNoteService';
export { DocumentLineItemService, type DocumentLineItemQueryParams } from './DocumentLineItemService';
export { BillService, type BillQueryParams } from './BillService';
export { BusinessExpenseService, type BusinessExpenseQueryParams } from './BusinessExpenseService';

// Credit & Search Services
export { CreditCheckService, type CreditCheckResult, type CreditIssue, type ArrearsInfo } from './CreditCheckService';
export { SpotlightService, type SpotlightResult, type SpotlightSearchParams } from './SpotlightService';

// Payment Services
export { PaymentService, PaymentMethodService, type PaymentQueryParams, type PaymentDocumentType } from './PaymentService';
export { GctPaymentService, type GctPaymentQueryParams } from './GctPaymentService';

// Employee Services
export { EmployeeAttendanceService, type AttendanceQueryParams } from './EmployeeAttendanceService';
export { EmployeeShiftsService } from './EmployeeShiftsService';

// Print Service
export { PrintService, type PrintResult } from './PrintService';

// Report Service
export { ReportService } from './ReportService';

// Access Overrides (permission audit)
export { AccessOverrideService, type AccessOverrideQueryParams } from './AccessOverrideService';

// User Sessions (System User Tracking — login/logout log)
export { UserSessionService, type UserSessionQueryParams } from './UserSessionService';

// Error Logging (global error log + sanitization helpers)
export { ErrorLogService, type ErrorLogQueryParams } from './ErrorLogService';
export { sanitizeError, recordError, reportError, type SanitizedError } from './errorSanitizer';

// Machines (presence + remote command queue for the Machines dashboard)
export { MachineService, type MachineWithCurrentUser } from './MachineService';

// RBAC Roles
export { RoleService } from './RoleService';

// System Settings
export {
  SystemSettingsService,
  SystemSettingKeys,
  SystemSettingGroups,
  type SystemSettingKey,
  type SystemSettingGroup,
} from './SystemSettingsService';
