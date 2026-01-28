# Game Server Overview

## Responsibilities

- Authoritative table state (no client-side RNG).
- Enforce turn order, timers, blinds, betting rounds.
- Broadcast state snapshots and events over WebSocket.
- Persist hand summaries and ledger updates to storage.

## State model

- Table state uses `TableState` in `packages/common/src/game.ts`.
- Seats track `userId`, `stack`, and `status`.
- Phases: preflop → flop → turn → river → showdown.

## WebSocket protocol

- Client → Server: `join_table`, `leave_table`, `bet`, `call`, `check`, `fold`.
- Server → Client: `table_state` snapshots, `hand_result`, `error`.
