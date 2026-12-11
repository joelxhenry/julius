# Remediation plan — Julius QA findings (.qa/01, .qa/02)

## Status (as of this write-up)

**Done:** Phase 0 (all 5 foundational fixes) and Phase 1 (all 4 Critical findings). See the ✅ markers below.
**Not started:** Phase 2 (High, 26 findings), Phase 3 (Medium, 35), Phase 4 (Low, 33), Phase 5 (code-only verification).
**Not yet verified by running the app** — no Electron launch or working `tsc` in that session (the repo's pinned TypeScript 4.5.4 can't parse its own `@types/node`, a pre-existing issue). Run the manual tests below, especially for GAP-01 and INV-06, before trusting this in production.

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

## Phase 2 — High (26 findings) — not started

Grouped by theme first, then standalone.

### T6 — Mantine 8 API changes (INV-01, MONEY-07, SYS-02; also CO-1)
**Files:** `InventoryDetailPage.tsx:1312-1319,495-501` (Adjust Stock select), `CompactFormBar.tsx:151` (invoice date), `TaxSettingsTab.tsx:203`, plus an audit pass over other `Select`/`DateInput`/`NumberInput` usages (report calls out Record Payment's method select as another instance).
**Change:** `allowDeselect={false}` on Selects that require a value; convert the Mantine `DateInput` string callback to a Date (or keep as string and format consistently) with a `dateParser` for typed `DD/MM/YYYY`; coerce `NumberInput` values with `Number()` before arithmetic.
**Manual test:** Adjust Stock → click the already-selected "Set to specific quantity" option again → set qty 3 → confirm stock is *set* to 3, not reduced by 3. New Invoice → change the invoice date via the calendar picker → Ctrl+S → confirm it saves (previously failed silently). Settings → Tax → type `15.5` → confirm it's accepted, doesn't crash.
**Note:** `ProcessReturnModal.tsx`'s Return Date field was already fixed for this (CO-1) as a side effect of the P0-C date work.

### T13 — Return calculations (SALES-05, SALES-14, GAP-06 cause c)
**Files:** `ProcessReturnModal.tsx:172-173,266-268,283-325`.
**Change:** Compute tax reduction per line using `item.isTaxable`. On the credit-note return branch, reduce `totalPaid` by the credited amount and recompute status.
**Manual test:** Invoice with one non-taxable line and one taxable line, paid in full. Return only the non-taxable line by Cash — confirm the refund equals the line's price with $0 tax reduction. Separately, return a line by Credit Note on a different paid invoice — confirm the invoice detail balance is correct (not negative) and the credit note plus remaining invoice balance together equal the original total.

### T14/T12 — SALES-13 (return stock not restored, says it is)
**Files:** `ProcessReturnModal.tsx:131-133,240,352`, `CreditNoteService.ts:241-246`.
**Change:** Coerce the default return quantity to an integer before use; treat a restore failure as a real error (no "Inventory restored" toast on failure); wrap in a transaction.
**Manual test:** Process a return leaving the quantity field at its default (don't retype it) — confirm stock actually increases by that amount and the toast only claims success when it is true.

### T18 — Edit Invoice tax flag / locked-line editing (SALES-06, SALES-15, GAP-10) `[default: block line editing in edit mode rather than making edit recompute totals]`
**Files:** `InvoiceCreatePage.tsx:299-309,504,594-612`, `useInvoiceKeyboardShortcuts.ts:131-139`.
**Change:** Add an `isEditing` guard so Ctrl+Shift+P, Ctrl+Alt+D, Ctrl+T and Delete are inert in edit mode; send recomputed subTotal/tax/total when `isTaxable` changes on save.
**Manual test:** Open an existing invoice for edit. Try Ctrl+Shift+P, Ctrl+Alt+D, and Delete on a line — confirm none of them do anything. Toggle GCT off and Save — confirm the detail page's Tax and Total actually change to match what was shown.

### T19 — Quotation conversion skips checks (SALES-19)
**Files:** `QuotationDetailPage.tsx:386-412`.
**Change:** Route conversion through the same main-process steps as issuing an invoice directly (credit check, stock/archived-item check, create invoice, stock transactions) in one transaction.
**Manual test:** Convert a quotation containing a part with insufficient stock, for a client with bad credit — confirm the same override prompts appear that would appear on a direct New Invoice, and that stock is actually deducted on the resulting invoice.

### Standalone High findings

| ID | Fix | Manual test |
|---|---|---|
| SALES-08 | `RecordPaymentModal.tsx:78-83`: compute effective balance from refreshed invoice only, don't subtract session-applied credits twice | Apply a partial credit note to an invoice with a remaining balance; confirm the modal shows the correct non-zero balance due, not $0.00 |
| SALES-09 | Break the render loop: remove `go` from `loadCreditNote`'s dependency array (`CreditNoteDetailPage.tsx:176`) or stabilize `TabContext` callbacks via ref | Open a credit note detail page and watch it for ~10s — confirm it stays stable (no flicker between content and spinner); try Cash Out / Refund and confirm the modal stays open long enough to use |
| SALES-02 `[default: use stored wholesale_price, fall back to cost×1.15 only when empty]` | `InvoiceCreatePage.tsx:410`: read `wholesale_price` column; reprice existing lines when the Retail/Wholesale toggle changes | Add a part with a Wholesale Price set, add it to a Wholesale invoice — confirm the line uses that stored price, not cost×1.15; toggle Retail→Wholesale with lines already added and confirm they reprice |
| MONEY-13 | Use the same `VOID_PAYMENT` override gate as `PaymentDetailPage.tsx:111` in the Payments list row menu (`PaymentsPage.tsx:446-469,198-222`) and the invoice Payment History card (`PaymentHistoryCard.tsx:87-110`) — the handler itself is already gated via P0-A, this is the matching UI prompt | As a limited role, open the Payments list three-dot menu on a row — confirm Void now prompts for an override instead of voiding immediately |
| MONEY-14 | `PaymentTransactionService.ts:263-267`: store the original payment id on the void row; match reversals by id, not amount; backfill old void rows | Create two equal-amount payments on an invoice, void one, then void the other — confirm the second void succeeds (previously said "already voided") |
| INV-05 | Add a confirmation dialog; refuse variant delete when quantity ≠ 0 or ledger rows exist (`VariantService.ts:63-69`, `InventoryDetailPage.tsx:648`) | Try to delete a variant that has stock or adjustment history — confirm it's blocked with a message; delete one with no stock/history and confirm it still works with a confirmation step |
| INV-07 | `ReceivalImportService.ts:58`: read with `fs.readFileSync` and pass a buffer to `XLSX.read` instead of the ESM path-based read | Receive Parts → Import file → pick a real CSV/Excel file of parts → confirm the review modal opens instead of "Cannot access file" |
| INV-14 | `ProductListDetailPage.tsx:410`: read `e.currentTarget.value` into a local variable before the `setItemNotes` updater runs | Open a product list, click a part's note field, type a character — confirm it doesn't crash the page |
| SYS-23 | `EmployeeService.ts:22-32,316,386,347-351`: salted slow hash (bcrypt/scrypt/argon2) with migration-on-login; drop plaintext-equality branch; min length + reject empty; add lockout/backoff; remove or gate the hard-coded fallback admin | Try 5+ wrong passwords in a row for one account — confirm a delay/lockout kicks in; try setting a 1-character or empty password — confirm it's rejected |
| GAP-08 | `useIdleTimeout.ts:36-40`: read expiry from a ref/stored timestamp inside the interval callback instead of a stale captured boolean | Set a short idle timeout for testing, leave the app idle past it — confirm you're actually signed out automatically, not just on next reload |
| EMP-02 | `EmployeePermissionsPage.tsx:114`, route guard: add a MANAGE_PERMISSIONS check (the `ASSIGN_EMPLOYEE_ROLE` handler itself is already gated via P0-A) | As a limited role, navigate to your own `#/employees/:id/permissions` — confirm access is denied |
| EMP-04 | `AppLayout.tsx:82-94,61-66-79,255`: map routes to required permissions, check before rendering `<Outlet/>`; fix `previousPathRef` initial value; don't decide on a null `user` before auth load completes | As a limited role, type a denied route in the hash and reload — confirm you never see the real page content, even briefly, and Esc doesn't leave you on it |
| EMP-05 `[default: empty permission map = no rights]` | Shared `canAuthorise(permissions, code)` used by all 5 override modals (`RequestAccessModal.tsx:97`, `StockOverrideModal.tsx:105`, `AdminOverrideModal.tsx:91`, `AccessCodeConfirmModal.tsx:105`, `PinVerificationModal.tsx:74`); check existing accounts for reliance on the old behavior first | Create a test employee with zero permissions, try to use them as the authoriser in an override modal — confirm they're rejected |
| EMP-06 | `AuthContext.tsx:159`: split `verifyCredentials` (verify only, no `setUser`) from a separate `signIn` that does call `setUser`; `InvoicesPage.tsx:403` salesperson flow uses verify only | Sign in as user A, reload a guarded page and authenticate as user B in the "Authentication Required" modal — confirm the session stays as A, not B |
| GAP-02 | `TargetTotalModal.tsx:38-44`: compute the target percentage against the undiscounted list-price subtotal, not the already-discounted one; round displayed discount to 2dp | On an invoice, apply a target total once, then apply a different target total again — confirm the final total matches what you typed |
| GAP-03 | `BulkDiscountModal.tsx:49`: treat an empty field as 0, validate before posting; wrap the plain Issue path (header+lines+stock) in one transaction | Clear the Bulk Discount field entirely and apply, then Issue — confirm you get an error message and no invoice is created with 0 lines |
| GAP-06 | `PrintService.ts:1031-1032`: exclude cancelled (and archived) invoices from the statement debit total `[default: hide cancelled invoices entirely]` | Generate a Balance Statement for a client with a cancelled invoice in range — confirm the closing balance matches open invoices minus available credit, with the cancelled invoice having no effect |

---

## Phase 3 — Medium (35 findings) — not started

Theme-level fixes first, then standalone table.

### T8 — Create-only editors mapped to Edit routes (MONEY-02, INV-13)
**Files:** `componentMapper.tsx:97,107`, `ClientEditorPage.tsx`, `SupplierEditorPage.tsx`, or simpler: point `ClientsPage.tsx:243` / `SuppliersPage.tsx:243` row "Edit" at the existing working Edit modals instead of the broken route.
**Change:** Simplest correct fix: redirect the list row "Edit" action to the modal that already works, rather than rewriting the full-page editors to support an id param.
**Manual test:** Clients list → row Edit → confirm it opens the client's actual current data for editing, not a blank "Add Client" form. Same for Suppliers.

### T9 — Generic error toast instead of field validation (INV-02, INV-16, MONEY-04, MONEY-20, SYS-07, SYS-09, SYS-16, SYS-20)
**Files:** each form's input components (add `maxLength`/numeric bounds) + a shared Postgres-error-code mapper (22001 too long, 22003 out of range, 23505 duplicate) used by every save handler.
**Change:** Add input constraints matching DB column limits; map DB error codes to field-level messages instead of "Something unexpected happened".
**Manual test:** Pick 3 representative forms (New Part, New Client, New Expense) and try an over-length value in each — confirm a specific field error appears, not a generic "Ref #" toast.

### T10 — Whitespace-only names accepted (MONEY-05, INV-12, SYS-06, INV-03)
**Files:** `ClientEditorPage.tsx`, `SupplierEditorPage.tsx:81`, employee form, New Part form — trim in both the form validator and the service layer.
**Manual test:** Try creating a client, supplier, employee, and part each with a name of only spaces — confirm all four are rejected with a validation message.

### T15 — Handlers calling missing methods/columns (SALES-07, SALES-18, GAP-16/GAP-07)
**Files:** `InvoiceController.ts:142` (needs `InvoiceService.archive`), `QuotationService.ts:263-264` (needs a status column via migration) `[default: add status column rather than reusing an expiry date]`, `handlers.ts:921` + `BillService.ts:84-89` (query bills by id not name).
**Change:** Implement `InvoiceService.archive` (set `is_archived`, add a confirmation step and surface failures in the UI). Add the quotation status column and wire `expire()` to it. Fix the supplier-id-vs-name bug in the bills query `[default: bills feature stays in scope — fix the id lookup; building the full create/pay UI is out of scope for this pass, call it out separately if you want it built]`.
**Manual test:** Invoice detail → "..." → Archive Invoice → confirm it actually archives with a confirmation dialog. Quotation → "..." → Mark as Expired → confirm it updates and shows as expired. Supplier with bills → Bills tab → confirm bills now appear (if you want full bill creation/payment, flag that as a separate scoped feature, not covered here).

### Standalone Medium findings

| ID | Fix | Manual test |
|---|---|---|
| MONEY-18 `[default: exclude cancelled & archived from Sales report]` | `ReportService.ts:237-251`: exclude cancelled/archived invoices from the invoice query | Run the Sales Report over a range containing a cancelled invoice — confirm its total is excluded |
| GAP-05 | Add a migration/startup seeder ensuring canonical `payment_methods` rows exist incl. `STORE_CREDIT`; **check the production DB first** for whether this row is already missing (this is High if so) | Open Save & Pay on an invoice for a client with available credit — confirm "Store Credit" appears as a payment method option |
| INV-04 `[default: require the same admin override as sales do for negative stock]` | Guard `InventoryDetailPage.tsx:495-501`: require override when a subtract/set would go negative | Try to subtract more stock than exists via Adjust Stock — confirm it's blocked or requires override, not silently negative |
| INV-09/GAP-15 | `GoodsReceivalPage.tsx:898-963`: drop `fixedDecimalScale` while focused, format only on blur, keep `decimalScale={2}` | Receive Parts → click into an existing Unit Cost value → type a new number → confirm it shows what you typed, and the typed value survives after posting |
| INV-11 | Flag duplicate part rows in the Mass Update preview before applying; store Make/Model in the same format the editor uses | Upload a Mass Update file listing the same part twice → confirm it's flagged instead of applying both rows |
| SYS-03 | Strip `passwordHash` from the Profile save result (reuses P0-B); merge role-based permissions into the user object instead of overwriting with the raw update row | Sign in as a limited user, edit your own Profile, Save → confirm your sidebar still shows the same items afterward (not collapsed to Home/Attendance) |
| SYS-08 | Record session rows from the path real sign-in actually uses (ideally in main process after P0-A's authenticate step), not just the dead legacy `login()` | Sign in and out a few times, then check Settings → System → User Activity — confirm sessions are now recorded |
| SYS-14 | `DatabaseSettingsService.ts:18-21`: merge with stored config instead of overwriting when password field is left blank; validate port 1–65535 and connection limits with messages | Settings → Database → leave password blank → Test Connection / Save and Reconnect → confirm it still connects instead of wiping the saved password |
| SYS-16 | `StorageSettingsTab.tsx:57`: guard for non-string values before `.trim()` | Settings → Storage → LAN File Server with an empty path → Save → confirm a clear "path required" message instead of a crash |
| EMP-07 / EMP-08 | Filter Spotlight/report cards/landing quick-actions by permission in the renderer (the main-process side is covered by P0-A) | As a limited role, use Spotlight (Ctrl+K) — confirm results are limited to what you can view; check the Reports page shows only permitted report cards |
| SALES-03 | Pick one convention for method/notes columns, use it in both `InvoiceService.ts:705-706` and `PaymentTransactionService.ts:192-193`; migrate existing rows | Save & Pay a new invoice with Cash + a note → check Payment History shows "Cash" in Method and your note in Notes, not swapped |
| SALES-10 `[default: strict > at the limit, current invoice total counted]` | `CreditCheckService.ts:136`: include the new invoice's total in the balance check | Issue one invoice that alone exceeds a client's credit limit → confirm the override prompt appears on *that* invoice, not the next one |
| SALES-11 `[default: whole numbers only — add min=1, precision=0 to quantity inputs]` | Invoice line and return quantity inputs | Try entering 1.5 as a quantity on an invoice line → confirm it's rejected or rounded, not silently accepted |
| SALES-20 | `QuotationCreatePage.tsx:473`: save the typed walk-in name as `clientName` when no client is selected | Create a quotation for a typed (non-saved) customer name → confirm the saved quotation shows that name, not "Walk-in Customer" |
| GAP-09 | `useKeyboardShortcuts.ts:25-27`: ignore the Delete-line shortcut when focus is inside an input/textarea | Click into the invoice Reference field, press Delete → confirm it deletes a character, not opens "Delete Line Item" |
| GAP-11 | `TabContext`'s `replaceCurrentTab`: check `hasUnsavedChanges` and prompt, same as the close-tab path | Start a new invoice with a line, click a sidebar link (not Ctrl+click) → confirm you now get an "Unsaved Changes" prompt instead of silently losing the draft |
| GAP-12 | `InvoiceCreatePage.tsx:876`: store both the credit and stock override approvals (e.g. one `access_overrides` row each), not just one | Trigger both a stock override and a credit override on the same invoice → confirm both approvals are recorded (check `access_overrides` or an audit view) |
| GAP-13 | `InvoicesPage.tsx:109-116`: apply status filters server-side, add pagination instead of filtering only the 20 loaded rows | On a list with >20 invoices, filter by a status → confirm the count matches the real total for that status, not just what's in the first 20 loaded |
| GAP-14 `[default: store original part number separately, restore it on Reactivate]` | `InventoryService.ts:401,442,477-519`; fix the `hasStock` check to use the variant quantity | Archive a part, then Reactivate it → confirm its part number is back to the original, and existing quotations/invoices still reference a number that resolves |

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

These were found by reading the code but never reproduced. Spend an hour reproducing each with the steps below; only write a fix for the ones that actually reproduce.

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
- Before trusting Phase 0/1 in production: run the app, sign in with a limited role, and work through the manual tests listed under each ✅ item above — none of this was verified by running Electron, only by reading the code carefully.
- After Phase 2 lands, re-run through `.qa/01-functionality.md` section 2.3 (Invoices) and 2.9 (Inventory) by hand once, since those two modules carry the most High findings and the most cross-dependencies between fixes.
- Treat this as a multi-session effort — Phase 2 is a reasonable next delivery; Phase 3/4 can trail afterward since nothing in them is data-corrupting on its own.
