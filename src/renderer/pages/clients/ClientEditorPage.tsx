import { useState, useEffect } from 'react';
import {
  Stack,
  Title,
  Paper,
  Group,
  TextInput,
  Textarea,
  Button,
  Checkbox,
  NumberInput,
  Text,
  Loader,
  Alert,
  ActionIcon,
  Tooltip,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconDeviceFloppy,
  IconAlertCircle,
  IconCheck,
  IconUser,
  IconPhone,
  IconBuildingStore,
  IconCreditCard,
  IconRefresh,
  IconMapPin,
} from '@tabler/icons-react';
import { useTabContext } from '../../contexts/TabContext';
import { useContentNavigation } from '../../hooks/useContentNavigation';
import { IpcChannel } from '../../../shared/types/ipc';

interface ClientFormValues {
  clNumber: string;
  clientName: string;
  contact: string;
  phone: string;
  address1: string;
  address2: string;
  notes: string;
  isTaxable: boolean;
  creditLimit: number;
  creditTerms: number | null;
  creditEnabled: boolean;
  isBadCredit: boolean;
  isWholesale: boolean;
}

export function ClientEditorPage() {
  const { closeCurrentTab } = useTabContext();
  const { go, bind } = useContentNavigation();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = useForm<ClientFormValues>({
    initialValues: {
      clNumber: '',
      clientName: '',
      contact: '',
      phone: '',
      address1: '',
      address2: '',
      notes: '',
      isTaxable: true,
      creditLimit: 0,
      creditTerms: null,
      creditEnabled: true,
      isBadCredit: false,
      isWholesale: false,
    },
    validate: {
      clientName: (value) =>
        !value.trim()
          ? 'Client name is required'
          : value.length > 100
            ? 'Client name must be 100 characters or fewer'
            : null,
      creditLimit: (value) =>
        value < 0 ? 'Cannot be negative' : value > 9999999999999.99 ? 'Credit limit is too large' : null,
      creditTerms: (value) =>
        value != null && (value < 0 || !Number.isInteger(value))
          ? 'Enter a whole number of days'
          : null,
    },
  });

  useEffect(() => {
    generateClientCode();
  }, []);

  const generateClientCode = async (isInitialLoad = true) => {
    if (isInitialLoad) {
      setLoading(true);
    } else {
      setGeneratingCode(true);
    }
    setError(null);
    try {
      const code = `CL-${Date.now()}`;
      form.setFieldValue('clNumber', code);
    } catch (err) {
      console.error('Failed to generate client code:', err);
      setError(err instanceof Error ? err.message : 'Failed to generate client code');
    } finally {
      if (isInitialLoad) {
        setLoading(false);
      } else {
        setGeneratingCode(false);
      }
    }
  };

  const handleSubmit = async (values: ClientFormValues) => {
    setSubmitting(true);
    setError(null);

    try {
      const data = {
        clNumber: values.clNumber || null,
        clientName: values.clientName.trim(),
        contact: values.contact || null,
        phone: values.phone || null,
        address1: values.address1 || null,
        address2: values.address2 || null,
        notes: values.notes || null,
        isTaxable: values.isTaxable,
        creditLimit: values.creditLimit.toString(),
        creditTerms: (() => {
          const parsed = parseInt(String(values.creditTerms ?? ''), 10);
          return Number.isNaN(parsed) ? null : String(parsed);
        })(),
        creditEnabled: values.creditEnabled,
        isBadCredit: values.isBadCredit,
        isWholesale: values.isWholesale,
      };

      const result = await window.electron.invoke(IpcChannel.CREATE_CLIENT, data);

      if (result.success) {
        notifications.show({
          title: 'Client Created',
          message: `${values.clientName} has been created successfully`,
          color: 'green',
          icon: <IconCheck size={16} />,
        });
        const clientId = result.data?.id;
        go(clientId ? `/clients/${clientId}` : '/clients');
      } else {
        setError(result.error || 'Failed to create client');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <Stack p="xl" align="center" justify="center" h={400}>
        <Loader size="lg" />
        <Text c="dimmed">Loading...</Text>
      </Stack>
    );
  }

  return (
    <Stack p="xl" gap="lg">
      <Group justify="space-between" align="center">
        <Group>
          <Button
            variant="subtle"
            leftSection={<IconArrowLeft size={16} />}
            onClick={() => closeCurrentTab()}
          >
            Back
          </Button>
          <Title order={2}>Add Client</Title>
        </Group>
      </Group>

      {error && (
        <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light">
          {error}
        </Alert>
      )}

      <form onSubmit={form.onSubmit(handleSubmit)}>
        <Stack gap="lg">
          {/* Basic Information */}
          <Paper p="lg" radius="md" withBorder>
            <Stack gap="md">
              <Group gap="xs">
                <IconUser size={20} />
                <Title order={4}>Basic Information</Title>
              </Group>

              <TextInput
                label="Client Name"
                placeholder="Enter client name"
                required
                maxLength={100}
                {...form.getInputProps('clientName')}
              />

              <Group grow>
                <TextInput
                  label="Client Number"
                  placeholder="e.g., CL-123456"
                  description="Auto-generated"
                  rightSection={
                    <Tooltip label="Generate new code">
                      <ActionIcon
                        variant="subtle"
                        onClick={() => generateClientCode(false)}
                        loading={generatingCode}
                      >
                        <IconRefresh size={16} />
                      </ActionIcon>
                    </Tooltip>
                  }
                  {...form.getInputProps('clNumber')}
                />
                <TextInput
                  label="Contact Person"
                  placeholder="Enter contact person"
                  {...form.getInputProps('contact')}
                />
              </Group>
            </Stack>
          </Paper>

          {/* Contact Information */}
          <Paper p="lg" radius="md" withBorder>
            <Stack gap="md">
              <Group gap="xs">
                <IconPhone size={20} />
                <Title order={4}>Contact Information</Title>
              </Group>

              <TextInput
                label="Phone"
                placeholder="Enter phone number"
                {...form.getInputProps('phone')}
              />
            </Stack>
          </Paper>

          {/* Address */}
          <Paper p="lg" radius="md" withBorder>
            <Stack gap="md">
              <Group gap="xs">
                <IconMapPin size={20} />
                <Title order={4}>Address</Title>
              </Group>

              <TextInput
                label="Address Line 1"
                placeholder="Enter street address"
                {...form.getInputProps('address1')}
              />

              <TextInput
                label="Address Line 2"
                placeholder="Enter apartment, suite, etc."
                {...form.getInputProps('address2')}
              />
            </Stack>
          </Paper>

          {/* Credit & Pricing */}
          <Paper p="lg" radius="md" withBorder>
            <Stack gap="md">
              <Group gap="xs">
                <IconCreditCard size={20} />
                <Title order={4}>Credit & Pricing</Title>
              </Group>

              <Group grow>
                <NumberInput
                  label="Credit Limit"
                  placeholder="0.00"
                  prefix="$"
                  min={0}
                  max={9999999999999.99}
                  decimalScale={2}
                  fixedDecimalScale
                  thousandSeparator=","
                  {...form.getInputProps('creditLimit')}
                />
                <NumberInput
                  label="Credit Terms"
                  description="Number of days credit is extended"
                  placeholder="e.g. 30"
                  suffix=" days"
                  min={0}
                  step={1}
                  allowDecimal={false}
                  allowNegative={false}
                  {...form.getInputProps('creditTerms')}
                />
              </Group>

              <Group grow>
                <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '8px' }}>
                  <Checkbox
                    label="Enable Credit"
                    description="Allow this client to purchase on credit"
                    {...form.getInputProps('creditEnabled', { type: 'checkbox' })}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '8px' }}>
                  <Checkbox
                    label="Bad Credit"
                    description="Mark client as bad credit"
                    {...form.getInputProps('isBadCredit', { type: 'checkbox' })}
                  />
                </div>
              </Group>
            </Stack>
          </Paper>

          {/* Tax & Settings */}
          <Paper p="lg" radius="md" withBorder>
            <Stack gap="md">
              <Group gap="xs">
                <IconBuildingStore size={20} />
                <Title order={4}>Tax & Settings</Title>
              </Group>

              <Checkbox
                label="Taxable"
                description="Check if this client is taxable"
                {...form.getInputProps('isTaxable', { type: 'checkbox' })}
              />

              <Checkbox
                label="Wholesale pricing"
                description="Bill this client at wholesale prices (prefills the invoice pricing tier)"
                {...form.getInputProps('isWholesale', { type: 'checkbox' })}
              />
            </Stack>
          </Paper>

          {/* Notes */}
          <Paper p="lg" radius="md" withBorder>
            <Stack gap="md">
              <Title order={4}>Notes</Title>

              <Textarea
                label="Notes"
                placeholder="Enter any additional notes about this client"
                rows={4}
                {...form.getInputProps('notes')}
              />
            </Stack>
          </Paper>

          {/* Actions */}
          <Group justify="flex-end">
            <Button variant="subtle" {...bind('/clients')}>
              Cancel
            </Button>
            <Button type="submit" leftSection={<IconDeviceFloppy size={16} />} loading={submitting}>
              Create Client
            </Button>
          </Group>
        </Stack>
      </form>
    </Stack>
  );
}
