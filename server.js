const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const PORT = process.env.PORT || 3000;
const MAX_HUMANS = 2;

const TILE_SUITS = [
  { key: "wan", label: "万", count: 9 },
  { key: "tong", label: "筒", count: 9 },
  { key: "tiao", label: "条", count: 9 },
];
const HONORS = ["东", "南", "西", "北", "中", "发", "白"];
const WINDS = ["东", "南", "西", "北"];
const BOT_NAMES = {
  1: "机器人阿沪",
  3: "机器人小申",
};

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

const rooms = new Map();

app.get("/healthz", (req, res) => {
  res.status(200).json({ ok: true, rooms: rooms.size });
});

app.use(express.static(__dirname));

io.on("connection", (socket) => {
  socket.on("room:create", (_, reply) => {
    const room = createRoom();
    joinRoom(socket, room.code, reply);
  });

  socket.on("room:join", ({ code } = {}, reply) => {
    joinRoom(socket, code, reply);
  });

  socket.on("game:draw", (_, reply) => {
    const room = getSocketRoom(socket);
    if (!room) return sendReply(reply, { ok: false, message: "请先创建或加入房间。" });
    drawForSeat(room, socket.data.seatId, reply);
  });

  socket.on("game:discard", ({ tileId } = {}, reply) => {
    const room = getSocketRoom(socket);
    if (!room) return sendReply(reply, { ok: false, message: "请先创建或加入房间。" });
    discardForSeat(room, socket.data.seatId, tileId, reply);
  });

  socket.on("game:restart", (_, reply) => {
    const room = getSocketRoom(socket);
    if (!room) return sendReply(reply, { ok: false, message: "请先创建或加入房间。" });
    startGame(room);
    room.message = "已重新发牌，由庄家先出牌。";
    emitRoom(room);
    sendReply(reply, { ok: true });
    scheduleAiIfNeeded(room);
  });

  socket.on("disconnect", () => {
    const room = getSocketRoom(socket);
    if (!room) return;

    const player = room.players.find((item) => item.socketId === socket.id);
    if (player) {
      player.online = false;
      player.socketId = null;
    }

    room.message = `${player?.name || "玩家"} 已离线。`;
    emitRoom(room);
    scheduleRoomCleanup(room.code);
    scheduleAiIfNeeded(room);
  });
});

function createRoom() {
  let code = randomRoomCode();
  while (rooms.has(code)) {
    code = randomRoomCode();
  }

  const room = {
    code,
    createdAt: Date.now(),
    players: [],
    game: null,
    message: "",
  };
  rooms.set(code, room);
  startGame(room);
  return room;
}

function startGame(room) {
  const deck = makeDeck();
  const hands = { 0: [], 1: [], 2: [], 3: [] };

  for (let round = 0; round < 13; round += 1) {
    for (let seatId = 0; seatId < 4; seatId += 1) {
      hands[seatId].push(deck.pop());
    }
  }
  hands[0].push(deck.pop());
  Object.values(hands).forEach(sortHand);

  room.game = {
    deck,
    hands,
    melds: { 0: [], 1: [], 2: [], 3: [] },
    scores: { 0: 0, 1: 0, 2: 0, 3: 0 },
    discards: [],
    currentSeat: 0,
    dealerSeat: 0,
    round: 1,
    started: true,
    lastDrawSeat: null,
  };
}

function joinRoom(socket, rawCode, reply) {
  const code = String(rawCode || "").trim();
  const room = rooms.get(code);

  if (!room) {
    sendReply(reply, { ok: false, message: "房间不存在，请确认 6 位房间号。" });
    return;
  }

  const onlineHumans = room.players.filter((player) => player.online);
  const existingPlayer = room.players.find((player) => player.id === socket.id || player.socketId === socket.id);
  if (!existingPlayer && onlineHumans.length >= MAX_HUMANS) {
    sendReply(reply, { ok: false, message: "房间已满，最多 2 个真人玩家。" });
    return;
  }

  let player = existingPlayer;
  if (!player) {
    const seatId = room.players.some((item) => item.seatId === 0) ? 2 : 0;
    player = {
      id: socket.id,
      socketId: socket.id,
      seatId,
      name: seatId === 0 ? "房主" : "微信好友",
      kind: "human",
      online: true,
    };
    room.players.push(player);
  } else {
    player.socketId = socket.id;
    player.online = true;
  }

  socket.join(code);
  socket.data.roomCode = code;
  socket.data.seatId = player.seatId;
  room.message = `${player.name} 已加入房间。`;
  sendReply(reply, { ok: true, room: roomSnapshot(room, socket.id) });
  emitRoom(room);
  scheduleAiIfNeeded(room);
}

function drawForSeat(room, seatId, reply) {
  const game = room.game;
  if (!canSeatAct(room, seatId)) {
    return sendReply(reply, { ok: false, message: "还没轮到你。" });
  }
  if (game.lastDrawSeat === seatId) {
    return sendReply(reply, { ok: false, message: "你已经摸过牌，请先出牌。" });
  }
  if (!game.deck.length) {
    game.started = false;
    room.message = "牌墙已空，本局流局。";
    emitRoom(room);
    return sendReply(reply, { ok: true });
  }

  game.hands[seatId].push(game.deck.pop());
  sortHand(game.hands[seatId]);
  game.lastDrawSeat = seatId;
  room.message = `${seatName(room, seatId)} 摸牌。`;
  emitRoom(room);
  sendReply(reply, { ok: true });
}

function discardForSeat(room, seatId, tileId, reply) {
  const game = room.game;
  if (!canSeatAct(room, seatId)) {
    return sendReply(reply, { ok: false, message: "还没轮到你。" });
  }

  const hand = game.hands[seatId];
  const tileIndex = hand.findIndex((tile) => tile.id === tileId);
  if (tileIndex < 0) {
    return sendReply(reply, { ok: false, message: "这张牌不在你的手牌里。" });
  }

  const [tile] = hand.splice(tileIndex, 1);
  game.discards.push({ seatId, tile });
  game.lastDrawSeat = null;
  room.message = `${seatName(room, seatId)} 打出 ${tile.text}。`;
  advanceTurn(room);
  emitRoom(room);
  sendReply(reply, { ok: true });
  scheduleAiIfNeeded(room);
}

function advanceTurn(room) {
  room.game.currentSeat = (room.game.currentSeat + 1) % 4;
}

function scheduleAiIfNeeded(room) {
  const game = room.game;
  if (!game?.started) return;
  const seatId = game.currentSeat;
  if (isOnlineHuman(room, seatId)) return;

  setTimeout(() => {
    const liveRoom = rooms.get(room.code);
    if (!liveRoom || liveRoom.game.currentSeat !== seatId || !liveRoom.game.started) return;
    aiTurn(liveRoom, seatId);
  }, 650);
}

function aiTurn(room, seatId) {
  const game = room.game;
  if (game.deck.length) {
    game.hands[seatId].push(game.deck.pop());
    sortHand(game.hands[seatId]);
  }
  game.lastDrawSeat = seatId;

  const hand = game.hands[seatId];
  const discardIndex = chooseAiDiscard(hand);
  const [tile] = hand.splice(discardIndex, 1);
  game.discards.push({ seatId, tile });
  game.lastDrawSeat = null;
  room.message = `${seatName(room, seatId)} 摸牌后打出 ${tile.text}。`;
  advanceTurn(room);
  emitRoom(room);
  scheduleAiIfNeeded(room);
}

function canSeatAct(room, seatId) {
  return room.game?.started && room.game.currentSeat === seatId && isOnlineHuman(room, seatId);
}

function isOnlineHuman(room, seatId) {
  return room.players.some((player) => player.seatId === seatId && player.online);
}

function seatName(room, seatId) {
  const human = room.players.find((player) => player.seatId === seatId && player.online);
  if (human) return human.name;
  return BOT_NAMES[seatId] || "AI补位";
}

function emitRoom(room) {
  const socketIds = io.sockets.adapter.rooms.get(room.code);
  if (!socketIds) return;
  for (const socketId of socketIds) {
    const socket = io.sockets.sockets.get(socketId);
    socket?.emit("room:state", roomSnapshot(room, socketId));
  }
}

function roomSnapshot(room, viewerSocketId) {
  const viewer = room.players.find((player) => player.socketId === viewerSocketId);
  const game = room.game;
  return {
    code: room.code,
    maxHumans: MAX_HUMANS,
    message: room.message,
    currentSeat: game.currentSeat,
    dealerSeat: game.dealerSeat,
    round: game.round,
    started: game.started,
    wallCount: game.deck.length,
    discards: game.discards,
    seats: [0, 1, 2, 3].map((seatId) => {
      const human = room.players.find((player) => player.seatId === seatId && player.online);
      const isMe = viewer?.seatId === seatId;
      const hand = isMe ? game.hands[seatId] : makeHiddenHand(game.hands[seatId].length);
      return {
        id: seatId,
        name: isMe ? "我" : seatName(room, seatId),
        kind: human ? "human" : "bot",
        wind: WINDS[seatId],
        online: Boolean(human) || seatId === 1 || seatId === 3,
        pending: seatId === 2 && !human,
        isMe,
        hand,
        melds: game.melds[seatId],
        score: game.scores[seatId],
      };
    }),
  };
}

function makeHiddenHand(length) {
  return Array.from({ length }, (_, index) => ({
    id: `hidden-${index}`,
    suit: "hidden",
    rank: 0,
    text: "牌背",
  }));
}

function getSocketRoom(socket) {
  if (!socket.data.roomCode) return null;
  return rooms.get(socket.data.roomCode) || null;
}

function makeDeck() {
  const tiles = [];
  for (const suit of TILE_SUITS) {
    for (let rank = 1; rank <= suit.count; rank += 1) {
      for (let copy = 0; copy < 4; copy += 1) {
        tiles.push({ id: `${suit.key}-${rank}-${copy}`, suit: suit.key, rank, text: `${rank}${suit.label}` });
      }
    }
  }
  for (const honor of HONORS) {
    for (let copy = 0; copy < 4; copy += 1) {
      tiles.push({ id: `honor-${honor}-${copy}`, suit: "honor", rank: honor, text: honor });
    }
  }
  return shuffle(tiles);
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sortHand(hand) {
  const suitOrder = { wan: 1, tong: 2, tiao: 3, honor: 4, hidden: 5 };
  return hand.sort((a, b) => {
    if (suitOrder[a.suit] !== suitOrder[b.suit]) return suitOrder[a.suit] - suitOrder[b.suit];
    return String(a.rank).localeCompare(String(b.rank), "zh-CN", { numeric: true });
  });
}

function chooseAiDiscard(hand) {
  const counts = countTiles(hand);
  let bestIndex = hand.length - 1;
  let bestScore = Number.POSITIVE_INFINITY;
  hand.forEach((tile, index) => {
    const key = tileKey(tile);
    let score = counts.get(key) > 1 ? 5 : 0;
    if (tile.suit !== "honor") {
      const left = hand.some((item) => item.suit === tile.suit && item.rank === tile.rank - 1);
      const right = hand.some((item) => item.suit === tile.suit && item.rank === tile.rank + 1);
      if (left || right) score += 2;
    }
    if (score < bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });
  return bestIndex;
}

function countTiles(hand) {
  return hand.reduce((map, tile) => {
    const key = tileKey(tile);
    map.set(key, (map.get(key) || 0) + 1);
    return map;
  }, new Map());
}

function tileKey(tile) {
  return `${tile.suit}:${tile.rank}`;
}

function scheduleRoomCleanup(code) {
  setTimeout(() => {
    const room = rooms.get(code);
    if (!room) return;
    if (room.players.every((player) => !player.online)) {
      rooms.delete(code);
    }
  }, 30_000);
}

function sendReply(reply, payload) {
  if (typeof reply === "function") {
    reply(payload);
  }
}

function randomRoomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Shanghai Mahjong room server running on http://localhost:${PORT}`);
});
