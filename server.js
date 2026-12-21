require("dotenv").config();
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { createClient } = require("@supabase/supabase-js");

const { SUPABASE_URL, SUPABASE_ANON_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error("Set SUPABASE_URL and SUPABASE_ANON_KEY in .env");
  process.exit(1);
}

const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true, app: "Rugram" }));

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Нужна авторизация"));
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) return next(new Error("Недействительный токен"));
    socket.user = {
      id: data.user.id,
      name: data.user.user_metadata?.display_name || data.user.email?.split("@")[0] || "Пользователь",
      token
    };
    next();
  } catch {
    next(new Error("Ошибка авторизации"));
  }
});

io.on("connection", async (socket) => {
  socket.join("lobby");
  socket.emit("system", { text: "Вы подключены к общему чату Rugram." });

  // Важно: клиент Supabase получает JWT пользователя, поэтому действуют RLS-политики.
  const userDb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${socket.user.token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // Загружаем последние 100 сохранённых сообщений.
  const { data: history, error: historyError } = await userDb
    .from("messages")
    .select("id,user_id,content,created_at")
    .order("created_at", { ascending: true })
    .limit(100);

  if (historyError) {
    socket.emit("system", { text: "Не удалось загрузить историю: " + historyError.message });
  } else {
    socket.emit("chat:history", history || []);
  }

  socket.on("chat:message", async (payload) => {
    const content = String(payload?.text || "").trim().slice(0, 4000);
    if (!content) return;

    const { data, error } = await userDb
      .from("messages")
      .insert({ user_id: socket.user.id, content })
      .select("id,user_id,content,created_at")
      .single();

    if (error) {
      socket.emit("system", { text: "Сообщение не сохранено: " + error.message });
      return;
    }

    io.to("lobby").emit("chat:message", {
      id: data.id,
      userId: data.user_id,
      name: socket.user.name,
      text: data.content,
      createdAt: data.created_at
    });
  });

  // Сигналинг WebRTC. Аудио/видео через сервер не проходит.
  socket.on("call:signal", (payload) => {
    const target = io.sockets.sockets.get(payload?.to);
    if (!target || !payload?.signal) return;
    target.emit("call:signal", {
      from: socket.id,
      fromName: socket.user.name,
      signal: payload.signal
    });
  });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Rugram запущен: http://localhost:${port}`));
