const TILE_SUITS = [
  { key: "wan", label: "万", count: 9 },
  { key: "tong", label: "筒", count: 9 },
  { key: "tiao", label: "条", count: 9 },
];

const HONORS = ["东", "南", "西", "北", "中", "发", "白"];
const WAN_NUMERALS = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

const SHANGHAI_RULES = {
  mode: "上海麻将好友房",
  players: "2真人 + 2机器人",
  flowers: "含东南西北中发白，花牌留作后续计分",
  scoring: "先做基础胡牌，支持碰杠提示",
  invite: "复制链接到微信，或本机模拟好友加入",
};

const seats = [
  { id: 0, name: "我", kind: "human", wind: "东", hand: [], melds: [], score: 0 },
  { id: 1, name: "机器人阿沪", kind: "bot", wind: "南", hand: [], melds: [], score: 0 },
  { id: 2, name: "好友席位", kind: "human", wind: "西", hand: [], melds: [], score: 0, pending: true },
  { id: 3, name: "机器人小申", kind: "bot", wind: "北", hand: [], melds: [], score: 0 },
];

const socket = window.io ? window.io(window.MAHJONG_SOCKET_URL || undefined) : null;
const client = {
  connected: false,
  mySeatId: 0,
};

const state = {
  roomCode: "",
  deck: [],
  discards: [],
  currentSeat: 0,
  dealerSeat: 0,
  round: 1,
  started: false,
  lastDrawSeat: null,
  lastDiscard: null,
  claimWindow: false,
  wallCount: 0,
};

const els = {
  roomCode: document.querySelector("#roomCode"),
  roundText: document.querySelector("#roundText"),
  turnText: document.querySelector("#turnText"),
  dealerText: document.querySelector("#dealerText"),
  wallCount: document.querySelector("#wallCount"),
  discardArea: document.querySelector("#discardArea"),
  inviteStatus: document.querySelector("#inviteStatus"),
  gameLog: document.querySelector("#gameLog"),
  ruleList: document.querySelector("#ruleList"),
  newRoomBtn: document.querySelector("#newRoomBtn"),
  inviteBtn: document.querySelector("#inviteBtn"),
  mockFriendBtn: document.querySelector("#mockFriendBtn"),
  joinInput: document.querySelector("#joinInput"),
  joinBtn: document.querySelector("#joinBtn"),
  drawBtn: document.querySelector("#drawBtn"),
  claimBtn: document.querySelector("#claimBtn"),
  winBtn: document.querySelector("#winBtn"),
  passBtn: document.querySelector("#passBtn"),
  restartBtn: document.querySelector("#restartBtn"),
  seatTemplate: document.querySelector("#seatTemplate"),
};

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
  const suitOrder = { wan: 1, tong: 2, tiao: 3, honor: 4 };
  return hand.sort((a, b) => {
    if (suitOrder[a.suit] !== suitOrder[b.suit]) return suitOrder[a.suit] - suitOrder[b.suit];
    return String(a.rank).localeCompare(String(b.rank), "zh-CN", { numeric: true });
  });
}

function createRoom(code = randomRoomCode()) {
  state.roomCode = code;
  els.roomCode.textContent = code;
  els.inviteStatus.textContent = `房间 ${code} 已创建，可复制链接发给微信好友。`;
  seats[2].pending = true;
  seats[2].name = "好友席位";
  restartGame();
}

function randomRoomCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function restartGame() {
  state.deck = makeDeck();
  state.discards = [];
  state.currentSeat = state.dealerSeat;
  state.started = true;
  state.lastDrawSeat = null;
  state.lastDiscard = null;
  state.claimWindow = false;
  seats.forEach((seat) => {
    seat.hand = [];
    seat.melds = [];
  });

  for (let round = 0; round < 13; round += 1) {
    seats.forEach((seat) => seat.hand.push(state.deck.pop()));
  }
  seats[state.dealerSeat].hand.push(state.deck.pop());
  seats.forEach((seat) => sortHand(seat.hand));
  log(`已发牌。${seats[state.dealerSeat].name} 是庄家，先出牌。`);
  render();
}

function renderRules() {
  els.ruleList.innerHTML = "";
  Object.entries(SHANGHAI_RULES).forEach(([key, value]) => {
    const item = document.createElement("div");
    item.className = "rule-chip";
    item.innerHTML = `<strong>${ruleName(key)}</strong><span>${value}</span>`;
    els.ruleList.appendChild(item);
  });
}

function ruleName(key) {
  return {
    mode: "玩法",
    players: "人数",
    flowers: "花牌",
    scoring: "结算",
    invite: "邀请",
  }[key];
}

function render() {
  els.wallCount.textContent = String(state.wallCount || state.deck.length);
  els.turnText.textContent = state.started ? `${seats[state.currentSeat].name} 出牌` : "等待开局";
  els.roundText.textContent = `东${state.round}局`;
  els.dealerText.textContent = seats[state.dealerSeat].name;

  seats.forEach((seat) => {
    const host = document.querySelector(`#seat-${seat.id}`);
    host.classList.toggle("active", seat.id === state.currentSeat);
    host.innerHTML = "";
    const card = els.seatTemplate.content.firstElementChild.cloneNode(true);
    card.querySelector("h3").textContent = `${seat.wind}风 ${seat.name}`;
    card.querySelector("p").textContent = seat.pending
      ? "等待微信好友"
      : `${seat.kind === "bot" ? "机器人" : "真人"} · ${seat.hand.length}张 · ${seat.score}分`;
    card.querySelector(".avatar").style.background = avatarColor(seat.id);

    const melds = card.querySelector(".melds");
    seat.melds.forEach((tile) => melds.appendChild(tileEl(tile, false)));

    const hand = card.querySelector(".hand");
    seat.hand.forEach((tile, index) => {
      const hidden = seat.id !== client.mySeatId;
      const node = tileEl(tile, hidden);
      if (seat.id === client.mySeatId && seat.id === state.currentSeat && seat.kind === "human" && !seat.pending) {
        node.classList.add("selectable");
        node.addEventListener("click", () => discardTile(seat.id, index));
      }
      hand.appendChild(node);
    });
    host.appendChild(card);
  });

  els.discardArea.innerHTML = "";
  state.discards.forEach(({ tile }) => {
    const node = tileEl(tile, false);
    node.classList.add("discarded");
    els.discardArea.appendChild(node);
  });

  const current = seats[state.currentSeat];
  const humanTurn = state.started && current.id === client.mySeatId && current.kind === "human" && !current.pending;
  els.drawBtn.disabled = !humanTurn || state.lastDrawSeat === current.id || current.hand.length % 3 !== 1;
  els.winBtn.disabled = socket?.connected || !humanTurn;
  els.passBtn.disabled = socket?.connected || (!humanTurn && !state.claimWindow);
  els.claimBtn.disabled = socket?.connected || !canCurrentHumanClaim();
}

function avatarColor(id) {
  return [
    "linear-gradient(135deg, #e8b84d, #cf513f)",
    "linear-gradient(135deg, #4a9ed9, #43b88f)",
    "linear-gradient(135deg, #e47b5f, #f0d76e)",
    "linear-gradient(135deg, #69b3a2, #d7667b)",
  ][id];
}

function tileEl(tile, hidden) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = `tile${hidden ? " hidden" : ""}`;
  node.title = tile.text;
  node.setAttribute("aria-label", hidden ? "对手手牌" : tile.text);
  if (!hidden) {
    node.appendChild(tileFace(tile));
  }
  return node;
}

function tileFace(tile) {
  const face = document.createElement("span");
  face.className = `tile-face face-${tile.suit}`;
  if (tile.suit === "tong") {
    face.appendChild(patternGrid(tile.rank, "dot"));
  } else if (tile.suit === "tiao") {
    if (tile.rank === 1) {
      face.appendChild(bambooBird());
    } else {
      face.appendChild(patternGrid(tile.rank, "bamboo"));
    }
  } else if (tile.suit === "wan") {
    const numeral = document.createElement("span");
    numeral.className = "wan-number";
    numeral.textContent = WAN_NUMERALS[tile.rank];
    const mark = document.createElement("span");
    mark.className = "wan-mark";
    mark.textContent = "萬";
    face.append(numeral, mark);
  } else {
    face.appendChild(honorFace(tile.rank));
  }
  return face;
}

function patternGrid(rank, itemClass) {
  const grid = document.createElement("span");
  grid.className = `pattern-grid count-${rank}`;
  const spots = spotPositions(rank);
  for (let index = 0; index < rank; index += 1) {
    const item = document.createElement("span");
    item.className = `${itemClass} spot-${spots[index]}`;
    if (itemClass === "bamboo") {
      item.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
    }
    grid.appendChild(item);
  }
  return grid;
}

function spotPositions(rank) {
  return {
    1: [5],
    2: [2, 8],
    3: [1, 5, 9],
    4: [1, 3, 7, 9],
    5: [1, 3, 5, 7, 9],
    6: [1, 3, 4, 6, 7, 9],
    7: [1, 3, 4, 5, 6, 7, 9],
    8: [1, 2, 3, 4, 6, 7, 8, 9],
    9: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  }[rank];
}

function bambooBird() {
  const bird = document.createElement("span");
  bird.className = "bamboo-bird";
  bird.innerHTML = "<i></i><i></i><i></i><i></i>";
  return bird;
}

function honorFace(rank) {
  const face = document.createElement("span");
  const className = {
    东: "wind",
    南: "wind",
    西: "wind",
    北: "wind",
    中: "red-dragon",
    发: "green-dragon",
    白: "white-dragon",
  }[rank];
  face.className = `honor-mark ${className}`;
  if (rank !== "白") {
    face.textContent = rank;
  }
  return face;
}

function discardTile(seatId, tileIndex) {
  if (socket?.connected) {
    const tile = seats[seatId].hand[tileIndex];
    if (tile) emitAction("game:discard", { tileId: tile.id });
    return;
  }
  const seat = seats[seatId];
  const [tile] = seat.hand.splice(tileIndex, 1);
  state.discards.push({ seatId, tile });
  state.lastDiscard = { seatId, tile };
  state.claimWindow = true;
  state.lastDrawSeat = null;
  log(`${seat.name} 打出 ${tile.text}`);
  const winner = findBotWinner(tile, seatId);
  if (winner) {
    finishHand(winner.id, `${winner.name} 胡 ${tile.text}`);
    return;
  }
  const claimer = findBotClaim(tile, seatId);
  if (claimer) {
    window.setTimeout(() => botClaim(claimer, tile), 520);
    render();
    return;
  }
  advanceTurn();
}

function drawTile() {
  if (socket?.connected) {
    emitAction("game:draw");
    return;
  }
  if (!state.deck.length) {
    log("牌墙已空，本局流局。");
    state.started = false;
    render();
    return;
  }
  const seat = seats[state.currentSeat];
  seat.hand.push(state.deck.pop());
  sortHand(seat.hand);
  state.lastDrawSeat = seat.id;
  log(`${seat.name} 摸牌，请选择一张打出。`);
  render();
}

function advanceTurn() {
  state.claimWindow = false;
  state.currentSeat = (state.currentSeat + 1) % seats.length;
  render();
  const seat = seats[state.currentSeat];
  if (seat.kind === "bot") {
    window.setTimeout(botTurn, 650);
  } else if (seat.pending || seat.id !== 0) {
    log(seat.pending ? "好友席位尚未加入，已由系统临时托管。" : "正在等待微信好友操作，原型中由系统模拟。");
    window.setTimeout(botTurn, 650);
  } else {
    drawTile();
  }
}

function botTurn() {
  const seat = seats[state.currentSeat];
  if (!state.started) return;
  if (state.deck.length) {
    seat.hand.push(state.deck.pop());
  }
  sortHand(seat.hand);
  if (checkWin(seat.hand)) {
    finishHand(seat.id, `${seat.name} 自摸`);
    return;
  }
  const index = chooseBotDiscard(seat.hand);
  discardTile(seat.id, index);
}

function findBotWinner(tile, fromSeatId) {
  return seats.find((seat) => {
    if (seat.id === fromSeatId || seat.kind !== "bot") return false;
    return checkWin([...seat.hand, tile]);
  });
}

function findBotClaim(tile, fromSeatId) {
  return seats.find((seat) => {
    if (seat.id === fromSeatId || seat.kind !== "bot") return false;
    return countTileInHand(seat.hand, tile) >= 2;
  });
}

function botClaim(seat, tile) {
  if (!state.started || !state.lastDiscard || state.lastDiscard.tile.id !== tile.id) return;
  removeMatchingTiles(seat.hand, tile, 2);
  seat.melds.push(tile, tile, tile);
  state.currentSeat = seat.id;
  state.claimWindow = false;
  log(`${seat.name} 碰了 ${tile.text}，随后出牌。`);
  render();
  window.setTimeout(() => {
    const index = chooseBotDiscard(seat.hand);
    discardTile(seat.id, index);
  }, 520);
}

function chooseBotDiscard(hand) {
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

function countTileInHand(hand, tile) {
  return hand.filter((item) => tileKey(item) === tileKey(tile)).length;
}

function removeMatchingTiles(hand, tile, amount) {
  let removed = 0;
  for (let index = hand.length - 1; index >= 0 && removed < amount; index -= 1) {
    if (tileKey(hand[index]) === tileKey(tile)) {
      hand.splice(index, 1);
      removed += 1;
    }
  }
}

function tileKey(tile) {
  return `${tile.suit}:${tile.rank}`;
}

function checkWin(hand) {
  if (hand.length % 3 !== 2) return false;
  const counts = countTiles(hand);
  for (const [pairKey, count] of counts) {
    if (count < 2) continue;
    const remaining = new Map(counts);
    remaining.set(pairKey, count - 2);
    if (canFormMelds(remaining)) return true;
  }
  return false;
}

function canFormMelds(counts) {
  const next = [...counts.entries()].find(([, count]) => count > 0);
  if (!next) return true;
  const [key, count] = next;
  const [suit, rankText] = key.split(":");
  if (count >= 3) {
    counts.set(key, count - 3);
    if (canFormMelds(counts)) return true;
    counts.set(key, count);
  }
  if (suit !== "honor") {
    const rank = Number(rankText);
    const k2 = `${suit}:${rank + 1}`;
    const k3 = `${suit}:${rank + 2}`;
    if ((counts.get(k2) || 0) > 0 && (counts.get(k3) || 0) > 0) {
      counts.set(key, count - 1);
      counts.set(k2, counts.get(k2) - 1);
      counts.set(k3, counts.get(k3) - 1);
      if (canFormMelds(counts)) return true;
      counts.set(key, count);
      counts.set(k2, counts.get(k2) + 1);
      counts.set(k3, counts.get(k3) + 1);
    }
  }
  return false;
}

function log(message) {
  els.gameLog.textContent = message;
}

function canCurrentHumanClaim() {
  if (!state.started || !state.claimWindow || !state.lastDiscard) return false;
  const current = seats[state.currentSeat];
  if (current.kind !== "human" || current.pending || current.id === state.lastDiscard.seatId) return false;
  return countTileInHand(current.hand, state.lastDiscard.tile) >= 2;
}

function claimDiscard() {
  if (!canCurrentHumanClaim()) return;
  const seat = seats[state.currentSeat];
  const tile = state.lastDiscard.tile;
  removeMatchingTiles(seat.hand, tile, 2);
  seat.melds.push(tile, tile, tile);
  state.claimWindow = false;
  log(`${seat.name} 碰了 ${tile.text}，请选择一张手牌打出。`);
  render();
}

function finishHand(winnerId, message) {
  seats[winnerId].score += 10;
  state.started = false;
  state.claimWindow = false;
  log(`${message}！本局结束，${seats[winnerId].name} +10分。`);
  render();
}

async function copyInvite() {
  if (!state.roomCode) createRoom();
  const url = `${location.origin}${location.pathname}?room=${state.roomCode}`;
  try {
    await navigator.clipboard.writeText(url);
    els.inviteStatus.textContent = "邀请链接已复制，可粘贴到微信发送给好友。";
  } catch {
    els.inviteStatus.textContent = `复制失败，请手动发送：${url}`;
  }
}

function joinRoom() {
  const code = els.joinInput.value.trim();
  if (!/^\d{6}$/.test(code)) {
    els.inviteStatus.textContent = "请输入 6 位房间号。";
    return;
  }
  if (socket?.connected) {
    socket.emit("room:join", { code }, handleRoomReply);
    return;
  }
  createRoom(code);
  addFriendToSeat(`已加入房间 ${code}。当前原型在本机模拟双真人。`);
}

function addFriendToSeat(message = "微信好友已加入西风席位。") {
  seats[2].pending = false;
  seats[2].name = "微信好友";
  els.inviteStatus.textContent = "好友已加入，当前房间为 2 真人 + 2 机器人。";
  log(message);
  render();
}

els.newRoomBtn.addEventListener("click", () => {
  if (socket?.connected) {
    socket.emit("room:create", {}, handleRoomReply);
  } else {
    createRoom();
  }
});
els.restartBtn.addEventListener("click", () => {
  if (socket?.connected) {
    emitAction("game:restart");
  } else {
    restartGame();
  }
});
els.inviteBtn.addEventListener("click", copyInvite);
els.mockFriendBtn.addEventListener("click", () => {
  if (socket?.connected) {
    els.inviteStatus.textContent = "联机模式请把邀请链接发给好友，让好友用房间号加入。";
    return;
  }
  addFriendToSeat();
});
els.joinBtn.addEventListener("click", joinRoom);
els.drawBtn.addEventListener("click", drawTile);
els.claimBtn.addEventListener("click", claimDiscard);
els.passBtn.addEventListener("click", () => {
  if (socket?.connected) {
    log("联机模式暂未实现过牌。");
    return;
  }
  state.claimWindow = false;
  log(`${seats[state.currentSeat].name} 选择过。`);
  if (state.started) advanceTurn();
  render();
});
els.winBtn.addEventListener("click", () => {
  if (socket?.connected) {
    log("联机模式暂未实现胡牌结算。");
    return;
  }
  const seat = seats[state.currentSeat];
  if (checkWin(seat.hand)) {
    finishHand(seat.id, `${seat.name} 胡牌`);
  } else {
    log("当前手牌还不能胡。");
  }
  render();
});

renderRules();
const roomFromUrl = new URLSearchParams(location.search).get("room");
setupRealtimeRoom(roomFromUrl);

function setupRealtimeRoom(roomFromUrl) {
  if (!socket) {
    createRoom(/^\d{6}$/.test(roomFromUrl || "") ? roomFromUrl : undefined);
    return;
  }

  els.inviteStatus.textContent = "正在连接房间服务器...";
  socket.on("connect", () => {
    client.connected = true;
    if (/^\d{6}$/.test(roomFromUrl || "")) {
      socket.emit("room:join", { code: roomFromUrl }, handleRoomReply);
    } else {
      socket.emit("room:create", {}, handleRoomReply);
    }
  });

  socket.on("disconnect", () => {
    client.connected = false;
    els.inviteStatus.textContent = "已断开连接，正在尝试重连。";
  });

  socket.on("room:state", applyServerRoom);
  socket.on("connect_error", () => {
    els.inviteStatus.textContent = "无法连接房间服务器，请确认 Node 服务正在运行。";
  });
}

function handleRoomReply(reply) {
  if (!reply?.ok) {
    els.inviteStatus.textContent = reply?.message || "房间操作失败。";
    return;
  }
  if (reply.room) applyServerRoom(reply.room);
}

function emitAction(eventName, payload = {}) {
  socket.emit(eventName, payload, (reply) => {
    if (!reply?.ok && reply?.message) {
      log(reply.message);
    }
  });
}

function applyServerRoom(room) {
  state.roomCode = room.code;
  state.currentSeat = room.currentSeat;
  state.dealerSeat = room.dealerSeat;
  state.round = room.round;
  state.started = room.started;
  state.wallCount = room.wallCount;
  state.discards = room.discards || [];
  state.lastDrawSeat = null;
  state.lastDiscard = state.discards[state.discards.length - 1] || null;
  client.mySeatId = room.seats.find((seat) => seat.isMe)?.id ?? client.mySeatId;

  room.seats.forEach((serverSeat) => {
    const seat = seats[serverSeat.id];
    seat.name = serverSeat.name;
    seat.kind = serverSeat.kind;
    seat.wind = serverSeat.wind;
    seat.hand = serverSeat.hand || [];
    seat.melds = serverSeat.melds || [];
    seat.score = serverSeat.score || 0;
    seat.pending = serverSeat.pending;
    seat.online = serverSeat.online;
  });

  els.roomCode.textContent = room.code;
  els.inviteStatus.textContent = `房间 ${room.code} 在线，可复制链接邀请微信好友。`;
  if (room.message) log(room.message);
  render();
}
