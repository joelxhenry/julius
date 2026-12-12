import {
  Stack,
  NavLink as MantineNavLink,
  Text,
  Box,
  ScrollArea,
  Divider,
} from "@mantine/core";
import {
  IconHome,
  IconPackages,
  IconCash,
  IconClock,
  IconDashboard,
  IconUsers,
  IconTruck,
  IconTruckDelivery,
  IconFilePlus,
  IconClipboardList,
  IconFileText,
  IconReceipt2,
} from "@tabler/icons-react";
import { useNavigate, useLocation } from "react-router-dom";
import { usePermissions } from "../../permissions";
import { useAuth } from "../../contexts/AuthContext";

interface NavItem {
  label: string;
  icon: React.ReactNode;
  path: string;
  shortcut?: string;
}

const mainNavItems: NavItem[] = [
  {
    label: "Home",
    icon: <IconHome size={20} stroke={1.5} />,
    path: "/",
    shortcut: "Alt+H",
  },
];

const businessNavItems: NavItem[] = [
  {
    label: "Inventory",
    icon: <IconPackages size={20} stroke={1.5} />,
    path: "/inventory",
    shortcut: "Alt+S",
  },
  {
    label: "Receive Parts",
    icon: <IconTruckDelivery size={20} stroke={1.5} />,
    path: "/inventory/manage/receive",
  },

  {
    label: "New Invoice",
    icon: <IconFilePlus size={20} stroke={1.5} />,
    path: "/invoices/form",
    shortcut: "Alt+I",
  },
  {
    label: "Quotations",
    icon: <IconFileText size={20} stroke={1.5} />,
    path: "/quotations",
  },
  {
    label: "Order Lists",
    icon: <IconClipboardList size={20} stroke={1.5} />,
    path: "/lists",
  },
  {
    label: "Clients",
    icon: <IconUsers size={20} stroke={1.5} />,
    path: "/clients",
  },
  {
    label: "Suppliers",
    icon: <IconTruck size={20} stroke={1.5} />,
    path: "/suppliers",
  },
  {
    label: "Business Expenses",
    icon: <IconReceipt2 size={20} stroke={1.5} />,
    path: "/expenses",
  },
  {
    label: "Payments",
    icon: <IconCash size={20} stroke={1.5} />,
    path: "/payments",
    shortcut: "Alt+P",
  },
  {
    label: "Attendance",
    icon: <IconClock size={20} stroke={1.5} />,
    path: "/attendance",
    shortcut: "Alt+C",
  },
];

const adminNavItems: NavItem[] = [
  {
    label: "Dashboard",
    icon: <IconDashboard size={20} stroke={1.5} />,
    path: "/dashboard",
    shortcut: "Alt+D",
  },
];

interface SidebarProps {
  onNavigate?: (path: string, event?: React.MouseEvent) => void;
  /** Gives nav items browser-like navigation: Ctrl/Cmd+click or right-click opens a new tab. */
  bind?: (path: string) => { onClick: (e: React.MouseEvent) => void; onContextMenu: (e: React.MouseEvent) => void };
}

export function Sidebar({ onNavigate, bind }: SidebarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { canAccessPath } = usePermissions();
  const { isSessionValid } = useAuth();

  // Hide entry points a logged-in user can't open rather than letting them
  // click into a block (EMP-08). With no active session there's no "can't"
  // to know yet, so show everything - clicking a protected item prompts for
  // sign-in the same way a keyboard shortcut or the landing page would.
  const canShow = (path: string) => !isSessionValid || canAccessPath(path);
  const visibleMain = mainNavItems.filter((item) => canShow(item.path));
  const visibleBusiness = businessNavItems.filter((item) => canShow(item.path));
  const visibleAdmin = adminNavItems.filter((item) => canShow(item.path));

  const handleNavClick = (path: string, event?: React.MouseEvent) => {
    if (onNavigate) {
      onNavigate(path, event);
    } else {
      navigate(path);
    }
  };

  const isPathMatch = (path: string) => {
    if (path === "/") {
      return location.pathname === "/";
    }
    return location.pathname.startsWith(path);
  };

  // Nested routes (e.g. "/inventory/manage/receive") match more than one nav
  // item's path prefix (e.g. "/inventory"); only the longest/most specific
  // match should render as active.
  const activePath = [...mainNavItems, ...businessNavItems, ...adminNavItems]
    .map((item) => item.path)
    .filter(isPathMatch)
    .reduce<string | null>((best, path) => (best === null || path.length > best.length ? path : best), null);

  const renderNavItem = (item: NavItem) => {
    const isActive = item.path === activePath;
    const navHandlers = bind
      ? bind(item.path)
      : { onClick: (e: React.MouseEvent) => handleNavClick(item.path, e) };

    return (
      <MantineNavLink
        key={item.path}
        label={item.label}
        leftSection={item.icon}
        rightSection={
          item.shortcut ? (
            <Text size="xs" c="dimmed">
              {item.shortcut}
            </Text>
          ) : null
        }
        active={isActive}
        variant="light"
        {...navHandlers}
        styles={{
          root: {
            borderRadius: "var(--mantine-radius-md)",
            transition: "all 150ms ease",
            "&:hover": {
              transform: "translateX(4px)",
            },
          },
          label: {
            fontWeight: isActive ? 600 : 500,
          },
        }}
      />
    );
  };

  return (
    <Box
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: "var(--mantine-color-body)",
        borderRight: "1px solid var(--mantine-color-default-border)",
      }}
    >
      <ScrollArea style={{ flex: 1 }} p="md">
        <Stack gap={4}>
          {visibleMain.map(renderNavItem)}

          {visibleBusiness.length > 0 && (
            <>
              <Divider my="sm" label="Business" labelPosition="left" />
              {visibleBusiness.map(renderNavItem)}
            </>
          )}

          {visibleAdmin.length > 0 && (
            <>
              <Divider my="sm" label="Admin" labelPosition="left" />
              {visibleAdmin.map(renderNavItem)}
            </>
          )}
        </Stack>
      </ScrollArea>

      <Box
        p="md"
        style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
      >
        <Text size="xs" c="dimmed" ta="center">
          Press ? for shortcuts
        </Text>
      </Box>
    </Box>
  );
}
