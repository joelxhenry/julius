import { useState, useCallback, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useTabParams } from '../../hooks/useTabParams';
import { Box, Stack, Loader, Center, Modal, Text, Group, Button, Paper, Badge, ScrollArea, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IpcChannel } from '../../../shared/types/ipc';
import { formatVariantName } from '../../../shared/utils/variantName';
import { formatLocalDateString } from '../../../shared/utils/date';
import { useTabContext } from '../../contexts/TabContext';
import { useContentNavigation } from '../../hooks/useContentNavigation';
import { AccessCodeConfirmModal, recordActionAuthorization, type ConfirmedActor } from '../../permissions';
import { useAuth } from '../../contexts/AuthContext';
import {
  AdminOverrideModal,
  StockOverrideModal,
  CompactInvoiceToolbar,
  CompactFormBar,
  InvoiceLineItemsTable,
  VariantSelectorModal,
  BulkDiscountModal,
  TargetTotalModal,
  KeyboardShortcutsModal,
  PaymentEntryModal,
  FloatingAlerts,
  CreditCheckResult,
  AdminOverrideResult,
  StockShortItem,
  PaymentEntry,
  formatCurrency,
} from '../../components/invoices';
import { useInventoryCheck } from '../../hooks/useInventoryCheck';
import { useVariants } from '../../hooks/useVariants';
import { useTaxRate } from '../../hooks/useTaxRate';
import {
  useClientSearch,
  useLineItems,
  useInvoiceForm,
  useInvoiceKeyboardShortcuts,
} from '../../hooks';
import type { ProductSearchItem } from '../../hooks';
import { useTrayDraftIntegration } from '../../hooks/useTrayDraftIntegration';
import { useTabPath } from '../../components/layout/TabContainer';

interface LocationState {
  salespersonId?: number;
  salespersonName?: string;
}

export function InvoiceCreatePage() {
  const location = useLocation();
  const { id } = useTabParams<{ id: string }>();
  const { markTabDirty, updateTabTitle } = useTabContext();
  const { go, bind } = useContentNavigation();
  const tabPath = useTabPath();
  // Owning-tab path: prefer the tab the page is mounted in (stable across active-tab
  // switches) and only fall back to the live URL when not rendered inside a tab.
  const ownPath = tabPath ?? location.pathname;
  const locationState = location.state as LocationState | null;

  const isEditing = !!id && /^\d+$/.test(id);

  // Debug logging
  useEffect(() => {
    console.log('[InvoiceCreatePage] id:', id, 'isEditing:', isEditing, 'location:', location.pathname);
  }, [id, isEditing, location.pathname]);

  // Tax rate from system settings
  const { taxRate } = useTaxRate();

  // Form state hook
  const [formState, formActions] = useInvoiceForm({ locationState });

  // Line items hook
  const {
    items: lineItems,
    selectedId: selectedLineItemId,
    totals,
    editingCell,
    setSelectedId: setSelectedLineItemId,
    addItem: addLineItem,
    updateItem: updateLineItem,
    removeItem: removeLineItem,
    applyBulkDiscount,
    selectNext: selectNextLineItem,
    selectPrevious: selectPreviousLineItem,
    setItems: setLineItems,
    startEditing,
    stopEditing,
  } = useLineItems({ taxRate, isTaxable: formState.isTaxable });

  // Refs for auto-focus
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const pricingSelectRef = useRef<HTMLInputElement>(null);

  // Credit check
  const [creditCheck, setCreditCheck] = useState<CreditCheckResult | null>(null);

  // Loading/saving state
  const [isLoading, setIsLoading] = useState(false);
  // Which save action is in flight, so only the clicked button shows a spinner.
  const [savingAction, setSavingAction] = useState<'issue' | 'pay' | null>(null);

  // Marked-items tray integration: prefill on `state.fromTray`, register draft handler.
  useTrayDraftIntegration({
    docType: 'invoice',
    enabled: !isEditing && !isLoading,
    pricing: formState.pricing,
    addItem: (data) =>
      addLineItem({
        sku: data.sku,
        description: data.description,
        quantity: data.quantity,
        unitPrice: data.unitPrice,
        discount: 0,
        isTaxable: data.isTaxable,
        inventoryId: data.inventoryId,
        isVariant: data.isVariant,
      }),
  });

  // Recent invoices for quick access
  const [recentInvoices, setRecentInvoices] = useState<Array<{
    id: number;
    invNumber: string;
    clientName: string | null;
    status: string;
  }>>([]);

  // Fetch recent active invoices on mount
  useEffect(() => {
    const fetchRecentInvoices = async () => {
      try {
        // Get the limit from system settings
        let limit = 8;
        const settingResult = await window.electron.invoke(IpcChannel.GET_SYSTEM_SETTING_VALUE, {
          key: 'recent_invoices_limit',
        });
        if (settingResult.success && settingResult.data?.value !== null) {
          limit = parseInt(settingResult.data.value, 10) || 8;
        }

        // If limit is 0, don't fetch invoices
        if (limit === 0) {
          setRecentInvoices([]);
          return;
        }

        const result = await window.electron.invoke(IpcChannel.GET_RECENT_INVOICES, { limit: limit + 5 });
        if (result.success && result.data) {
          // Filter to show only active/pending invoices
          const activeInvoices = result.data.filter(
            (inv: any) => inv.status === 'active' || inv.status === 'pending'
          );
          setRecentInvoices(activeInvoices.slice(0, limit));
        }
      } catch (error) {
        console.error('Failed to fetch recent invoices:', error);
      }
    };
    fetchRecentInvoices();
  }, []);

  // Check client credit. `pendingAmount` is this invoice's own total, which
  // counts toward the client's balance even before it's saved - otherwise a
  // single invoice that alone exceeds the limit sails through with no
  // override, and only the *next* invoice gets blocked (SALES-10).
  const checkClientCredit = useCallback(async (checkClientId: number, pendingAmount = 0) => {
    try {
      const result = await window.electron.invoke(IpcChannel.CHECK_CLIENT_CREDIT, {
        clientId: checkClientId,
        pendingAmount,
      });
      if (result.success && result.data) {
        setCreditCheck(result.data);
        return result.data as CreditCheckResult;
      }
    } catch (error) {
      console.error('Failed to check client credit:', error);
    }
    return null;
  }, []);

  // Client search hook
  const {
    search: clientSearch,
    setSearch: setClientSearch,
    options: clientOptions,
    isSearching: isSearchingClients,
    selectedClient: client,
    searchClients,
    handleSelect: handleClientSelectInternal,
    setClient,
  } = useClientSearch({
    onSelect: (selectedClient) => {
      formActions.setClientId(selectedClient.id);
      formActions.setIsTaxable(selectedClient.isTaxable);
      formActions.setPricing(selectedClient.isWholesale ? 'W' : 'R');
      formActions.setCreditTerms(selectedClient.creditTerms || '');
      checkClientCredit(selectedClient.id);
      setTimeout(() => {
        pricingSelectRef.current?.focus();
      }, 100);
    },
  });

  // Handle typing in the client field. Editing the text after an on-record client
  // was selected converts the entry into a custom (walk-in) client: drop the
  // selection and the linked clientId so the typed name is saved instead.
  // The clientOptions guard avoids firing on option selection, where onChange
  // reports the option value (the client id) rather than typed text.
  const handleClientInput = useCallback(
    (value: string) => {
      if (client && value !== client.clientName && !clientOptions.some((o) => o.value === value)) {
        setClient(null);
        formActions.setClientId(null);
        setCreditCheck(null);
      }
      searchClients(value);
    },
    [client, clientOptions, setClient, formActions, searchClients]
  );

  const { user } = useAuth();

  // Modals
  const [overrideModalOpen, { open: openOverrideModal, close: closeOverrideModal }] = useDisclosure(false);
  const [issueModalOpen, { open: openIssueModal, close: closeIssueModal }] = useDisclosure(false);
  const [paymentEntryModalOpen, { open: openPaymentEntryModal, close: closePaymentEntryModal }] = useDisclosure(false);
  const [stockModalOpen, { open: openStockModal, close: closeStockModal }] = useDisclosure(false);
  const [stockShortItems, setStockShortItems] = useState<StockShortItem[]>([]);
  const [isPaymentFlow, setIsPaymentFlow] = useState(false);
  const [adminOverride, setAdminOverride] = useState<AdminOverrideResult | undefined>(undefined);
  // Admin who authorised a negative-stock bypass, and which flow to resume after
  // the stock gate clears. Refs so callbacks read the current value synchronously.
  const stockOverrideRef = useRef<AdminOverrideResult | undefined>(undefined);
  const pendingFlowRef = useRef<'issue' | 'pay' | null>(null);
  // Credit-block override captured before the access-code gate, and the user who
  // confirmed with their access code (stamped as issuer / put on record).
  const creditOverrideRef = useRef<AdminOverrideResult | undefined>(undefined);
  const actorRef = useRef<ConfirmedActor | null>(null);
  // Synchronous re-entrancy guard: a fast double-click on "Record Payment" calls
  // this handler twice before the first `await` resolves and `savingAction`
  // state has re-rendered the button as disabled, which created two paid
  // invoices (GAP-01). A ref updates immediately, a state flag does not.
  const isCreatingInvoiceWithPaymentRef = useRef(false);

  // Variant selection
  const [variantModalOpen, setVariantModalOpen] = useState(false);
  const [pendingItem, setPendingItem] = useState<ProductSearchItem | null>(null);
  const { variants, isLoading: isLoadingVariants, checkHasVariants, loadVariants, clearVariants } = useVariants();

  // Inventory check hook
  const { inventoryWarnings, isChecking: isCheckingInventory } = useInventoryCheck(
    lineItems.map(item => ({ sku: item.sku, quantity: item.quantity }))
  );

  // Fresh, blocking inventory availability check at submit time. Unlike the
  // passive FloatingAlerts, a shortage here stops the submit and forces an
  // admin override before stock is allowed to go negative.
  const runBlockingStockCheck = useCallback(async (): Promise<StockShortItem[]> => {
    const items = lineItems
      .filter((i) => i.sku && i.quantity > 0)
      .map((i) => ({ sku: i.sku, quantity: i.quantity }));
    if (items.length === 0) return [];
    try {
      const res = await window.electron.invoke(IpcChannel.CHECK_INVOICE_INVENTORY, { lineItems: items });
      if (!res.success || !res.data) return [];
      return (res.data as Array<{ sku: string; requestedQty: number; availableQty: number }>).map((w) => ({
        sku: w.sku,
        description: lineItems.find((li) => li.sku === w.sku)?.description || w.sku,
        requestedQty: w.requestedQty,
        availableQty: w.availableQty,
      }));
    } catch (error) {
      console.error('Blocking inventory check failed:', error);
      return [];
    }
  }, [lineItems]);

  // Continue the issue / save-and-pay flows once any stock gate has been cleared.
  // Re-checks credit fresh with this invoice's own total included, rather than
  // trusting the stale check from when the client was selected (SALES-10).
  const continueIssueFlow = useCallback(async () => {
    const fresh = client ? await checkClientCredit(client.id, totals.total) : creditCheck;
    if (fresh?.requiresAdminOverride) {
      openOverrideModal();
      return;
    }
    openIssueModal();
  }, [client, checkClientCredit, totals, creditCheck, openOverrideModal, openIssueModal]);

  const continuePayFlow = useCallback(async () => {
    setIsPaymentFlow(true);
    const fresh = client ? await checkClientCredit(client.id, totals.total) : creditCheck;
    if (fresh?.requiresAdminOverride) {
      openOverrideModal();
      return;
    }
    openIssueModal();
  }, [client, checkClientCredit, totals, creditCheck, openOverrideModal, openIssueModal]);

  // Issue invoice handler
  const handleIssueInvoice = useCallback(async () => {
    if (!isEditing && lineItems.length === 0) {
      notifications.show({ title: 'Error', message: 'Please add at least one line item', color: 'red' });
      return;
    }
    stockOverrideRef.current = undefined;
    const short = await runBlockingStockCheck();
    if (short.length > 0) {
      setStockShortItems(short);
      pendingFlowRef.current = 'issue';
      openStockModal();
      return;
    }
    continueIssueFlow();
  }, [isEditing, lineItems, runBlockingStockCheck, continueIssueFlow, openStockModal]);

  // Save & pay handler
  const handleSaveAndProcessPayment = useCallback(async () => {
    if (lineItems.length === 0) {
      notifications.show({ title: 'Error', message: 'Please add at least one line item', color: 'red' });
      return;
    }
    stockOverrideRef.current = undefined;
    const short = await runBlockingStockCheck();
    if (short.length > 0) {
      setStockShortItems(short);
      pendingFlowRef.current = 'pay';
      openStockModal();
      return;
    }
    continuePayFlow();
  }, [lineItems, runBlockingStockCheck, continuePayFlow, openStockModal]);

  // Keyboard shortcuts hook
  const shortcutsHook = useInvoiceKeyboardShortcuts({
    lineItems,
    selectedLineItemId,
    selectNextLineItem,
    selectPreviousLineItem,
    onIssueInvoice: handleIssueInvoice,
    onSaveAndPay: handleSaveAndProcessPayment,
    onStartEditing: startEditing,
    onStopEditing: stopEditing,
    editingCell,
    isEditingInvoice: isEditing,
  });

  // Load existing invoice if editing
  useEffect(() => {
    if (isEditing && id) {
      loadInvoice(parseInt(id, 10));
    }
  }, [id, isEditing]);

  const loadInvoice = async (invoiceId: number) => {
    setIsLoading(true);
    try {
      const result = await window.electron.invoke(IpcChannel.GET_INVOICE, { id: invoiceId });
      if (result.success && result.data) {
        const inv = result.data;

        // Archived/cancelled invoices are final records and cannot be edited.
        // Guard against direct navigation / stale edit tabs by redirecting to the
        // read-only view. Corrections are made through Process Return / credit notes.
        if (!['active', 'partially_paid', 'paid'].includes(inv.status)) {
          notifications.show({
            title: 'Invoice cannot be edited',
            message: `Invoice ${inv.invNumber} can no longer be edited. Use Process Return to make corrections.`,
            color: 'yellow',
          });
          go(`/invoices/${invoiceId}`);
          return;
        }

        formActions.loadFromInvoice(inv);

        if (ownPath === `/invoices/form/${id}` || ownPath === `/invoices/edit/${id}`) {
          updateTabTitle(ownPath, `Edit Invoice ${inv.invNumber}`);
        }

        if (inv.clientId) {
          const clientResult = await window.electron.invoke(IpcChannel.GET_CLIENT, { id: inv.clientId });
          if (clientResult.success && clientResult.data) {
            setClient(clientResult.data);
            setClientSearch(clientResult.data.clientName);
          }
        } else if (inv.clientName) {
          // Walk-in invoice: no registered client, just a free-typed name.
          // Populate the search box so the name displays and is preserved on re-save.
          setClientSearch(inv.clientName);
        }

        const itemsResult = await window.electron.invoke(IpcChannel.GET_DOCUMENT_LINE_ITEMS_BY_INVOICE, {
          invNumber: inv.invNumber,
        });
        if (itemsResult.success && itemsResult.data) {
          setLineItems(
            itemsResult.data.map((item: any, idx: number) => ({
              id: `existing-${idx}`,
              sku: item.sku || '',
              description: item.description || '',
              quantity: item.quantity,
              unitPrice: parseFloat(item.unitPrice || '0'),
              discount: parseFloat(item.discount || '0'),
              isTaxable: item.isTaxable,
              amount: parseFloat(item.amount || '0'),
            }))
          );
        }
      }
    } catch (error) {
      console.error('Failed to load invoice:', error);
      notifications.show({
        title: 'Error',
        message: 'Failed to load invoice',
        color: 'red',
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Track dirty state - must target the OWNING tab's path. `location.pathname` here
  // returns the *active* tab's URL (this page can be mounted but not active inside
  // TabContainer), so using it would mark a sibling tab dirty.
  useEffect(() => {
    const hasChanges = lineItems.length > 0 || formState.clientId !== null || formState.reference !== '';
    markTabDirty(ownPath, hasChanges);
  }, [lineItems, formState.clientId, formState.reference, ownPath, markTabDirty]);

  // Add line item from inventory
  const addLineItemFromInventory = useCallback(
    (item: ProductSearchItem, sku?: string, description?: string, isVariant = false) => {
      const storedWholesale = parseFloat(item.wholesalePrice || '0');
      const unitPrice =
        formState.pricing === 'W'
          ? storedWholesale > 0 ? storedWholesale : parseFloat(item.cost || '0') * 1.15
          : parseFloat(item.price || '0');

      const newItem = addLineItem({
        sku: sku || item.sku,
        description: description || item.description1 || '',
        quantity: 1,
        unitPrice,
        discount: 0,
        isTaxable: item.isTaxable,
        inventoryId: item.id,
        isVariant,
      });

      // Move focus straight into the new line's quantity field.
      startEditing(newItem.id, 'quantity');
    },
    [formState.pricing, addLineItem, startEditing]
  );

  // Handle variant selection
  const handleVariantSelect = useCallback(
    (variant: any) => {
      if (pendingItem) {
        const variantPrice = variant.price ? parseFloat(variant.price) : null;
        const useVariantPrice = variantPrice !== null && variantPrice > 0;
        const itemForPricing = useVariantPrice
          ? { ...pendingItem, price: variant.price, cost: variant.cost || pendingItem.cost, wholesalePrice: variant.wholesalePrice ?? pendingItem.wholesalePrice }
          : pendingItem;
        addLineItemFromInventory(
          itemForPricing,
          variant.variantSku,
          formatVariantName(pendingItem.description2, variant.variantName, variant.isBase) || variant.description,
          true
        );
        setPendingItem(null);
        clearVariants();
      }
    },
    [pendingItem, addLineItemFromInventory, clearVariants]
  );

  // Switching Retail/Wholesale must reprice lines already on the invoice, not
  // just new ones added afterward - refetch each line's current price/cost/
  // wholesalePrice and recompute.
  const handlePricingChange = useCallback(
    async (newPricing: string) => {
      formActions.setPricing(newPricing);
      if (lineItems.length === 0) return;

      const repriced = await Promise.all(
        lineItems.map(async (item) => {
          if (!item.sku) return item;
          const result = item.isVariant
            ? await window.electron.invoke(IpcChannel.GET_VARIANT_BY_SKU, { variantSku: item.sku })
            : await window.electron.invoke(IpcChannel.GET_INVENTORY_BY_SKU, { sku: item.sku });
          if (!result?.success || !result.data) return item;

          const { cost, price, wholesalePrice } = result.data;
          const storedWholesale = parseFloat(wholesalePrice || '0');
          const unitPrice =
            newPricing === 'W'
              ? storedWholesale > 0 ? storedWholesale : parseFloat(cost || '0') * 1.15
              : parseFloat(price || '0');
          const amount = item.quantity * unitPrice * (1 - item.discount / 100);
          return { ...item, unitPrice, amount };
        })
      );
      setLineItems(repriced);
    },
    [lineItems, formActions, setLineItems]
  );

  // Handle product selection from the multi-field search results
  const handleProductSelect = useCallback(
    async (item: ProductSearchItem) => {
      // If the item is already a variant (from unified search), add it directly
      if (item.isVariant) {
        // description2 carries the parent's name here (description1 is the
        // variant's own name/description - see InventoryService.searchWithVariants).
        addLineItemFromInventory(item, item.sku, formatVariantName(item.description2, item.variantName, item.isBase), true);
        return;
      }

      // Otherwise check if inventory item has variants
      const hasVariants = await checkHasVariants(item.sku);

      if (hasVariants) {
        setPendingItem(item);
        await loadVariants(item.sku);
        setVariantModalOpen(true);
      } else {
        addLineItemFromInventory(item);
      }
    },
    [checkHasVariants, loadVariants, addLineItemFromInventory]
  );

  // Apply bulk discount
  const handleApplyBulkDiscount = useCallback((discountPercent: number) => {
    applyBulkDiscount(discountPercent);
    notifications.show({
      title: 'Discount Applied',
      message: `${discountPercent}% discount applied to all line items`,
      color: 'green',
    });
  }, [applyBulkDiscount]);

  // Show payment entry modal
  const handleShowPaymentEntry = useCallback(
    (override?: AdminOverrideResult) => {
      if (lineItems.length === 0) {
        notifications.show({
          title: 'Error',
          message: 'Please add at least one line item',
          color: 'red',
        });
        return;
      }
      setAdminOverride(override);
      openPaymentEntryModal();
    },
    [lineItems, openPaymentEntryModal]
  );

  // Create invoice with payment
  const handleCreateInvoiceWithPayment = useCallback(
    async (paymentEntries: PaymentEntry[]) => {
      if (isCreatingInvoiceWithPaymentRef.current) return;
      isCreatingInvoiceWithPaymentRef.current = true;
      setSavingAction('pay');
      try {
        const result = await window.electron.invoke(IpcChannel.CREATE_INVOICE_WITH_PAYMENT, {
          invoiceData: {
            invDate: formatLocalDateString(formState.invDate),
            salespersonId: formState.salespersonId,
            clientId: formState.clientId,
            clientName: client?.clientName || clientSearch.trim() || null,
            clientAddress1: client?.address1 || null,
            clientAddress2: client?.address2 || null,
            clientPhone: client?.phone || null,
            reference: formState.reference || null,
            notes: formState.notes || null,
            subTotal: totals.subTotal.toFixed(2),
            tax: totals.tax.toFixed(2),
            total: totals.total.toFixed(2),
            isTaxable: formState.isTaxable,
            pricing: formState.pricing,
            creditTerms: formState.creditTerms || null,
            issuedAt: new Date(),
            issuedById: actorRef.current?.employeeId ?? formState.salespersonId,
            ...(adminOverride && {
              adminOverrideById: adminOverride.adminId,
              adminOverrideNotes: adminOverride.notes,
              adminOverrideAt: new Date(),
            }),
          },
          lineItems: lineItems.map((item, i) => ({
            lineNumber: i + 1,
            sku: item.sku || null,
            description: item.description,
            quantity: item.quantity.toString(),
            unitPrice: item.unitPrice.toFixed(2),
            discount: item.discount.toFixed(2),
            isTaxable: item.isTaxable,
            amount: item.amount.toFixed(2),
          })),
          paymentEntries,
          processedById: actorRef.current?.employeeId ?? formState.salespersonId!,
          payerName: client?.clientName || clientSearch.trim() || 'Cash Customer',
        });

        if (result.success) {
          const { invoice, warnings } = result.data;
          notifications.show({
            title: 'Success',
            message: `Invoice ${invoice.invNumber} created and ${invoice.status === 'paid' ? 'paid' : 'partially paid'}`,
            color: 'green',
          });
          if (warnings.length > 0) {
            warnings.forEach((w: string) => notifications.show({ message: w, color: 'yellow' }));
          }
          go(`/invoices/${invoice.id}`);
        } else {
          notifications.show({ title: 'Error', message: result.error, color: 'red' });
        }
      } catch (error) {
        notifications.show({
          title: 'Error',
          message: error instanceof Error ? error.message : 'Failed to create invoice',
          color: 'red',
        });
      } finally {
        isCreatingInvoiceWithPaymentRef.current = false;
        setSavingAction(null);
        closePaymentEntryModal();
      }
    },
    [formState, client, totals, lineItems, go, closePaymentEntryModal, adminOverride]
  );

  // Issue invoice after verification
  const handleIssueVerified = useCallback(
    async (override?: AdminOverrideResult, actor?: ConfirmedActor) => {
      // Inventory items are locked once editing, so a new invoice is the only
      // case that still needs at least one line item.
      if (!isEditing && lineItems.length === 0) {
        notifications.show({ title: 'Error', message: 'Please add at least one line item', color: 'red' });
        return;
      }

      setSavingAction('issue');
      try {
        let invoiceId: number;
        let invNumber: string;

        if (isEditing && id && formState.originalInvNumber) {
          // Update invoice details only — inventory items are locked once an
          // invoice exists; use Process Return to adjust quantities/stock.
          const updateData = {
            invDate: formatLocalDateString(formState.invDate),
            salespersonId: formState.salespersonId,
            clientId: formState.clientId,
            clientName: client?.clientName || clientSearch.trim() || null,
            clientAddress1: client?.address1 || null,
            clientAddress2: client?.address2 || null,
            clientPhone: client?.phone || null,
            reference: formState.reference || null,
            notes: formState.notes || null,
            isTaxable: formState.isTaxable,
            pricing: formState.pricing,
            creditTerms: formState.creditTerms || null,
            // isTaxable may have changed since the invoice was issued -
            // recompute the stored totals so they stay consistent with it.
            subTotal: totals.subTotal.toFixed(2),
            tax: totals.tax.toFixed(2),
            total: totals.total.toFixed(2),
            ...(override && {
              adminOverrideById: override.adminId,
              adminOverrideNotes: override.notes,
              adminOverrideAt: new Date(),
            }),
          };

          const result = await window.electron.invoke(IpcChannel.UPDATE_INVOICE, {
            id: parseInt(id, 10),
            data: updateData,
          });
          if (!result.success) throw new Error(result.error || 'Failed to update invoice');

          invoiceId = parseInt(id, 10);
          invNumber = result.data.invNumber;
        } else {
          // Create new invoice - header, lines, and stock deduction all in
          // one transaction, so a failure partway through never leaves a
          // header row with zero lines or stock deducted with nothing to
          // show for it.
          const invoiceData = {
            invDate: formatLocalDateString(formState.invDate),
            salespersonId: formState.salespersonId,
            clientId: formState.clientId,
            clientName: client?.clientName || clientSearch.trim() || null,
            clientAddress1: client?.address1 || null,
            clientAddress2: client?.address2 || null,
            clientPhone: client?.phone || null,
            reference: formState.reference || null,
            notes: formState.notes || null,
            subTotal: totals.subTotal.toFixed(2),
            tax: totals.tax.toFixed(2),
            total: totals.total.toFixed(2),
            totalPaid: '0',
            status: 'active',
            isTaxable: formState.isTaxable,
            pricing: formState.pricing,
            creditTerms: formState.creditTerms || null,
            issuedAt: new Date(),
            issuedById: actor?.employeeId ?? formState.salespersonId,
            ...(override && {
              adminOverrideById: override.adminId,
              adminOverrideNotes: override.notes,
              adminOverrideAt: new Date(),
            }),
          };

          const result = await window.electron.invoke(IpcChannel.CREATE_INVOICE_ISSUED, {
            invoiceData,
            lineItems: lineItems.map((item, i) => ({
              lineNumber: i + 1,
              sku: item.sku || null,
              description: item.description,
              quantity: item.quantity.toString(),
              unitPrice: item.unitPrice.toFixed(2),
              discount: item.discount.toFixed(2),
              isTaxable: item.isTaxable,
              amount: item.amount.toFixed(2),
            })),
          });
          if (!result.success) throw new Error(result.error || 'Failed to create invoice');

          invoiceId = result.data.invoice.id;
          invNumber = result.data.invoice.invNumber;

          if (result.data.warnings?.length) {
            notifications.show({ title: 'Warning', message: result.data.warnings.join('; '), color: 'yellow' });
          }
        }

        notifications.show({
          title: 'Success',
          message: `Invoice ${invNumber} ${isEditing ? 'updated' : 'created and issued'}`,
          color: 'green',
        });
        go(`/invoices/${invoiceId}`);
      } catch (error) {
        console.error('Failed to issue invoice:', error);
        notifications.show({
          title: 'Error',
          message: error instanceof Error ? error.message : 'Failed to issue invoice',
          color: 'red',
        });
      } finally {
        setSavingAction(null);
      }
    },
    [formState, client, totals, lineItems, go, isEditing, id]
  );

  if (isLoading) {
    return (
      <Center h="60vh">
        <Loader size="lg" />
      </Center>
    );
  }

  return (
    <>
      <Box style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 80px)', gap: 8, overflow: 'auto' }}>
        {/* Recent Active Invoices */}
        {recentInvoices.length > 0 && (
          <Paper px="md" py="sm" withBorder radius="md" style={{ flexShrink: 0 }}>
            <Group gap="md">
              <Text size="sm" fw={600} c="dimmed">Latest Invoices:</Text>
              <ScrollArea type="never" style={{ flex: 1 }}>
                <Group gap="sm" wrap="nowrap">
                  {recentInvoices.map((inv) => (
                    <UnstyledButton
                      key={inv.id}
                      {...bind(`/invoices/${inv.id}`)}
                      style={{ flexShrink: 0 }}
                    >
                      <Paper
                        px="md"
                        py="xs"
                        radius="md"
                        withBorder
                        style={{
                          cursor: 'pointer',
                          transition: 'all 150ms ease',
                          backgroundColor: 'var(--mantine-color-blue-light)',
                        }}
                      >
                        <Group gap="xs" wrap="nowrap">
                          <Text size="sm" fw={600} c="blue">
                            {inv.invNumber}
                          </Text>
                          <Text size="sm" c="dimmed">
                            {inv.clientName || 'No Client'}
                          </Text>
                        </Group>
                      </Paper>
                    </UnstyledButton>
                  ))}
                </Group>
              </ScrollArea>
            </Group>
          </Paper>
        )}

        {/* Compact Toolbar with Actions and Totals */}
        <CompactInvoiceToolbar
          isEditing={isEditing}
          originalInvNumber={formState.originalInvNumber}
          totals={totals}
          isTaxable={formState.isTaxable}
          isIssuing={savingAction === 'issue'}
          isProcessingPayment={savingAction === 'pay'}
          hasLineItems={lineItems.length > 0}
          onOpenShortcuts={shortcutsHook.openShortcutsModal}
          onIssueInvoice={handleIssueInvoice}
          onSaveAndPay={handleSaveAndProcessPayment}
        />

        {/* Compact Form Bar */}
        <CompactFormBar
          invDate={formState.invDate}
          setInvDate={formActions.setInvDate}
          reference={formState.reference}
          setReference={formActions.setReference}
          client={client}
          clientSearch={clientSearch}
          setClientSearch={setClientSearch}
          clientOptions={clientOptions}
          isSearchingClients={isSearchingClients}
          onClientSearchChange={handleClientInput}
          onClientSelect={handleClientSelectInternal}
          pricing={formState.pricing}
          setPricing={handlePricingChange}
          creditTerms={formState.creditTerms}
          setCreditTerms={formActions.setCreditTerms}
          isTaxable={formState.isTaxable}
          setIsTaxable={formActions.setIsTaxable}
          taxRate={taxRate}
          notes={formState.notes}
          setNotes={formActions.setNotes}
          referenceInputRef={referenceInputRef}
          pricingSelectRef={pricingSelectRef}
        />

        {/* Line Items - Primary Focus */}
        <InvoiceLineItemsTable
          lineItems={lineItems}
          onProductSelect={handleProductSelect}
          onUpdateLineItem={updateLineItem}
          onRemoveLineItem={removeLineItem}
          formatCurrency={formatCurrency}
          inventoryWarnings={inventoryWarnings}
          isCheckingInventory={isCheckingInventory}
          selectedLineItemId={selectedLineItemId}
          onSelectLineItem={setSelectedLineItemId}
          focusTrigger={shortcutsHook.focusTrigger}
          editingCell={editingCell}
          onStartEditing={startEditing}
          onStopEditing={stopEditing}
          readOnly={isEditing}
        />
      </Box>

      {/* Admin Override Modal */}
      {creditCheck && (
        <AdminOverrideModal
          opened={overrideModalOpen}
          onClose={() => { closeOverrideModal(); setIsPaymentFlow(false); }}
          onApproved={(result) => {
            // Credit block bypassed; still require an access code before writing.
            closeOverrideModal();
            creditOverrideRef.current = result;
            openIssueModal();
          }}
          clientName={client?.clientName || 'Unknown Client'}
          creditIssues={creditCheck.reasons}
        />
      )}

      {/* Negative-stock Admin Override Modal */}
      <StockOverrideModal
        opened={stockModalOpen}
        onClose={() => { closeStockModal(); pendingFlowRef.current = null; }}
        shortItems={stockShortItems}
        onApproved={(result) => {
          stockOverrideRef.current = result;
          closeStockModal();
          const flow = pendingFlowRef.current;
          pendingFlowRef.current = null;
          if (flow === 'pay') {
            continuePayFlow();
          } else {
            continueIssueFlow();
          }
        }}
      />

      {/* Access-code confirmation gate (always required to issue) */}
      <AccessCodeConfirmModal
        opened={issueModalOpen}
        permissionCode="CREATE_INVOICE"
        actionLabel={isPaymentFlow ? 'Create & pay invoice' : isEditing ? 'Update invoice' : 'Issue invoice'}
        currentUserId={user?.id ?? null}
        onCancel={() => {
          closeIssueModal();
          setIsPaymentFlow(false);
          creditOverrideRef.current = undefined;
        }}
        onConfirmed={async (actor) => {
          closeIssueModal();
          // Put the confirming user on record when it isn't the signed-in user.
          if (!actor.isCurrentUser) {
            await recordActionAuthorization(user, actor, {
              permissionCode: 'CREATE_INVOICE',
              actionLabel: isPaymentFlow ? 'Create & pay invoice' : isEditing ? 'Update invoice' : 'Issue invoice',
              context: { entity: 'invoice' },
            });
          }
          // Carry whichever override was granted (credit block or negative stock).
          // The invoice itself only has room to store one (adminOverrideById/
          // Notes/At), so when BOTH were granted, the one that isn't carried on
          // the invoice is still recorded as its own access_overrides audit row
          // (GAP-12) - otherwise that approval leaves no trace anywhere.
          const override = creditOverrideRef.current ?? stockOverrideRef.current;
          if (creditOverrideRef.current && stockOverrideRef.current) {
            const secondary = stockOverrideRef.current;
            void window.electron.invoke(IpcChannel.RECORD_ACCESS_OVERRIDE, {
              permissionCode: 'ADJUST_STOCK',
              actionLabel: 'Allow negative stock on invoice',
              requestedById: user?.id ?? null,
              requestedByName: user ? `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || user.username : null,
              grantedById: secondary.adminId,
              grantedByName: secondary.adminName,
              context: { entity: 'invoice' },
              notes: secondary.notes || null,
            });
          }
          creditOverrideRef.current = undefined;
          stockOverrideRef.current = undefined;
          if (isPaymentFlow) {
            actorRef.current = actor;
            handleShowPaymentEntry(override);
            setIsPaymentFlow(false);
          } else {
            handleIssueVerified(override, actor);
          }
        }}
      />

      {/* Variant Selector Modal */}
      <VariantSelectorModal
        opened={variantModalOpen}
        onClose={() => { setVariantModalOpen(false); setPendingItem(null); clearVariants(); }}
        parentSku={pendingItem?.sku || ''}
        parentName={pendingItem?.description2}
        variants={variants}
        isLoading={isLoadingVariants}
        onSelectVariant={handleVariantSelect}
      />

      {/* Bulk Discount Modal */}
      <BulkDiscountModal
        opened={shortcutsHook.bulkDiscountModalOpen}
        onClose={shortcutsHook.closeBulkDiscountModal}
        onApply={handleApplyBulkDiscount}
      />

      {/* Target Total Modal */}
      <TargetTotalModal
        opened={shortcutsHook.targetTotalModalOpen}
        onClose={shortcutsHook.closeTargetTotalModal}
        onApply={handleApplyBulkDiscount}
        currentSubTotal={totals.subTotal}
        listPriceSubTotal={lineItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)}
        taxRate={taxRate}
        isTaxable={formState.isTaxable}
        formatCurrency={formatCurrency}
      />

      {/* Keyboard Shortcuts Help Modal */}
      <KeyboardShortcutsModal opened={shortcutsHook.shortcutsModalOpen} onClose={shortcutsHook.closeShortcutsModal} />

      {/* Delete Confirmation Modal */}
      <Modal opened={shortcutsHook.deleteConfirmOpen} onClose={shortcutsHook.closeDeleteConfirm} title="Delete Line Item" centered>
        <Stack gap="md">
          <Text>
            Are you sure you want to delete &quot;{shortcutsHook.itemToDelete?.description || shortcutsHook.itemToDelete?.sku}&quot;?
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={shortcutsHook.closeDeleteConfirm}>Cancel</Button>
            <Button color="red" onClick={() => shortcutsHook.handleConfirmDelete(removeLineItem)}>Delete</Button>
          </Group>
        </Stack>
      </Modal>

      {/* Payment Entry Modal */}
      <PaymentEntryModal
        opened={paymentEntryModalOpen}
        onClose={closePaymentEntryModal}
        onSubmit={handleCreateInvoiceWithPayment}
        invoiceTotal={totals.total}
        clientId={formState.clientId}
        submitting={savingAction === 'pay'}
      />

      {/* Floating Alerts */}
      <FloatingAlerts creditCheck={creditCheck} inventoryWarnings={inventoryWarnings} />
    </>
  );
}
