import { useState, useCallback, useEffect, useMemo } from 'react';
import { useContentNavigation } from '../../hooks/useContentNavigation';
import { useListState, useRestoreGuard, wasPersisted } from '../../hooks/useListState';
import {
  Stack,
  Title,
  Text,
  Paper,
  Group,
  Button,
  Badge,
  TextInput,
  Loader,
  ActionIcon,
  Tooltip,
  SegmentedControl,
} from '@mantine/core';
import { useDisclosure, useDebouncedCallback } from '@mantine/hooks';
import {
  IconSearch,
  IconPlus,
  IconEye,
  IconRefresh,
} from '@tabler/icons-react';
import { IpcChannel } from '../../../shared/types/ipc';
import { parseLocalDateString } from '../../../shared/utils/date';
import { PinVerificationModal } from '../../components/auth/PinVerificationModal';
import { SafeEmployee } from '../../contexts/AuthContext';
import { employeeDisplayName } from '../../utils/employeeName';
import { DataTable, Column, SortDirection } from '../../components/common/DataTable';
import { DateRangeFilter, DateRangeValue } from '../../components/common/DateRangeFilter';

interface Invoice {
  id: number;
  invNumber: string;
  invDate: string;
  clientId: number | null;
  clientName: string | null;
  total: string;
  totalPaid: string;
  status: string;
  isArchived: boolean;
  createdAt: string;
}

const statusColors: Record<string, string> = {
  active: 'blue',
  partially_paid: 'yellow',
  paid: 'green',
  archived: 'gray',
  cancelled: 'red',
};

const statusLabels: Record<string, string> = {
  active: 'Active',
  partially_paid: 'Partial',
  paid: 'Paid',
  archived: 'Archived',
  cancelled: 'Cancelled',
};

// Format currency
const formatCurrency = (value: string | null) => {
  const num = parseFloat(value || '0');
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(num);
};

// Format date
const formatDate = (dateStr: string) => {
  const date = parseLocalDateString(dateStr);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export function InvoicesPage() {
  const { bind, go } = useContentNavigation();
  const [invoices, setInvoices] = useListState<Invoice[]>('invoices:recent', []);
  const [total, setTotal] = useListState('invoices:total', 0);
  const [page, setPage] = useListState('invoices:page', 1);
  const [totalPages, setTotalPages] = useListState('invoices:totalPages', 1);
  const [searchQuery, setSearchQuery] = useListState('invoices:query', '');
  const [debouncedQuery, setDebouncedQuery] = useListState('invoices:debouncedQuery', '');
  const [isLoading, setIsLoading] = useState(() => !wasPersisted('invoices:recent'));
  const [accessModalOpen, { open: openAccessModal, close: closeAccessModal }] = useDisclosure(false);
  const [sortField, setSortField] = useListState<string>('invoices:sortField', 'invDate');
  const [sortDirection, setSortDirection] = useListState<SortDirection>('invoices:sortDirection', 'desc');
  const [statusFilter, setStatusFilter] = useListState<string>('invoices:statusFilter', 'all');
  const [dateRange, setDateRange] = useListState<DateRangeValue>('invoices:dateRange', [null, null]);
  const [startDate, endDate] = dateRange;
  const pageSize = 20;
  const skipInitialFetch = useRestoreGuard('invoices:recent');
  const skipInitialPageReset = useRestoreGuard('invoices:recent');

  // Handle sort change
  const handleSort = useCallback((field: string, direction: SortDirection) => {
    setSortField(field);
    setSortDirection(direction);
  }, [setSortField, setSortDirection]);

  // Status filters and search are both applied server-side against the full
  // table (not just a fixed batch of recently-loaded rows), with real
  // pagination over the matching set (GAP-13).
  const loadInvoices = useCallback(async () => {
    setIsLoading(true);
    try {
      const result = await window.electron.invoke(IpcChannel.GET_INVOICES_PAGINATED, {
        page,
        pageSize,
        search: debouncedQuery.trim() || undefined,
        status: statusFilter === 'all' || statusFilter === 'archived' ? undefined : statusFilter,
        archivedOnly: statusFilter === 'archived',
        includeArchived: statusFilter === 'all',
        sortField,
        sortDirection,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
      if (result.success && result.data) {
        setInvoices(result.data.data);
        setTotal(result.data.total);
        setTotalPages(result.data.totalPages);
      }
    } catch (error) {
      console.error('Failed to load invoices:', error);
    } finally {
      setIsLoading(false);
    }
  }, [page, pageSize, debouncedQuery, statusFilter, sortField, sortDirection, startDate, endDate, setInvoices, setTotal, setTotalPages]);

  useEffect(() => {
    if (skipInitialFetch()) return;
    loadInvoices();
  }, [loadInvoices, skipInitialFetch]);

  // Reset to page 1 when filters change
  useEffect(() => {
    if (skipInitialPageReset()) return;
    setPage(1);
  }, [debouncedQuery, statusFilter, startDate, endDate, skipInitialPageReset, setPage]);

  const debouncedSetQuery = useDebouncedCallback(setDebouncedQuery, 400);

  const handleSearchChange = useCallback(
    (value: string) => {
      setSearchQuery(value);
      debouncedSetQuery(value);
    },
    [debouncedSetQuery, setSearchQuery]
  );

  // Handle salesperson verification for new invoice
  const handleNewInvoice = useCallback(() => {
    openAccessModal();
  }, [openAccessModal]);

  const handleAccessVerified = useCallback(
    (employee: SafeEmployee) => {
      closeAccessModal();
      // Navigate to invoice editor with salesperson info
      const employeeName = employeeDisplayName(employee);
      go('/invoices/form', undefined, {
        salespersonId: employee.id,
        salespersonName: employeeName,
      });
    },
    [closeAccessModal, go]
  );

  // Base columns for all invoice tables
  const baseColumns: Column<Invoice>[] = useMemo(
    () => [
      {
        key: 'invNumber',
        header: 'Invoice #',
        width: 120,
        render: (invoice) => <Text fw={500}>{invoice.invNumber}</Text>,
      },
      {
        key: 'invDate',
        header: 'Date',
        width: 120,
        sortable: true,
        render: (invoice) => formatDate(invoice.invDate),
      },
      {
        key: 'clientName',
        header: 'Client',
        render: (invoice) => (
          <Text truncate maw={200}>
            {invoice.clientName || 'Walk-in Customer'}
          </Text>
        ),
      },
      {
        key: 'total',
        header: 'Total',
        width: 100,
        sortable: true,
        render: (invoice) => <Text ta="right">{formatCurrency(invoice.total)}</Text>,
      },
      {
        key: 'totalPaid',
        header: 'Paid',
        width: 100,
        render: (invoice) => <Text ta="right">{formatCurrency(invoice.totalPaid)}</Text>,
      },
      {
        key: 'status',
        header: 'Status',
        width: 100,
        sortable: true,
        render: (invoice) => (
          <Badge color={statusColors[invoice.status] || 'gray'} variant="light">
            {statusLabels[invoice.status] || invoice.status}
          </Badge>
        ),
      },
    ],
    []
  );

  // Columns for invoice tables
  const viewOnlyColumns: Column<Invoice>[] = useMemo(
    () => [
      ...baseColumns,
      {
        key: 'actions',
        header: '',
        width: 50,
        render: (invoice) => (
          <Group gap="xs" justify="flex-end">
            <Tooltip label="View">
              <ActionIcon variant="subtle" {...bind(`/invoices/${invoice.id}`, { fromListing: true })}>
                <IconEye size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        ),
      },
    ],
    [baseColumns, bind]
  );

  return (
    <>
      <Stack gap="lg">
        {/* Header */}
        <Group justify="space-between" align="flex-start">
          <Stack gap={4}>
            <Title order={2}>Invoices</Title>
            <Text c="dimmed" size="sm">
              Manage and search invoices
            </Text>
          </Stack>
          <Button leftSection={<IconPlus size={16} />} onClick={handleNewInvoice}>
            New Invoice
          </Button>
        </Group>

        {/* Search + Status Filter */}
        <Group gap="sm" align="flex-end">
          <TextInput
            placeholder="Search by invoice number, client name, or reference..."
            leftSection={isLoading ? <Loader size={14} /> : <IconSearch size={14} />}
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.currentTarget.value)}
            size="md"
            style={{ flex: 1 }}
          />
          <DateRangeFilter value={dateRange} onChange={setDateRange} size="md" />
          <SegmentedControl
            size="md"
            value={statusFilter}
            onChange={setStatusFilter}
            data={[
              { label: 'All', value: 'all' },
              { label: 'Active', value: 'active' },
              { label: 'Partial', value: 'partially_paid' },
              { label: 'Paid', value: 'paid' },
              { label: 'Archived', value: 'archived' },
              { label: 'Cancelled', value: 'cancelled' },
            ]}
          />
          <ActionIcon variant="subtle" onClick={loadInvoices} title="Refresh">
            <IconRefresh size={18} />
          </ActionIcon>
        </Group>

        {/* Results count */}
        <Text size="sm" c="dimmed">
          {total} invoice{total !== 1 ? 's' : ''} found
        </Text>

        {/* Table - status filters and search apply server-side over the full
            table, with real pagination (GAP-13) */}
        <Paper withBorder radius="md" p="md">
          <DataTable
            columns={viewOnlyColumns}
            data={invoices}
            loading={isLoading}
            keyField="id"
            getRowPath={(invoice) => `/invoices/${invoice.id}`}
            getRowState={() => ({ fromListing: true })}
            emptyMessage={statusFilter === 'all' ? 'No invoices found' : `No ${statusLabels[statusFilter]?.toLowerCase() || statusFilter} invoices found`}
            stickyActionsColumn
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        </Paper>
      </Stack>

      {/* Salesperson Access Modal */}
      <PinVerificationModal
        opened={accessModalOpen}
        onClose={closeAccessModal}
        onVerified={handleAccessVerified}
        title="Salesperson Verification"
        description="Search for the salesperson's name and enter their password to create an invoice."
        requiredPermission="CREATE_INVOICE"
        establishesSession={false}
      />
    </>
  );
}
