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
  Tabs,
  Badge,
  TextInput,
  Loader,
  ActionIcon,
  Kbd,
  Tooltip,
  SegmentedControl,
} from '@mantine/core';
import { useDisclosure, useDebouncedCallback } from '@mantine/hooks';
import {
  IconSearch,
  IconPlus,
  IconClock,
  IconArchive,
  IconEye,
  IconEdit,
  IconFileInvoice,
  IconRefresh,
} from '@tabler/icons-react';
import { IpcChannel } from '../../../shared/types/ipc';
import { parseLocalDateString } from '../../../shared/utils/date';
import { PinVerificationModal } from '../../components/auth/PinVerificationModal';
import { SafeEmployee } from '../../contexts/AuthContext';
import { employeeDisplayName } from '../../utils/employeeName';
import { useSpotlight } from '../../contexts/SpotlightContext';
import { DataTable, Column, SortDirection } from '../../components/common/DataTable';
import { DateRangeFilter, DateRangeValue } from '../../components/common/DateRangeFilter';

interface Quotation {
  id: number;
  quoteNum: string;
  quoteDate: string;
  clientId: number | null;
  clientName: string | null;
  total: string;
  status: string;
  isArchived: boolean;
  reference: string | null;
  createdAt: string;
}

const formatCurrency = (value: string | null) => {
  const num = parseFloat(value || '0');
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(num);
};

const formatDate = (dateStr: string) => {
  const date = parseLocalDateString(dateStr);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export function QuotationsPage() {
  const { bind, go } = useContentNavigation();
  const { open: openSpotlight } = useSpotlight();
  const [activeTab, setActiveTab] = useListState<string | null>('quotations:activeTab', 'recent');
  const [quotations, setQuotations] = useListState<Quotation[]>('quotations:quotations', []);
  const [searchQuery, setSearchQuery] = useListState('quotations:query', '');
  const [archiveFilter, setArchiveFilter] = useListState<string>('quotations:archiveFilter', 'active');
  const [isLoading, setIsLoading] = useState(() => !wasPersisted('quotations:quotations'));
  const [totalCount, setTotalCount] = useListState('quotations:totalCount', 0);
  const [page, setPage] = useListState('quotations:page', 1);
  const [accessModalOpen, { open: openAccessModal, close: closeAccessModal }] = useDisclosure(false);
  const [sortField, setSortField] = useListState<string>('quotations:sortField', 'quoteDate');
  const [sortDirection, setSortDirection] = useListState<SortDirection>('quotations:sortDirection', 'desc');
  const [dateRange, setDateRange] = useListState<DateRangeValue>('quotations:dateRange', [null, null]);
  const [startDate, endDate] = dateRange;
  const skipInitialFetch = useRestoreGuard('quotations:quotations');

  // Handle sort change
  const handleSort = useCallback((field: string, direction: SortDirection) => {
    setSortField(field);
    setSortDirection(direction);
  }, [setSortField, setSortDirection]);

  // Load quotations based on active tab and filters
  const loadQuotations = useCallback(async (params: {
    search?: string;
    includeArchived?: boolean;
    archivedOnly?: boolean;
    page?: number;
    sortField?: string;
    sortDirection?: 'asc' | 'desc';
    startDate?: string;
    endDate?: string;
  } = {}) => {
    setIsLoading(true);
    try {
      const result = await window.electron.invoke(IpcChannel.GET_QUOTATIONS_PAGINATED, {
        search: params.search || undefined,
        includeArchived: params.includeArchived || false,
        archivedOnly: params.archivedOnly || false,
        page: params.page || 1,
        pageSize: 50,
        sortField: params.sortField,
        sortDirection: params.sortDirection,
        startDate: params.startDate || undefined,
        endDate: params.endDate || undefined,
      });
      if (result.success && result.data) {
        setQuotations(result.data.data || []);
        setTotalCount(result.data.total || 0);
      }
    } catch (error) {
      console.error('Failed to load quotations:', error);
    } finally {
      setIsLoading(false);
    }
  }, [setQuotations, setTotalCount]);

  // Load quotations when tab or filters change
  useEffect(() => {
    if (skipInitialFetch()) return;
    loadQuotations({
      search: searchQuery.length >= 2 ? searchQuery : undefined,
      archivedOnly: archiveFilter === 'archived',
      includeArchived: archiveFilter === 'all',
      page,
      sortField,
      sortDirection,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    });
  }, [activeTab, archiveFilter, page, loadQuotations, searchQuery, sortField, sortDirection, startDate, endDate, skipInitialFetch]);

  // Debounced search
  const debouncedSearch = useDebouncedCallback((query: string) => {
    setPage(1);
    if (query.length >= 2) {
      setActiveTab('all');
    }
  }, 400);

  const handleSearchChange = useCallback(
    (value: string) => {
      setSearchQuery(value);
      debouncedSearch(value);
    },
    [debouncedSearch, setSearchQuery]
  );

  // Handle salesperson verification for new quotation
  const handleNewQuotation = useCallback(() => {
    openAccessModal();
  }, [openAccessModal]);

  const handleAccessVerified = useCallback(
    (employee: SafeEmployee) => {
      closeAccessModal();
      const employeeName = employeeDisplayName(employee);
      go('/quotations/new', undefined, {
        salespersonId: employee.id,
        salespersonName: employeeName,
      });
    },
    [closeAccessModal, go]
  );

  // Edit draft quotation
  const handleEditDraft = useCallback(
    (id: number) => {
      go(`/quotations/${id}/edit`);
    },
    [go]
  );

  // Base columns for all quotation tables
  const baseColumns: Column<Quotation>[] = useMemo(
    () => [
      {
        key: 'quoteNum',
        header: 'Quote #',
        width: 120,
        render: (quotation) => <Text fw={500}>{quotation.quoteNum}</Text>,
      },
      {
        key: 'quoteDate',
        header: 'Date',
        width: 120,
        sortable: true,
        render: (quotation) => formatDate(quotation.quoteDate),
      },
      {
        key: 'clientName',
        header: 'Client',
        render: (quotation) => (
          <Text truncate maw={200}>
            {quotation.clientName || 'Walk-in Customer'}
          </Text>
        ),
      },
      {
        key: 'reference',
        header: 'Reference',
        width: 150,
        render: (quotation) => (
          <Text truncate maw={150} c={quotation.reference ? undefined : 'dimmed'}>
            {quotation.reference || '-'}
          </Text>
        ),
      },
      {
        key: 'total',
        header: 'Total',
        width: 100,
        sortable: true,
        render: (quotation) => <Text ta="right">{formatCurrency(quotation.total)}</Text>,
      },
    ],
    []
  );

  // Columns with actions
  const viewColumns: Column<Quotation>[] = useMemo(
    () => [
      ...baseColumns,
      {
        key: 'actions',
        header: '',
        width: 120,
        render: (quotation) => (
          <Group gap="xs" justify="flex-end">
            <Tooltip label="View">
              <ActionIcon variant="subtle" {...bind(`/quotations/${quotation.id}`, { fromListing: true })}>
                <IconEye size={16} />
              </ActionIcon>
            </Tooltip>
            {quotation.status === 'draft' && (
              <Tooltip label="Edit">
                <ActionIcon variant="subtle" color="blue" onClick={() => handleEditDraft(quotation.id)}>
                  <IconEdit size={16} />
                </ActionIcon>
              </Tooltip>
            )}
            {(quotation.status === 'draft' || quotation.status === 'sent' || quotation.status === 'accepted') && (
              <Tooltip label="Convert to Invoice">
                <ActionIcon
                  variant="subtle"
                  color="violet"
                  {...bind(`/quotations/${quotation.id}`, { fromListing: true })}
                >
                  <IconFileInvoice size={16} />
                </ActionIcon>
              </Tooltip>
            )}
          </Group>
        ),
      },
    ],
    [baseColumns, bind, handleEditDraft]
  );

  return (
    <>
      <Stack gap="lg">
        {/* Header */}
        <Group justify="space-between" align="flex-start">
          <Stack gap={4}>
            <Title order={2}>Quotations</Title>
            <Text c="dimmed" size="sm">
              Manage and search quotations
            </Text>
          </Stack>
          <Group gap="sm">
            <Button variant="light" leftSection={<IconSearch size={16} />} onClick={openSpotlight}>
              Quick Search
              <Kbd ml="xs" size="xs">
                Ctrl+K
              </Kbd>
            </Button>
            <Button leftSection={<IconPlus size={16} />} onClick={handleNewQuotation}>
              New Quotation
            </Button>
          </Group>
        </Group>

        {/* Search */}
        <Group gap="md" align="flex-end">
          <TextInput
            placeholder="Search by quote number, client name, or reference..."
            leftSection={isLoading ? <Loader size={14} /> : <IconSearch size={14} />}
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.currentTarget.value)}
            size="md"
            style={{ flex: 1 }}
          />
          <DateRangeFilter
            value={dateRange}
            onChange={(range) => {
              setPage(1);
              setDateRange(range);
            }}
            size="md"
          />
          <SegmentedControl
            size="md"
            value={archiveFilter}
            onChange={(value) => {
              setPage(1);
              setArchiveFilter(value);
            }}
            data={[
              { label: 'Active', value: 'active' },
              { label: 'Archived', value: 'archived' },
              { label: 'All', value: 'all' },
            ]}
          />
          <ActionIcon
            variant="subtle"
            size="lg"
            onClick={() =>
              loadQuotations({
                search: searchQuery.length >= 2 ? searchQuery : undefined,
                archivedOnly: archiveFilter === 'archived',
                includeArchived: archiveFilter === 'all',
                page,
                sortField,
                sortDirection,
                startDate: startDate || undefined,
                endDate: endDate || undefined,
              })
            }
            title="Refresh"
          >
            <IconRefresh size={18} />
          </ActionIcon>
        </Group>

        {/* Tabs */}
        <Paper withBorder radius="md" p={0}>
          <Tabs value={activeTab} onChange={setActiveTab}>
            <Tabs.List>
              <Tabs.Tab value="recent" leftSection={<IconClock size={16} />}>
                Recent
              </Tabs.Tab>
              <Tabs.Tab value="all" leftSection={<IconArchive size={16} />}>
                All
                {activeTab === 'all' && totalCount > 0 && (
                  <Badge ml="xs" size="sm" variant="light" color="blue">
                    {totalCount}
                  </Badge>
                )}
              </Tabs.Tab>
            </Tabs.List>

            {/* Recent Tab */}
            <Tabs.Panel value="recent" p="md">
              <DataTable
                columns={viewColumns}
                data={activeTab === 'recent' ? quotations : []}
                loading={isLoading && activeTab === 'recent'}
                keyField="id"
                getRowPath={(quotation) => `/quotations/${quotation.id}`}
                getRowState={() => ({ fromListing: true })}
                emptyMessage="No recent quotations"
                stickyActionsColumn
                sortField={sortField}
                sortDirection={sortDirection}
                onSort={handleSort}
              />
            </Tabs.Panel>

            {/* All/Search Tab */}
            <Tabs.Panel value="all" p="md">
              <DataTable
                columns={viewColumns}
                data={activeTab === 'all' ? quotations : []}
                loading={isLoading && activeTab === 'all'}
                keyField="id"
                getRowPath={(quotation) => `/quotations/${quotation.id}`}
                getRowState={() => ({ fromListing: true })}
                emptyMessage={
                  searchQuery.length >= 2
                    ? `No quotations found for "${searchQuery}"`
                    : archiveFilter === 'archived'
                      ? 'No archived quotations found'
                      : 'No quotations found'
                }
                stickyActionsColumn
                sortField={sortField}
                sortDirection={sortDirection}
                onSort={handleSort}
              />
            </Tabs.Panel>
          </Tabs>
        </Paper>
      </Stack>

      {/* Salesperson Access Modal */}
      <PinVerificationModal
        opened={accessModalOpen}
        onClose={closeAccessModal}
        onVerified={handleAccessVerified}
        title="Salesperson Verification"
        description="Search for the salesperson's name and enter their password to create a quotation."
        requiredPermission="CREATE_QUOTE"
        establishesSession={false}
      />
    </>
  );
}
