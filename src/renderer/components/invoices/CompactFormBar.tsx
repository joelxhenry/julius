import { RefObject } from "react";
import {
  Group,
  TextInput,
  Textarea,
  Select,
  Switch,
  Autocomplete,
  Loader,
  Paper,
  ActionIcon,
  Text,
  Stack,
  Collapse,
  UnstyledButton,
  Badge,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { DateInput } from "@mantine/dates";
import { IconSearch, IconX, IconChevronDown, IconChevronRight, IconUserCheck, IconUserPlus } from "@tabler/icons-react";
import { parseLocalDateString } from "../../../shared/utils/date";

interface Client {
  id: number;
  clientName: string;
  clNumber: string | null;
  phone: string | null;
  address1: string | null;
  address2: string | null;
  isTaxable: boolean;
  creditLimit: string | null;
  creditTerms: string | null;
  isBadCredit: boolean;
}

interface CompactFormBarProps {
  invDate: Date;
  setInvDate: (date: Date) => void;
  reference: string;
  setReference: (ref: string) => void;
  client: Client | null;
  clientSearch: string;
  setClientSearch: (search: string) => void;
  clientOptions: { value: string; label: string; client: Client }[];
  isSearchingClients: boolean;
  onClientSearchChange: (value: string) => void;
  onClientSelect: (value: string) => void;
  onClientClear?: () => void;
  pricing: string;
  setPricing: (pricing: string) => void;
  creditTerms: string;
  setCreditTerms: (terms: string) => void;
  isTaxable: boolean;
  setIsTaxable: (taxable: boolean) => void;
  taxRate: number;
  notes?: string;
  setNotes?: (notes: string) => void;
  referenceInputRef?: RefObject<HTMLInputElement | null>;
  pricingSelectRef?: RefObject<HTMLInputElement | null>;
}

export function CompactFormBar({
  invDate,
  setInvDate,
  reference,
  setReference,
  client,
  clientSearch,
  setClientSearch,
  clientOptions,
  isSearchingClients,
  onClientSearchChange,
  onClientSelect,
  onClientClear,
  pricing,
  setPricing,
  creditTerms,
  setCreditTerms,
  isTaxable,
  setIsTaxable,
  taxRate,
  notes,
  setNotes,
  referenceInputRef,
  pricingSelectRef,
}: CompactFormBarProps) {
  const [notesOpen, { toggle: toggleNotes }] = useDisclosure(false);
  return (
    <Paper withBorder p="xs" radius="md">
      <Stack gap="sm"  h="100%" align="left">
        {/* Client Search */}
        <Autocomplete
          placeholder="Search client..."
          value={clientSearch}
          onChange={(value) => {
            setClientSearch(value);
            onClientSearchChange(value);
          }}
          onOptionSubmit={onClientSelect}
          data={clientOptions.map((o) => ({ value: o.value, label: o.label }))}
          rightSection={
            client && onClientClear ? (
              <ActionIcon size="sm" variant="subtle" onClick={onClientClear}>
                <IconX size={14} />
              </ActionIcon>
            ) : isSearchingClients ? (
              <Loader size={14} />
            ) : (
              <IconSearch size={14} />
            )
          }
          style={{ flex: 1, minWidth: 200, maxWidth: 300 }}
          size="xs"
        />

        <Group gap="md" style={{ flex: 1 }} align="center">
          {/* Client status: on-record (registered) vs custom (free-typed, not in system) */}
          {client ? (
            <Group gap={6} wrap="nowrap" style={{ maxWidth: 320 }}>
              <Badge
                color="teal"
                variant="light"
                size="sm"
                leftSection={<IconUserCheck size={12} />}
              >
                On record
              </Badge>
              <Text size="sm" fw={500} c="teal" truncate>
                {client.clientName}
                {client.clNumber ? ` (${client.clNumber})` : ""}
              </Text>
            </Group>
          ) : clientSearch.trim() ? (
            <Group gap={6} wrap="nowrap" style={{ maxWidth: 320 }}>
              <Badge
                color="orange"
                variant="light"
                size="sm"
                leftSection={<IconUserPlus size={12} />}
              >
                Walk-in
              </Badge>
              <Text size="sm" c="orange.7" truncate>
                {clientSearch.trim()} (not in system)
              </Text>
            </Group>
          ) : null}

          {/* Date */}
          <DateInput
            value={invDate}
            onChange={(value) => {
              if (!value) return;
              setInvDate(typeof value === 'string' ? parseLocalDateString(value) : value);
            }}
            size="xs"
            style={{ width: 130 }}
            valueFormat="DD/MM/YYYY"
          />

          {/* Reference */}
          <TextInput
            placeholder="Reference"
            value={reference}
            onChange={(e) => setReference(e.currentTarget.value)}
            size="xs"
            style={{ width: 120 }}
            ref={referenceInputRef}
          />

          {/* Pricing */}
          <Select
            value={pricing}
            onChange={(value) => setPricing(value || "R")}
            data={[
              { value: "R", label: "Retail" },
              { value: "W", label: "Wholesale" },
            ]}
            size="xs"
            style={{ width: 100 }}
            ref={pricingSelectRef}
          />

          {/* Credit Terms */}
          <TextInput
            placeholder="Terms"
            value={creditTerms}
            onChange={(e) => setCreditTerms(e.currentTarget.value)}
            size="xs"
            style={{ width: 80 }}
          />

          {/* Taxable */}
          <Group gap={4} wrap="nowrap">
            <Switch
              checked={isTaxable}
              onChange={(e) => setIsTaxable(e.currentTarget.checked)}
              size="xs"
            />
            <Text size="xs" c="dimmed">
              {isTaxable ? `GCT ${(taxRate * 100).toFixed(0)}%` : "No Tax"}
            </Text>
          </Group>

          {/* Notes Toggle */}
          {setNotes && (
            <UnstyledButton onClick={toggleNotes}>
              <Group gap={4}>
                {notesOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                <Text size="xs" c={notes ? "blue" : "dimmed"}>
                  {notes ? "Notes" : "Add Notes"}
                </Text>
              </Group>
            </UnstyledButton>
          )}
        </Group>

        {/* Notes Collapse */}
        {setNotes && (
          <Collapse in={notesOpen}>
            <Textarea
              placeholder="Add notes for this invoice..."
              value={notes || ""}
              onChange={(e) => setNotes(e.currentTarget.value)}
              size="xs"
              autosize
              minRows={2}
              maxRows={4}
            />
          </Collapse>
        )}
      </Stack>
    </Paper>
  );
}
