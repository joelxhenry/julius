import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Stack,
  Title,
  Paper,
  Group,
  TextInput,
  Badge,
  ActionIcon,
  Text,
  Menu,
  Checkbox,
} from '@mantine/core';
import {
  IconSearch,
  IconPlus,
  IconEye,
  IconEdit,
  IconDotsVertical,
  IconTrash,
  IconRefresh,
  IconCheck,
  IconX,
} from '@tabler/icons-react';
import { useContentNavigation } from '../../hooks/useContentNavigation';
import { modals } from '@mantine/modals';
import { notifications } from '@mantine/notifications';
import { IpcChannel } from '../../../shared/types/ipc';
import { useDebouncedValue } from '@mantine/hooks';
import { DataTable, Column } from '../../components/common/DataTable';
import { PermissionButton, usePermissions } from '../../permissions';
import { useListState, useRestoreGuard, wasPersisted } from '../../hooks/useListState';
import { SupplierEditModal, type Supplier as FullSupplier } from '../../components/suppliers';

interface Supplier {
  id: number;
  company: string;
  contact1: string | null;
  phone1: string | null;
  email1: string | null;
  credit: string | null;
  isActive: boolean;
  isTaxable: boolean | null;
}

interface PaginatedResult {
  data: Supplier[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function SuppliersPage() {
  const { bind, go } = useContentNavigation();
  const { runWithPermission } = usePermissions();
  const [loading, setLoading] = useState(() => !wasPersisted('suppliers:suppliers'));
  const [suppliers, setSuppliers] = useListState<Supplier[]>('suppliers:suppliers', []);
  const [total, setTotal] = useListState('suppliers:total', 0);
  const [page, setPage] = useListState('suppliers:page', 1);
  const [totalPages, setTotalPages] = useListState('suppliers:totalPages', 1);
  const [search, setSearch] = useListState('suppliers:search', '');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [activeOnly, setActiveOnly] = useListState('suppliers:activeOnly', true);
  const skipInitialFetch = useRestoreGuard('suppliers:suppliers');
  const skipInitialPageReset = useRestoreGuard('suppliers:suppliers');
  const [editingSupplier, setEditingSupplier] = useState<FullSupplier | null>(null);

  const pageSize = 20;

  const requestEditSupplier = async (supplier: Supplier) => {
    const result = await window.electron.invoke(IpcChannel.GET_SUPPLIER, { id: supplier.id });
    if (result.success && result.data) {
      setEditingSupplier(result.data);
    } else {
      notifications.show({
        title: 'Error',
        message: result.error || 'Failed to load supplier',
        color: 'red',
      });
    }
  };

  const fetchSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const result = await window.electron.invoke(IpcChannel.GET_SUPPLIERS_PAGINATED, {
        page,
        pageSize,
        search: debouncedSearch,
        activeOnly,
      });

      if (result.success && result.data) {
        const paginatedResult = result.data as PaginatedResult;
        setSuppliers(paginatedResult.data);
        setTotal(paginatedResult.total);
        setTotalPages(paginatedResult.totalPages);
      }
    } catch (error) {
      console.error('Failed to fetch suppliers:', error);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, debouncedSearch, activeOnly, setSuppliers, setTotal, setTotalPages]);

  useEffect(() => {
    if (skipInitialFetch()) return;
    fetchSuppliers();
  }, [fetchSuppliers, skipInitialFetch]);

  // Reset to page 1 when filters change
  useEffect(() => {
    if (skipInitialPageReset()) return;
    setPage(1);
  }, [debouncedSearch, activeOnly, skipInitialPageReset, setPage]);

  // Sensitive actions elevate via another authorised user when the current user
  // lacks permission; the grant is recorded and then reverts to the current user.
  const requestDeleteSupplier = (supplier: Supplier) => {
    runWithPermission(
      { permissionCode: 'DELETE_SUPPLIER', actionLabel: `Delete supplier ${supplier.company}`, context: { entity: 'supplier', id: supplier.id } },
      () => handleDeleteSupplier(supplier)
    );
  };

  const requestToggleActive = (supplier: Supplier) => {
    runWithPermission(
      {
        permissionCode: 'ACTIVATE_SUPPLIER',
        actionLabel: `${supplier.isActive ? 'Deactivate' : 'Activate'} supplier ${supplier.company}`,
        context: { entity: 'supplier', id: supplier.id },
      },
      () => handleToggleActive(supplier)
    );
  };

  const handleDeleteSupplier = (supplier: Supplier) => {
    modals.openConfirmModal({
      title: 'Delete Supplier',
      children: (
        <Text size="sm">
          Are you sure you want to delete <strong>{supplier.company}</strong>? This action cannot be undone.
        </Text>
      ),
      labels: { confirm: 'Delete', cancel: 'Cancel' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          const result = await window.electron.invoke(IpcChannel.DELETE_SUPPLIER, { id: supplier.id });
          if (result.success) {
            notifications.show({
              title: 'Supplier Deleted',
              message: `${supplier.company} has been deleted successfully`,
              color: 'green',
            });
            fetchSuppliers();
          } else {
            notifications.show({
              title: 'Error',
              message: result.error || 'Failed to delete supplier',
              color: 'red',
            });
          }
        } catch (error) {
          notifications.show({
            title: 'Error',
            message: 'An unexpected error occurred',
            color: 'red',
          });
        }
      },
    });
  };

  const handleToggleActive = async (supplier: Supplier) => {
    try {
      const channel = supplier.isActive ? IpcChannel.DEACTIVATE_SUPPLIER : IpcChannel.ACTIVATE_SUPPLIER;
      const result = await window.electron.invoke(channel, { id: supplier.id });
      if (result.success) {
        notifications.show({
          title: supplier.isActive ? 'Supplier Deactivated' : 'Supplier Activated',
          message: `${supplier.company} has been ${supplier.isActive ? 'deactivated' : 'activated'}`,
          color: 'green',
        });
        fetchSuppliers();
      } else {
        notifications.show({
          title: 'Error',
          message: result.error || 'Failed to update supplier status',
          color: 'red',
        });
      }
    } catch (error) {
      notifications.show({
        title: 'Error',
        message: 'An unexpected error occurred',
        color: 'red',
      });
    }
  };

  const columns: Column<Supplier>[] = useMemo(
    () => [
      {
        key: 'company',
        header: 'Company',
        render: (supplier) => <Text fw={500}>{supplier.company}</Text>,
      },
      {
        key: 'contact1',
        header: 'Contact',
        render: (supplier) => <Text size="sm">{supplier.contact1 || '-'}</Text>,
      },
      {
        key: 'phone1',
        header: 'Phone',
        render: (supplier) => <Text size="sm">{supplier.phone1 || '-'}</Text>,
      },
      {
        key: 'email1',
        header: 'Email',
        render: (supplier) => <Text size="sm">{supplier.email1 || '-'}</Text>,
      },
      {
        key: 'isActive',
        header: 'Status',
        width: 100,
        render: (supplier) => (
          <Badge color={supplier.isActive ? 'green' : 'gray'} variant="light" size="sm">
            {supplier.isActive ? 'Active' : 'Inactive'}
          </Badge>
        ),
      },
      {
        key: 'actions',
        header: 'Actions',
        width: 100,
        render: (supplier) => (
          <Group gap="xs">
            <ActionIcon
              variant="subtle"
              color="blue"
              {...bind(`/suppliers/${supplier.id}`)}
              title="View details"
            >
              <IconEye size={16} />
            </ActionIcon>
            <Menu position="bottom-end" shadow="md">
              <Menu.Target>
                <ActionIcon variant="subtle" onClick={(e) => e.stopPropagation()}>
                  <IconDotsVertical size={16} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item
                  leftSection={<IconEdit size={14} />}
                  onClick={() => requestEditSupplier(supplier)}
                >
                  Edit
                </Menu.Item>
                <Menu.Item
                  leftSection={supplier.isActive ? <IconX size={14} /> : <IconCheck size={14} />}
                  onClick={() => requestToggleActive(supplier)}
                >
                  {supplier.isActive ? 'Deactivate' : 'Activate'}
                </Menu.Item>
                <Menu.Divider />
                <Menu.Item
                  leftSection={<IconTrash size={14} />}
                  color="red"
                  onClick={() => requestDeleteSupplier(supplier)}
                >
                  Delete
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        ),
      },
    ],
    [bind]
  );

  return (
    <Stack p="xl" gap="lg">
      <Group justify="space-between" align="center">
        <Title order={2}>Suppliers</Title>
        <PermissionButton
          permission="CREATE_SUPPLIER"
          whenDenied="disable"
          leftSection={<IconPlus size={16} />}
          onClick={() => go('/suppliers/new')}
        >
          Add Supplier
        </PermissionButton>
      </Group>

      <Paper p="md" radius="md" withBorder>
        <Stack gap="md">
          {/* Filters */}
          <Group gap="md">
            <TextInput
              placeholder="Search suppliers..."
              leftSection={<IconSearch size={16} />}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1 }}
            />
            <Checkbox
              label="Active Only"
              checked={activeOnly}
              onChange={(e) => setActiveOnly(e.target.checked)}
            />
            <ActionIcon variant="subtle" onClick={fetchSuppliers} title="Refresh">
              <IconRefresh size={18} />
            </ActionIcon>
          </Group>

          {/* Results count */}
          <Text size="sm" c="dimmed">
            {total} supplier{total !== 1 ? 's' : ''} found
          </Text>

          {/* Table */}
          <DataTable
            columns={columns}
            data={suppliers}
            loading={loading}
            keyField="id"
            getRowPath={(supplier) => `/suppliers/${supplier.id}`}
            emptyMessage="No suppliers found"
            page={page}
            totalPages={totalPages}
            onPageChange={setPage}
            skeletonRows={5}
            stickyActionsColumn
          />
        </Stack>
      </Paper>

      {editingSupplier && (
        <SupplierEditModal
          opened={!!editingSupplier}
          onClose={() => setEditingSupplier(null)}
          supplier={editingSupplier}
          onSave={fetchSuppliers}
        />
      )}
    </Stack>
  );
}
