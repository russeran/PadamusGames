import { CSSProperties, useEffect, useRef, useState } from "react";
import type { Card, ServerToClientMessage, TableState } from "@padamus/common";
import { initPokerScene } from "./three/scene";

const toWsUrl = (apiUrl: string) => {
  const url = new URL(apiUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString().replace(/\/$/, "");
};

const App = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const lastHandIdRef = useRef<string | null>(null);
  const lastActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const winnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [apiUrl, setApiUrl] = useState("http://localhost:3001");
  const [token, setToken] = useState("");
  const [wsStatus, setWsStatus] = useState("disconnected");
  const [tableState, setTableState] = useState<TableState | null>(null);
  const [privateCards, setPrivateCards] = useState<Card[]>([]);
  const [lastResult, setLastResult] = useState<{
    pots: { amount: number; winnerUserIds: string[] }[];
    winners: { userId: string; cards: Card[] }[];
  } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [buyInAmount, setBuyInAmount] = useState("1000");
  const [betAmount, setBetAmount] = useState("200");
  const [wallet, setWallet] = useState<{ chips: number; tokens: number } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [lastAction, setLastAction] = useState<{
    seatIndex: number;
    type: "bet" | "raise" | "call" | "check" | "fold";
    amount?: number;
  } | null>(null);
  const [winnerAnimation, setWinnerAnimation] = useState<
    { userId: string; cards: Card[] }[]
  >([]);
  const [showWinnerDisplay, setShowWinnerDisplay] = useState(false);
  const [potPulse, setPotPulse] = useState(false);
  const [potPayout, setPotPayout] = useState(false);
  const prevTableStateRef = useRef<TableState | null>(null);
  const [adminKey, setAdminKey] = useState("dev-admin");
  const [grantAmount, setGrantAmount] = useState("10000");
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    displayName: string;
    email: string;
  } | null>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    const cleanup = initPokerScene(canvasRef.current);
    return () => cleanup();
  }, []);

  useEffect(() => {
    if (wsStatus === "disconnected") {
      void fetchTableState();
    }
  }, [wsStatus]);

  useEffect(() => {
    if (!token) return;
    void fetchTableState();
    void fetchWallet(token);
  }, [token]);

  useEffect(() => {
    if (!tableState) return;
    const prev = prevTableStateRef.current;
    prevTableStateRef.current = tableState;
    if (!prev) return;

    if (prev.pot !== tableState.pot) {
      setPotPulse(true);
      setTimeout(() => setPotPulse(false), 300);
    }

    let inferred: typeof lastAction | null = null;

    tableState.seats.forEach((seat, index) => {
      const prevSeat = prev.seats[index];
      if (
        prevSeat?.status !== "folded" &&
        seat.status === "folded" &&
        seat.userId
      ) {
        inferred = { seatIndex: index, type: "fold" };
      }
    });

    if (!inferred) {
      const betDeltas = tableState.seatBets.map(
        (bet, index) => bet - (prev.seatBets[index] ?? 0)
      );
      const maxDelta = Math.max(...betDeltas);
      if (maxDelta > 0) {
        const seatIndex = betDeltas.findIndex((value) => value === maxDelta);
        const raised = tableState.currentBet > prev.currentBet;
        inferred = {
          seatIndex,
          type: raised ? (prev.currentBet > 0 ? "raise" : "bet") : "call",
          amount: maxDelta,
        };
      }
    }

    if (
      !inferred &&
      prev.actionSeat !== tableState.actionSeat &&
      prev.currentBet === tableState.currentBet
    ) {
      inferred = { seatIndex: prev.actionSeat, type: "check" };
    }

    if (inferred) {
      if (lastActionTimerRef.current) {
        clearTimeout(lastActionTimerRef.current);
      }
      setLastAction(inferred);
      lastActionTimerRef.current = setTimeout(() => {
        setLastAction(null);
      }, 1600);
    }
  }, [tableState]);

  useEffect(() => {
    if (!winnerAnimation.length) return;
    setPotPayout(true);
    const timer = setTimeout(() => setPotPayout(false), 1200);
    return () => clearTimeout(timer);
  }, [winnerAnimation]);

  const triggerLocalAction = (
    type: "bet" | "raise" | "call" | "check" | "fold",
    amount?: number
  ) => {
    if (!tableState) return;
    const seatIndex = tableState.actionSeat;
    if (lastActionTimerRef.current) {
      clearTimeout(lastActionTimerRef.current);
    }
    setLastAction({ seatIndex, type, amount });
    lastActionTimerRef.current = setTimeout(() => {
      setLastAction(null);
    }, 2000);
    if (type === "bet" || type === "raise" || type === "call") {
      setPotPulse(true);
      setTimeout(() => setPotPulse(false), 300);
    }
  };

  const normalizedApiUrl = apiUrl.trim();
  const normalizedToken = token.trim();

  const authHeadersFor = (value?: string) => {
    const trimmed = value?.trim();
    return trimmed ? { Authorization: `Bearer ${trimmed}` } : undefined;
  };

  const handleUnauthorized = () => {
    setToken("");
    setCurrentUser(null);
    setWallet(null);
    setPrivateCards([]);
    setWsStatus("disconnected");
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  };

  const callApi = async (
    path: string,
    options?: RequestInit,
    tokenOverride?: string
  ) => {
    const response = await fetch(`${normalizedApiUrl}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options?.headers ?? {}),
        ...(authHeadersFor(tokenOverride ?? normalizedToken) ?? {}),
      },
    });
    if (!response.ok) {
      if (response.status === 401) {
        handleUnauthorized();
      }
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error ?? "request_failed");
    }
    return response.json();
  };

  const handleRegister = async () => {
    try {
      setError(null);
      await callApi("/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password, displayName }),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "register_failed");
    }
  };

  const handleLogin = async () => {
    try {
      setError(null);
      const data = await callApi("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      const accessToken = data.tokens.accessToken as string;
      setToken(accessToken);
      setCurrentUser({
        id: data.user.id,
        email: data.user.email,
        displayName: data.user.displayName,
      });
      await fetchWallet(accessToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : "login_failed");
    }
  };

  const connectWs = () => {
    if (!normalizedToken) {
      setError("missing_token");
      return;
    }
    if (wsRef.current) {
      wsRef.current.close();
    }
    const ws = new WebSocket(
      `${toWsUrl(normalizedApiUrl)}/ws/game?token=${encodeURIComponent(
        normalizedToken
      )}`
    );
    wsRef.current = ws;
    setWsStatus("connecting");
    ws.onopen = () => {
      setWsStatus("connected");
      void fetchTableState();
      void refreshPrivateCards();
    };
    ws.onclose = () => setWsStatus("disconnected");
    ws.onerror = () => setError("ws_connection_failed");
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data) as ServerToClientMessage;
      if (message.type === "table_state") {
        setTableState(message.state);
        if (token && message.state.handId !== lastHandIdRef.current) {
          lastHandIdRef.current = message.state.handId;
          setLastResult(null);
          void refreshPrivateCards();
        }
      } else if (message.type === "private_cards") {
        setPrivateCards(message.cards);
      } else if (message.type === "hand_result") {
        setLastResult({
          pots: message.pots,
          winners: message.winners ?? [],
        });
        const winners = message.winners ?? [];
        setWinnerAnimation(winners);
        setShowWinnerDisplay(winners.length > 0);
        if (winnerTimerRef.current) {
          clearTimeout(winnerTimerRef.current);
        }
        if (winners.length > 0) {
          winnerTimerRef.current = setTimeout(() => {
            setWinnerAnimation([]);
            setShowWinnerDisplay(false);
          }, 3000);
        }
      } else if (message.type === "error") {
        setError(message.message);
        if (message.message === "invalid_token" || message.message === "missing_token") {
          handleUnauthorized();
        }
      }
    };
  };

  useEffect(() => {
    if (!normalizedToken) return;
    if (wsStatus !== "disconnected") return;
    connectWs();
  }, [normalizedToken, normalizedApiUrl, wsStatus]);

  const sendWs = (message: unknown) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setError("ws_not_connected");
      return;
    }
    wsRef.current.send(JSON.stringify(message));
  };

  const joinTable = async () => {
    try {
      setError(null);
      const data = await callApi("/table/join", {
        method: "POST",
        body: JSON.stringify({ tableId: "table-1" }),
      });
      setTableState(data.state);
      void refreshPrivateCards();
    } catch (err) {
      setError(err instanceof Error ? err.message : "join_failed");
    }
  };
  const leaveTable = async () => {
    try {
      setError(null);
      const data = await callApi("/table/leave", {
        method: "POST",
        body: JSON.stringify({ tableId: "table-1" }),
      });
      setTableState(data.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : "leave_failed");
    }
  };
  const buyIn = async () => {
    try {
      setError(null);
      const data = await callApi("/table/buy-in", {
        method: "POST",
        body: JSON.stringify({
          tableId: "table-1",
          amount: Number(buyInAmount),
        }),
      });
      setTableState(data.state);
      void refreshPrivateCards();
      await fetchWallet();
    } catch (err) {
      setError(err instanceof Error ? err.message : "buyin_failed");
    }
  };
  const cashOut = async () => {
    try {
      setError(null);
      const data = await callApi("/table/cash-out", {
        method: "POST",
        body: JSON.stringify({ tableId: "table-1" }),
      });
      setTableState(data.state);
      await fetchWallet();
    } catch (err) {
      setError(err instanceof Error ? err.message : "cashout_failed");
    }
  };
  const sitIn = () => {
    sendWs({ type: "sit_in" });
    void refreshPrivateCards();
  };
  const sitOut = () => {
    sendWs({ type: "sit_out" });
  };
  const fetchWallet = async (overrideToken?: string) => {
    const data = await callApi("/wallet/balance", undefined, overrideToken);
    setWallet(data.balance);
  };

  const refreshPrivateCards = async () => {
    if (!normalizedToken) return;
    try {
      const privateData = await callApi("/table/private");
      setPrivateCards(privateData.cards ?? []);
    } catch {
      setPrivateCards([]);
    }
  };

  const fetchTableState = async () => {
    try {
      const data = await callApi("/table/state");
      setTableState(data.state);
      if (token) {
        await refreshPrivateCards();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "table_state_failed");
    }
  };

  const grantChips = async () => {
    try {
      setError(null);
      if (!adminKey) {
        setError("missing_admin_key");
        return;
      }
      if (!currentUser) {
        setError("missing_user");
        return;
      }
      await callApi("/admin/grant", {
        method: "POST",
        headers: {
          "x-admin-key": adminKey,
        },
        body: JSON.stringify({
          userId: currentUser.id,
          currency: "chips",
          amount: Number(grantAmount),
        }),
      });
      await fetchWallet();
    } catch (err) {
      setError(err instanceof Error ? err.message : "grant_failed");
    }
  };

  const formatSeatName = (userId: string | null) => {
    if (!userId) return "Empty";
    if (currentUser && userId === currentUser.id) return currentUser.displayName;
    if (userId.startsWith("bot-")) return `Bot ${userId.split("-")[1]}`;
    return userId.slice(0, 6);
  };

  const displayNameForUserId = (userId: string) => {
    const seat = tableState?.seats.find((entry) => entry.userId === userId) ?? null;
    return formatSeatName(seat?.userId ?? userId);
  };

  const isWinnerSeat = (seatUserId: string | null) => {
    if (!seatUserId || winnerAnimation.length === 0) return false;
    return winnerAnimation.some((winner) => winner.userId === seatUserId);
  };

  const suitSymbolFor = (suit: Card["suit"]) => {
    if (suit === "hearts") return "♥";
    if (suit === "diamonds") return "♦";
    if (suit === "clubs") return "♣";
    return "♠";
  };

  const renderCard = (
    card: Card,
    index: number,
    keyPrefix: string,
    className?: string
  ) => {
    const suitSymbol = suitSymbolFor(card.suit);
    const isRed = card.suit === "hearts" || card.suit === "diamonds";
    const style = { "--card-index": index } as CSSProperties;
    return (
      <div
        key={`${keyPrefix}-${index}`}
        className={`card ${isRed ? "red" : ""} ${className ?? ""}`}
        style={style}
      >
        <div className="card-corner">
          <span className="card-rank">{card.rank}</span>
          <span className="card-suit">{suitSymbol}</span>
        </div>
        <div className="card-center">{suitSymbol}</div>
        <div className="card-corner bottom">
          <span className="card-rank">{card.rank}</span>
          <span className="card-suit">{suitSymbol}</span>
        </div>
      </div>
    );
  };

  const renderCardBack = (index: number, keyPrefix: string) => (
    <div
      key={`${keyPrefix}-back-${index}`}
      className="card card-back mini"
      style={{ "--card-index": index } as CSSProperties}
    >
      <div className="card-back-pattern" />
    </div>
  );

  return (
    <div className="app">
      <header className="top-bar">
        <div className="brand">Padamus Poker</div>
        <div className="status">Play-money Texas Hold'em</div>
      </header>
      <main className="layout">
        <section className="table-area">
          <canvas ref={canvasRef} className="poker-canvas" />
          <div className="table-overlay">
            {(tableState?.seats ?? Array.from({ length: 6 })).map((seat, index) => (
              <div
                className={`seat ${
                  seat && "seatIndex" in seat && tableState?.actionSeat === seat.seatIndex
                    ? "action"
                    : ""
                } ${seat && "userId" in seat ? (isWinnerSeat(seat.userId) ? "winner" : "") : ""}`}
                key={index}
              >
                {seat && "seatIndex" in seat ? (
                  <>
                    <div>Seat {seat.seatIndex + 1}</div>
                    <div className="seat-user">
                      {formatSeatName(seat.userId)}
                    </div>
                    <div className="seat-stack">{seat.stack} chips</div>
                    <div className="seat-status">{seat.status}</div>
                    {tableState?.dealerSeat === seat.seatIndex ? (
                      <div className="seat-status">Dealer</div>
                    ) : null}
                    {tableState?.actionSeat === seat.seatIndex ? (
                      <div className="seat-status">Action</div>
                    ) : null}
                    {lastAction && lastAction.seatIndex === seat.seatIndex ? (
                      <div className="seat-action">
                        {lastAction.type.toUpperCase()}
                        {lastAction.amount ? ` ${lastAction.amount}` : ""}
                      </div>
                    ) : null}
                    {potPayout && isWinnerSeat(seat.userId) ? (
                      <div className="chip-fly">
                        <div className="chip-fly-trail" />
                        <div className="chip-fly-chip" />
                      </div>
                    ) : null}
                    {seat.userId && seat.status !== "out" && seat.status !== "folded" ? (
                      <div className="seat-cards">
                        {currentUser && seat.userId === currentUser.id && privateCards.length
                          ? privateCards.map((card, cardIndex) =>
                              renderCard(card, cardIndex, `mini-${seat.userId}`, "mini")
                            )
                          : [0, 1].map((cardIndex) =>
                              renderCardBack(cardIndex, `mini-${seat.userId}`)
                            )}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div>Seat {index + 1}</div>
                )}
              </div>
            ))}
          </div>
          <div className="card-layer">
            <div className="community-cards">
              {(tableState?.communityCards ?? []).map((card, index) =>
                renderCard(card, index, "community")
              )}
            </div>
            {showWinnerDisplay && lastResult?.winners && lastResult.winners.length > 0 ? (
              <div className="winner-display">
                {lastResult.winners.map((winner) => (
                  <div key={winner.userId} className="winner-row">
                    <div className="winner-label">
                      Winner: {displayNameForUserId(winner.userId)}
                    </div>
                    <div className="winner-cards-row">
                      {winner.cards.map((card, cardIndex) =>
                        renderCard(card, cardIndex, `table-winner-${winner.userId}`)
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {(tableState?.pot ?? 0) > 0 ? (
              <div className={`pot-area ${potPulse ? "pulse" : ""} ${potPayout ? "payout" : ""}`}>
                <div className="chip-stack">
                  {Array.from({
                    length: Math.min(
                      6,
                      Math.max(1, Math.floor((tableState?.pot ?? 0) / 500))
                    ),
                  }).map((_, index) => (
                    <div
                      key={index}
                      className="chip"
                      style={{ "--chip-index": index } as CSSProperties}
                    />
                  ))}
                </div>
                <div className="pot-amount">{tableState?.pot ?? 0}</div>
              </div>
            ) : null}
          </div>
          <div className="table-info">
            <div>Pot: {tableState?.pot ?? 0}</div>
            <div>Phase: {tableState?.phase ?? "-"}</div>
            <div>Current Bet: {tableState?.currentBet ?? 0}</div>
            <div>Action Seat: {tableState ? tableState.actionSeat + 1 : "-"}</div>
            <div>
              Community:{" "}
              {tableState?.communityCards
                ?.map((card) => `${card.rank}${card.suit[0].toUpperCase()}`)
                .join(" ")}
            </div>
          </div>
        </section>
        <aside className="side-panel">
          <div className="panel-card">
            <h3>Auth</h3>
            <input
              placeholder="Email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <input
              placeholder="Display name"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
            <input
              type="password"
              placeholder="Password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <div className="row">
              <button type="button" onClick={handleRegister}>
                Register
              </button>
              <button type="button" onClick={handleLogin}>
                Login
              </button>
            </div>
          </div>
          <div className="panel-card">
            <h3>Connection</h3>
            <input
              placeholder="API URL"
              value={apiUrl}
              onChange={(event) => setApiUrl(event.target.value)}
            />
            <input
              placeholder="JWT token"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <button
              type="button"
              className="secondary"
              onClick={() => {
                void fetchTableState();
                void fetchWallet();
              }}
            >
              Sync
            </button>
            {error ? <p className="error-text">Error: {error}</p> : null}
            <div className="row">
              <button type="button" onClick={connectWs}>
                Connect WS
              </button>
              <span className={`status-pill ${wsStatus}`}>{wsStatus}</span>
            </div>
          </div>
          <div className="panel-card">
            <h3>Table</h3>
            <div className="row">
              <button type="button" onClick={() => joinTable()}>
                Join
              </button>
              <button type="button" onClick={() => leaveTable()}>
                Leave
              </button>
              <button type="button" onClick={() => fetchTableState()}>
                Refresh
              </button>
            </div>
            <p className="hint-text">Buy-in moves chips from wallet to table.</p>
            <input
              placeholder="Buy-in amount"
              value={buyInAmount}
              onChange={(event) => setBuyInAmount(event.target.value)}
            />
            <div className="row">
              <button type="button" onClick={() => buyIn()}>
                Buy In
              </button>
              <button type="button" onClick={() => cashOut()}>
                Cash Out
              </button>
            </div>
            <div className="row">
              <button type="button" onClick={sitIn}>
                Sit In
              </button>
              <button type="button" onClick={sitOut}>
                Sit Out
              </button>
            </div>
          </div>
          <div className="panel-card">
            <h3>Actions</h3>
            <input
              placeholder="Bet amount"
              value={betAmount}
              onChange={(event) => setBetAmount(event.target.value)}
            />
            <div className="row">
              <button
                type="button"
                onClick={() => {
                  triggerLocalAction("check");
                  sendWs({ type: "check" });
                }}
              >
                Check
              </button>
              <button
                type="button"
                className="success"
                onClick={() => {
                  triggerLocalAction("call");
                  sendWs({ type: "call" });
                }}
              >
                Call
              </button>
              <button
                type="button"
                className="warning"
                onClick={() => {
                  const amount = Number(betAmount);
                  triggerLocalAction("bet", amount);
                  sendWs({ type: "bet", amount });
                }}
              >
                Bet
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  triggerLocalAction("fold");
                  sendWs({ type: "fold" });
                }}
              >
                Fold
              </button>
            </div>
          </div>
          <div className="panel-card">
            <h3>Wallet</h3>
            <p>Chips: {wallet?.chips ?? "-"}</p>
            <p>Tokens: {wallet?.tokens ?? "-"}</p>
            <button type="button" onClick={() => void fetchWallet()}>
              Refresh Wallet
            </button>
          </div>
          <div className="panel-card">
            <h3>Dev Admin Grant</h3>
            <input
              placeholder="Admin key"
              value={adminKey}
              onChange={(event) => setAdminKey(event.target.value)}
            />
            <input
              placeholder="Grant chips amount"
              value={grantAmount}
              onChange={(event) => setGrantAmount(event.target.value)}
            />
            <button type="button" onClick={grantChips}>
              Grant Chips
            </button>
          </div>
          <div className="panel-card">
            <h3>Private Cards</h3>
            <p>
              {privateCards
                .map((card) => `${card.rank}${card.suit[0].toUpperCase()}`)
                .join(" ") || "No cards"}
            </p>
            <h4>Last Result</h4>
            {!lastResult ? (
              <p>No result</p>
            ) : (
              <>
                {lastResult.pots.map((pot, index) => (
                  <p key={index}>
                    Pot {index + 1}: {pot.amount} →{" "}
                    {pot.winnerUserIds.map((id) => id.slice(0, 6)).join(", ")}
                  </p>
                ))}
                {lastResult.winners.length > 0 ? (
                  <div className="winner-cards">
                    {lastResult.winners.map((winner, index) => (
                      <div key={winner.userId}>
                        <p>
                          Winner {index + 1}: {winner.userId.slice(0, 6)}
                        </p>
                        <div className="winner-hand">
                          {winner.cards.map((card, cardIndex) =>
                            renderCard(card, cardIndex, `winner-${winner.userId}`)
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </aside>
      </main>
    </div>
  );
};

export default App;
