/**
 * WebSocket Service — Real-Time Vote Updates
 * ===========================================
 * Uses the 'ws' library to broadcast score updates to all clients
 * subscribed to a particular news article.
 *
 * Client connection:
 *   const ws = new WebSocket("ws://localhost:3000/ws")
 *   ws.send(JSON.stringify({ type: "subscribe", newsId: "abc123" }))
 *
 * Server pushes on vote:
 *   { type: "score_update", newsId, verdict, finalScore, humanScore, totalVotes }
 */

import { WebSocketServer, WebSocket } from "ws";

// Map: newsId → Set of WebSocket clients
const roomSubscriptions = new Map();

let wss = null;


// ── Init ──────────────────────────────────────────────────────────────────────

export function initWebSocket(server) {
  wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws) => {
    ws._subscriptions = new Set();

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        handleMessage(ws, msg);
      } catch {
        ws.send(JSON.stringify({ type: "error", message: "Invalid JSON" }));
      }
    });

    ws.on("close", () => {
      // Clean up subscriptions for this client
      for (const newsId of ws._subscriptions) {
        const room = roomSubscriptions.get(newsId);
        if (room) {
          room.delete(ws);
          if (room.size === 0) roomSubscriptions.delete(newsId);
        }
      }
    });

    // Send welcome ping
    ws.send(JSON.stringify({ type: "connected", message: "CryptoTruth WebSocket ready" }));
  });

  console.log("✅ WebSocket server initialised on /ws");
  return wss;
}


// ── Message Handler ───────────────────────────────────────────────────────────

function handleMessage(ws, msg) {
  switch (msg.type) {

    case "subscribe": {
      const { newsId } = msg;
      if (!newsId) return ws.send(JSON.stringify({ type: "error", message: "newsId required" }));

      if (!roomSubscriptions.has(newsId)) {
        roomSubscriptions.set(newsId, new Set());
      }
      roomSubscriptions.get(newsId).add(ws);
      ws._subscriptions.add(newsId);

      ws.send(JSON.stringify({ type: "subscribed", newsId }));
      break;
    }

    case "unsubscribe": {
      const { newsId } = msg;
      if (roomSubscriptions.has(newsId)) {
        roomSubscriptions.get(newsId).delete(ws);
      }
      ws._subscriptions.delete(newsId);
      ws.send(JSON.stringify({ type: "unsubscribed", newsId }));
      break;
    }

    case "ping":
      ws.send(JSON.stringify({ type: "pong" }));
      break;

    default:
      ws.send(JSON.stringify({ type: "error", message: `Unknown message type: ${msg.type}` }));
  }
}


// ── Broadcast (called from voteController after a vote) ───────────────────────

export function broadcastScoreUpdate(newsId, scoreData) {
  const room = roomSubscriptions.get(String(newsId));
  if (!room || room.size === 0) return;

  const payload = JSON.stringify({
    type:       "score_update",
    newsId:     String(newsId),
    verdict:    scoreData.verdict,
    finalScore: scoreData.finalScore,
    humanScore: scoreData.humanScore,
    timestamp:  new Date().toISOString(),
  });

  for (const client of room) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }

  console.log(`[ws] Broadcasted score_update for ${newsId} to ${room.size} client(s)`);
}


// ── Stats ─────────────────────────────────────────────────────────────────────

export function getWsStats() {
  return {
    total_connections: wss ? wss.clients.size : 0,
    active_rooms:      roomSubscriptions.size,
    subscriptions:     Object.fromEntries(
      [...roomSubscriptions.entries()].map(([id, set]) => [id, set.size])
    ),
  };
}
