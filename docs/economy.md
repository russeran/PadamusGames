# Economy & Ledger

## Currencies

- **PadamusTokens**: in-app currency purchased via Stripe.
- **Chips**: play-money used at tables.

## Flows

- Admin grants tokens or chips via `/admin/grant`.
- Users buy chips using tokens (future endpoint).
- Table buy-ins/cash-outs update the ledger.

## Ledger guarantees

- Every balance change creates an immutable ledger entry.
- Balances are derived from the ledger for auditing.

## Storage

- `wallet_balances` stores current totals.
- `ledger_entries` stores all transactions.
