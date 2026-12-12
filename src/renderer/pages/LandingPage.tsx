import { SimpleGrid, Stack, Title, Text, Box, Kbd, Group } from '@mantine/core';
import {
  IconFileInvoice,
  IconFileText,
  IconPackages,
  IconSearch,
  IconCash,
  IconClock,
  IconDashboard,
} from '@tabler/icons-react';
import { ActionCard } from '../components/common/ActionCard';
import { PinVerificationModal } from '../components/auth/PinVerificationModal';
import { useProtectedTabNavigation } from '../hooks/useProtectedTabNavigation';
import { getRouteDescription, getRoutePermission } from '../router/permissions';
import { usePermissions } from '../permissions';
import { useAuth } from '../contexts/AuthContext';

const actionItems = [
  {
    id: 'create-invoice',
    title: 'Create Invoice',
    description: 'Create a new sales invoice',
    icon: <IconFileInvoice size={24} />,
    shortcut: 'Alt+I',
    path: '/invoices/form',
    color: 'blue',
  },
  {
    id: 'quotations',
    title: 'Quotations',
    description: 'View and search all quotations',
    icon: <IconFileText size={24} />,
    path: '/quotations',
    color: 'violet',
  },
  {
    id: 'search-inventory',
    title: 'Search Inventory',
    description: 'Browse and search parts',
    icon: <IconPackages size={24} />,
    shortcut: 'Alt+S',
    path: '/inventory',
    color: 'green',
  },
  {
    id: 'search-invoices',
    title: 'Search Invoices',
    description: 'Find existing invoices',
    icon: <IconSearch size={24} />,
    shortcut: 'Alt+F',
    path: '/invoices',
    color: 'cyan',
  },
  {
    id: 'search-payments',
    title: 'Search Payments',
    description: 'Find existing payments',
    icon: <IconCash size={24} />,
    shortcut: 'Alt+P',
    path: '/payments',
    color: 'teal',
  },
  {
    id: 'clock-in-out',
    title: 'Clock In/Out',
    description: 'Employee time tracking',
    icon: <IconClock size={24} />,
    shortcut: 'Alt+C',
    path: '/attendance',
    color: 'orange',
  },
] as const;

const dashboardItem = {
  id: 'dashboard',
  title: 'Dashboard',
  description: 'Reports, HR, Settings, User Management',
  icon: <IconDashboard size={24} />,
  shortcut: 'Alt+D',
  path: '/dashboard',
  color: 'indigo',
} as const;

export function LandingPage() {
  const {
    navigateTo,
    bind,
    pinModalOpen,
    pendingNavigation,
    requiredPermission,
    handlePinVerified,
    handlePinModalClose,
  } = useProtectedTabNavigation();
  const { can } = usePermissions();
  const { isSessionValid } = useAuth();

  // Only show quick actions the current user can actually open - clicking
  // through to a PIN prompt for every hidden feature just to find out it's
  // off-limits is confusing, not a real safeguard (EMP-08). That only holds
  // once someone is actually signed in with a known permission set; with no
  // active session there's nothing to know yet, so show every action and let
  // navigateTo's existing PIN prompt gate the protected ones.
  const visibleActionItems = actionItems.filter((item) => {
    if (!isSessionValid) return true;
    const permission = getRoutePermission(item.path);
    return !permission || can(permission);
  });
  const dashboardPermission = getRoutePermission(dashboardItem.path);
  const canViewDashboard = !isSessionValid || !dashboardPermission || can(dashboardPermission);

  return (
    <>
      <Box p="xl" maw={1200} mx="auto">
        <Stack gap="xl">
          <Stack gap="xs">
            <Title order={2}>Quick Actions</Title>
            <Text c="dimmed" size="sm">
              Select an action below or use keyboard shortcuts
            </Text>
          </Stack>

          <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
            {visibleActionItems.map((item) => (
              <ActionCard
                key={item.id}
                icon={item.icon}
                title={item.title}
                description={item.description}
                shortcut={item.shortcut}
                onClick={(e) => navigateTo(item.path, e)}
                onContextMenu={bind(item.path).onContextMenu}
                color={item.color}
              />
            ))}
          </SimpleGrid>

          {canViewDashboard && (
            <Box>
              <ActionCard
                icon={dashboardItem.icon}
                title={dashboardItem.title}
                description={dashboardItem.description}
                shortcut={dashboardItem.shortcut}
                onClick={(e) => navigateTo(dashboardItem.path, e)}
                onContextMenu={bind(dashboardItem.path).onContextMenu}
                color={dashboardItem.color}
              />
            </Box>
          )}

          <Group justify="center" gap="xs" mt="md">
            <Text size="sm" c="dimmed">
              Press
            </Text>
            <Kbd size="sm">?</Kbd>
            <Text size="sm" c="dimmed">
              for keyboard shortcuts
            </Text>
          </Group>
        </Stack>
      </Box>

      <PinVerificationModal
        opened={pinModalOpen}
        onClose={handlePinModalClose}
        onVerified={handlePinVerified}
        requiredPermission={requiredPermission}
        title="Authentication Required"
        description={`Search for your name and enter your password to ${pendingNavigation ? getRouteDescription(pendingNavigation) : 'this feature'}`}
      />
    </>
  );
}
