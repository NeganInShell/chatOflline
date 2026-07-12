(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const WS_PORT = 8765;

  const el = {
    login: $("login"), nameInput: $("nameInput"), joinBtn: $("joinBtn"),
    app: $("app"),
    meCard: $("meCard"), meAvatar: $("meAvatar"), meName: $("meName"), meBio: $("meBio"), editProfile: $("editProfile"),
    convList: $("convList"), userList: $("userList"), onlineCount: $("onlineCount"),
    addConv: $("addConv"), openSide: $("openSide"), closeSide: $("closeSide"),
    roomEmoji: $("roomEmoji"), roomTitle: $("roomTitle"), roomSub: $("roomSub"),
    addMember: $("addMember"), leaveRoom: $("leaveRoom"), notifyBtn: $("notifyBtn"),
    messages: $("messages"), typing: $("typing"), typingText: $("typingText"), scrollBtn: $("scrollBtn"),
    attachBtn: $("attachBtn"), fileInput: $("fileInput"), msgInput: $("msgInput"), sendBtn: $("sendBtn"),
    profileModal: $("profileModal"), avGrid: $("avGrid"), bioInput: $("bioInput"), colorGrid: $("colorGrid"),
    profileSave: $("profileSave"), profileCancel: $("profileCancel"),
    dmModal: $("dmModal"), dmList: $("dmList"), dmCancel: $("dmCancel"),
    groupModal: $("groupModal"), groupName: $("groupName"), groupList: $("groupList"),
    groupCreate: $("groupCreate"), groupCancel: $("groupCancel"),
    lightbox: $("lightbox"), lbClose: $("lbClose"), lbContent: $("lbContent"),
    toast: $("toast"),
  };

  const state = {
    ws: null, me: null, myColor: "#7c5cff", myAvatar: "👤", myBio: "",
    users: {}, online: {}, rooms: {}, active: "party",
    groupMode: "create", pendingDM: null, pendingGroup: false,
    notifyMuted: false, audioCtx: null,
    reconnect: null, closedByUser: false,
    typing: {}, lastSentTyping: false, typingTimer: null,
    selAvatar: "🦊", selColor: "#7c5cff",
  };

  const COLORS = ["#ff5e7e","#ff9f43","#feca57","#1dd1a1","#48dbfb","#54a0ff","#5f27cd","#ff6b9d","#00d2d3","#c8d6e5","#ee5253","#10ac84","#576574","#f368e0","#0abde3","#ff793f","#33d9b2","#a29bfe","#fd79a8","#74b9ff"];
  const AVATARS = ["🦊","🐱","🐶","🦁","🐯","🐼","🐨","🐸","🐵","🦄","👽","🤖","💀","🔥","⚡","🌟","🍕","🎧","🚀","👻"];

  /* ---------- helpers ---------- */
  const esc = (s) => (s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toPersianNum = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
  const initials = (n) => (n || "?").trim() ? (n || "?").trim()[0].toUpperCase() : "?";
  const nowTime = () => { const d = new Date(); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
  const fmtSize = (b) => b < 1024 ? b + " B" : b < 1048576 ? (b / 1024).toFixed(1) + " KB" : (b / 1048576).toFixed(1) + " MB";

  let toastTimer = null;
  function toast(t) {
    el.toast.textContent = t; el.toast.classList.remove("hidden");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2600);
  }
  const isNearBottom = () => el.messages.scrollHeight - el.messages.scrollTop - el.messages.clientHeight < 90;
  const scrollDown = (force) => { if (force || isNearBottom()) el.messages.scrollTop = el.messages.scrollHeight; };

  function wsUrl() { return (location.protocol === "https:" ? "wss://" : "ws://") + location.hostname + ":" + WS_PORT; }

  /* ---------- connection ---------- */
  function connect() {
    state.closedByUser = false;
    setConn("recon");
    const ws = new WebSocket(wsUrl());
    state.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: "join", name: state.me, color: state.myColor, avatar: state.myAvatar, bio: state.myBio }));
    ws.onmessage = (e) => { try { handle(JSON.parse(e.data)); } catch {} };
    ws.onclose = () => { if (state.closedByUser) return; setConn("off"); el.sendBtn.disabled = el.msgInput.disabled = true; scheduleReconnect(); };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }
  function scheduleReconnect() {
    clearTimeout(state.reconnect);
    state.reconnect = setTimeout(() => { if (!state.closedByUser && state.me) connect(); }, 2000);
  }
  function setConn(status) {
    if (status === "ok") toast("متصل شدی ⚡");
    else if (status === "off") toast("اتصال قطع شد — در حال وصل شدن مجدد...");
    else if (status === "recon") toast("در حال اتصال...");
  }
  const send = (obj) => { if (state.ws && state.ws.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify(obj)); };

  function requestNotify() {
    try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch {}
  }
  function playBeep() {
    if (state.notifyMuted) return;
    try {
      state.audioCtx = state.audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const c = state.audioCtx, o = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o.frequency.value = 680;
      g.gain.setValueAtTime(0.0001, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.15, c.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.25);
      o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.26);
    } catch {}
  }
  function maybeNotify(m) {
    if (m.from === state.me || m.deleted) return;
    const active = document.visibilityState === "visible" && m.room === state.active;
    if (active) return;
    const r = state.rooms[m.room];
    const title = (r && r.type === "dm") ? m.from : (r ? r.name + " • " + m.from : m.from);
    const body = m.text || (m.media ? (m.media.kind === "image" ? "🖼️ تصویر" : m.media.kind === "video" ? "🎬 ویدیو" : m.media.kind === "audio" ? "🎵 صوت" : "📎 فایل") : "");
    try { if ("Notification" in window && Notification.permission === "granted" && body) new Notification(title, { body }); } catch {}
    playBeep();
  }

  /* ---------- inbound ---------- */
  function handle(m) {
    switch (m.type) {
      case "welcome": return onWelcome(m);
      case "rooms": return onRooms(m);
      case "message": return onMessage(m);
      case "edited": return onEdited(m);
      case "deleted": return onDeleted(m);
      case "system": return onSystem(m);
      case "typing": return onTyping(m);
      case "users": return (state.online = indexUsers(m.users), Object.assign(state.users, indexUsers(m.users)), renderUsers());
      case "user_joined": return (state.online = indexUsers(m.users), Object.assign(state.users, indexUsers(m.users)), renderUsers(), toast(m.text || ""));
      case "user_left": return (state.online = indexUsers(m.users), Object.assign(state.users, indexUsers(m.users)), renderUsers(), toast(m.text || ""));
      case "profile": return onProfile(m);
      case "error": return toast(m.text || "خطا");
    }
  }

  function indexUsers(list) { const o = {}; (list || []).forEach((u) => (o[u.name] = u)); return o; }
  function mergeProfiles(profiles, online) {
    const profList = Object.entries(profiles || {}).map(([n, v]) => ({ name: n, ...v }));
    state.users = Object.assign(indexUsers(profList), indexUsers(online));
    state.online = indexUsers(online);
  }
  function onProfile(m) {
    if (!state.users[m.name]) state.users[m.name] = {};
    state.users[m.name].bio = m.bio; state.users[m.name].avatar = m.avatar; state.users[m.name].color = m.color;
    if (state.online[m.name]) { state.online[m.name].bio = m.bio; state.online[m.name].avatar = m.avatar; state.online[m.name].color = m.color; }
    if (m.name === state.me) { state.myBio = m.bio; state.myAvatar = m.avatar; state.myColor = m.color; renderMe(); }
    renderUsers(); renderConversations();
  }

  function onWelcome(m) {
    state.me = m.you.name; state.myColor = m.you.color; state.myAvatar = m.you.avatar; state.myBio = m.you.bio || "";
    mergeProfiles(m.profiles, m.users);
    state.rooms = {};
    (m.rooms || []).forEach((r) => { state.rooms[r.id] = { ...r, messages: r.history || [], unread: 0, last: (r.history || []).length ? (r.history[r.history.length - 1].time || 0) : 0 }; });
    if (!state.rooms[m.rooms[0].id]) state.active = m.rooms[0].id;
    enterApp(); renderMe(); renderUsers(); renderConversations();
    openRoom(state.active); setConn("ok"); requestNotify();
    el.sendBtn.disabled = el.msgInput.disabled = false;
  }

  function onRooms(m) {
    const inc = (m.rooms || []);
    const prev = new Set(Object.keys(state.rooms));
    inc.forEach((r) => {
      const ex = state.rooms[r.id];
      if (ex) { ex.name = r.name; ex.members = r.members; ex.owner = r.owner; ex.other = r.other; if (r.history) { ex.messages = r.history; if (state.active === r.id) renderMessages(); } }
      else { state.rooms[r.id] = { ...r, messages: r.history || [], unread: 0, last: 0 }; }
    });
    Object.keys(state.rooms).forEach((id) => {
      if (id !== "party" && !inc.find((r) => r.id === id)) {
        if (state.active === id) { state.active = "party"; openRoom("party"); }
        delete state.rooms[id];
      }
    });
    // auto-switch to a freshly opened DM / created group
    if (state.pendingDM) {
      const dm = inc.find((r) => r.type === "dm" && r.other === state.pendingDM);
      if (dm) { state.pendingDM = null; openRoom(dm.id); }
    }
    if (state.pendingGroup) {
      const ng = inc.find((r) => r.type === "group" && !prev.has(r.id));
      if (ng) { state.pendingGroup = null; openRoom(ng.id); }
    }
    renderConversations(); renderUsers();
  }

  function onMessage(m) {
    const r = state.rooms[m.room]; if (!r) return;
    maybeNotify(m);
    r.messages.push(m); if (r.messages.length > 150) r.messages = r.messages.slice(-150);
    r.last = m.time || 0; r.preview = previewOf(m);
    if (m.room === state.active) { appendMessage(m); scrollDown(); }
    else r.unread = (r.unread || 0) + 1;
    const tset = state.typing[m.room]; if (tset) { tset.delete(m.from); if (!tset.size && m.room === state.active) renderTyping(); }
    renderConversations();
  }
  function previewOf(m) { if (m.media) return (m.media.kind === "image" ? "🖼️ " : m.media.kind === "video" ? "🎬 " : m.media.kind === "audio" ? "🎵 " : "📎 ") + (m.media.name || "فایل"); return (m.text || "").slice(0, 40); }

  function onEdited(m) {
    const r = state.rooms[m.room]; if (!r) return;
    const msg = r.messages.find((x) => x.id === m.id); if (msg) { msg.text = m.text; msg.edited = true; }
    if (m.room === state.active) { const node = el.messages.querySelector(`[data-id="${m.id}"] .msg-text`); if (node) { node.innerHTML = esc(m.text).replace(/\n/g, "<br>"); const e = el.messages.querySelector(`[data-id="${m.id}"] .msg-edited`); if (e) e.textContent = "(ویرایش‌شده)"; } }
    r.preview = previewOf(msg || m); renderConversations();
  }
  function onDeleted(m) {
    const r = state.rooms[m.room]; if (!r) return;
    const msg = r.messages.find((x) => x.id === m.id); if (msg) msg.deleted = true;
    if (m.room === state.active) { const node = el.messages.querySelector(`[data-id="${m.id}"] .bubble`); if (node) { node.innerHTML = '<div class="deleted">پیام حذف شد</div>'; node.style.background = "transparent"; node.style.border = "none"; } }
  }
  function onSystem(m) { const r = state.rooms[m.room]; if (r) { addSystem(m.text); } else if (m.room === state.active) addSystem(m.text); }

  function onTyping(m) {
    state.typing[m.room] = state.typing[m.room] || new Set();
    const s = state.typing[m.room];
    if (m.isTyping) s.add(m.name); else s.delete(m.name);
    if (m.room === state.active) renderTyping();
  }

  /* ---------- rendering ---------- */
  function renderMe() {
    el.meAvatar.textContent = state.myAvatar;
    el.meName.textContent = state.me || "—";
    el.meBio.textContent = state.myBio || "";
  }

  function renderUsers() {
    const list = el.userList; list.innerHTML = "";
    const names = Object.keys(state.online).filter((n) => n !== state.me);
    el.onlineCount.textContent = toPersianNum(names.length + (state.me ? 1 : 0));
    names.forEach((n) => {
      const u = state.online[n];
      const li = document.createElement("li");
      li.className = "user-item";
      li.innerHTML = `<div class="u-avatar" style="background:${u.color}22">${u.avatar || initials(n)}</div><span class="u-name">${esc(n)}</span><span class="live-dot"></span>`;
      li.onclick = () => openDM(n);
      list.appendChild(li);
    });
  }

  function renderConversations() {
    const list = el.convList; list.innerHTML = "";
    const arr = Object.values(state.rooms).sort((a, b) => (b.last || 0) - (a.last || 0));
    arr.forEach((r) => {
      const li = document.createElement("li");
      li.className = "conv-item" + (r.id === state.active ? " active" : "");
      let av = "💬", label = r.name, sub = r.preview || "";
      if (r.type === "dm") { const o = state.users[r.other]; av = o ? o.avatar : "👤"; label = r.other || "گفتگو"; }
      else if (r.type === "group") { av = "👥"; }
      const badge = r.unread ? `<span class="c-badge">${toPersianNum(r.unread)}</span>` : "";
      li.innerHTML = `<div class="c-avatar">${av}</div><div class="c-meta"><div class="c-name">${esc(label)}</div><div class="c-prev">${esc(sub)}</div></div>${badge}`;
      li.onclick = () => { openRoom(r.id); };
      list.appendChild(li);
    });
  }

  function renderHeader() {
    const r = state.rooms[state.active]; if (!r) return;
    let emoji = "💬", title = r.name, sub = "";
    if (r.type === "dm") { const o = state.users[r.other]; emoji = o ? o.avatar : "👤"; title = r.other || "گفتگو"; sub = o && o.bio ? o.bio : "چت خصوصی"; }
    else if (r.type === "group") { emoji = "👥"; sub = toPersianNum(r.members.length) + " عضو"; }
    else { sub = toPersianNum(Object.keys(state.users).length) + " آنلاین"; }
    el.roomEmoji.textContent = emoji; el.roomTitle.textContent = title; el.roomSub.textContent = sub;
    el.addMember.classList.toggle("hidden", r.type !== "group" || r.owner !== state.me);
    el.leaveRoom.classList.toggle("hidden", r.type === "global");
  }

  function renderMessages() {
    el.messages.innerHTML = "";
    const r = state.rooms[state.active]; if (!r) return;
    r.messages.forEach((m) => m.deleted ? appendDeleted(m) : appendMessage(m, true));
    scrollDown(true);
  }

  function msgShell(m, mine) {
    const wrap = document.createElement("div");
    wrap.className = "msg " + (mine ? "me" : "other");
    wrap.dataset.id = m.id;
    const av = document.createElement("div");
    av.className = "msg-avatar"; av.style.background = (m.color || "#888") + "22"; av.textContent = m.avatar || initials(m.from);
    const col = document.createElement("div");
    const bubble = document.createElement("div"); bubble.className = "bubble";
    if (!mine) { const nm = document.createElement("div"); nm.className = "msg-name"; nm.style.color = m.color || "#fff"; nm.textContent = m.from; nm.onclick = () => openDM(m.from); bubble.appendChild(nm); }
    return { wrap, av, col, bubble };
  }

  function appendMessage(m, noScroll) {
    if (m.deleted) return appendDeleted(m);
    const mine = m.from === state.me;
    const { wrap, av, col, bubble } = msgShell(m, mine);
    const body = document.createElement("div"); body.className = "msg-text"; body.innerHTML = esc(m.text || "").replace(/\n/g, "<br>");
    bubble.appendChild(body);
    if (m.media) bubble.appendChild(buildMedia(m.media));
    const tm = document.createElement("div"); tm.className = "msg-time"; tm.textContent = m.time || ""; if (m.edited) { const e = document.createElement("span"); e.className = "msg-edited"; e.textContent = " (ویرایش‌شده)"; tm.appendChild(e); }
    bubble.appendChild(tm);
    if (mine || (state.rooms[m.room] && state.rooms[m.room].owner === state.me)) addMsgActions(wrap, bubble, m);
    col.appendChild(bubble); wrap.appendChild(av); wrap.appendChild(col);
    el.messages.appendChild(wrap);
    if (!noScroll) scrollDown();
  }
  function appendDeleted(m) {
    const wrap = document.createElement("div"); wrap.className = "msg other"; wrap.dataset.id = m.id;
    const bubble = document.createElement("div"); bubble.className = "bubble"; bubble.style.background = "transparent"; bubble.style.border = "none";
    bubble.innerHTML = '<div class="deleted">پیام حذف شد</div>';
    wrap.appendChild(bubble); el.messages.appendChild(wrap);
  }

  function addMsgActions(wrap, bubble, m) {
    const act = document.createElement("div"); act.className = "msg-actions";
    const ed = document.createElement("button"); ed.textContent = "✎"; ed.title = "ویرایش"; ed.onclick = (e) => { e.stopPropagation(); startEdit(m, bubble); };
    const del = document.createElement("button"); del.textContent = "🗑"; del.title = "حذف"; del.onclick = (e) => { e.stopPropagation(); send({ type: "delete", id: m.id, room: m.room }); };
    act.appendChild(ed); act.appendChild(del); bubble.appendChild(act);
  }
  function startEdit(m, bubble) {
    const ta = document.createElement("textarea"); ta.className = "edit-box"; ta.value = m.text || "";
    const save = document.createElement("button"); save.className = "btn-ghost"; save.style.cssText = "margin-top:6px;font-size:12px;padding:6px 12px"; save.textContent = "ذخیره";
    const cancel = document.createElement("button"); cancel.className = "btn-ghost"; cancel.style.cssText = "margin-top:6px;font-size:12px;padding:6px 12px"; cancel.textContent = "انصراف";
    bubble.innerHTML = ""; bubble.appendChild(ta); const row = document.createElement("div"); row.style.display = "flex"; row.style.gap = "8px"; row.appendChild(save); row.appendChild(cancel); bubble.appendChild(row);
    ta.focus();
    const done = () => { const t = ta.value.trim(); if (t && t !== m.text) send({ type: "edit", id: m.id, room: m.room, text: t }); };
    save.onclick = done; cancel.onclick = () => renderMessages();
    ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); done(); renderMessages(); } if (e.key === "Escape") renderMessages(); };
  }

  function buildMedia(media) {
    const wrap = document.createElement("div");
    if (media.kind === "image") { const a = document.createElement("div"); a.className = "media"; const img = document.createElement("img"); img.src = media.url; img.loading = "lazy"; img.onclick = () => openLight(media, "image"); a.appendChild(img); wrap.appendChild(a); }
    else if (media.kind === "video") { const a = document.createElement("div"); a.className = "media"; const v = document.createElement("video"); v.src = media.url; v.controls = true; v.preload = "metadata"; v.onclick = (e) => { e.stopPropagation(); }; a.appendChild(v); wrap.appendChild(a); }
    else if (media.kind === "audio") { const a = document.createElement("div"); a.className = "media audio"; const au = document.createElement("audio"); au.src = media.url; au.controls = true; a.appendChild(au); wrap.appendChild(a); }
    else { const a = document.createElement("a"); a.className = "file-card"; a.href = media.url; a.target = "_blank"; a.download = media.name || "file"; a.innerHTML = `<div class="file-ic">📄</div><div class="file-meta"><div class="file-name">${esc(media.name || "فایل")}</div><div class="file-size">${fmtSize(media.size || 0)}</div></div>`; wrap.appendChild(a); }
    return wrap;
  }

  function addSystem(text) { const d = document.createElement("div"); d.className = "sys"; d.innerHTML = text; el.messages.appendChild(d); scrollDown(); }

  function renderTyping() {
    const s = state.typing[state.active]; if (!s || !s.size) { el.typing.classList.add("hidden"); return; }
    const names = [...s]; let label;
    if (names.length === 1) label = `${names[0]} در حال تایپ`;
    else if (names.length === 2) label = `${names[0]} و ${names[1]} در حال تایپ`;
    else label = toPersianNum(names.length) + " نفر در حال تایپ";
    el.typingText.textContent = label + "..."; el.typing.classList.remove("hidden");
  }

  /* ---------- actions ---------- */
  function enterApp() { el.login.classList.add("hidden"); el.app.classList.remove("hidden"); el.msgInput.focus(); }

  function openRoom(id) {
    state.active = id; const r = state.rooms[id]; if (r) r.unread = 0;
    if (state.typing[id]) state.typing[id].clear();
    el.app.classList.remove("show-sidebar");
    renderHeader(); renderMessages(); renderConversations(); el.msgInput.focus();
  }

  function openDM(name) {
    if (!name || name === state.me) return;
    state.pendingDM = name;
    send({ type: "dm-open", with: name });
    el.dmModal.classList.add("hidden");
  }

  function doJoin() {
    const n = el.nameInput.value.trim();
    if (!n) { el.nameInput.style.borderColor = "var(--bad)"; return; }
    state.me = n; requestNotify(); connect();
  }

  function sendMessage() {
    const text = el.msgInput.value.trim();
    if (!text || !state.active) return;
    send({ type: "message", room: state.active, text });
    el.msgInput.value = ""; stopTyping();
  }

  function uploadFiles(files) {
    const room = state.active; const text = el.msgInput.value.trim();
    [...files].forEach((file, i) => {
      const fd = new FormData(); fd.append("file", file);
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/upload");
      xhr.onload = () => {
        if (xhr.status === 200) {
          const res = JSON.parse(xhr.responseText);
          if (i === 0 && text) send({ type: "message", room, text });
          send({ type: "message", room, media: { kind: res.kind, url: res.url, name: res.name, size: res.size } });
        } else { toast("آپلود نشد: " + (JSON.parse(xhr.responseText).error || xhr.status)); }
        if (i === files.length - 1) { el.msgInput.value = ""; el.attachBtn.disabled = false; }
      };
      xhr.onerror = () => toast("خطا در آپلود");
      el.attachBtn.disabled = true;
      xhr.send(fd);
    });
  }

  function sendTyping() {
    if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
    if (!state.lastSentTyping) { state.lastSentTyping = true; send({ type: "typing", room: state.active, isTyping: true }); }
    clearTimeout(state.typingTimer); state.typingTimer = setTimeout(stopTyping, 1500);
  }
  function stopTyping() { clearTimeout(state.typingTimer); if (state.lastSentTyping) { state.lastSentTyping = false; if (state.active) send({ type: "typing", room: state.active, isTyping: false }); } }

  /* ---------- modals ---------- */
  function openProfile() {
    state.selAvatar = state.myAvatar; state.selColor = state.myColor;
    el.bioInput.value = state.myBio;
    el.avGrid.innerHTML = ""; AVATARS.forEach((a) => { const b = document.createElement("button"); b.textContent = a; if (a === state.selAvatar) b.classList.add("sel"); b.onclick = () => { state.selAvatar = a; [...el.avGrid.children].forEach((c) => c.classList.remove("sel")); b.classList.add("sel"); }; el.avGrid.appendChild(b); });
    el.colorGrid.innerHTML = ""; COLORS.forEach((c) => { const b = document.createElement("button"); b.style.background = c; if (c === state.selColor) b.classList.add("sel"); b.onclick = () => { state.selColor = c; [...el.colorGrid.children].forEach((x) => x.classList.remove("sel")); b.classList.add("sel"); }; el.colorGrid.appendChild(b); });
    el.profileModal.classList.remove("hidden");
  }
  function saveProfile() { send({ type: "profile-update", bio: el.bioInput.value, avatar: state.selAvatar, color: state.selColor }); el.profileModal.classList.add("hidden"); }

  function openDMModal() {
    el.dmList.innerHTML = "";
    Object.keys(state.online).filter((n) => n !== state.me).forEach((n) => {
      const u = state.online[n]; const li = document.createElement("li"); li.className = "pick-item";
      li.innerHTML = `<div class="u-avatar" style="background:${u.color}22">${u.avatar || initials(n)}</div><div class="pi-name">${esc(n)}</div>`;
      li.onclick = () => openDM(n);
      el.dmList.appendChild(li);
    });
    el.dmModal.classList.remove("hidden");
  }

  let groupSel = new Set();
  function buildGroupList(filterFn) {
    groupSel = new Set(); el.groupList.innerHTML = "";
    Object.keys(state.online).filter((n) => n !== state.me && filterFn(n)).forEach((n) => {
      const u = state.users[n]; const li = document.createElement("li"); li.className = "pick-item";
      li.innerHTML = `<div class="u-avatar" style="background:${u.color}22">${u.avatar || initials(n)}</div><div class="pi-name">${esc(n)}</div><div class="pi-check"></div>`;
      li.onclick = () => { if (groupSel.has(n)) { groupSel.delete(n); li.classList.remove("sel"); li.querySelector(".pi-check").textContent = ""; } else { groupSel.add(n); li.classList.add("sel"); li.querySelector(".pi-check").textContent = "✓"; } };
      el.groupList.appendChild(li);
    });
  }
  function openGroupModal() {
    state.groupMode = "create"; el.groupName.value = ""; el.groupName.placeholder = "نام گروه";
    el.groupModal.querySelector("h3").textContent = "گروه جدید";
    el.groupCreate.textContent = "ساختن گروه";
    buildGroupList(() => true);
    el.groupModal.classList.remove("hidden");
  }
  function openGroupAdd() {
    const r = state.rooms[state.active]; if (!r || r.owner !== state.me) return;
    state.groupMode = "add"; el.groupName.value = ""; el.groupName.placeholder = "افزودن عضو به «" + r.name + "»";
    el.groupModal.querySelector("h3").textContent = "افزودن عضو";
    el.groupCreate.textContent = "افزودن";
    buildGroupList((n) => !r.members.includes(n));
    el.groupModal.classList.remove("hidden");
  }
  function createGroup() {
    state.pendingGroup = true;
    send({ type: "group-create", name: el.groupName.value || "گروه", members: [...groupSel] });
    el.groupModal.classList.add("hidden");
  }

  function openLight(media, kind) {
    el.lbContent.innerHTML = "";
    if (kind === "image") { const i = document.createElement("img"); i.src = media.url; el.lbContent.appendChild(i); }
    else if (kind === "video") { const v = document.createElement("video"); v.src = media.url; v.controls = true; v.autoplay = true; el.lbContent.appendChild(v); }
    else { const a = document.createElement("a"); a.className = "file-card"; a.href = media.url; a.target = "_blank"; a.innerHTML = `<div class="file-ic">📄</div><div class="file-meta"><div class="file-name">${esc(media.name || "فایل")}</div></div>`; el.lbContent.appendChild(a); }
    el.lightbox.classList.remove("hidden");
  }

  /* ---------- events ---------- */
  el.joinBtn.onclick = doJoin;
  el.nameInput.onkeydown = (e) => { el.nameInput.style.borderColor = ""; if (e.key === "Enter") doJoin(); };
  el.sendBtn.onclick = sendMessage;
  el.msgInput.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); sendMessage(); } };
  el.msgInput.oninput = sendTyping;
  el.attachBtn.onclick = () => el.fileInput.click();
  el.fileInput.onchange = (e) => { if (e.target.files.length) uploadFiles(e.target.files); e.target.value = ""; };
  el.editProfile.onclick = openProfile;
  el.notifyBtn.onclick = () => {
    state.notifyMuted = !state.notifyMuted;
    el.notifyBtn.textContent = state.notifyMuted ? "🔕" : "🔔";
    if (!state.notifyMuted) requestNotify();
  };
  el.profileSave.onclick = saveProfile; el.profileCancel.onclick = () => el.profileModal.classList.add("hidden");
  el.addConv.onclick = openDMModal;
  el.dmCancel.onclick = () => el.dmModal.classList.add("hidden");
  // group launcher inside dm modal
  const dmFooter = document.createElement("div"); dmFooter.className = "modal-actions"; dmFooter.style.marginTop = "8px";
  const grpBtn = document.createElement("button"); grpBtn.className = "btn-ghost"; grpBtn.textContent = "➕ گروه جدید"; grpBtn.onclick = () => { el.dmModal.classList.add("hidden"); openGroupModal(); };
  dmFooter.appendChild(grpBtn); el.dmModal.querySelector(".modal-card").appendChild(dmFooter);
  el.groupCreate.onclick = () => {
    if (state.groupMode === "add") { groupSel.forEach((m) => send({ type: "group-add", room: state.active, member: m })); }
    else { createGroup(); }
    el.groupModal.classList.add("hidden");
  };
  el.groupCancel.onclick = () => el.groupModal.classList.add("hidden");
  el.addMember.onclick = () => openGroupAdd();
  el.leaveRoom.onclick = () => {
    const id = state.active;
    if (id && id !== "party") { send({ type: "group-leave", room: id }); state.active = "party"; openRoom("party"); }
  };
  el.openSide.onclick = () => el.app.classList.add("show-sidebar");
  el.closeSide.onclick = () => el.app.classList.remove("show-sidebar");
  el.lbClose.onclick = () => el.lightbox.classList.add("hidden");
  el.lightbox.onclick = (e) => { if (e.target === el.lightbox) el.lightbox.classList.add("hidden"); };

  function openGroupAdd() {
    const r = state.rooms[state.active]; if (!r || r.owner !== state.me) return;
    groupSel = new Set();
    el.groupList.innerHTML = "";
    Object.keys(state.users).filter((n) => n !== state.me && !r.members.includes(n)).forEach((n) => {
      const u = state.users[n]; const li = document.createElement("li"); li.className = "pick-item";
      li.innerHTML = `<div class="u-avatar" style="background:${u.color}22">${u.avatar || initials(n)}</div><div class="pi-name">${esc(n)}</div><div class="pi-check"></div>`;
      li.onclick = () => { if (groupSel.has(n)) { groupSel.delete(n); li.classList.remove("sel"); li.querySelector(".pi-check").textContent = ""; } else { groupSel.add(n); li.classList.add("sel"); li.querySelector(".pi-check").textContent = "✓"; } };
      el.groupList.appendChild(li);
    });
    el.groupName.value = ""; el.groupName.placeholder = "افزودن عضو به «" + r.name + "»";
    el.groupCreate.textContent = "افزودن";
    el.groupModal.classList.remove("hidden");
    el.groupCreate.onclick = () => { groupSel.forEach((m) => send({ type: "group-add", room: state.active, member: m })); el.groupModal.classList.add("hidden"); el.groupCreate.textContent = "ساختن گروه"; el.groupCreate.onclick = createGroup; };
  }

  el.messages.onscroll = () => el.scrollBtn.classList.toggle("hidden", isNearBottom());
  el.scrollBtn.onclick = () => scrollDown(true);

  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { el.profileModal.classList.add("hidden"); el.dmModal.classList.add("hidden"); el.groupModal.classList.add("hidden"); el.lightbox.classList.add("hidden"); } });
})();
