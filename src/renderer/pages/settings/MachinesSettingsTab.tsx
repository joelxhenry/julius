import { useEffect, useRef, useState } from 'react';
import { Paper, Table, Badge, Text, Group, Button, Alert, Loader, Stack } from '@mantine/core';
import { IconAlertCircle, IconRefresh } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { IpcChannel } from '../../../shared/types/ipc';
import { usePermissions } from '../../permissions';

dayjs.extend(relativeTime);

interface MachineRow {
  id: number;
  machineId: string;
  machineName: string;
  role: 'host' | 'client';
  appVersion: string | null;
  lastSeenAt: string;
  currentUser: string | null;
  online: boolean;
}

const POLL_INTERVAL_MS = 30 * 1000;

export function MachinesSettingsTab() {
  const { can } = usePermissions();
  const [loading, setLoading] = useState(true);
  const [isHost, setIsHost] = useState(true);
  const [machines, setMachines] = useState<MachineRow[]>([]);
  const [triggeringId, setTriggeringId] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = async () => {
    const statusResult = await window.electron.getBackupStatus?.();
    if (statusResult?.success) {
      setIsHost(statusResult.data.isHost);
    }

    const result = await window.electron.invoke(IpcChannel.LIST_MACHINES);
    if (result.success) {
      setMachines(result.data);
    }
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      await load();
      setLoading(false);
    })();

    pollRef.current = setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const handleTriggerUpdateCheck = async (machine: MachineRow) => {
    setTriggeringId(machine.machineId);
    try {
      const result = await window.electron.invoke(IpcChannel.TRIGGER_MACHINE_UPDATE_CHECK, {
        machineId: machine.machineId,
      });
      if (result.success) {
        notifications.show({
          title: 'Update check queued',
          message: `${machine.machineName} will check for updates shortly.`,
          color: 'green',
        });
      } else {
        notifications.show({ title: 'Error', message: result.error, color: 'red' });
      }
    } finally {
      setTriggeringId(null);
    }
  };

  if (loading) {
    return (
      <Stack align="center" py="xl">
        <Loader size="lg" />
        <Text c="dimmed">Loading machines…</Text>
      </Stack>
    );
  }

  if (!isHost) {
    return (
      <Alert icon={<IconAlertCircle size={16} />} color="blue" variant="light">
        The Machines dashboard is available from the host machine only.
      </Alert>
    );
  }

  return (
    <Paper p="md" radius="md" withBorder>
      <Group justify="space-between" mb="md">
        <Text fw={500}>Connected Machines</Text>
        <Button variant="subtle" size="xs" leftSection={<IconRefresh size={14} />} onClick={load}>
          Refresh
        </Button>
      </Group>
      <Table.ScrollContainer minWidth={700}>
        <Table verticalSpacing="sm" highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Name</Table.Th>
              <Table.Th>Role</Table.Th>
              <Table.Th>Version</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Logged in as</Table.Th>
              <Table.Th ta="right">Actions</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {machines.length === 0 ? (
              <Table.Tr>
                <Table.Td colSpan={6}>
                  <Text c="dimmed" ta="center" py="xl">No machines have reported in yet</Text>
                </Table.Td>
              </Table.Tr>
            ) : (
              machines.map((machine) => (
                <Table.Tr key={machine.machineId}>
                  <Table.Td><Text size="sm" fw={500}>{machine.machineName}</Text></Table.Td>
                  <Table.Td><Text size="sm" tt="capitalize">{machine.role}</Text></Table.Td>
                  <Table.Td><Text size="sm">{machine.appVersion || '—'}</Text></Table.Td>
                  <Table.Td>
                    <Group gap="xs">
                      <Badge color={machine.online ? 'green' : 'gray'} variant="light" size="sm">
                        {machine.online ? 'Online' : 'Offline'}
                      </Badge>
                      <Text size="xs" c="dimmed">{dayjs(machine.lastSeenAt).fromNow()}</Text>
                    </Group>
                  </Table.Td>
                  <Table.Td><Text size="sm">{machine.currentUser || '—'}</Text></Table.Td>
                  <Table.Td ta="right">
                    {can('MANAGE_MACHINES') && machine.role !== 'host' && (
                      <Button
                        size="xs"
                        variant="light"
                        loading={triggeringId === machine.machineId}
                        onClick={() => handleTriggerUpdateCheck(machine)}
                      >
                        Check for updates
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))
            )}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Paper>
  );
}
