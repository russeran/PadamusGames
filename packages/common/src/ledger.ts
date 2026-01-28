export type LedgerEntryType =
  | "admin_grant"
  | "token_purchase"
  | "chip_purchase"
  | "table_buyin"
  | "table_cashout";

export interface LedgerEntry {
  id: string;
  userId: string;
  type: LedgerEntryType;
  amount: number;
  balanceAfter: number;
  createdAt: string;
  metadata?: Record<string, string | number | boolean>;
}
