import { v4 as uuid } from "uuid";
import { withClient, query } from "../db";

export type Currency = "chips" | "tokens";

export interface LedgerRecord {
  id: string;
  userId: string;
  currency: Currency;
  type:
    | "admin_grant"
    | "token_purchase"
    | "chip_purchase"
    | "table_buyin"
    | "table_cashout";
  amount: number;
  balanceAfter: number;
  createdAt: string;
  metadata?: Record<string, string | number | boolean>;
}

const getBalanceForUpdate = async (
  client: import("pg").PoolClient,
  userId: string,
) => {
  const result = await client.query(
    "select chips, tokens from wallet_balances where user_id = $1 for update",
    [userId],
  );
  if (result.rows.length === 0) {
    throw new Error("wallet_not_found");
  }
  return result.rows[0] as { chips: number; tokens: number };
};

export const getBalanceForUser = async (userId: string) => {
  const result = await query(
    "select chips, tokens from wallet_balances where user_id = $1",
    [userId],
  );
  if (result.rows.length === 0) {
    throw new Error("wallet_not_found");
  }
  return result.rows[0] as { chips: number; tokens: number };
};

export const grantCurrency = async (
  userId: string,
  currency: Currency,
  amount: number,
  metadata?: Record<string, string | number | boolean>,
) =>
  withClient(async (client) => {
    await client.query("begin");
    try {
      const balance = await getBalanceForUpdate(client, userId);
      const updated = balance[currency] + amount;

      await client.query(
        `update wallet_balances set ${currency} = $1, updated_at = now() where user_id = $2`,
        [updated, userId],
      );

      const record: LedgerRecord = {
        id: uuid(),
        userId,
        currency,
        type: "admin_grant",
        amount,
        balanceAfter: updated,
        createdAt: new Date().toISOString(),
        metadata,
      };

      await client.query(
        "insert into ledger_entries (id, user_id, currency, entry_type, amount, balance_after, metadata, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
        [
          record.id,
          record.userId,
          record.currency,
          record.type,
          record.amount,
          record.balanceAfter,
          record.metadata ?? null,
          record.createdAt,
        ],
      );

      await client.query("commit");
      return record;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });

export const exchangeTokensForChips = async (
  userId: string,
  tokenAmount: number,
  rate: number,
) =>
  withClient(async (client) => {
    await client.query("begin");
    try {
      const balance = await getBalanceForUpdate(client, userId);
      if (balance.tokens < tokenAmount) {
        throw new Error("insufficient_tokens");
      }
      const chipAmount = tokenAmount * rate;
      const updatedTokens = balance.tokens - tokenAmount;
      const updatedChips = balance.chips + chipAmount;

      await client.query(
        "update wallet_balances set tokens = $1, chips = $2, updated_at = now() where user_id = $3",
        [updatedTokens, updatedChips, userId],
      );

      const tokenEntry: LedgerRecord = {
        id: uuid(),
        userId,
        currency: "tokens",
        type: "chip_purchase",
        amount: -tokenAmount,
        balanceAfter: updatedTokens,
        createdAt: new Date().toISOString(),
        metadata: { rate },
      };

      const chipEntry: LedgerRecord = {
        id: uuid(),
        userId,
        currency: "chips",
        type: "chip_purchase",
        amount: chipAmount,
        balanceAfter: updatedChips,
        createdAt: new Date().toISOString(),
        metadata: { rate },
      };

      await client.query(
        "insert into ledger_entries (id, user_id, currency, entry_type, amount, balance_after, metadata, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
        [
          tokenEntry.id,
          tokenEntry.userId,
          tokenEntry.currency,
          tokenEntry.type,
          tokenEntry.amount,
          tokenEntry.balanceAfter,
          tokenEntry.metadata ?? null,
          tokenEntry.createdAt,
        ],
      );
      await client.query(
        "insert into ledger_entries (id, user_id, currency, entry_type, amount, balance_after, metadata, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
        [
          chipEntry.id,
          chipEntry.userId,
          chipEntry.currency,
          chipEntry.type,
          chipEntry.amount,
          chipEntry.balanceAfter,
          chipEntry.metadata ?? null,
          chipEntry.createdAt,
        ],
      );

      await client.query("commit");
      return { chipEntry, tokenEntry };
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });

export const tableBuyIn = async (userId: string, amount: number) =>
  withClient(async (client) => {
    await client.query("begin");
    try {
      const balance = await getBalanceForUpdate(client, userId);
      if (balance.chips < amount) {
        throw new Error("insufficient_chips");
      }
      const updated = balance.chips - amount;

      await client.query(
        "update wallet_balances set chips = $1, updated_at = now() where user_id = $2",
        [updated, userId],
      );

      const record: LedgerRecord = {
        id: uuid(),
        userId,
        currency: "chips",
        type: "table_buyin",
        amount: -amount,
        balanceAfter: updated,
        createdAt: new Date().toISOString(),
      };

      await client.query(
        "insert into ledger_entries (id, user_id, currency, entry_type, amount, balance_after, metadata, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
        [
          record.id,
          record.userId,
          record.currency,
          record.type,
          record.amount,
          record.balanceAfter,
          null,
          record.createdAt,
        ],
      );

      await client.query("commit");
      return record;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });

export const tableCashOut = async (userId: string, amount: number) =>
  withClient(async (client) => {
    await client.query("begin");
    try {
      const balance = await getBalanceForUpdate(client, userId);
      const updated = balance.chips + amount;

      await client.query(
        "update wallet_balances set chips = $1, updated_at = now() where user_id = $2",
        [updated, userId],
      );

      const record: LedgerRecord = {
        id: uuid(),
        userId,
        currency: "chips",
        type: "table_cashout",
        amount,
        balanceAfter: updated,
        createdAt: new Date().toISOString(),
      };

      await client.query(
        "insert into ledger_entries (id, user_id, currency, entry_type, amount, balance_after, metadata, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)",
        [
          record.id,
          record.userId,
          record.currency,
          record.type,
          record.amount,
          record.balanceAfter,
          null,
          record.createdAt,
        ],
      );

      await client.query("commit");
      return record;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });

export const getLedgerForUser = async (userId: string) => {
  const result = await query(
    'select id, user_id as "userId", currency, entry_type as "type", amount, balance_after as "balanceAfter", created_at as "createdAt", metadata from ledger_entries where user_id = $1 order by created_at desc',
    [userId],
  );
  return result.rows as LedgerRecord[];
};
