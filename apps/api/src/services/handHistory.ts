import { v4 as uuid } from "uuid";
import { query } from "../db";

type HandHistoryRecord = {
  tableId: string;
  handId: string;
  dealerSeat: number;
  communityCards: unknown;
  seatSnapshot: unknown;
  pots: unknown;
};

export const saveHandHistory = async (record: HandHistoryRecord) => {
  await query(
    "insert into hand_history (id, table_id, hand_id, dealer_seat, community_cards, seat_snapshot, pots) values ($1, $2, $3, $4, $5, $6, $7)",
    [
      uuid(),
      record.tableId,
      record.handId,
      record.dealerSeat,
      JSON.stringify(record.communityCards),
      JSON.stringify(record.seatSnapshot),
      JSON.stringify(record.pots),
    ],
  );
};

export const getRecentHands = async (limit: number) => {
  const result = await query(
    "select table_id as \"tableId\", hand_id as \"handId\", dealer_seat as \"dealerSeat\", community_cards as \"communityCards\", seat_snapshot as \"seatSnapshot\", pots, created_at as \"createdAt\" from hand_history order by created_at desc limit $1",
    [limit],
  );
  return result.rows;
};
