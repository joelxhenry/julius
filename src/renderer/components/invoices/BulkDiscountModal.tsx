import { Modal, Stack, Text, NumberInput, Group, Button, Alert } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { useState, useEffect } from 'react';

interface BulkDiscountModalProps {
  opened: boolean;
  onClose: () => void;
  onApply: (discountPercent: number) => void;
}

export function BulkDiscountModal({ opened, onClose, onApply }: BulkDiscountModalProps) {
  const [discountPercent, setDiscountPercent] = useState<number | ''>(0);
  const [error, setError] = useState<string | null>(null);

  // Reset when modal opens
  useEffect(() => {
    if (opened) {
      setDiscountPercent(0);
      setError(null);
    }
  }, [opened]);

  const handleApply = () => {
    // An emptied field reaches here as '' (Mantine 8's NumberInput), not 0 -
    // treat it as invalid rather than silently coercing to a number that
    // could propagate as NaN into every line's amount.
    if (discountPercent === '' || discountPercent < 0 || discountPercent > 100) {
      setError('Enter a discount percentage between 0 and 100');
      return;
    }
    onApply(discountPercent);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleApply();
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Apply Bulk Discount"
      size="sm"
      centered
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          Apply a uniform discount percentage to all line items. This will replace any existing discounts.
        </Text>

        <NumberInput
          label="Discount Percentage"
          placeholder="Enter discount %"
          value={discountPercent}
          onChange={(value) => {
            setDiscountPercent(value === '' ? '' : Number(value));
            setError(null);
          }}
          min={0}
          max={100}
          decimalScale={2}
          suffix="%"
          autoFocus
          onKeyDown={handleKeyDown}
          error={!!error}
        />

        {error && (
          <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light">
            {error}
          </Alert>
        )}

        <Group justify="flex-end" gap="sm">
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleApply}>Apply Discount</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
