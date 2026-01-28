import { EventEmitter } from "events";
import { createClient } from "redis";
import { Card, TableState, TableSeat, PlayerStatus } from "@padamus/common";
import { saveHandHistory } from "./handHistory";

const TABLE_ID = "table-1";
const TABLE_SEATS = 6;
const REDIS_KEY = "padamus:table:state";
const BOT_COUNT = 5;
const BOT_BUYIN = 5000;
const HAND_RESET_DELAY_MS = 3000;

type PrivateCardsEvent = { userId: string; cards: Card[] };
type HandResultEvent = {
  pots: { amount: number; winnerUserIds: string[] }[];
  winners?: { userId: string; cards: Card[] }[];
};

const emitter = new EventEmitter();

let handCounter = 0;
let deck: Card[] = [];
let seatContrib = Array.from({ length: TABLE_SEATS }).map(() => 0);
let holeCardsBySeat: Record<number, Card[]> = {};
let lastHandResult: HandResultEvent | null = null;
let botTimer: NodeJS.Timeout | null = null;
let tableState: TableState = {
  tableId: TABLE_ID,
  handId: "hand-0",
  dealerSeat: 0,
  smallBlind: 50,
  bigBlind: 100,
  pot: 0,
  communityCards: [],
  seats: Array.from({ length: TABLE_SEATS }).map((_, index) => ({
    seatIndex: index,
    userId: null,
    stack: 0,
    status: "out",
  })),
  actionSeat: 0,
  phase: "preflop",
  currentBet: 0,
  seatBets: Array.from({ length: TABLE_SEATS }).map(() => 0),
};

const actedSeats = new Set<number>();

const redisUrl = process.env.REDIS_URL;
const redisClient = redisUrl ? createClient({ url: redisUrl }) : null;
let redisReady = false;

const initRedis = async () => {
  if (!redisClient || redisReady) return;
  try {
    await redisClient.connect();
    redisReady = true;
    const snapshot = await redisClient.get(REDIS_KEY);
    if (snapshot) {
      const parsed = JSON.parse(snapshot) as {
        tableState: TableState;
        holeCards: (Card[] | null)[];
        seatContrib: number[];
        handCounter: number;
      };
      tableState = parsed.tableState;
      seatContrib = parsed.seatContrib ?? seatContrib;
      handCounter = parsed.handCounter ?? handCounter;
      holeCardsBySeat = {};
      parsed.holeCards.forEach((cards, index) => {
        if (cards) holeCardsBySeat[index] = cards;
      });
    }
    ensureBots();
    maybeStartHand();
    emitState();
  } catch {
    redisReady = false;
  }
};

void initRedis();

const persistState = async () => {
  if (!redisClient || !redisReady) return;
  const holeCards = Array.from({ length: TABLE_SEATS }).map((_, index) => {
    return holeCardsBySeat[index] ?? null;
  });
  await redisClient.set(
    REDIS_KEY,
    JSON.stringify({
      tableState,
      holeCards,
      seatContrib,
      handCounter,
    }),
  );
};

const emitState = () => {
  void persistState();
  emitter.emit("state", tableState);
  scheduleBotAction();
};

const emitPrivateCards = (payload: PrivateCardsEvent) => {
  void persistState();
  emitter.emit("private", payload);
};

const emitHandResult = (payload: HandResultEvent) => {
  void persistState();
  lastHandResult = payload;
  emitter.emit("hand_result", payload);
};

const isBotUser = (userId: string | null) => Boolean(userId?.startsWith("bot-"));

const ensureBots = () => {
  const botsPresent = tableState.seats.filter((seat) => isBotUser(seat.userId)).length;
  const needed = Math.max(0, BOT_COUNT - botsPresent);
  if (needed === 0) return;

  const inHand = tableState.pot > 0 || tableState.currentBet > 0;
  let botIndex = botsPresent + 1;
  tableState.seats.forEach((seat) => {
    if (!seat.userId && botIndex <= BOT_COUNT) {
      seat.userId = `bot-${botIndex}`;
      seat.stack = BOT_BUYIN;
      seat.status = inHand ? "out" : "active";
      botIndex += 1;
    }
  });
};

const maybeStartHand = () => {
  const inHand =
    tableState.pot > 0 ||
    tableState.currentBet > 0 ||
    tableState.communityCards.length > 0 ||
    tableState.phase !== "preflop";
  if (inHand) return;
  if (canStartHand()) {
    startNewHand();
  }
};

const scheduleBotAction = () => {
  if (botTimer) return;
  const seat = tableState.seats[tableState.actionSeat];
  if (!seat || !seat.userId || !isBotUser(seat.userId) || seat.status !== "active") {
    return;
  }
  botTimer = setTimeout(() => {
    botTimer = null;
    try {
      const currentBet = tableState.currentBet;
      const seatBet = tableState.seatBets[seat.seatIndex] ?? 0;
      const needsCall = currentBet > seatBet;

      if (needsCall) {
        const foldChance = Math.random();
        if (foldChance < 0.2) {
          applyAction(seat.userId!, "fold");
          return;
        }
        applyAction(seat.userId!, "call");
        return;
      }

      const betChance = Math.random();
      if (betChance < 0.3) {
        const raiseTo = currentBet + tableState.bigBlind;
        applyAction(seat.userId!, "bet", raiseTo);
        return;
      }
      applyAction(seat.userId!, "check");
    } catch {
      // Ignore bot errors; next tick will retry
    }
  }, 900);
};

const getSeatByUser = (userId: string) =>
  tableState.seats.find((seat) => seat.userId === userId) ?? null;

const getNextSeatIndex = (
  start: number,
  predicate: (seat: TableSeat) => boolean,
) => {
  for (let offset = 1; offset <= TABLE_SEATS; offset += 1) {
    const index = (start + offset) % TABLE_SEATS;
    const seat = tableState.seats[index];
    if (predicate(seat)) {
      return index;
    }
  }
  return -1;
};

const getActiveSeats = () =>
  tableState.seats.filter((seat) => seat.userId && seat.status !== "out");

const hasHumanActive = () =>
  getActiveSeats().some((seat) => seat.userId && !isBotUser(seat.userId));

const getBettingSeats = () =>
  tableState.seats.filter((seat) => seat.userId && seat.status === "active");

const canStartHand = () => getActiveSeats().length >= 2 && hasHumanActive();

const resetRound = () => {
  tableState.currentBet = 0;
  tableState.seatBets = Array.from({ length: TABLE_SEATS }).map(() => 0);
  actedSeats.clear();
};

const buildDeck = (): Card[] => {
  const suits: Card["suit"][] = ["spades", "hearts", "diamonds", "clubs"];
  const ranks: Card["rank"][] = [
    "A",
    "K",
    "Q",
    "J",
    "10",
    "9",
    "8",
    "7",
    "6",
    "5",
    "4",
    "3",
    "2",
  ];
  const cards: Card[] = [];
  suits.forEach((suit) => {
    ranks.forEach((rank) => cards.push({ suit, rank }));
  });
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
};

const drawCard = (): Card => {
  const card = deck.pop();
  if (!card) {
    throw new Error("deck_empty");
  }
  return card;
};

const dealHoleCards = () => {
  holeCardsBySeat = {};
  const seats = tableState.seats.filter(
    (seat) => seat.userId && seat.status !== "out",
  );
  seats.forEach((seat) => {
    const cards = [drawCard(), drawCard()];
    holeCardsBySeat[seat.seatIndex] = cards;
    if (seat.userId) {
      emitPrivateCards({ userId: seat.userId, cards });
    }
  });
};

const dealCommunityCards = (count: number) => {
  for (let i = 0; i < count; i += 1) {
    tableState.communityCards.push(drawCard());
  }
};

const advancePhase = () => {
  if (tableState.phase === "preflop") {
    tableState.phase = "flop";
    dealCommunityCards(3);
  } else if (tableState.phase === "flop") {
    tableState.phase = "turn";
    dealCommunityCards(1);
  } else if (tableState.phase === "turn") {
    tableState.phase = "river";
    dealCommunityCards(1);
  } else {
    tableState.phase = "showdown";
    resolveShowdown();
    emitState();
    setTimeout(() => {
      startNewHand();
      emitState();
    }, HAND_RESET_DELAY_MS);
    return;
  }
  resetRound();
  tableState.actionSeat = getNextSeatIndex(tableState.dealerSeat, (seat) =>
    seat.userId !== null && seat.status === "active",
  );
};

const awardChips = (seatIndex: number, amount: number) => {
  const seat = tableState.seats[seatIndex];
  if (!seat.userId) return;
  seat.stack += amount;
};

const getRankValue = (rank: Card["rank"]) => {
  if (rank === "A") return 14;
  if (rank === "K") return 13;
  if (rank === "Q") return 12;
  if (rank === "J") return 11;
  return Number(rank);
};

const getStraightHigh = (values: number[]) => {
  const unique = Array.from(new Set(values)).sort((a, b) => b - a);
  if (unique.includes(14)) unique.push(1);
  let run = 1;
  for (let i = 0; i < unique.length - 1; i += 1) {
    if (unique[i] - 1 === unique[i + 1]) {
      run += 1;
      if (run >= 5) return unique[i - 3];
    } else {
      run = 1;
    }
  }
  return 0;
};

const evaluateHand = (cards: Card[]) => {
  const values = cards.map((card) => getRankValue(card.rank)).sort((a, b) => b - a);
  const suits = cards.reduce<Record<string, number[]>>((acc, card) => {
    acc[card.suit] = acc[card.suit] ? [...acc[card.suit], getRankValue(card.rank)] : [getRankValue(card.rank)];
    return acc;
  }, {});

  const counts = new Map<number, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  const byCount = Array.from(counts.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || b.value - a.value);

  const flushSuit = Object.keys(suits).find((suit) => suits[suit].length >= 5);
  const flushValues = flushSuit ? suits[flushSuit].sort((a, b) => b - a) : [];
  const straightHigh = getStraightHigh(values);
  let straightFlushHigh = 0;
  if (flushSuit) {
    straightFlushHigh = getStraightHigh(flushValues);
  }

  if (straightFlushHigh) {
    return { rank: 8, tiebreak: [straightFlushHigh] };
  }
  if (byCount[0]?.count === 4) {
    const kicker = byCount.find((entry) => entry.count === 1)?.value ?? 0;
    return { rank: 7, tiebreak: [byCount[0].value, kicker] };
  }
  if (byCount[0]?.count === 3 && byCount[1]?.count >= 2) {
    return { rank: 6, tiebreak: [byCount[0].value, byCount[1].value] };
  }
  if (flushValues.length >= 5) {
    return { rank: 5, tiebreak: flushValues.slice(0, 5) };
  }
  if (straightHigh) {
    return { rank: 4, tiebreak: [straightHigh] };
  }
  if (byCount[0]?.count === 3) {
    const kickers = byCount
      .filter((entry) => entry.count === 1)
      .map((entry) => entry.value)
      .slice(0, 2);
    return { rank: 3, tiebreak: [byCount[0].value, ...kickers] };
  }
  if (byCount[0]?.count === 2 && byCount[1]?.count === 2) {
    const highPair = Math.max(byCount[0].value, byCount[1].value);
    const lowPair = Math.min(byCount[0].value, byCount[1].value);
    const kicker = byCount.find((entry) => entry.count === 1)?.value ?? 0;
    return { rank: 2, tiebreak: [highPair, lowPair, kicker] };
  }
  if (byCount[0]?.count === 2) {
    const kickers = byCount
      .filter((entry) => entry.count === 1)
      .map((entry) => entry.value)
      .slice(0, 3);
    return { rank: 1, tiebreak: [byCount[0].value, ...kickers] };
  }
  return { rank: 0, tiebreak: values.slice(0, 5) };
};

const compareHands = (a: ReturnType<typeof evaluateHand>, b: ReturnType<typeof evaluateHand>) => {
  if (a.rank !== b.rank) return a.rank - b.rank;
  for (let i = 0; i < Math.max(a.tiebreak.length, b.tiebreak.length); i += 1) {
    const diff = (a.tiebreak[i] ?? 0) - (b.tiebreak[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

const bestHandFromCards = (cards: Card[]) => {
  let bestScore: ReturnType<typeof evaluateHand> | null = null;
  let bestCards: Card[] = [];
  for (let i = 0; i < cards.length - 4; i += 1) {
    for (let j = i + 1; j < cards.length - 3; j += 1) {
      for (let k = j + 1; k < cards.length - 2; k += 1) {
        for (let l = k + 1; l < cards.length - 1; l += 1) {
          for (let m = l + 1; m < cards.length; m += 1) {
            const combo = [cards[i], cards[j], cards[k], cards[l], cards[m]];
            const score = evaluateHand(combo);
            if (!bestScore || compareHands(score, bestScore) > 0) {
              bestScore = score;
              bestCards = combo;
            }
          }
        }
      }
    }
  }
  return { score: bestScore ?? evaluateHand(cards.slice(0, 5)), cards: bestCards };
};

const resolveShowdown = () => {
  const contenders = tableState.seats
    .filter((seat) => seat.userId && seat.status !== "folded" && seat.status !== "out")
    .map((seat) => seat.seatIndex);
  if (contenders.length === 0) return;

  const bestBySeat = new Map<number, { score: ReturnType<typeof evaluateHand>; cards: Card[] }>();
  contenders.forEach((seatIndex) => {
    const holeCards = holeCardsBySeat[seatIndex];
    if (!holeCards) return;
    const best = bestHandFromCards([...holeCards, ...tableState.communityCards]);
    bestBySeat.set(seatIndex, best);
  });

  const levels = Array.from(new Set(seatContrib.filter((amount) => amount > 0))).sort(
    (a, b) => a - b,
  );
  let prev = 0;
  const pots: { amount: number; seats: number[] }[] = [];

  levels.forEach((level) => {
    const amount = tableState.seats.reduce((sum, _, index) => {
      const contrib = seatContrib[index];
      if (contrib <= prev) return sum;
      return sum + Math.min(contrib, level) - prev;
    }, 0);
    const eligible = contenders.filter((index) => seatContrib[index] >= level);
    if (amount > 0 && eligible.length > 0) {
      pots.push({ amount, seats: eligible });
    }
    prev = level;
  });

  const result: { amount: number; winnerUserIds: string[] }[] = [];
  const winnerHands = new Map<string, Card[]>();
  pots.forEach((pot) => {
    let best: ReturnType<typeof evaluateHand> | null = null;
    let winners: number[] = [];
    pot.seats.forEach((seatIndex) => {
      const entry = bestBySeat.get(seatIndex);
      if (!entry) return;
      const score = entry.score;
      if (!best || compareHands(score, best) > 0) {
        best = score;
        winners = [seatIndex];
      } else if (best && compareHands(score, best) === 0) {
        winners.push(seatIndex);
      }
    });

    if (winners.length > 0) {
      const share = Math.floor(pot.amount / winners.length);
      let remainder = pot.amount - share * winners.length;
      winners.forEach((seatIndex) => {
        const payout = share + (remainder > 0 ? 1 : 0);
        remainder = Math.max(0, remainder - 1);
        awardChips(seatIndex, payout);
        const userId = tableState.seats[seatIndex].userId;
        const entry = bestBySeat.get(seatIndex);
        if (userId && entry) {
          winnerHands.set(userId, entry.cards);
        }
      });
      result.push({
        amount: pot.amount,
        winnerUserIds: winners
          .map((index) => tableState.seats[index].userId)
          .filter((id): id is string => Boolean(id)),
      });
    }
  });

  const seatSnapshot = tableState.seats.map((seat) => ({
    seatIndex: seat.seatIndex,
    userId: seat.userId,
    stack: seat.stack,
    status: seat.status,
  }));
  const historyRecord = {
    tableId: tableState.tableId,
    handId: tableState.handId,
    dealerSeat: tableState.dealerSeat,
    communityCards: tableState.communityCards,
    seatSnapshot,
    pots: result,
  };
  void saveHandHistory(historyRecord);
  emitHandResult({
    pots: result,
    winners: Array.from(winnerHands.entries()).map(([userId, cards]) => ({
      userId,
      cards,
    })),
  });
};

const startNewHand = () => {
  if (!canStartHand()) return;
  handCounter += 1;
  tableState.handId = `hand-${handCounter}`;
  tableState.phase = "preflop";
  tableState.communityCards = [];
  tableState.pot = 0;
  seatContrib = Array.from({ length: TABLE_SEATS }).map(() => 0);

  tableState.seats.forEach((seat) => {
    if (seat.userId && seat.stack > 0) {
      seat.status = "active";
    } else {
      seat.status = "out";
    }
  });

  ensureBots();

  tableState.dealerSeat = getNextSeatIndex(
    tableState.dealerSeat,
    (seat) => seat.userId !== null,
  );

  resetRound();
  deck = buildDeck();
  dealHoleCards();

  const smallBlindSeat = getNextSeatIndex(tableState.dealerSeat, (seat) =>
    seat.userId && seat.status === "active",
  );
  const bigBlindSeat = getNextSeatIndex(smallBlindSeat, (seat) =>
    seat.userId && seat.status === "active",
  );

  const postBlind = (seatIndex: number, amount: number) => {
    const seat = tableState.seats[seatIndex];
    if (!seat.userId) return;
    const blind = Math.min(seat.stack, amount);
    seat.stack -= blind;
    tableState.seatBets[seatIndex] = blind;
    seatContrib[seatIndex] += blind;
    tableState.pot += blind;
    if (seat.stack === 0) {
      seat.status = "all_in";
    }
  };

  postBlind(smallBlindSeat, tableState.smallBlind);
  postBlind(bigBlindSeat, tableState.bigBlind);

  tableState.currentBet = tableState.seatBets[bigBlindSeat] ?? 0;
  tableState.actionSeat = getNextSeatIndex(bigBlindSeat, (seat) =>
    seat.userId && seat.status === "active",
  );
};

const maybeEndHand = () => {
  const remaining = tableState.seats.filter(
    (seat) => seat.userId && seat.status !== "folded" && seat.status !== "out",
  );
  if (remaining.length === 1) {
    const seat = remaining[0];
    const totalPot = seatContrib.reduce((sum, amount) => sum + amount, 0);
    awardChips(seat.seatIndex, totalPot);
    const userId = seat.userId!;
    const winnerCards = holeCardsBySeat[seat.seatIndex] ?? [];
    emitHandResult({
      pots: [{ amount: totalPot, winnerUserIds: [userId] }],
      winners: [{ userId, cards: winnerCards }],
    });
    emitState();
    setTimeout(() => {
      startNewHand();
      emitState();
    }, HAND_RESET_DELAY_MS);
    return true;
  }
  return false;
};

const maybeAdvanceRound = () => {
  const bettingSeats = getBettingSeats();
  if (bettingSeats.length === 0) {
    advancePhase();
    emitState();
    return;
  }
  const allMatched = bettingSeats.every(
    (seat) => tableState.seatBets[seat.seatIndex] === tableState.currentBet,
  );
  const allActed = bettingSeats.every((seat) => actedSeats.has(seat.seatIndex));
  if (allMatched && allActed) {
    advancePhase();
    emitState();
  }
};

const moveActionToNext = () => {
  const next = getNextSeatIndex(tableState.actionSeat, (seat) =>
    seat.userId && seat.status === "active",
  );
  tableState.actionSeat = next;
};

export const getTableState = () => {
  ensureBots();
  maybeStartHand();
  return tableState;
};

export const getPrivateCardsForUser = (userId: string) => {
  const seat = getSeatByUser(userId);
  if (!seat) return null;
  return holeCardsBySeat[seat.seatIndex] ?? null;
};

export const getLastHandResult = () => lastHandResult;

export const onTableStateChange = (listener: (state: TableState) => void) => {
  emitter.on("state", listener);
  return () => emitter.off("state", listener);
};

export const onPrivateCards = (listener: (payload: PrivateCardsEvent) => void) => {
  emitter.on("private", listener);
  return () => emitter.off("private", listener);
};

export const onHandResult = (listener: (payload: HandResultEvent) => void) => {
  emitter.on("hand_result", listener);
  return () => emitter.off("hand_result", listener);
};

export const joinTable = (userId: string) => {
  const existingSeat = getSeatByUser(userId);
  if (existingSeat) {
    emitState();
    return existingSeat;
  }
  const openSeat = tableState.seats.find((seat) => seat.userId === null);
  if (!openSeat) {
    throw new Error("table_full");
  }
  openSeat.userId = userId;
  openSeat.status = openSeat.stack > 0 ? "active" : "out";
  ensureBots();
  emitState();
  return openSeat;
};

export const leaveTable = (userId: string) => {
  const seat = getSeatByUser(userId);
  if (!seat) {
    return;
  }
  seat.userId = null;
  seat.status = "out";
  seat.stack = 0;
  tableState.seatBets[seat.seatIndex] = 0;
  seatContrib[seat.seatIndex] = 0;
  delete holeCardsBySeat[seat.seatIndex];
  emitState();
};

export const buyIn = (userId: string, amount: number) => {
  const seat = getSeatByUser(userId) ?? joinTable(userId);
  seat.stack += amount;
  seat.status = "active";
  ensureBots();
  maybeStartHand();
  emitState();
  return seat;
};

export const cashOut = (userId: string) => {
  const seat = getSeatByUser(userId);
  if (!seat) {
    throw new Error("not_seated");
  }
  const amount = seat.stack;
  seat.stack = 0;
  seat.status = "out";
  emitState();
  return amount;
};

export const sitStatus = (userId: string, status: PlayerStatus) => {
  const seat = getSeatByUser(userId);
  if (!seat) {
    throw new Error("not_seated");
  }
  seat.status = status;
  ensureBots();
  maybeStartHand();
  emitState();
};

export const applyAction = (
  userId: string,
  action: "bet" | "call" | "check" | "fold",
  amount?: number,
) => {
  const seat = getSeatByUser(userId);
  if (!seat) {
    throw new Error("not_seated");
  }
  if (seat.seatIndex !== tableState.actionSeat) {
    throw new Error("not_your_turn");
  }
  if (seat.status !== "active") {
    throw new Error("seat_inactive");
  }

  if (action === "fold") {
    seat.status = "folded";
    actedSeats.add(seat.seatIndex);
    if (maybeEndHand()) return;
    moveActionToNext();
    emitState();
    return;
  }

  if (action === "check") {
    if (tableState.currentBet !== tableState.seatBets[seat.seatIndex]) {
      throw new Error("cannot_check");
    }
    actedSeats.add(seat.seatIndex);
    moveActionToNext();
    maybeAdvanceRound();
    emitState();
    return;
  }

  if (action === "call") {
    const needed = tableState.currentBet - tableState.seatBets[seat.seatIndex];
    if (needed <= 0) {
      actedSeats.add(seat.seatIndex);
      moveActionToNext();
      maybeAdvanceRound();
      emitState();
      return;
    }
    const pay = Math.min(needed, seat.stack);
    seat.stack -= pay;
    tableState.seatBets[seat.seatIndex] += pay;
    seatContrib[seat.seatIndex] += pay;
    tableState.pot += pay;
    if (seat.stack === 0) {
      seat.status = "all_in";
    }
    actedSeats.add(seat.seatIndex);
    moveActionToNext();
    maybeAdvanceRound();
    emitState();
    return;
  }

  if (action === "bet") {
    if (amount === undefined || amount <= tableState.currentBet) {
      throw new Error("invalid_bet");
    }
    const delta = amount - tableState.seatBets[seat.seatIndex];
    if (delta > seat.stack) {
      throw new Error("insufficient_stack");
    }
    seat.stack -= delta;
    tableState.seatBets[seat.seatIndex] = amount;
    seatContrib[seat.seatIndex] += delta;
    tableState.pot += delta;
    tableState.currentBet = amount;
    actedSeats.clear();
    actedSeats.add(seat.seatIndex);
    moveActionToNext();
    maybeAdvanceRound();
    emitState();
  }
};
