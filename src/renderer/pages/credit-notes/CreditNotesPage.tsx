import { useState, useCallback, useEffect, useMemo } from 'react';
import {
  Stack,
  Title,
  Text,
  Paper,
  Group,
  Tabs,
  Badge,
  TextInput,
  Loader,
  Center,
  ActionIcon,
  Tooltip,
  SegmentedControl,
} from '@mantine/core';
import { useDebouncedCallback } from '@mantine/hooks';
import { IconSearch, IconClock, IconArchive, IconEye, IconRefresh } from '@tabler/icons-react';
import { IpcChannel } from '../../../shared/types/ipc';
import { parseLocalDateString } from '../../../shared/utils/date';
import { useContentNavigation } from '../../hooks/useContentNavigation';
import { DataTable, Column, SortDirection } from '../../components/common/DataTable';
import { DateRangeFilter, DateRangeValue } from '../../components/common/DateRangeFilter';
import { useListState, useRestoreGuard, wasPersisted } from '../../hooks/useListState';

interface CreditNote {
  id: number;
  crNumber: string;
  invNumber: string | null;
  crDate: string;
  clientId: number | null;
  clientName: string | null;
  total: string;
  totalUsed: string;
  status: string;
  isArchived: boolean;
  createdAt: string;
}

const statusColors: Record<string, string> = {
  A: 'green',
  U: 'gray',
};

const statusLabels: Record<string, string> = {
  A: 'Active',
  U: 'Used',
};

const formatCurrency = (value: string | null) => {
  const num = parseFloat(value || '0');
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(num);
};

const formatDate = (dateStr: string) => {
  const date = parseLocalDateString(dateStr);
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
};

// Translate the status filter into the paginated-query params it maps to.
const statusFilterParams = (statusFilter: string) => {
  switch (statusFilter) {
    case 'A':
    case 'U':
      return { status: statusFilter, includeArchived: false, archivedOnly: false };
    case 'archived':
      return { archivedOnly: true };
    default:
      return { includeArchived: true };
  }
};

export function CreditNotesPage() {
  const { bind } = useContentNavigation();
  const [activeTab, setActiveTab] = useListState<string | null>('creditNotes:activeTab', 'recent');
  const [recentNotes, setRecentNotes] = useListState<CreditNote[]>('creditNotes:recent', []);
  const [searchResults, setSearchResults] = useListState<CreditNote[]>('creditNotes:searchResults', []);
  const [searchQuery, setSearchQuery] = useListState('creditNotes:query', '');
  const [isLoadingRecent, setIsLoadingRecent] = useState(() => !wasPersisted('creditNotes:recent'));
  const [isSearching, setIsSearching] = useState(false);
  const [sortField, setSortField] = useListState<string>('creditNotes:sortField', 'crDate');
  const [sortDirection, setSortDirection] = useListState<SortDirection>('creditNotes:sortDirection', 'desc');
  const [statusFilter, setStatusFilter] = useListState<string>('creditNotes:statusFilter', 'all');
  const [dateRange, setDateRange] = useListState<DateRangeValue>('creditNotes:dateRange', [null, null]);
  const [startDate, endDate] = dateRange;
  const skipInitialRecentFetch = useRestoreGuard('creditNotes:recent');
  const skipInitialSearch = useRestoreGuard('creditNotes:searchResults');

  const handleSort = useCallback((field: string, direction: SortDirection) => {
    setSortField(field);
    setSortDirection(direction);
  }, [setSortField, setSortDirection]);

  // Load recent credit notes
  const loadRecent = useCallback(async () => {
    setIsLoadingRecent(true);
    try {
      const result = await window.electron.invoke(IpcChannel.GET_CREDIT_NOTES_PAGINATED, {
        page: 1,
        pageSize: 20,
        sortField,
        sortDirection,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        ...statusFilterParams(statusFilter),
      });
      if (result.success && result.data) {
        setRecentNotes(result.data.data ?? []);
      }
    } catch (error) {
      console.error('Failed to load recent credit notes:', error);
    } finally {
      setIsLoadingRecent(false);
    }
  }, [sortField, sortDirection, statusFilter, startDate, endDate, setRecentNotes]);

  useEffect(() => {
    if (skipInitialRecentFetch()) return;
    loadRecent();
  }, [loadRecent, skipInitialRecentFetch]);

  // Search credit notes
  const searchNotes = useCallback(
    async (query: string) => {
      if (!query || query.trim().length < 2) {
        setSearchResults([]);
        setIsSearching(false);
        return;
      }
      setIsSearching(true);
      try {
        const result = await window.electron.invoke(IpcChannel.GET_CREDIT_NOTES_PAGINATED, {
          page: 1,
          pageSize: 50,
          search: query,
          sortField,
          sortDirection,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          ...statusFilterParams(statusFilter),
        });
        if (result.success && result.data) {
          setSearchResults(result.data.data ?? []);
        }
      } catch (error) {
        console.error('Failed to search credit notes:', error);
      } finally {
        setIsSearching(false);
      }
    },
    [sortField, sortDirection, statusFilter, startDate, endDate, setSearchResults]
  );

  const debouncedSearch = useDebouncedCallback(searchNotes, 400);

  useEffect(() => {
    if (skipInitialSearch()) return;
    if (searchQuery.length >= 2) {
      searchNotes(searchQuery);
    }
  }, [sortField, sortDirection, statusFilter, startDate, endDate, searchNotes, searchQuery, skipInitialSearch]);

  const handleSearchChange = useCallback(
    (value: string) => {
      setSearchQuery(value);
      if (value.length >= 2) {
        setIsSearching(true);
        setActiveTab('all');
      }
      debouncedSearch(value);
    },
    [debouncedSearch, setSearchQuery, setActiveTab]
  );

  const baseColumns: Column<CreditNote>[] = useMemo(
    () => [
      {
        key: 'crNumber',
        header: 'CR #',
        width: 120,
        render: (note) => <Text fw={500}>{note.crNumber}</Text>,
      },
      {
        key: 'invNumber',
        header: 'Invoice #',
        width: 120,
        render: (note) => <Text size="sm">{note.invNumber || '-'}</Text>,
      },
      {
        key: 'crDate',
        header: 'Date',
        width: 120,
        sortable: true,
        render: (note) => formatDate(note.crDate),
      },
      {
        key: 'clientName',
        header: 'Client',
        render: (note) => (
          <Text truncate maw={200}>
            {note.clientName || '-'}
          </Text>
        ),
      },
      {
        key: 'total',
        header: 'Total',
        width: 110,
        sortable: true,
        render: (note) => <Text ta="right">{formatCurrency(note.total)}</Text>,
      },
      {
        key: 'balance',
        header: 'Remaining',
        width: 110,
        render: (note) => {
          const balance = parseFloat(note.total) - parseFloat(note.totalUsed);
          return (
            <Text ta="right" c={balance > 0 ? 'green' : 'dimmed'}>
              {formatCurrency(balance.toString())}
            </Text>
          );
        },
      },
      {
        key: 'status',
        header: 'Status',
        width: 90,
        render: (note) => {
          // Derive status from the remaining balance so fully-used notes always
          // read as "Used", even if the stored status is stale.
          const balance = parseFloat(note.total) - parseFloat(note.totalUsed);
          const effectiveStatus = note.isArchived ? 'archived' : balance > 0 ? 'A' : 'U';
          return (
            <Badge color={effectiveStatus === 'archived' ? 'gray' : statusColors[effectiveStatus] || 'gray'} variant="light">
              {effectiveStatus === 'archived' ? 'Archived' : statusLabels[effectiveStatus] || effectiveStatus}
            </Badge>
          );
        },
      },
    ],
    []
  );

  const columns: Column<CreditNote>[] = useMemo(
    () => [
      ...baseColumns,
      {
        key: 'actions',
        header: '',
        width: 50,
        render: (note) => (
          <Group gap="xs" justify="flex-end">
            <Tooltip label="View">
              <ActionIcon variant="subtle" {...bind(`/credit-notes/${note.id}`)}>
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
    <Stack gap="lg">
      {/* Header */}
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Title order={2}>Credit Notes</Title>
          <Text c="dimmed" size="sm">
            View and manage issued credit notes
          </Text>
        </Stack>
        <ActionIcon variant="subtle" onClick={loadRecent} title="Refresh">
          <IconRefresh size={18} />
        </ActionIcon>
      </Group>

      {/* Search + Status Filter */}
      <Group gap="sm" align="flex-end">
        <TextInput
          placeholder="Search by CR number, invoice number, or client name..."
          leftSection={isSearching ? <Loader size={14} /> : <IconSearch size={14} />}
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
            { label: 'Active', value: 'A' },
            { label: 'Used', value: 'U' },
            { label: 'Archived', value: 'archived' },
          ]}
        />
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
              {searchQuery.length >= 2 && searchResults.length > 0 && (
                <Badge ml="xs" size="sm" variant="light" color="blue">
                  {searchResults.length}
                </Badge>
              )}
            </Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="recent" p="md">
            <DataTable
              columns={columns}
              data={recentNotes}
              loading={isLoadingRecent}
              keyField="id"
              getRowPath={(note) => `/credit-notes/${note.id}`}
              emptyMessage="No recent credit notes"
              stickyActionsColumn
              sortField={sortField}
              sortDirection={sortDirection}
              onSort={handleSort}
            />
          </Tabs.Panel>

          <Tabs.Panel value="all" p="md">
            {searchQuery.length < 2 ? (
              <Center py="xl">
                <Stack align="center" gap="sm">
                  <IconSearch size={32} color="var(--mantine-color-dimmed)" />
                  <Text c="dimmed" size="sm" ta="center">
                    Enter at least 2 characters to search all credit notes
                  </Text>
                </Stack>
              </Center>
            ) : (
              <DataTable
                columns={columns}
                data={searchResults}
                loading={isSearching}
                keyField="id"
                getRowPath={(note) => `/credit-notes/${note.id}`}
                emptyMessage={`No credit notes found for "${searchQuery}"`}
                stickyActionsColumn
                sortField={sortField}
                sortDirection={sortDirection}
                onSort={handleSort}
              />
            )}
          </Tabs.Panel>
        </Tabs>
      </Paper>
    </Stack>
  );
}
