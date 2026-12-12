import { useState, useCallback, useEffect, useMemo } from 'react';
import { useLocation } from 'react-router-dom';
import { useTabParams } from '../../hooks/useTabParams';
import {
  Box,
  Stack,
  Text,
  Group,
  Button,
  Loader,
  Center,
  Modal,
  Paper,
  ScrollArea,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure, useDebouncedCallback } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IpcChannel } from '../../../shared/types/ipc';
import { formatVariantName } from '../../../shared/utils/variantName';
import { useAuth } from '../../contexts/AuthContext';
import { useActionConfirm } from '../../permissions';
import { useTabContext } from '../../contexts/TabContext';
import { useContentNavigation } from '../../hooks/useContentNavigation';
import { useKeyboardShortcutContext } from '../../contexts/KeyboardShortcutContext';
import {
  CompactQuotationToolbar,
  CompactFormBar,
  InvoiceLineItemsTable,
  VariantSelectorModal,
  BulkDiscountModal,
  TargetTotalModal,
  KeyboardShortcutsModal,
  Client,
  LineItem,
  formatCurrency,
} from '../../components/invoices';
import type { ProductSearchItem } from '../../hooks';
import { useVariants } from '../../hooks/useVariants';
import { useTaxRate } from '../../hooks/useTaxRate';
import { useTrayDraftIntegration } from '../../hooks/useTrayDraftIntegration';
import { useTabPath } from '../../components/layout/TabContainer';

interface LocationState {
  salespersonId?: number;
  salespersonName?: string;
}

export function QuotationCreatePage() {
  const location = useLocation();
  const { id } = useTabParams<{ id: string }>();
  const { user } = useAuth();
  const { confirmAction } = useActionConfirm();
  const { markTabDirty, updateTabTitle } = useTabContext();
  const { go, bind } = useContentNavigation();
  const { registerShortcuts, unregisterShortcuts } = useKeyboardShortcutContext();
  const tabPath = useTabPath();
  // Owning-tab path: prefer the tab the page is mounted in (stable across active-tab
  // switches) and only fall back to the live URL when not rendered inside a tab.
  const ownPath = tabPath ?? location.pathname;
  const locationState = location.state as LocationState | null;

  const isEditing = !!id && id !== 'new';

  // Form state
  const [quoteDate, setQuoteDate] = useState<Date>(new Date());
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [clientId, setClientId] = useState<number | null>(null);
  const [client, setClient] = useState<Client | null>(null);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [isTaxable, setIsTaxable] = useState(true);
  const [pricing, setPricing] = useState('R');
  const [salespersonId] = useState<number | null>(locationState?.salespersonId ?? user?.id ?? null);
  const [originalQuoteNum, setOriginalQuoteNum] = useState<string | null>(null);

  // Tax rate from system settings
  const { taxRate } = useTaxRate();

  // Selection state for keyboard shortcuts
  const [selectedLineItemId, setSelectedLineItemId] = useState<string | null>(null);
  const [focusTrigger, setFocusTrigger] = useState<{ field: 'quantity' | 'discount' | null; timestamp: number }>({
    field: null,
    timestamp: 0,
  });

  // Search state
  const [clientSearch, setClientSearch] = useState('');
  const [clientOptions, setClientOptions] = useState<{ value: string; label: string; client: Client }[]>([]);
  const [isSearchingClients, setIsSearchingClients] = useState(false);

  // Loading state
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Marked-items tray integration: prefill on `state.fromTray`, register draft handler.
  useTrayDraftIntegration({
    docType: 'quotation',
    enabled: !isEditing && !isLoading,
    pricing,
    addItem: (data) => {
      const amount = data.quantity * data.unitPrice;
      const newLineItem: LineItem = {
        id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sku: data.sku,
        description: data.description,
        quantity: data.quantity,
        unitPrice: data.unitPrice,
        discount: 0,
        isTaxable: data.isTaxable,
        amount,
        inventoryId: data.inventoryId,
        isVariant: data.isVariant,
      };
      setLineItems((prev) => [...prev, newLineItem]);
    },
  });

  // Variant selection
  const [variantModalOpen, { open: openVariantModal, close: closeVariantModal }] = useDisclosure(false);
  const [pendingItem, setPendingItem] = useState<ProductSearchItem | null>(null);
  const { variants, isLoading: isLoadingVariants, checkHasVariants, loadVariants, clearVariants } = useVariants();

  // Bulk discount modal
  const [bulkDiscountModalOpen, { open: openBulkDiscountModal, close: closeBulkDiscountModal }] = useDisclosure(false);

  // Target total modal
  const [targetTotalModalOpen, { open: openTargetTotalModal, close: closeTargetTotalModal }] = useDisclosure(false);

  // Keyboard shortcuts help modal
  const [shortcutsModalOpen, { open: openShortcutsModal, close: closeShortcutsModal }] = useDisclosure(false);

  // Delete confirmation modal
  const [deleteConfirmOpen, { open: openDeleteConfirm, close: closeDeleteConfirm }] = useDisclosure(false);
  const [itemToDelete, setItemToDelete] = useState<LineItem | null>(null);

  // Recent quotations for quick access
  const [recentQuotations, setRecentQuotations] = useState<Array<{
    id: number;
    quoteNum: string;
    clientName: string | null;
  }>>([]);

  // Fetch recent quotations on mount (only for new quotations)
  useEffect(() => {
    if (isEditing) return;

    const fetchRecentQuotations = async () => {
      try {
        let limit = 3;
        const settingResult = await window.electron.invoke(IpcChannel.GET_SYSTEM_SETTING_VALUE, {
          key: 'recent_quotations_limit',
        });
        if (settingResult.success && settingResult.data?.value !== null) {
          limit = parseInt(settingResult.data.value, 10) || 3;
        }

        if (limit === 0) {
          setRecentQuotations([]);
          return;
        }

        const result = await window.electron.invoke(IpcChannel.GET_RECENT_QUOTATIONS, { limit });
        if (result.success && result.data) {
          setRecentQuotations(result.data.map((q: any) => ({
            id: q.id,
            quoteNum: q.quoteNum,
            clientName: q.clientName,
          })));
        }
      } catch (error) {
        console.error('Failed to fetch recent quotations:', error);
      }
    };
    fetchRecentQuotations();
  }, [isEditing]);

  // Calculate totals
  const totals = useMemo(() => {
    const subTotal = lineItems.reduce((sum, item) => sum + item.amount, 0);
    const taxableAmount = lineItems.filter((item) => item.isTaxable).reduce((sum, item) => sum + item.amount, 0);
    const tax = isTaxable ? taxableAmount * taxRate : 0;
    const total = subTotal + tax;
    return { subTotal, tax, total };
  }, [lineItems, isTaxable, taxRate]);

  // Load existing quotation if editing
  useEffect(() => {
    if (isEditing && id) {
      loadQuotation(parseInt(id, 10));
    }
  }, [id, isEditing]);

  // Auto-select first line item when items are added
  useEffect(() => {
    if (lineItems.length > 0 && !selectedLineItemId) {
      setSelectedLineItemId(lineItems[0].id);
    }
  }, [lineItems, selectedLineItemId]);

  // Clear selection if selected item is removed
  useEffect(() => {
    if (selectedLineItemId && !lineItems.find((item) => item.id === selectedLineItemId)) {
      setSelectedLineItemId(lineItems.length > 0 ? lineItems[0].id : null);
    }
  }, [lineItems, selectedLineItemId]);

  const loadQuotation = async (quotationId: number) => {
    setIsLoading(true);
    try {
      const result = await window.electron.invoke(IpcChannel.GET_QUOTATION, { id: quotationId });
      if (result.success && result.data) {
        const quote = result.data;
        setQuoteDate(new Date(quote.quoteDate));
        setReference(quote.reference || '');
        setNotes(quote.notes || '');
        setClientId(quote.clientId);
        setIsTaxable(quote.isTaxable);
        setPricing(quote.pricing);
        setOriginalQuoteNum(quote.quoteNum);

        if (ownPath === `/quotations/${id}/edit`) {
          updateTabTitle(ownPath, `Edit Quotation ${quote.quoteNum}`);
        }

        if (quote.clientId) {
          const clientResult = await window.electron.invoke(IpcChannel.GET_CLIENT, { id: quote.clientId });
          if (clientResult.success && clientResult.data) {
            setClient(clientResult.data);
            setClientSearch(clientResult.data.clientName);
          }
        }

        const itemsResult = await window.electron.invoke(IpcChannel.GET_DOCUMENT_LINE_ITEMS_BY_QUOTATION, {
          quoteNum: quote.quoteNum,
        });
        if (itemsResult.success && itemsResult.data) {
          setLineItems(
            itemsResult.data.map((item: any, idx: number) => ({
              id: `existing-${idx}`,
              sku: item.sku || '',
              description: item.description || '',
              quantity: parseFloat(item.quantity) || 0,
              unitPrice: parseFloat(item.unitPrice || '0'),
              discount: parseFloat(item.discount || '0'),
              isTaxable: item.isTaxable,
              amount: parseFloat(item.amount || '0'),
              isVariant: item.isVariant || false,
            }))
          );
        }
      }
    } catch (error) {
      console.error('Failed to load quotation:', error);
      notifications.show({
        title: 'Error',
        message: 'Failed to load quotation',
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
    const hasChanges = lineItems.length > 0 || clientId !== null || reference !== '';
    markTabDirty(ownPath, hasChanges);
  }, [lineItems, clientId, reference, ownPath, markTabDirty]);

  // Search clients
  const searchClients = useDebouncedCallback(async (query: string) => {
    if (!query || query.length < 2) {
      setClientOptions([]);
      return;
    }

    setIsSearchingClients(true);
    try {
      const result = await window.electron.invoke(IpcChannel.SEARCH_CLIENTS_FOR_SELECT, { query, limit: 10 });
      if (result.success && result.data) {
        setClientOptions(
          result.data.map((c: Client) => ({
            value: c.id.toString(),
            label: `${c.clientName}${c.clNumber ? ` (${c.clNumber})` : ''}`,
            client: c,
          }))
        );
      }
    } catch (error) {
      console.error('Failed to search clients:', error);
    } finally {
      setIsSearchingClients(false);
    }
  }, 300);

  // Handle client selection
  const handleClientSelect = useCallback(
    (value: string) => {
      const option = clientOptions.find((o) => o.value === value);
      if (option) {
        setClient(option.client);
        setClientId(option.client.id);
        setClientSearch(option.client.clientName);
        setIsTaxable(option.client.isTaxable);
        setPricing(option.client.isWholesale ? 'W' : 'R');
      }
    },
    [clientOptions]
  );

  // Add line item from inventory item
  const addLineItemFromInventory = useCallback(
    (item: ProductSearchItem, sku?: string, description?: string, isVariant = false) => {
      const unitPrice = pricing === 'W' ? parseFloat(item.cost || '0') * 1.15 : parseFloat(item.price || '0');

      const newLineItem: LineItem = {
        id: `new-${Date.now()}`,
        sku: sku || item.sku,
        description: description || item.description1 || '',
        quantity: 1,
        unitPrice,
        discount: 0,
        isTaxable: item.isTaxable,
        amount: unitPrice,
        inventoryId: item.id,
        isVariant,
      };

      setLineItems((prev) => [...prev, newLineItem]);
      // Move focus straight into the new line's quantity field.
      setSelectedLineItemId(newLineItem.id);
      setFocusTrigger({ field: 'quantity', timestamp: Date.now() });
    },
    [pricing]
  );

  // Handle variant selection
  const handleVariantSelect = useCallback(
    (variant: any) => {
      if (pendingItem) {
        const variantPrice = variant.price ? parseFloat(variant.price) : null;
        const useVariantPrice = variantPrice !== null && variantPrice > 0;
        const itemForPricing = useVariantPrice
          ? { ...pendingItem, price: variant.price, cost: variant.cost || pendingItem.cost }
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

  // Handle product selection from the multi-field search results
  const handleProductSelect = useCallback(
    async (item: ProductSearchItem) => {
      if (item.isVariant) {
        // description2 carries the parent's name here (description1 is the
        // variant's own name/description - see InventoryService.searchWithVariants).
        addLineItemFromInventory(item, item.sku, formatVariantName(item.description2, item.variantName, item.isBase), true);
        return;
      }

      const hasVariants = await checkHasVariants(item.sku);

      if (hasVariants) {
        setPendingItem(item);
        await loadVariants(item.sku);
        openVariantModal();
      } else {
        addLineItemFromInventory(item);
      }
    },
    [checkHasVariants, loadVariants, addLineItemFromInventory, openVariantModal]
  );

  // Update line item
  const updateLineItem = useCallback((itemId: string, field: keyof LineItem, value: any) => {
    setLineItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;

        const updated = { ...item, [field]: value };

        if (field === 'quantity' || field === 'unitPrice' || field === 'discount') {
          const qty = field === 'quantity' ? value : item.quantity;
          const price = field === 'unitPrice' ? value : item.unitPrice;
          const disc = field === 'discount' ? value : item.discount;
          updated.amount = qty * price * (1 - disc / 100);
        }

        return updated;
      })
    );
  }, []);

  // Remove line item
  const removeLineItem = useCallback((itemId: string) => {
    setLineItems((prev) => prev.filter((item) => item.id !== itemId));
  }, []);

  // Selection helper functions
  const selectLineItem = useCallback((itemId: string | null) => {
    setSelectedLineItemId(itemId);
  }, []);

  const selectNextLineItem = useCallback(() => {
    if (lineItems.length === 0) return;
    const currentIndex = lineItems.findIndex((item) => item.id === selectedLineItemId);
    const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % lineItems.length;
    setSelectedLineItemId(lineItems[nextIndex].id);
  }, [lineItems, selectedLineItemId]);

  const selectPreviousLineItem = useCallback(() => {
    if (lineItems.length === 0) return;
    const currentIndex = lineItems.findIndex((item) => item.id === selectedLineItemId);
    const prevIndex = currentIndex === -1 ? lineItems.length - 1 : (currentIndex - 1 + lineItems.length) % lineItems.length;
    setSelectedLineItemId(lineItems[prevIndex].id);
  }, [lineItems, selectedLineItemId]);

  // Apply bulk discount
  const handleApplyBulkDiscount = useCallback((discountPercent: number) => {
    setLineItems((prev) =>
      prev.map((item) => {
        const updated = { ...item, discount: discountPercent };
        updated.amount = item.quantity * item.unitPrice * (1 - discountPercent / 100);
        return updated;
      })
    );
    notifications.show({
      title: 'Discount Applied',
      message: `${discountPercent}% discount applied to all line items`,
      color: 'green',
    });
  }, []);

  // Save quotation
  const handleSave = useCallback(async () => {
    if (lineItems.length === 0) {
      notifications.show({
        title: 'Error',
        message: 'Please add at least one line item',
        color: 'red',
      });
      return;
    }

    // Creating a quotation affects sales records: require an access code. On a
    // new quotation the confirmed user is stamped as creator (and put on record
    // when it differs from the signed-in user); on edit we only record who
    // authorised it without overwriting the original creator.
    const actor = await confirmAction({
      permissionCode: 'CREATE_QUOTATION',
      actionLabel: isEditing ? `Update quotation ${originalQuoteNum ?? ''}`.trim() : 'Create quotation',
      context: { entity: 'quotation', quoteNum: originalQuoteNum ?? null },
    });
    if (!actor) return;

    setIsSaving(true);
    try {
      const quotationData = {
        quoteDate: quoteDate.toISOString().split('T')[0],
        salespersonId,
        clientId,
        // Fall back to the typed walk-in name when no saved client was selected,
        // so a walk-in customer's name isn't silently dropped (SALES-20).
        clientName: client?.clientName || clientSearch.trim() || null,
        clientAddress1: client?.address1 || null,
        clientAddress2: client?.address2 || null,
        clientPhone: client?.phone || null,
        reference: reference || null,
        notes: notes || null,
        subTotal: totals.subTotal.toFixed(2),
        tax: totals.tax.toFixed(2),
        total: totals.total.toFixed(2),
        isTaxable,
        pricing,
        // Only stamp the creator on a brand-new quotation.
        ...(!isEditing && { createdById: actor.employeeId }),
      };

      let quotationId: number;
      let quoteNum: string;

      if (isEditing && id && originalQuoteNum) {
        await window.electron.invoke(IpcChannel.DELETE_DOCUMENT_LINE_ITEMS_BY_DOCUMENT, {
          documentType: 'QUOTE',
          documentNumber: originalQuoteNum,
        });

        const result = await window.electron.invoke(IpcChannel.UPDATE_QUOTATION, {
          id: parseInt(id, 10),
          data: quotationData,
        });
        if (!result.success) {
          throw new Error(result.error || 'Failed to update quotation');
        }
        quotationId = parseInt(id, 10);
        quoteNum = result.data.quoteNum;
      } else {
        const result = await window.electron.invoke(IpcChannel.CREATE_QUOTATION, quotationData);
        if (!result.success) {
          throw new Error(result.error || 'Failed to create quotation');
        }
        quotationId = result.data.id;
        quoteNum = result.data.quoteNum;
      }

      for (let i = 0; i < lineItems.length; i++) {
        const item = lineItems[i];
        await window.electron.invoke(IpcChannel.CREATE_DOCUMENT_LINE_ITEM, {
          documentType: 'QUOTE',
          documentNumber: quoteNum,
          lineNumber: i + 1,
          sku: item.sku || null,
          isVariant: item.isVariant || false,
          description: item.description,
          quantity: item.quantity.toString(),
          unitPrice: item.unitPrice.toFixed(2),
          discount: item.discount.toFixed(2),
          isTaxable: item.isTaxable,
          amount: item.amount.toFixed(2),
        });
      }

      notifications.show({
        title: 'Success',
        message: `Quotation ${quoteNum} saved successfully`,
        color: 'green',
      });

      go(`/quotations/${quotationId}`);
    } catch (error) {
      console.error('Failed to save quotation:', error);
      notifications.show({
        title: 'Error',
        message: error instanceof Error ? error.message : 'Failed to save quotation',
        color: 'red',
      });
    } finally {
      setIsSaving(false);
    }
  }, [
    isEditing,
    id,
    originalQuoteNum,
    quoteDate,
    salespersonId,
    clientId,
    client,
    reference,
    notes,
    totals,
    isTaxable,
    pricing,
    lineItems,
    go,
    confirmAction,
  ]);

  // Register keyboard shortcuts
  useEffect(() => {
    const shortcuts = [
      {
        key: 'q',
        ctrl: true,
        callback: () => {
          if (selectedLineItemId) {
            setFocusTrigger({ field: 'quantity', timestamp: Date.now() });
          }
        },
        description: 'Focus quantity field of selected line item',
      },
      {
        key: 'd',
        ctrl: true,
        shift: true,
        callback: () => {
          if (selectedLineItemId) {
            setFocusTrigger({ field: 'discount', timestamp: Date.now() });
          }
        },
        description: 'Focus discount field of selected line item',
      },
      {
        key: 'Delete',
        callback: () => {
          if (!selectedLineItemId) return;
          const item = lineItems.find((item) => item.id === selectedLineItemId);
          if (!item) return;
          setItemToDelete(item);
          openDeleteConfirm();
        },
        description: 'Delete selected line item',
      },
      {
        key: 'd',
        ctrl: true,
        alt: true,
        callback: () => {
          if (lineItems.length === 0) {
            notifications.show({
              title: 'No Line Items',
              message: 'Add line items before applying bulk discount',
              color: 'orange',
            });
            return;
          }
          openBulkDiscountModal();
        },
        description: 'Apply bulk discount to all line items',
      },
      {
        key: 't',
        ctrl: true,
        callback: () => {
          if (lineItems.length === 0) {
            notifications.show({
              title: 'No Line Items',
              message: 'Add line items before calculating target total',
              color: 'orange',
            });
            return;
          }
          openTargetTotalModal();
        },
        description: 'Calculate discount for target total',
      },
      {
        key: 's',
        ctrl: true,
        callback: () => {
          handleSave();
        },
        description: 'Save quotation',
      },
      {
        key: 'ArrowUp',
        callback: () => {
          selectPreviousLineItem();
        },
        description: 'Select previous line item',
      },
      {
        key: 'ArrowDown',
        callback: () => {
          selectNextLineItem();
        },
        description: 'Select next line item',
      },
    ];

    registerShortcuts('quotation-line-items', shortcuts);

    return () => {
      unregisterShortcuts('quotation-line-items');
    };
  }, [selectedLineItemId, lineItems, openBulkDiscountModal, openTargetTotalModal, handleSave, selectPreviousLineItem, selectNextLineItem, registerShortcuts, unregisterShortcuts, openDeleteConfirm]);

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
        {/* Recent Quotations (only show when creating new) */}
        {!isEditing && recentQuotations.length > 0 && (
          <Paper px="md" py="sm" withBorder radius="md" style={{ flexShrink: 0 }}>
            <Group gap="md">
              <Text size="sm" fw={600} c="dimmed">Recent Quotations:</Text>
              <ScrollArea type="never" style={{ flex: 1 }}>
                <Group gap="sm" wrap="nowrap">
                  {recentQuotations.map((quote) => (
                    <UnstyledButton
                      key={quote.id}
                      {...bind(`/quotations/${quote.id}`)}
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
                          backgroundColor: 'var(--mantine-color-violet-light)',
                        }}
                      >
                        <Group gap="xs" wrap="nowrap">
                          <Text size="sm" fw={600} c="violet">
                            {quote.quoteNum}
                          </Text>
                          <Text size="sm" c="dimmed">
                            {quote.clientName || 'No Client'}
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

        {/* Compact Toolbar with Title, Totals and Actions */}
        <CompactQuotationToolbar
          isEditing={isEditing}
          originalQuoteNum={originalQuoteNum}
          totals={totals}
          isTaxable={isTaxable}
          isSaving={isSaving}
          hasLineItems={lineItems.length > 0}
          onSave={handleSave}
          onOpenShortcuts={openShortcutsModal}
        />

        {/* Compact Form Bar */}
        <CompactFormBar
          invDate={quoteDate}
          setInvDate={setQuoteDate}
          reference={reference}
          setReference={setReference}
          client={client}
          clientSearch={clientSearch}
          setClientSearch={setClientSearch}
          clientOptions={clientOptions}
          isSearchingClients={isSearchingClients}
          onClientSearchChange={searchClients}
          onClientSelect={handleClientSelect}
          pricing={pricing}
          setPricing={setPricing}
          creditTerms=""
          setCreditTerms={() => { /* quotations have no credit terms */ }}
          isTaxable={isTaxable}
          setIsTaxable={setIsTaxable}
          taxRate={taxRate}
          notes={notes}
          setNotes={setNotes}
        />

        {/* Line Items - Primary Focus */}
        <InvoiceLineItemsTable
          lineItems={lineItems}
          onProductSelect={handleProductSelect}
          onUpdateLineItem={updateLineItem}
          onRemoveLineItem={removeLineItem}
          formatCurrency={formatCurrency}
          inventoryWarnings={[]}
          isCheckingInventory={false}
          selectedLineItemId={selectedLineItemId}
          onSelectLineItem={selectLineItem}
          focusTrigger={focusTrigger}
        />
      </Box>

      {/* Variant Selector Modal */}
      <VariantSelectorModal
        opened={variantModalOpen}
        onClose={() => {
          closeVariantModal();
          setPendingItem(null);
          clearVariants();
        }}
        parentSku={pendingItem?.sku || ''}
        parentName={pendingItem?.description2}
        variants={variants}
        isLoading={isLoadingVariants}
        onSelectVariant={handleVariantSelect}
      />

      {/* Bulk Discount Modal */}
      <BulkDiscountModal
        opened={bulkDiscountModalOpen}
        onClose={closeBulkDiscountModal}
        onApply={handleApplyBulkDiscount}
      />

      {/* Target Total Modal */}
      <TargetTotalModal
        opened={targetTotalModalOpen}
        onClose={closeTargetTotalModal}
        onApply={handleApplyBulkDiscount}
        currentSubTotal={totals.subTotal}
        listPriceSubTotal={lineItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)}
        taxRate={taxRate}
        isTaxable={isTaxable}
        formatCurrency={formatCurrency}
      />

      {/* Keyboard Shortcuts Help Modal */}
      <KeyboardShortcutsModal opened={shortcutsModalOpen} onClose={closeShortcutsModal} />

      {/* Delete Confirmation Modal */}
      <Modal
        opened={deleteConfirmOpen}
        onClose={closeDeleteConfirm}
        title="Delete Line Item"
        centered
      >
        <Stack gap="md">
          <Text>
            Are you sure you want to delete &quot;{itemToDelete?.description || itemToDelete?.sku}&quot;?
          </Text>
          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={closeDeleteConfirm}>
              Cancel
            </Button>
            <Button
              color="red"
              onClick={() => {
                if (itemToDelete) {
                  removeLineItem(itemToDelete.id);
                  closeDeleteConfirm();
                  setItemToDelete(null);
                }
              }}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
