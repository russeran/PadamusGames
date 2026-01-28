# Padamus Games - Texas Hold'em

Web-first, play-money Texas Hold'em with realistic 3D visuals.

## Decisions

- 3D engine: **Three.js** (lightweight, web-first, fast iteration).
- Auth: email/password + optional OAuth later; JWT access + refresh tokens.
- Payments: in-app tokens (PadamusTokens) via Stripe; no cash-out.

## MVP scope

- Login + lobby
- Single 6-seat table
- Play-money chips only
- Core Hold'em rules (blinds, betting rounds, showdown)

## Repo layout

- `apps/web`: React + Three.js client
- `apps/api`: Fastify API + WebSocket game server
- `packages/common`: shared types/game rules
