# Remediation plan — Julius QA findings (.qa/01, .qa/02)

## Status (as of this write-up)

**Done:** Phase 0 (all 5 foundational fixes), Phase 1 (all 4 Critical findings), Phase 2 (all 26 High findings), and Phase 3 (all 35 Medium findings). See the ✅ markers below.
**Not started:** Phase 4 (Low, 33), Phase 5 (code-only verification).
**Not yet verified by running the app** — no Electron launch in this session, and `tsc` still can't run (the repo's pinned TypeScript 4.5.4 can't parse its own `@types/node`, a pre-existing issue). `npm run lint` was run before and after Phase 3: error count is unchanged (44 → 44), warning count is unchanged net of line-number shifts (every file that showed a textual diff was individually re-linted and confirmed byte-identical to baseline). Run the manual tests below before trusting this in production.
**Schema changes this phase** — two new migrations were generated (`npm run db:generate`) but **not applied** (no local Postgres connection available in this session; `npm run db:migrate` failed with ECONNREFUSED):
- `0035_dashing_patch.sql` — `quotations.status` (new column, backs SALES-18) + the still-pending `payments.voided_payment_id` from Phase 2 (MONEY-14).
- `0036_volatile_firelord.sql` — `inventory.archived_from_sku` (new column, backs GAP-14).
- Apply both (`npm run db:migrate` or let the app run its startup migration step) before this build can run against a real database. The MONEY-14 backfill note from Phase 2 still applies.
**New follow-ups from Phase 3** (not yet done):
- EMP-05's "check existing accounts for reliance on old behavior first" (Phase 2) is still outstanding — unrelated to this phase, carried over.
- GAP-16's full bills feature (create/pay UI, `/bills/:id` route) is still explicitly out of scope — only the id-vs-name lookup bug (T15) was fixed this phase.
- SALES-03's column-swap backfill (`seedSwapInvoicePaymentColumns`) runs automatically as a background seed on next startup — confirm it actually ran (check a known-affected payment's `payment_desc`/`payment_desc2`) before relying on Payment History being correct for old Save & Pay rows.
- GAP-14: if the production inventory table has old archived parts with suffixed skus predating this fix, their `archived_from_sku` will be null (no backfill was run) — Reactivate on those will just stay on the archived sku, not fail.

## Context

A six-pass QA review (`.qa/01-functionality.md`, `.qa/02-required-changes.md`) produced 99 confirmed findings (5 Critical, 26 High, 35 Medium, 33 Low), 14 code-only risks that were never reproduced in the running app, and 23 points the report explicitly flags as needing a product decision. The app is in active use by Julius Auto Parts counter staff and management, so the goals are: stop money/stock corruption and the security bypasses first, then restore broken core features, then clean up the rest — without a rewrite.

Per the owner's decisions: every "needs a decision" item proceeds using the report's own suggested fix as the default (flagged `[default]` below so it can be overridden later), and the security work (T1) targets *casual-misuse prevention* — permission checks added in the main process keyed off the session set at sign-in — not a credentials-off-the-client architecture change.

Confirmed accurate against the code at the time: `src/main/ipc/handlers.ts` (1282 lines), `src/main/services/EmployeeService.ts` (715 lines), `src/main/controllers/EmployeeController.ts` (279 lines) all exist and are consistent with the line ranges the report cites. Re-check exact line numbers before each remaining fix, since the report was written against a snapshot and the file has since drifted (more so now that Phase 0/1 have landed).

## Sequencing strategy

1. **Foundational utilities first** (Phase 0) — several themes are prerequisites other fixes depend on: the main-process session/permission map (T1) is needed before several High findings; the shared date helper (T5) is needed before touching any date display code again; the DB transaction wrapper (T12) is needed before several Sales fixes; the sanitizer (T2) and the LIKE-escape helper (T16) are small, used everywhere, and cheap to land early.
2. **Then Critical → High → Medium → Low**, grouped by theme where one change resolves several findings (resolving the theme once, not 99 times).
3. **Code-only risks (section 6)** get a verification step — reproduce first, then fix only if confirmed, to avoid speculative changes.
4. Each theme/finding below has a **Files**, **Change**, and **Manual test** — the test is what you personally click through afterward to confirm the fix, independent of any automated suite.

---

## Phase 0 — Foundational utilities ✅ done

### P0-A. Session + permission map in the main process (serves T1) ✅
**Files:** `src/main/ipc/handlers.ts`, `src/main/services/EmployeeService.ts` (authenticate), new `src/main/auth/sessionStore.ts`.
**Change:** On successful `AUTHENTICATE_EMPLOYEE`, the main process now stores the employee id/permissions (not just the renderer). Added a `requirePermission(code)` helper and gated: employee create/update/delete/password/permissions/role-assign, role create/update/delete, payment void, inventory update/stock/adjust-by-sku, invoice update, business expense create/delete.
**Manual test:** Sign in as a limited test role (view-only). Open DevTools console and call a write channel directly (e.g. `window.electron.invoke('db:update-employee', ...)` on your own record) that your role shouldn't have — confirm it now returns a permission error instead of succeeding. Then confirm the same action still works for an admin account.
**Not yet done:** read-only channels (employees, roles, reports, settings) are still ungated — only the write channels EMP-01 reproduced against were covered. Settings write channels also not yet gated.

### P0-B. Employee response sanitizer (T2) ✅
**Files:** `src/main/controllers/EmployeeController.ts` (`sanitize`/`sanitizeList` applied to every method returning employee rows).
**Change:** `passwordHash` is stripped from every employee response path (list, paginated, by id/username/code/branch, active, salespeople, search, create, update, deactivate/activate, updatePermissions, assignRole). `authenticate` and `updatePassword` already stripped it before this change.
**Manual test:** As any signed-in user, call `window.electron.invoke('db:get-employees')` in DevTools and inspect the JSON — confirm no row has a `passwordHash` field.
**Follow-up (not done):** rotate real employee passwords, since hashes were previously readable by any signed-in user.

### P0-C. Shared local-date helper (T5) ✅
**Files:** new `src/shared/utils/date.ts` (`parseLocalDateString`, `formatLocalDateString`); ~25 renderer display sites updated (Invoices, Payments, Credit Notes, Quotations, Clients, Suppliers, Product Lists, Receiving, print templates); write-side fixes in `InvoiceCreatePage.tsx`, `useInvoiceForm.ts` (CO-2), `GoodsReceivalPage.tsx`, `ProcessReturnModal.tsx` (CO-1), and main-process date stamps in `PaymentTransactionService.ts` (CO-4), `InvoiceService.ts`, `PaymentService.ts`, `QuotationService.ts`, `EmployeeAttendanceService.ts`, `EmployeeShiftsService.ts`, `InventoryTransactionService.ts`, `BulkStockUpdatePage.tsx`, `MassUpdatePage.tsx`, `InventoryDetailPage.tsx`, `EmployeeEditorPage.tsx`.
**Manual test:** On your machine, create an invoice today, open its detail page, the Payments list, a credit note from it, and a client statement — the date shown should match today's actual date in every one of those screens (this was the one-day-early bug).

### P0-D. DB transaction convention — confirmed already exists ✅
No new wrapper was built. `db.transaction()` is already used in `InvoiceService.createInvoiceWithPayment`, `GoodsReceivalService`, and `ProductListService`. The gap is that the plain "Issue" invoice path and return processing don't use it yet — that's GAP-03 and SALES-13 in Phase 2, still pending.

### P0-E. LIKE-wildcard escaping helper (T16) ✅
**Files:** new `escapeLikeWildcards` in `src/main/services/searchUtils.ts`, applied in `ClientService.ts` and `EmployeeService.ts` search/paginated/select methods. `EmployeeService.findByCode` (the Attendance code lookup) switched from `ilike` to an exact case-insensitive match.
**Also fixed while in these files:** MONEY-03 (Bad Credit Only / Taxable Only checkboxes were ignored — `ClientService.findPaginated` now honors them).
**Manual test:** On the public Attendance page, type `%` as a code — confirm "Invalid code" instead of opening a real employee. In Clients and Employees search, type `%` — confirm it returns no/normal results instead of the whole list. Tick "Bad Credit Only" on the Clients list — confirm it actually narrows.

---

## Phase 1 — Critical ✅ done

### 1. INV-06 — Bulk/Mass Stock Update write the wrong stock column ✅ `[default: variant quantity is authoritative]`
**Files:** `InventoryService.ts` (`updateStock` now writes the base variant's quantity in the same transaction as `inventory.quantity`; `searchForSelect` and `findLowStock` now read the base variant's quantity instead of the stale `inventory.quantity`).
**Manual test:** Bulk Stock Update a test part to a known quantity, Apply, then check the Inventory list, the part detail page, and the Adjust Stock dialog all show that same number. Repeat with Mass Update via a CSV.
**Not yet done:** the quantity write and the ledger (`CREATE_INVENTORY_TRANSACTION`) write are still two separate IPC calls, not one transaction (smaller instance of T12); INV-11 (duplicate rows in a Mass Update file) still unhandled; the ~23 already-diverged parts haven't been reconciled.

### 2. EMP-01 / SYS-04a — No server-side permission checks ✅ (resolved by P0-A)
**Manual test:** As a limited-role user, confirm you cannot (a) set anyone's role to Administrator, (b) reset another employee's password, (c) void a payment, (d) edit inventory cost/stock/invoices/expenses without the right permission — each should now return a permission error.
**Not yet done:** the Role select in the employee editor is still visually enabled for users without MANAGE_PERMISSIONS (UI-only follow-up; the handler itself is now protected regardless).

### 3. EMP-03 — Password hashes reach the renderer ✅ (resolved by P0-B)
**Manual test:** Same as P0-B's test, plus confirm `GET_EMPLOYEE_BY_CODE` (used by Attendance) also omits the hash.

### 4. GAP-01 — Double-click on "Record Payment" in Save & Pay creates two paid invoices ✅
**Files:** `InvoiceCreatePage.tsx` (synchronous ref guard on `handleCreateInvoiceWithPayment`, `submitting` prop threaded through), `PaymentEntryModal.tsx` (Record Payment button now shows `loading`/`disabled` while the parent's save is in flight).
**Manual test:** New invoice, Save & Pay, double-click "Record Payment" as fast as you can. Confirm only one invoice is created and stock dropped only once (check the Inventory list before/after).

---

## Phase 2 — High (26 findings) — ✅ done

Grouped by theme first, then standalone. All 26 findings landed; manual tests below are unrun (no Electron launch this session) — run them before trusting this in production, especially the money/stock ones.

### T6 — Mantine 8 API changes (INV-01, MONEY-07, SYS-02; also CO-1) ✅
**Files:** `InventoryDetailPage.tsx` (Adjust Stock Variant/Adjustment-Type selects, qty coerced with `Number()`), `CompactFormBar.tsx` (invoice date `DateInput` now parses the Mantine 8 string callback via `parseLocalDateString`), `TaxSettingsTab.tsx` (tax rate coerced with `Number()` wherever read), `PaymentEntryModal.tsx` (Record Payment method select).
**Change:** `allowDeselect={false}` added to the Selects that require a value; `DateInput` onChange now handles the string-or-Date union consistently; `NumberInput` values coerced with `Number()` before arithmetic/display.
**Manual test:** Adjust Stock → click the already-selected "Set to specific quantity" option again → set qty 3 → confirm stock is *set* to 3, not reduced by 3. New Invoice → change the invoice date via the calendar picker → Ctrl+S → confirm it saves. Settings → Tax → type `15.5` → confirm it's accepted, doesn't crash.
**Note:** `ProcessReturnModal.tsx`'s Return Date field was already fixed for this (CO-1) as a side effect of the P0-C date work.

### T13 — Return calculations (SALES-05, SALES-14, GAP-06 cause c) ✅
**Files:** `ProcessReturnModal.tsx` (`totals` memo and the step-3 invoice-totals recompute), `RECORD_INVOICE_PAYMENT` channel (reused).
**Change:** Tax is now computed per line using `item.isTaxable` (summing only taxable lines' amounts before applying the rate), both for the return-preview totals and for the remaining-invoice recompute after a partial return. On the credit-note return branch, `totalPaid` is now reduced by the credited amount (via the existing `RECORD_INVOICE_PAYMENT` channel with a negative amount) so status recomputes the same way a payment does.
**Manual test:** Invoice with one non-taxable line and one taxable line, paid in full. Return only the non-taxable line by Cash — confirm the refund equals the line's price with $0 tax reduction. Separately, return a line by Credit Note on a different paid invoice — confirm the invoice detail balance is correct (not negative) and the credit note plus remaining invoice balance together equal the original total.

### T14/T12 — SALES-13 (return stock not restored, says it is) ✅
**Files:** `ProcessReturnModal.tsx` (default qty rounded, restore failure now throws instead of `console.warn`, success toast only claims "Inventory restored" when it actually ran), `CreditNoteService.ts` (`restoreInventoryForCreditNote` wrapped in `this.db.transaction()`, missing-SKU case now throws instead of silently continuing).
**Manual test:** Process a return leaving the quantity field at its default (don't retype it) — confirm stock actually increases by that amount and the toast only claims success when it is true.

### T18 — Edit Invoice tax flag / locked-line editing (SALES-06, SALES-15, GAP-10) `[default: block line editing in edit mode rather than making edit recompute totals]` ✅
**Files:** `useInvoiceKeyboardShortcuts.ts` (new `isEditingInvoice` option gates Delete, Ctrl+Alt+D, Ctrl+T, Ctrl+Shift+P), `InvoiceCreatePage.tsx` (passes `isEditingInvoice: isEditing`; edit-mode save now sends recomputed `subTotal`/`tax`/`total` alongside `isTaxable`).
**Note:** row-level editing (quantity/discount/delete button) was already gated by the existing `readOnly={isEditing}` prop on `InvoiceLineItemsTable`; the gap was specifically the keyboard shortcuts bypassing it.
**Manual test:** Open an existing invoice for edit. Try Ctrl+Shift+P, Ctrl+Alt+D, and Delete on a line — confirm none of them do anything. Toggle GCT off and Save — confirm the detail page's Tax and Total actually change to match what was shown.

### T19 — Quotation conversion skips checks (SALES-19) ✅
**Files:** `QuotationDetailPage.tsx` (new credit-check + blocking-stock-check gates reusing `AdminOverrideModal`/`StockOverrideModal` before conversion proceeds; `CREATE_INVOICE_TRANSACTIONS` now called after line items are created, which previously never ran — conversions deducted no stock at all).
**Manual test:** Convert a quotation containing a part with insufficient stock, for a client with bad credit — confirm the same override prompts appear that would appear on a direct New Invoice, and that stock is actually deducted on the resulting invoice.

### Standalone High findings

| ID | Fix | Manual test |
|---|---|---|
| SALES-08 ✅ | `RecordPaymentModal.tsx`: `effectiveBalance` now equals `balanceDue` (derived from the refreshed invoice) instead of subtracting session-applied credits a second time | Apply a partial credit note to an invoice with a remaining balance; confirm the modal shows the correct non-zero balance due, not $0.00 |
| SALES-09 ✅ | `CreditNoteDetailPage.tsx`: `loadCreditNote` now reads `go` through a ref and depends only on `[id]`, breaking the re-render loop caused by `go`'s identity changing on every `TabContext` re-render | Open a credit note detail page and watch it for ~10s — confirm it stays stable (no flicker between content and spinner); try Cash Out / Refund and confirm the modal stays open long enough to use |
| SALES-02 ✅ `[default: use stored wholesale_price, fall back to cost×1.15 only when empty]` | `InventoryService.searchWithVariants` now returns `wholesalePrice`; `InvoiceCreatePage.tsx` uses it (falling back to cost×1.15 only when empty) and a new `handlePricingChange` reprices existing lines by refetching each SKU's current price/cost/wholesalePrice when the Retail/Wholesale toggle changes | Add a part with a Wholesale Price set, add it to a Wholesale invoice — confirm the line uses that stored price, not cost×1.15; toggle Retail→Wholesale with lines already added and confirm they reprice |
| MONEY-13 ✅ | `PaymentsPage.tsx` and `PaymentHistoryCard.tsx` now wrap their Void click handlers in `runWithPermission({ permissionCode: 'VOID_PAYMENT', ... })`, matching `PaymentDetailPage.tsx`'s existing gate | As a limited role, open the Payments list three-dot menu on a row — confirm Void now prompts for an override instead of voiding immediately |
| MONEY-14 ✅ | New `payments.voided_payment_id` column (self-referencing FK); `PaymentTransactionService.voidPayment` now matches an existing reversal by that id instead of by amount, and stamps it on the new reversal row. **Needs `npm run db:generate` + migrate, and a backfill of old void pairs, before relying on this against production data.** | Create two equal-amount payments on an invoice, void one, then void the other — confirm the second void succeeds (previously said "already voided") |
| INV-05 ✅ | `VariantService.delete` now throws `VariantHasHistoryError` when quantity ≠ 0 or any `inventoryTransactions` row references the variant; `InventoryDetailPage.tsx` adds a confirmation modal before calling delete | Try to delete a variant that has stock or adjustment history — confirm it's blocked with a message; delete one with no stock/history and confirm it still works with a confirmation step |
| INV-07 ✅ | `ReceivalImportService.parseFile` now reads via `fs.readFileSync` + `XLSX.read(buffer, { type: 'buffer' })` instead of `XLSX.readFile(path)` | Receive Parts → Import file → pick a real CSV/Excel file of parts → confirm the review modal opens instead of "Cannot access file" |
| INV-14 ✅ | `ProductListDetailPage.tsx`: `e.currentTarget.value` is read into a local `const` before the `setItemNotes` updater runs | Open a product list, click a part's note field, type a character — confirm it doesn't crash the page |
| SYS-23 ✅ | `EmployeeService.ts`: new salted `scrypt` hash (format `scrypt$salt$hash`) with transparent migration-on-login from the old unsalted sha256 hash; the `hash === password` plaintext-equality branch is gone; `updatePasswordSecure` rejects empty/<4-char passwords; a 5-strikes/30s in-memory lockout per username; the hard-coded `admin`/`0609` fallback is removed entirely (a real seeded admin account already exists via `seed.ts`) | Try 5+ wrong passwords in a row for one account — confirm a delay/lockout kicks in; try setting a 1-character or empty password — confirm it's rejected |
| GAP-08 ✅ | `AuthContext.tsx` now exposes raw `lastActivity`; `useIdleTimeout.ts`'s interval reads `lastActivity`/`idleTimeout` through refs and compares against `Date.now()` on every tick, instead of a `isSessionValid` snapshot that only updates when `AuthProvider` re-renders (which stops happening once the user goes idle) | Set a short idle timeout for testing, leave the app idle past it — confirm you're actually signed out automatically, not just on next reload |
| EMP-02 ✅ | Resolved as a side effect of EMP-04: `router/permissions.ts` already listed `MANAGE_PERMISSIONS` for `/employees/:id/permissions`; it just wasn't being enforced anywhere until EMP-04 wired `AppLayout` to actually check it | As a limited role, navigate to your own `#/employees/:id/permissions` — confirm access is denied |
| EMP-04 ✅ | `AppLayout.tsx`: route permission is now computed during render (`routeAccessDenied`) and gates `<Outlet/>`/`<TabContainer/>` directly so a denied route never paints, even briefly; the location-change effect redirects + shows "Access Denied" once auth has finished loading; `previousPathRef` now starts at `'/'` instead of the (possibly denied) initial path, and only ever tracks paths the user actually had access to | As a limited role, type a denied route in the hash and reload — confirm you never see the real page content, even briefly, and Esc doesn't leave you on it |
| EMP-05 ✅ `[default: empty permission map = no rights]` | New shared `canAuthorise(permissions, code)` in `src/renderer/permissions/canAuthorise.ts`, used by all 5 override/confirm modals (`RequestAccessModal`, `StockOverrideModal`, `AdminOverrideModal`, `AccessCodeConfirmModal`, `PinVerificationModal`) — none of them treat an empty/missing permission map as admin access anymore. **Not checked against the production employee table for accounts relying on the old behavior — do that before shipping.** | Create a test employee with zero permissions, try to use them as the authoriser in an override modal — confirm they're rejected |
| EMP-06 ✅ | `AuthContext.tsx`: `verifyCredentials` is now pure (verify + return only); a new `signIn(employee)` is the only function that mutates the session. `PinVerificationModal` takes a new `establishesSession` prop (default `true`) and calls `signIn` only when true; `InvoicesPage.tsx`/`QuotationsPage.tsx`'s "Salesperson Verification" usage passes `establishesSession={false}` so picking a salesperson never swaps the signed-in session | Sign in as user A, reload a guarded page and authenticate as user B in the "Authentication Required" modal — confirm the session stays as A, not B |
| GAP-02 ✅ | `TargetTotalModal.tsx`: new `listPriceSubTotal` prop (undiscounted qty×unitPrice sum, passed from both `InvoiceCreatePage.tsx` and `QuotationCreatePage.tsx`) is now the basis for the discount-% formula instead of the already-discounted `currentSubTotal`; the computed discount is rounded to 2dp before being applied, not just before being displayed | On an invoice, apply a target total once, then apply a different target total again — confirm the final total matches what you typed |
| GAP-03 ✅ | `BulkDiscountModal.tsx`: an emptied field is tracked as `''` and rejected by `handleApply` (0–100 range validated) instead of silently reaching `onApply` as `undefined`/NaN; new `InvoiceService.createInvoiceIssued` wraps header + line items + stock deduction in one `db.transaction()`, exposed via a new `CREATE_INVOICE_ISSUED` channel that `InvoiceCreatePage.tsx`'s plain Issue path now calls instead of three separate round trips | Clear the Bulk Discount field entirely and apply — confirm you get an error message instead of a silent no-op. Issue a new invoice — confirm it still works end-to-end via the new single call |
| GAP-06 ✅ | `PrintService.buildClientStatementData`: the invoice loop now also skips `status === 'cancelled'` (previously only skipped archived) `[default: hide cancelled invoices entirely]` | Generate a Balance Statement for a client with a cancelled invoice in range — confirm the closing balance matches open invoices minus available credit, with the cancelled invoice having no effect |

---

## Phase 3 — Medium (35 findings) — ✅ done

Theme-level fixes first, then standalone table. All 35 findings landed; manual tests below are unrun (no Electron launch this session) — run them before trusting this in production.

### T8 — Create-only editors mapped to Edit routes (MONEY-02, INV-13) ✅
**Files:** `ClientsPage.tsx`, `SuppliersPage.tsx` — row "Edit" now fetches the full record (`GET_CLIENT`/`GET_SUPPLIER`) and opens the existing `ClientEditModal`/`SupplierEditModal` (same ones the detail pages use) instead of navigating to the broken `/edit` route.
**Manual test:** Clients list → row Edit → confirm it opens the client's actual current data for editing, not a blank "Add Client" form. Same for Suppliers.

### T9 — Generic error toast instead of field validation (INV-02, INV-16, MONEY-04, MONEY-20, SYS-07, SYS-09, SYS-16, SYS-20) ✅
**Files:** `errorSanitizer.ts` (shared Postgres-error-code mapper, used by every controller/handler): added 22001/22003 → friendly "too long"/"too large" messages, marked as safe (no "(Ref #n)" suffix); fixed a bug where any error object carrying a `.code` (including Node fs errors like ENOENT, not just Postgres codes) was being routed through the generic-message branch — non-PG codes now fall through to the message-based classification, which is what actually fixed SYS-20's "Unknown error" backup toast. `ProductListService.addItem`'s duplicate-detection now uses the same `extractCode` helper (was checking `error.code` directly, missing codes nested under `.cause`), fixing INV-16's duplicate-add message. Added `maxLength`/numeric `max` matching DB column limits to: Client (name, credit limit), Supplier (company), New Part (sku, descriptions, location, qty, cost/price/wholesale), Add Variant (same fields), Business Expense (payee, category, description, amount/tax), Employee (first/last name, username, title, department), Role (name, description), Product List title (both the detail page and the "create new list" modal).
**Manual test:** Pick 3 representative forms (New Part, New Client, New Expense) and try an over-length value in each — confirm a specific field error appears, not a generic "Ref #" toast. Add the same part to a list twice — confirm "Already on list" instead of a raw error. Point backup at a bad folder path — confirm the toast shows the real reason.

### T10 — Whitespace-only names accepted (MONEY-05, INV-12, SYS-06, INV-03) ✅
**Files:** `ClientEditorPage.tsx`/`ClientEditModal.tsx`, `SupplierEditorPage.tsx`/`SupplierEditModal.tsx`, `EmployeeEditorPage.tsx`, `NewPartModal.tsx` — form validators now reject `!value.trim()`; `ClientController`/`SupplierController`/`EmployeeController`/`InventoryController` also trim and reject blank names server-side (defense in depth, since the form isn't the only caller).
**Manual test:** Try creating a client, supplier, employee, and part each with a name of only spaces — confirm all four are rejected with a validation message.

### T15 — Handlers calling missing methods/columns (SALES-07, SALES-18, GAP-16/GAP-07) ✅
**Files:** `InvoiceService.archive` added (was missing entirely, matching `CreditNoteService.archive`'s existing pattern); `InvoiceDetailPage.tsx`/`QuotationDetailPage.tsx`'s Archive/Expire handlers now show an error toast on failure (both were silently swallowing `{success:false}` results with no `else` branch). Added `quotations.status` column via migration `[default: add status column rather than reusing an expiry date]` — `QuotationService.expire`/`.findByStatus`/`.findPaginated` already referenced this column, so it was a genuine schema gap (also meant the renderer's draft/sent/accepted Edit/Convert icons on the quotations list could never show, since `status` was always `undefined`). `BillService.findBySupplierId` added (joins through `suppliers.id` instead of comparing a number to the `supplier` varchar/name column) `[default: bills feature stays in scope — fix the id lookup; building the full create/pay UI is out of scope for this pass]`.
**Manual test:** Invoice detail → "..." → Archive Invoice → confirm it actually archives with a confirmation dialog. Quotation → "..." → Mark as Expired → confirm it updates and shows as expired. Supplier with bills → Bills tab → confirm bills now appear.

### Standalone Medium findings

| ID | Fix | Manual test |
|---|---|---|
| MONEY-18 ✅ `[default: exclude cancelled & archived from Sales report]` | `ReportService.getSalesSummary`: invoice and line-item-discount queries now exclude `status='cancelled'` and `isArchived=true` | Run the Sales Report over a range containing a cancelled invoice — confirm its total is excluded |
| GAP-05 ✅ | New `seedPaymentMethods.ts`, runs on every startup via `runSeeds` (critical path, not background): upserts the 5 canonical payment methods incl. `STORE_CREDIT` by code | Open Save & Pay on an invoice for a client with available credit — confirm "Store Credit" appears as a payment method option |
| INV-04 ✅ `[default: require the same admin override as sales do for negative stock]` | `InventoryDetailPage.tsx`: submitting an Adjust Stock that would go negative now opens the same `StockOverrideModal` sales uses (as a single-item list) instead of applying; an approved override resumes the adjustment | Try to subtract more stock than exists via Adjust Stock — confirm it's blocked by an admin-override prompt, not silently negative |
| INV-09/GAP-15 ✅ | `GoodsReceivalPage.tsx`: Unit Cost, New Price, and New Wholesale cells now track per-cell focus and only apply `fixedDecimalScale` while *not* focused, formatting on blur instead of every keystroke | Receive Parts → click into an existing Unit Cost value → type a new number → confirm it shows what you typed, and the typed value survives after posting |
| INV-11 ✅ | `MassUpdatePage.tsx`: a post-parse pass flags any part number appearing more than once in the file as `invalid` (duplicate) so only the first occurrence can apply; Make/Model values are now stored as a JSON array string via `arrayToJsonString` (same format the item editor uses), splitting the CSV cell on commas | Upload a Mass Update file listing the same part twice → confirm the second occurrence is flagged instead of applying both rows |
| SYS-03 ✅ | `EmployeeController.update` now returns `withEffectivePermissions(sanitize(employee))` (role + direct permissions merged, same as `authenticate()`) instead of the sanitized-but-unmerged row, so a Profile save no longer collapses the signed-in user's sidebar to whatever the direct `{}` permission map implies | Sign in as a limited user, edit your own Profile, Save → confirm your sidebar still shows the same items afterward (not collapsed to Home/Attendance) |
| SYS-08 ✅ (already resolved by Phase 2's EMP-06) | `AuthContext.signIn` (the only session-establishing path, used by both `login()` and the real sign-in modal) already calls `RECORD_USER_LOGIN` → `user_sessions`; verified in code, no further change needed | Sign in and out a few times, then check Settings → System → User Activity — confirm sessions are now recorded |
| SYS-14 ✅ | `DatabaseSettingsService.updateConfig`/`.testConnection`: a blank password now falls back to the stored one instead of overwriting/testing with empty; port validated 1–65535, `maxConnections` validated ≥1, both with thrown messages that surface via `reportError` | Settings → Database → leave password blank → Test Connection / Save and Reconnect → confirm it still connects instead of wiping the saved password |
| SYS-16 ✅ | `StorageSettingsTab.tsx` validator now checks `typeof value !== 'string'` before calling `.trim()` | Settings → Storage → LAN File Server with an empty path → Save → confirm a clear "path required" message instead of a crash |
| EMP-07 / EMP-08 ✅ | `SpotlightContext.tsx` filters search results by a type→permission map (`VIEW_INVOICES`/`VIEW_CLIENTS`/etc.) before displaying; `LandingPage.tsx`'s quick actions and the Dashboard card are now filtered by `getRoutePermission` instead of showing every option regardless of access. Reports page cards were already covered by Phase 2's EMP-04 route gating (no `VIEW_REPORTS` = can't open `/reports` at all) | As a limited role, use Spotlight (Ctrl+K) — confirm results are limited to what you can view; confirm the landing page's Quick Actions only show what you can actually open |
| SALES-03 ✅ | `InvoiceService`'s Save & Pay payment insert now uses `paymentDesc=notes, paymentDesc2=methodCode` (previously reversed) — matching `PaymentTransactionService`'s convention everywhere else and what `PaymentHistoryCard` actually reads (`paymentDesc2 \|\| paymentDesc` as the method). New background seed `seedSwapInvoicePaymentColumns` backfills existing `INVOICE` rows where the old reversed pattern is detected | Save & Pay a new invoice with Cash + a note → check Payment History shows "Cash" in Method and your note in Notes, not swapped |
| SALES-10 ✅ `[default: strict > at the limit, current invoice total counted]` | `CreditCheckService.checkClientCredit` takes a `pendingAmount` param added to the balance before the limit comparison; `InvoiceCreatePage.tsx`'s `continueIssueFlow`/`continuePayFlow` now re-check credit fresh (with the current invoice total) at submit time instead of trusting the stale check from client-selection time; `QuotationDetailPage.tsx`'s conversion check passes the quotation total the same way | Issue one invoice that alone exceeds a client's credit limit → confirm the override prompt appears on *that* invoice, not the next one |
| SALES-11 ✅ `[default: whole numbers only]` | `allowDecimal={false}` added to the invoice/quotation line-item quantity input (`InvoiceLineItemsTable.tsx`) and the return-quantity input (`ProcessReturnModal.tsx`, which already had `min=1`/`step=1`) | Try entering 1.5 as a quantity on an invoice line → confirm it's rejected, not silently accepted |
| SALES-20 ✅ | `QuotationCreatePage.tsx`: `clientName` now falls back to the typed `clientSearch` text (trimmed) when no saved client was selected | Create a quotation for a typed (non-saved) customer name → confirm the saved quotation shows that name, not "Walk-in Customer" |
| GAP-09 ✅ | `useKeyboardShortcuts.ts`: removed `Delete` from the keys exempted from the "typing in an input" guard (only `Escape` is exempted now) — the invoice page's Delete-line shortcut is registered through this same central dispatcher | Click into the invoice Reference field, press Delete → confirm it deletes a character, not opens "Delete Line Item" |
| GAP-11 ✅ | `TabContext.replaceCurrentTab` now checks `hasUnsavedChanges` on the active tab and shows the same "Unsaved Changes" confirm modal `closeTab` uses before replacing | Start a new invoice with a line, click a sidebar link (not Ctrl+click) → confirm you now get an "Unsaved Changes" prompt instead of silently losing the draft |
| GAP-12 ✅ | `InvoiceCreatePage.tsx`: when both a credit override and a stock override were granted on the same invoice, the one not carried on the invoice's own `adminOverrideBy*` columns is now also recorded as its own `access_overrides` row via `RECORD_ACCESS_OVERRIDE` | Trigger both a stock override and a credit override on the same invoice → confirm both approvals are recorded (check `access_overrides`) |
| GAP-13 ✅ | `InvoiceService.findPaginated` extended with `archivedOnly`/`sortField`/`sortDirection` (it already had `status`/`search`/pagination); `InvoicesPage.tsx` rewritten to call the existing `GET_INVOICES_PAGINATED` channel instead of the fixed-20-row `GET_RECENT_INVOICES` + client-side status filter, with real pagination and the Recent/All tab split collapsed into one unified, searchable, filterable list (same pattern as Clients/Suppliers) | On a list with >20 invoices, filter by a status → confirm the count matches the real total for that status, not just what's in the first 20 loaded |
| GAP-14 ✅ `[default: store original part number separately, restore it on Reactivate]` | New `inventory.archived_from_sku` column records the pre-archive sku when archiving; `InventoryService.activate` (Reactivate) restores it — along with the base variant's sku and any inventory_images rows — when that original sku hasn't since been reused by a different part; otherwise it just reactivates on the archived sku rather than collide. Also fixes CO-13 (variant sku staying out of sync after Reactivate) as a side effect. The `hasStock` check already read the variant quantity correctly (checks both `inventory.quantity` and the variant sum, not just a fast-path on the former) — no change needed there | Archive a part, then Reactivate it → confirm its part number is back to the original, and existing quotations/invoices still reference a number that resolves |
*(MONEY-03 removed from this list — already fixed in Phase 0-E.)*

---

## Phase 4 — Low (33 findings) — not started

Mostly independent one-line/one-file fixes. Grouped as a single table since each is small and self-contained — batch these in any order, or defer entirely if time is tight.

| ID | Fix | Manual test |
|---|---|---|
| SALES-04 | Round money once (integer cents or consistent decimal rounding), same function for display and storage | Create an invoice whose tax would float-round oddly (e.g. lines totaling values like 80.55×2) → confirm displayed tax equals stored tax |
| SALES-12 | Render the "Admin authorisation" paragraph as a `div`/`Text component="div"` instead of nesting a block in `<p>` | Trigger the Insufficient Stock modal → check DevTools console for the nesting warning (should be gone) |
| SALES-16 | Reload/refetch invoice state after a successful return | Fully return an invoice, stay on its detail page → confirm status updates to CANCELLED without needing a manual reload |
| SALES-17 | Add a tiebreaker (id or created-at) descending to the Recent tab sort | Open Invoices → Recent tab with same-day invoices → confirm newest-first order |
| GAP-19 | `Sidebar.tsx:59`: change label from Alt+N to Alt+I (or bind Alt+N) | Check the sidebar's New Invoice entry shows the shortcut that actually works |
| GAP-20 | Validate "has at least one line" before opening the password modal | New Invoice with no lines, press Ctrl+S → confirm the line-required message appears before any password prompt |
| GAP-21 `[default: decide a 0%-total invoice's status later; for now just add input validation]` | Clamp/validate bulk discount and target total edge inputs with visible messages | Try bulk discount 101 and target total 0 → confirm clear feedback instead of silent clamping |
| MONEY-05 | Trim/validate client name (shares fix with SYS-06/INV-12/INV-03 under T10) | Covered by T10's test |
| MONEY-06 `[default: leave as-is, no warning]` | No change planned — flagged for awareness only | n/a |
| MONEY-09 | Shares root cause with MONEY-14 — once payment id is stored on void rows, mark the original row and hide its Void action | Void a payment → confirm the original row now visibly shows "Voided" and no longer offers Void |
| MONEY-11 `[default: leave unsorted, remove the sort-cursor affordance from headers]` | Remove clickable styling from Clients list headers, or implement sorting — pick one | Visual check only |
| MONEY-16 | Re-test using the New Invoice button (not hash nav) first; if still reproducible, clear override state when a new form opens | Issue an override invoice, then open a fresh New Invoice via the button → confirm no stale "Admin Override Applied" banner |
| MONEY-19 | Round amount+tax to 2dp once, consistently | Enter 12.345 and 1.005 as amount/tax on a new expense → confirm the stored total is rounded consistently |
| INV-10 | Check for duplicate before `setRows`; move notification outside the updater | Add the same part twice on a receival → confirm only one toast |
| INV-16 | Map the duplicate-add DB error to "Already on list"; add `maxLength` to list title | Add a part already on a list → confirm a clear message, not a raw Ref # error |
| GAP-16/GAP-07 | Resolved by T15 (id lookup fix); full bill create/pay UI is a separate feature if wanted | Covered by T15's test |
| GAP-17 | Virtualize the inventory list or add pagination instead of unbounded infinite scroll | Filter to a large make (e.g. 800+ parts) and scroll to the end → confirm it doesn't progressively slow to a crawl |
| GAP-18 | Exclude archived parts from Quick Search, or add an ARCHIVED badge | Archive a part, search for it via Ctrl+K → confirm it's excluded or clearly marked |
| SYS-09 | Add `maxLength` + error message on role name | Enter a 300+ character role name → confirm a visible error, not silent failure |
| SYS-12 | Clear stale error state on input change/resubmit | Enter wrong current password on Profile, then correct it → confirm old error message disappears |
| SYS-13 | Remove the `console.log` in `EmployeeDetailPage.tsx:149` | Delete an employee, check console → confirm no record is printed |
| SYS-15 | Fix duplicate toast call; validate integers with a message instead of silently zeroing decimals | Change an Interface tab setting → confirm exactly one "Settings Saved" toast |
| SYS-17 `[default: keep technical details, just skip logging expected clock-in conflicts as errors]` | Suppress benign clock-in-conflict logging as errors | Check Error Logs after a normal clock-in — confirm it's not full of expected conflicts |
| SYS-19 | Fix wording/destination mismatch and countdown start value | Clock in/out and watch the success screen → confirm wording matches where it actually goes |
| SYS-20 | Pass the real (sanitized) error message through to the backup failure toast | Point backup at an invalid folder path → confirm the toast shows a real reason, not "Unknown error" |
| SYS-21 | Add a styled 404 page; don't open unknown routes as tabs | Navigate to a nonexistent route → confirm a styled "not found" page, no stray tab |
| SYS-22 `[default: delete the legacy page + its login() function rather than fixing the import]` | Remove `LoginPage.tsx` and the `login()` function in `AuthContext.tsx` it alone calls | Navigate to `#/login` → confirm no crash (route either gone or redirects home) |
| GAP-22 | Set a sensible `BrowserWindow` minimum size (e.g. 900×600); fix the floating alert overlapping the Amount column | Resize the app window small → confirm it won't go below the minimum and the invoice form stays usable |
| GAP-23 | Register (or guard) the `updates:get-version` handler | Restart the app, check the main-process log → confirm no "No handler registered" error |

*(SYS-11 and INV-03 removed from this list — already fixed in Phase 0; MONEY-10 removed — already fixed in Phase 0-E.)*

---

## Phase 5 — Verify code-only risks (section 6), fix only if confirmed — not started

These were found by reading the code but never reproduced. Spend an hour reproducing each with the steps below; only write a fix for the ones that actually reproduce. CO-5 and CO-13 are likely already resolved as side effects of this phase's SALES-11 and GAP-14 fixes respectively — worth a quick re-check rather than a fresh investigation.

| # | How to check | If confirmed, fix |
|---|---|---|
| CO-3 | Force a restore failure on a multi-line return, compare lines/totals/stock | Wrap in a transaction (part of SALES-13/T14) |
| CO-5 | Save an invoice with qty 1.5, check SALE rows and stock | Resolved by SALES-11's input constraint |
| CO-6 | Compare picker "Qty:" to list quantity after a sale + Bulk Update | Should already be resolved by the INV-06 fix — re-verify |
| CO-7 | Call `findLowStock` after a sale, compare to variant totals | Should already be resolved by the INV-06 fix — re-verify |
| CO-8 | Force the ledger insert to fail during Adjust Stock, check variant quantity | Wrap Adjust Stock's two calls in one transaction |
| CO-9 | In a **test** database only, read a hash via `GET_EMPLOYEES`, try signing in with it | Resolved by dropping the plaintext-equality branch in SYS-23 |
| CO-10 | In a test database, rename `admin`, try the default fallback sign-in | Resolved by removing/gating the fallback admin in SYS-23 |
| CO-11 | n/a — operational | Deactivate/delete leftover `zztest_*` accounts and roles before go-live |
| CO-13 | Archive then Reactivate a part, compare inventory vs. variant SKU | Fix alongside GAP-14 |
| CO-14 | Force the transactions call to fail after header+lines save | Part of GAP-03's fix (wrap plain Issue in a transaction) |

*(CO-1, CO-2, CO-4, CO-12 removed from this list — already fixed in Phase 0/1.)*

---

## Verification approach

- Every item above has its own manual test — run it right after that specific change lands, before moving to the next item. Don't batch 10 fixes and test once at the end; several of these (GAP-03, T19, T6) touch money/stock and are worth confirming individually.
- Use throwaway `ZZTEST-*`-style test data (clients, parts, employees) as the QA report did, not real records, especially for anything involving stock, payments, or credit.
- For the Critical/High security fixes already landed (P0-A, EMP-01/02, MONEY-13), test with two accounts side by side: a real admin and a deliberately limited test role, so you can confirm both "blocked when it should be" and "still works when it should."
- Before trusting Phase 0/1/2/3 in production: run the app, sign in with a limited role, and work through the manual tests listed under each ✅ item above — none of this was verified by running Electron, only by reading the code carefully.
- Before anything else: apply migrations `0035_dashing_patch.sql` and `0036_volatile_firelord.sql` (run `npm run db:migrate`, or let the app's startup migration step do it) — covers the still-pending `payments.voided_payment_id` (MONEY-14), plus this phase's `quotations.status` (SALES-18) and `inventory.archived_from_sku` (GAP-14). The app won't run correctly against a real database until these land.
- Now that Phase 3 has landed, pay particular attention to the Invoices list rewrite (GAP-13 — the Recent/All tabs were collapsed into one paginated+filterable view) and the Save & Pay payment-column swap (SALES-03 — changes what gets written for every new Cash/Card/etc. payment, plus a background-seed backfill of old rows) when re-testing Sales.
- Treat this as a multi-session effort — Phase 4 (Low) is a reasonable next delivery since nothing in it is data-corrupting on its own; Phase 5 (code-only risk verification) can follow.
