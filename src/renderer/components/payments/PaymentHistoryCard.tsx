import { useState, useEffect, useCallback, useMemo } from 'react';
import { Paper, Stack, Text, Group, Badge, ThemeIcon, ActionIcon, Menu, Modal, Textarea, Button, Alert } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconCash, IconReceipt, IconDotsVertical, IconX } from '@tabler/icons-react';
import { IpcChannel } from '../../../shared/types/ipc';
import { parseLocalDateString } from '../../../shared/utils/date';
import { useAuth } from '../../contexts/AuthContext';
import { useContentNavigation } from '../../hooks/useContentNavigation';
import { useEmployeeNames } from '../../hooks/useEmployeeNames';
import { DataTable, Column } from '../common/DataTable';
import { usePermissions } from '../../permissions';

interface Payment {
  id: number;
  documentType: string;
  documentNumber: string;
  invoiceNumber: string | null;
  creditNoteNumber: string | null;
  payerName: string | null;
  paymentDate: string | null;
  paymentDesc: string | null;
  paymentDesc2: string | null;
  transactionReference: string | null;
  amount: string;
  processedById: number | null;
  createdAt: string;
}

interface PaymentHistoryCardProps {
  invoiceNumber: string;
  invoiceTotal: number;
  totalPaid: number;
  onPaymentVoided?: () => void;
}

const formatCurrency = (value: string | number) => {
  const num = typeof value === 'string' ? parseFloat(value) : value;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(num);
};

const formatDate = (dateStr: string | null) => {
  if (!dateStr) return '-';
  const date = parseLocalDateString(dateStr);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export function PaymentHistoryCard({ invoiceNumber, invoiceTotal, totalPaid, onPaymentVoided }: PaymentHistoryCardProps) {
  const { user } = useAuth();
  const { bind } = useContentNavigation();
  const { runWithPermission } = usePermissions();
  const [payments, setPayments] = useState<Payment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [voidModalOpen, { open: openVoidModal, close: closeVoidModal }] = useDisclosure(false);
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [isVoiding, setIsVoiding] = useState(false);
  const processedByNames = useEmployeeNames(payments.map((p) => p.processedById));

  const loadPayments = useCallback(async () => {
    setIsLoading(true);
    try {
      const result = await window.electron.invoke(IpcChannel.GET_PAYMENTS_BY_INVOICE, {
        invoiceNumber,
      });
      if (result.success && result.data) {
        console.log('PaymentHistoryCard: Loaded payments:', result.data);
        setPayments(result.data);
      }
    } catch (error) {
      console.error('Failed to load payment history:', error);
    } finally {
      setIsLoading(false);
    }
  }, [invoiceNumber]);

  useEffect(() => {
    if (invoiceNumber) {
      loadPayments();
    }
  }, [invoiceNumber, loadPayments]);

  const handleVoidClick = useCallback((payment: Payment) => {
    runWithPermission(
      { permissionCode: 'VOID_PAYMENT', actionLabel: 'Void payment', context: { entity: 'payment', id: payment.id } },
      () => {
        setSelectedPayment(payment);
        setVoidReason('');
        openVoidModal();
      }
    );
  }, [runWithPermission, openVoidModal]);

  const handleVoidConfirm = useCallback(async () => {
    if (!selectedPayment || !user) return;

    if (!voidReason.trim()) {
      notifications.show({
        title: 'Error',
        message: 'Please provide a reason for voiding this payment',
        color: 'red',
      });
      return;
    }

    setIsVoiding(true);
    try {
      const result = await window.electron.invoke(IpcChannel.VOID_PAYMENT, {
        paymentId: selectedPayment.id,
        voidedById: user.id,
        voidReason: voidReason.trim(),
      });

      if (result.success) {
        notifications.show({
          title: 'Payment Voided',
          message: `Payment of ${formatCurrency(selectedPayment.amount)} has been voided`,
          color: 'green',
        });
        closeVoidModal();
        loadPayments();
        onPaymentVoided?.();
      } else {
        notifications.show({
          title: 'Error',
          message: result.error || 'Failed to void payment',
          color: 'red',
        });
      }
    } catch (error) {
      notifications.show({
        title: 'Error',
        message: error instanceof Error ? error.message : 'Failed to void payment',
        color: 'red',
      });
    } finally {
      setIsVoiding(false);
    }
  }, [selectedPayment, user, voidReason, closeVoidModal, loadPayments, onPaymentVoided]);

  const balanceDue = invoiceTotal - totalPaid;

  // Build a set of IDs for positive payments that have a matching void reversal in the list
  const voidedIds = useMemo(() => {
    const voided = new Set<number>();
    const voidReversals = payments.filter(
      (p) => parseFloat(p.amount) < 0 && p.paymentDesc?.includes('VOID')
    );
    if (voidReversals.length === 0) return voided;
    payments.forEach((p) => {
      if (parseFloat(p.amount) > 0 && !p.paymentDesc?.includes('VOID')) {
        const hasReversal = voidReversals.some(
          (v) => Math.abs(parseFloat(v.amount)) === parseFloat(p.amount)
        );
        if (hasReversal) voided.add(p.id);
      }
    });
    return voided;
  }, [payments]);

  // Define columns for DataTable
  const columns: Column<Payment>[] = useMemo(() => [
    {
      key: 'date',
      header: 'Date',
      width: 100,
      render: (payment) => (
        <Text size="sm">{formatDate(payment.paymentDate)}</Text>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      render: (payment) => {
        const amount = parseFloat(payment.amount);
        const isVoidEntry = amount < 0 || payment.paymentDesc?.includes('VOID');
        const isVoided = voidedIds.has(payment.id);
        const isCreditNote = payment.documentType === 'CREDIT' && !!payment.creditNoteNumber;
        return (
          <Group gap={4} wrap="nowrap">
            {isCreditNote ? (
              <>
                <ThemeIcon size={16} color="teal" variant="transparent">
                  <IconReceipt size={14} />
                </ThemeIcon>
                <Badge
                  size="sm"
                  color="teal"
                  variant="light"
                  style={{ cursor: 'pointer' }}
                  {...bind(`/credit-notes?search=${payment.creditNoteNumber}`)}
                >
                  {payment.creditNoteNumber}
                </Badge>
              </>
            ) : (
              <Text size="sm" td={isVoided ? 'line-through' : undefined} c={isVoided ? 'dimmed' : undefined}>
                {payment.paymentDesc2 || payment.paymentDesc || '-'}
              </Text>
            )}
            {isVoidEntry && <Badge size="xs" color="red" variant="light">VOID</Badge>}
            {isVoided && <Badge size="xs" color="red" variant="outline">Voided</Badge>}
          </Group>
        );
      },
    },
    {
      key: 'amount',
      header: 'Amount',
      width: 100,
      render: (payment) => {
        const amount = parseFloat(payment.amount);
        const isVoidEntry = amount < 0 || payment.paymentDesc?.includes('VOID');
        const isVoided = voidedIds.has(payment.id);
        return (
          <Text
            size="sm"
            fw={500}
            c={isVoidEntry ? 'red' : isVoided ? 'dimmed' : 'green'}
            td={isVoided ? 'line-through' : undefined}
            ta="right"
          >
            {isVoidEntry ? '-' : '+'}{formatCurrency(Math.abs(amount))}
          </Text>
        );
      },
    },
    {
      key: 'processedBy',
      header: 'Processed By',
      render: (payment) => {
        if (payment.processedById == null) {
          return <Text size="sm" c="dimmed">—</Text>;
        }
        return (
          <Text size="sm">
            {processedByNames.get(payment.processedById) ?? `Employee #${payment.processedById}`}
          </Text>
        );
      },
    },
    {
      key: 'notes',
      header: 'Notes/Ref',
      render: (payment) => {
        const isCreditNote = payment.documentType === 'CREDIT' && !!payment.creditNoteNumber;
        const parts: string[] = [];
        if (payment.transactionReference) {
          parts.push(`Ref: ${payment.transactionReference}`);
        }
        if (!isCreditNote && payment.paymentDesc && !payment.paymentDesc.includes('VOID')) {
          parts.push(payment.paymentDesc);
        }
        return (
          <Text size="sm" c="dimmed" truncate maw={150}>
            {parts.length > 0 ? parts.join(' | ') : '-'}
          </Text>
        );
      },
    },
    {
      key: 'actions',
      header: '',
      width: 40,
      render: (payment) => {
        const amount = parseFloat(payment.amount);
        const isVoidEntry = amount < 0 || payment.paymentDesc?.includes('VOID');
        const isVoided = voidedIds.has(payment.id);
        // Mirrors the backend guard in PaymentTransactionService.voidPayment:
        // once the invoice's paid balance has dropped below this payment's
        // amount (e.g. a refund already returned the money), there is
        // nothing left on the invoice to void.
        const alreadyReversedElsewhere = totalPaid < amount - 0.01;
        if (isVoidEntry || isVoided || amount <= 0 || alreadyReversedElsewhere) return null;
        return (
          <Menu shadow="md" width={150} position="bottom-end">
            <Menu.Target>
              <ActionIcon variant="subtle" size="sm" color="gray">
                <IconDotsVertical size={14} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item
                leftSection={<IconX size={14} />}
                color="red"
                onClick={() => handleVoidClick(payment)}
              >
                Void Payment
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        );
      },
    },
  ], [handleVoidClick, voidedIds, bind, totalPaid, processedByNames]);

  return (
    <div>
      <Stack gap="md">
        <Group justify="space-between">
          <Group gap="xs">
            <ThemeIcon variant="light" color="green" size="sm">
              <IconCash size={14} />
            </ThemeIcon>
            <Text fw={600} size="sm">Payment History</Text>
          </Group>
          <Badge
            color={balanceDue <= 0 ? 'green' : 'orange'}
            variant="light"
          >
            {balanceDue <= 0 ? 'Paid in Full' : `${formatCurrency(balanceDue)} Due`}
          </Badge>
        </Group>

        {payments.length === 0 && !isLoading ? (
          <Stack align="center" py="lg" gap="xs">
            <ThemeIcon variant="light" color="gray" size="lg" radius="xl">
              <IconReceipt size={18} />
            </ThemeIcon>
            <Text size="sm" c="dimmed">No payments recorded</Text>
          </Stack>
        ) : (
          <>
            <DataTable
              columns={columns}
              data={payments}
              loading={isLoading}
              keyField="id"
              emptyMessage="No payments recorded"
              minWidth={400}
              skeletonRows={3}
              stickyActionsColumn
              getRowPath={(payment) => `/payments/${payment.id}`}
            />

            {payments.length > 0 && (
              <Group justify="space-between" pt="xs" style={{ borderTop: '1px solid var(--mantine-color-gray-3)' }}>
                <Text size="sm" c="dimmed">
                  Total Paid: <Text span fw={600} c="green">{formatCurrency(totalPaid)}</Text>
                </Text>
                <Text size="sm" c="dimmed">
                  Invoice Total: <Text span fw={500}>{formatCurrency(invoiceTotal)}</Text>
                </Text>
              </Group>
            )}
          </>
        )}
      </Stack>

      {/* Void Payment Modal */}
      <Modal
        opened={voidModalOpen}
        onClose={closeVoidModal}
        title={
          <Group gap="xs">
            <IconX size={20} color="var(--mantine-color-red-6)" />
            <Text fw={600}>Void Payment</Text>
          </Group>
        }
        centered
        size="sm"
      >
        <Stack gap="md">
          {selectedPayment && (
            <>
              <Stack gap={4} p="sm" style={{ backgroundColor: 'var(--mantine-color-red-light)', borderRadius: 'var(--mantine-radius-sm)' }}>
                <Group justify="space-between">
                  <Text size="sm" c="dimmed">Amount</Text>
                  <Text size="sm" fw={500}>{formatCurrency(selectedPayment.amount)}</Text>
                </Group>
                <Group justify="space-between">
                  <Text size="sm" c="dimmed">Date</Text>
                  <Text size="sm">{formatDate(selectedPayment.paymentDate)}</Text>
                </Group>
                <Group justify="space-between">
                  <Text size="sm" c="dimmed">Method</Text>
                  <Text size="sm">
                    {selectedPayment.documentType === 'CREDIT' && selectedPayment.creditNoteNumber
                      ? `Credit Note ${selectedPayment.creditNoteNumber}`
                      : selectedPayment.paymentDesc2 || selectedPayment.paymentDesc || '-'}
                  </Text>
                </Group>
              </Stack>

              {selectedPayment.documentType === 'CREDIT' && selectedPayment.creditNoteNumber && (
                <Alert icon={<IconReceipt size={16} />} color="teal" variant="light">
                  <Text size="sm">
                    Voiding this payment will restore{' '}
                    <Text span fw={600}>{formatCurrency(selectedPayment.amount)}</Text>{' '}
                    back to credit note{' '}
                    <Text span fw={600}>{selectedPayment.creditNoteNumber}</Text>.
                  </Text>
                </Alert>
              )}
            </>
          )}

          <Text size="sm" c="dimmed">
            This will reverse the payment and restore the invoice balance. This action cannot be undone.
          </Text>

          <Textarea
            label="Reason for voiding"
            placeholder="Enter the reason for voiding this payment..."
            value={voidReason}
            onChange={(e) => setVoidReason(e.currentTarget.value)}
            minRows={2}
            required
          />

          <Group justify="flex-end" gap="sm">
            <Button variant="subtle" onClick={closeVoidModal} disabled={isVoiding}>
              Cancel
            </Button>
            <Button
              color="red"
              onClick={handleVoidConfirm}
              loading={isVoiding}
              disabled={!voidReason.trim()}
            >
              Void Payment
            </Button>
          </Group>
        </Stack>
      </Modal>
    </div>
  );
}
