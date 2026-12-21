import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// Supabase public client settings.
 // Для Android укажи адрес опубликованного Node.js сервера Rugram ниже.
const const RUGRAM_SERVER_URL = "https://rugram-8cg4.onrender.com";
const SUPABASE_URL = "https://fqtaqvnkuzlafimlciah.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_Jir38EbqsnJJx-l7LlAenA_m2OjxaNK";
const configured = !SUPABASE_URL.includes("YOUR_PROJECT") && !SUPABASE_ANON_KEY.includes("YOUR_");
const $ = (id) => document.getElementById(id);
const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

let session = null, socket = null, peer = null, localStream = null, currentCallPeer = null;
const rtcConfig = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

function status(text) { $("authStatus").textContent = text; }
function showApp(user) {
  $("auth").classList.add("hidden");
  $("chatList").classList.remove("hidden");
  $("welcome").classList.add("hidden");
  $("messages").classList.remove("hidden");
  $("composer").classList.remove("hidden");
  $("voiceCall").disabled = false; $("videoCall").disabled = false;
  $("connection").textContent = user.email || "Вы в сети";
}
function addMessage({name, text, createdAt, userId, system=false}) {
  const box = document.createElement("div");
  if (system) { box.className = "system"; box.textContent = text; }
  else {
    box.className = "bubble" + (userId === session?.user?.id ? " mine" : "");
    if (userId !== session?.user?.id) {
      const sender = document.createElement("div"); sender.className = "sender"; sender.textContent = name || "Пользователь"; box.append(sender);
    }
    const body = document.createElement("div"); body.textContent = text; box.append(body);
    const stamp = document.createElement("div"); stamp.className = "stamp";
    stamp.textContent = new Date(createdAt || Date.now()).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"});
    box.append(stamp);
  }
  $("messages").append(box); $("messages").scrollTop = $("messages").scrollHeight;
}
function connectSocket() {
  if (RUGRAM_SERVER_URL.includes("YOUR-RUGRAM-SERVER")) {
    addMessage({system:true,text:"Сервер Rugram ещё не опубликован. Сначала разверни server.js и укажи его HTTPS-адрес в public/app.js."});
    return;
  }
  socket = io(RUGRAM_SERVER_URL, { auth: { token: session.access_token }, transports: ["websocket", "polling"] });
  socket.on("connect", () => { $("connection").textContent = "В сети"; });
  socket.on("disconnect", () => { $("connection").textContent = "Переподключение…"; });
  socket.on("connect_error", e => addMessage({system:true,text:"Ошибка соединения: "+e.message}));
  socket.on("system", d => addMessage({system:true,text:d.text}));
  socket.on("chat:history", (items) => {
    $("messages").innerHTML = "";
    for (const item of items || []) {
      addMessage({
        userId: item.user_id,
        name: item.name || (item.user_id === session?.user?.id ? "Вы" : "Пользователь"),
        text: item.content,
        createdAt: item.created_at
      });
    }
  });
  socket.on("chat:message", addMessage);
  socket.on("call:signal", async ({from,fromName,signal}) => {
    if (signal.type === "offer") {
      const accept = confirm(`${fromName} звонит вам. Ответить?`);
      if (!accept) { socket.emit("call:signal",{to:from,signal:{type:"reject"}}); return; }
      await startCall(false, from);
      await peer.setRemoteDescription(signal);
      const answer = await peer.createAnswer(); await peer.setLocalDescription(answer);
      socket.emit("call:signal",{to:from,signal:peer.localDescription});
      $("callStatus").textContent = "Соединение…";
    } else if (signal.type === "answer" && peer) {
      await peer.setRemoteDescription(signal);
    } else if (signal.candidate && peer) {
      try { await peer.addIceCandidate(signal); } catch(e) { console.warn(e); }
    } else if (signal.type === "reject") {
      endCall(); alert("Звонок отклонён");
    } else if (signal.type === "hangup") endCall();
  });
}
async function auth(action) {
  if (!supabase) { status("Сначала настрой Supabase по инструкции в README.md."); return; }
  const email = $("email").value.trim(), password = $("password").value;
  if (!email || password.length < 6) { status("Укажи почту и пароль минимум из 6 символов."); return; }
  let result;
  if (action === "signup") {
    const display_name = $("displayName").value.trim() || email.split("@")[0];
    result = await supabase.auth.signUp({email,password,options:{data:{display_name}}});
  } else result = await supabase.auth.signInWithPassword({email,password});
  if (result.error) { status(result.error.message); return; }
  if (!result.data.session) { status("Проверь почту и подтверди регистрацию, затем войди."); return; }
  session = result.data.session; showApp(session.user); connectSocket();
}
$("signIn").onclick = () => auth("signin");
$("signUp").onclick = () => auth("signup");
$("signOut").onclick = async () => {
  endCall(); socket?.disconnect(); await supabase?.auth.signOut(); session = null;
  $("auth").classList.remove("hidden"); $("chatList").classList.add("hidden");
  $("messages").classList.add("hidden"); $("composer").classList.add("hidden");
  $("welcome").classList.remove("hidden"); $("voiceCall").disabled = true; $("videoCall").disabled = true;
  $("connection").textContent = "Вы вышли";
};
$("composer").onsubmit = (e) => {
  e.preventDefault(); const text = $("messageInput").value.trim();
  if (!text || !socket?.connected) return;
  socket.emit("chat:message", {text}); $("messageInput").value = "";
};

async function startCall(video, targetSocketId) {
  localStream = await navigator.mediaDevices.getUserMedia({audio:true,video});
  $("localVideo").srcObject = localStream;
  $("callPanel").classList.remove("hidden");
  $("callTitle").textContent = video ? "Видеозвонок" : "Голосовой звонок";
  $("callStatus").textContent = "Подключение…";
  peer = new RTCPeerConnection(rtcConfig); currentCallPeer = targetSocketId;
  localStream.getTracks().forEach(track => peer.addTrack(track,localStream));
  peer.ontrack = e => { $("remoteVideo").srcObject = e.streams[0]; $("callStatus").textContent = "Звонок активен"; };
  peer.onicecandidate = e => { if(e.candidate && currentCallPeer) socket.emit("call:signal",{to:currentCallPeer,signal:e.candidate}); };
  peer.onconnectionstatechange = () => { if(peer?.connectionState === "connected") $("callStatus").textContent = "Звонок активен"; };
}
async function placeCall(video) {
  if (!socket?.connected) return;
  const target = prompt("Введи ID подключения собеседника (временная версия):");
  if (!target || target === socket.id) return;
  try {
    await startCall(video,target);
    const offer = await peer.createOffer(); await peer.setLocalDescription(offer);
    socket.emit("call:signal",{to:target,signal:peer.localDescription});
    $("callStatus").textContent = "Вызов отправлен…";
  } catch(e) { endCall(); alert("Не удалось начать звонок: "+e.message); }
}
$("voiceCall").onclick = () => placeCall(false);
$("videoCall").onclick = () => placeCall(true);
function endCall() {
  if (currentCallPeer && socket?.connected) socket.emit("call:signal",{to:currentCallPeer,signal:{type:"hangup"}});
  peer?.close(); peer = null; localStream?.getTracks().forEach(t=>t.stop()); localStream = null; currentCallPeer = null;
  $("localVideo").srcObject = null; $("remoteVideo").srcObject = null; $("callPanel").classList.add("hidden");
}
$("hangup").onclick = endCall;

if (!configured) status("Настрой Supabase: открой README.md и заполни URL и anon key.");
else {
  supabase.auth.getSession().then(({data}) => {
    if (data.session) { session = data.session; showApp(session.user); connectSocket(); }
  });
  supabase.auth.onAuthStateChange((_event,newSession) => { if(newSession) session = newSession; });
}
