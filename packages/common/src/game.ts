export type Suit = "spades" | "hearts" | "diamonds" | "clubs";
export type Rank =
  | "A"
  | "K"
  | "Q"
  | "J"
  | "10"
  | "9"
  | "8"
  | "7"
  | "6"
  | "5"
  | "4"
  | "3"
  | "2";

export interface Card {
  suit: Suit;
  rank: Rank;
}

export type PlayerStatus = "active" | "folded" | "all_in" | "out";

export interface TableSeat {
  seatIndex: number;
  userId: string | null;
  stack: number;
  status: PlayerStatus;
}

export interface TableState {
  tableId: string;
  handId: string;
  dealerSeat: number;
  smallBlind: number;
  bigBlind: number;
  pot: number;
  communityCards: Card[];
  seats: TableSeat[];
  actionSeat: number;
  phase: "preflop" | "flop" | "turn" | "river" | "showdown";
  currentBet: number;
  seatBets: number[];
}

export type ClientToServerMessage =
  | { type: "join_table"; tableId: string }
  | { type: "leave_table"; tableId: string }
  | { type: "bet"; amount: number }
  | { type: "call" }
  | { type: "check" }
  | { type: "fold" }
  | { type: "sit_in" }
  | { type: "sit_out" };

export type ServerToClientMessage =
  | { type: "table_state"; state: TableState }
  | {
      type: "hand_result";
      pots: { amount: number; winnerUserIds: string[] }[];
      winners?: { userId: string; cards: Card[] }[];
    }
  | { type: "private_cards"; cards: Card[] }
  | { type: "error"; message: string };
