const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");

const PORT = process.env.PORT || 8080;
const INDEX_PATH = path.join(__dirname, "index.html");

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  if (urlPath === "/" || urlPath === "/index.html") {
    fs.readFile(INDEX_PATH, (err, content) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("找不到 index.html");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(content);
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not Found");
});

const wss = new WebSocket.Server({ server });

// clientId -> { id, name, hp, ws }
const clients = new Map();
const chatHistory = [];
let nextId = 1;

function broadcast(payload) {
  const raw = JSON.stringify(payload);
  for (const client of clients.values()) {
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(raw);
    }
  }
}

function getPlayersList() {
  const list = [];
  for (const client of clients.values()) {
    if (client.name) {
      list.push({
        id: client.id,
        name: client.name,
        hp: client.hp
      });
    }
  }
  return list;
}

function syncPlayers() {
  broadcast({
    type: "players_sync",
    players: getPlayersList()
  });
}

function pushChatMessage(msgObj) {
  chatHistory.push(msgObj);
  if (chatHistory.length > 100) {
    chatHistory.shift();
  }
  broadcast({
    type: "chat",
    message: msgObj
  });
}

function applyDamage(targetClient, rawAmount) {
  const amount = Number.isFinite(Number(rawAmount))
    ? Math.max(0, Math.min(9999, Math.round(Number(rawAmount))))
    : 10;

  targetClient.hp = Math.max(0, targetClient.hp - amount);

  broadcast({
    type: "hp_update",
    player: {
      id: targetClient.id,
      name: targetClient.name,
      hp: targetClient.hp
    },
    amount
  });

  syncPlayers();

  pushChatMessage({
    id: `${Date.now()}-${targetClient.id}-dmg`,
    senderId: "system",
    senderName: "系統",
    text: `${targetClient.name} 扣了 ${amount} 點血量（剩餘 ${targetClient.hp} / 100）`,
    isSystem: true,
    timestamp: Date.now()
  });
}

wss.on("connection", (ws) => {
  const id = String(nextId++);
  clients.set(id, {
    id,
    name: "",
    hp: 100,
    ws
  });

  ws.send(
    JSON.stringify({
      type: "init",
      clientId: id,
      players: getPlayersList(),
      history: chatHistory
    })
  );

  ws.on("message", (rawData) => {
    let data;
    try {
      data = JSON.parse(rawData.toString());
    } catch (_) {
      return;
    }

    const sender = clients.get(id);
    if (!sender) return;

    if (data.type === "join") {
      const cleanName = String(data.name || "").trim().slice(0, 20);
      if (!cleanName) return;

      sender.name = cleanName;
      if (typeof sender.hp !== "number") {
        sender.hp = 100;
      }

      ws.send(
        JSON.stringify({
          type: "joined",
          player: {
            id: sender.id,
            name: sender.name,
            hp: sender.hp
          }
        })
      );

      syncPlayers();

      pushChatMessage({
        id: `${Date.now()}-${id}-join`,
        senderId: sender.id,
        senderName: "系統",
        text: `${sender.name} 加入了遊戲`,
        isSystem: true,
        timestamp: Date.now()
      });
      return;
    }

    if (data.type === "chat") {
      const text = String(data.text || "").trim().slice(0, 200);
      if (!text) return;

      const senderName = sender.name || `玩家 ${sender.id}`;
      pushChatMessage({
        id: `${Date.now()}-${id}-${Math.random().toString(36).slice(2, 6)}`,
        senderId: sender.id,
        senderName,
        text,
        isSystem: false,
        timestamp: Date.now()
      });
      return;
    }

    if (data.type === "damage") {
      const target = clients.get(String(data.targetId || ""));
      if (!target || !target.name) return;
      applyDamage(target, data.amount);
    }
  });

  ws.on("close", () => {
    const leaving = clients.get(id);
    const hadName = leaving && leaving.name;
    clients.delete(id);

    if (hadName) {
      syncPlayers();
    }
  });
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`埠號 ${PORT} 已被其他程式佔用`);
  } else {
    console.error("伺服器發生錯誤：", err);
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`伺服器已啟動於埠號 ${PORT}`);
});