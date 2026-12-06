import { useState } from 'react';
import { Tabs } from '@mantine/core';
import {
  IconCloudUpload,
  IconUserCheck,
  IconKey,
  IconBug,
  IconDevices,
} from '@tabler/icons-react';
import { usePermissions } from '../../permissions';
import { BackupSettingsTab } from './BackupSettingsTab';
import { UserActivityTab } from './UserActivityTab';
import { UserPasswordsTab } from './UserPasswordsTab';
import { ErrorLogsTab } from './ErrorLogsTab';
import { MachinesSettingsTab } from './MachinesSettingsTab';

interface SystemSubTab {
  value: string;
  label: string;
  icon: React.ReactNode;
  /** Specific code that grants this sub-tab; omit for sub-tabs everyone can see. */
  permission?: string;
  component: React.ReactNode;
}

const systemSubTabs: SystemSubTab[] = [
  { value: 'backup', label: 'Backup', icon: <IconCloudUpload size={16} />, permission: 'MANAGE_DATABASE', component: <BackupSettingsTab /> },
  { value: 'machines', label: 'Machines', icon: <IconDevices size={16} />, permission: 'VIEW_MACHINES', component: <MachinesSettingsTab /> },
  { value: 'user-activity', label: 'User Activity', icon: <IconUserCheck size={16} />, permission: 'VIEW_USER_ACTIVITY', component: <UserActivityTab /> },
  { value: 'user-passwords', label: 'User Passwords', icon: <IconKey size={16} />, permission: 'RESET_EMPLOYEE_PASSWORD', component: <UserPasswordsTab /> },
  { value: 'error-logs', label: 'Error Logs', icon: <IconBug size={16} />, permission: 'VIEW_ERROR_LOGS', component: <ErrorLogsTab /> },
];

export function SystemSettingsTab() {
  const { canAny } = usePermissions();

  const visibleSubTabs = systemSubTabs.filter(
    (tab) => !tab.permission || canAny([tab.permission, 'MANAGE_SETTINGS'])
  );

  const [activeSubTab, setActiveSubTab] = useState<string | null>(visibleSubTabs[0]?.value ?? null);

  return (
    <Tabs value={activeSubTab} onChange={setActiveSubTab} keepMounted={false}>
      <Tabs.List>
        {visibleSubTabs.map((tab) => (
          <Tabs.Tab key={tab.value} value={tab.value} leftSection={tab.icon}>
            {tab.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>

      {visibleSubTabs.map((tab) => (
        <Tabs.Panel key={tab.value} value={tab.value} pt="lg">
          {tab.component}
        </Tabs.Panel>
      ))}
    </Tabs>
  );
}
