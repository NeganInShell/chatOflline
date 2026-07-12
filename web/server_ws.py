import asyncio
import json
import os
import random
import socket
import threading
import uuid
from datetime import datetime

from flask import Flask, request, jsonify, send_file, send_from_directory
from websockets.asyncio.server import serve, Response
from websockets.http import Headers

ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(ROOT, "static")
UPLOAD_DIR = os.path.join(ROOT, "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

HTTP_PORT = 8080
WS_PORT = 8765
MAX_UPLOAD = 60 * 1024 * 1024
HISTORY_CAP = 150

COLORS = [
    "#ff5e7e", "#ff9f43", "#feca57", "#1dd1a1", "#48dbfb",
    "#54a0ff", "#5f27cd", "#ff6b9d", "#00d2d3", "#c8d6e5",
    "#ee5253", "#10ac84", "#576574", "#f368e0", "#0abde3",
    "#ff793f", "#33d9b2", "#a29bfe", "#fd79a8", "#74b9ff",
    "#e17055", "#00cec9", "#6c5ce7", "#fab1a0", "#55efc4",
]

AVATARS = ["🦊", "🐱", "🐶", "🦁", "🐯", "🐼", "🐨", "🐸", "🐵", "🦄",
           "👽", "🤖", "💀", "🔥", "⚡", "🌟", "🍕", "🎧", "🚀", "👻"]

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".json": "application/json",
}

# ---------- runtime state ----------
sessions = {}      # ws -> {name, color, bio, avatar}
name_ws = {}       # name -> ws
rooms = {}         # room_id -> room dict

GLOBAL = "party"
rooms[GLOBAL] = {
    "id": GLOBAL, "type": "global", "name": "پارتی چت",
    "owner": None, "members": set(), "history": [],
}

# ---------- persistence (SQLite) ----------
import sqlite3
DB_PATH = os.path.join(ROOT, "chat.db")
_db_lock = threading.Lock()

def _db():
    con = sqlite3.connect(DB_PATH)
    con.execute("PRAGMA journal_mode=WAL")
    return con

def db_init():
    con = _db()
    con.executescript("""
    CREATE TABLE IF NOT EXISTS profiles(name TEXT PRIMARY KEY, avatar TEXT, color TEXT, bio TEXT);
    CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, type TEXT, name TEXT, owner TEXT, members TEXT);
    CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, room TEXT, "from" TEXT, color TEXT,
        avatar TEXT, bio TEXT, text TEXT, media TEXT, time TEXT, edited INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_msg_room ON messages(room);
    """)
    con.commit(); con.close()

def db_profile_get(name):
    con = _db(); r = con.execute("SELECT avatar,color,bio FROM profiles WHERE name=?", (name,)).fetchone(); con.close()
    return {"avatar": r[0], "color": r[1], "bio": r[2]} if r else None

def db_profile_save(name, avatar, color, bio):
    with _db_lock:
        con = _db()
        con.execute("INSERT INTO profiles(name,avatar,color,bio) VALUES(?,?,?,?) "
                    "ON CONFLICT(name) DO UPDATE SET avatar=excluded.avatar, color=excluded.color, bio=excluded.bio",
                    (name, avatar, color, bio))
        con.commit(); con.close()

def db_profiles_all():
    con = _db(); rows = con.execute("SELECT name,avatar,color,bio FROM profiles").fetchall(); con.close()
    return {r[0]: {"avatar": r[1], "color": r[2], "bio": r[3]} for r in rows}

def db_room_get(rid):
    con = _db(); r = con.execute("SELECT id,type,name,owner,members FROM rooms WHERE id=?", (rid,)).fetchone(); con.close()
    if not r: return None
    return {"id": r[0], "type": r[1], "name": r[2], "owner": r[3], "members": json.loads(r[4]) if r[4] else []}

def db_room_save(rid, rtype, rname, owner, members):
    with _db_lock:
        con = _db()
        con.execute("INSERT INTO rooms(id,type,name,owner,members) VALUES(?,?,?,?,?) "
                    "ON CONFLICT(id) DO UPDATE SET name=excluded.name, owner=excluded.owner, members=excluded.members",
                    (rid, rtype, rname, owner, json.dumps(list(members))))
        con.commit(); con.close()

def db_room_set_members(rid, members):
    with _db_lock:
        con = _db(); con.execute("UPDATE rooms SET members=? WHERE id=?", (json.dumps(list(members)), rid)); con.commit(); con.close()

def db_room_delete(rid):
    with _db_lock:
        con = _db(); con.execute("DELETE FROM rooms WHERE id=?", (rid,)); con.commit(); con.close()

def db_msg_add(m):
    with _db_lock:
        con = _db()
        con.execute("INSERT INTO messages(id,room,\"from\",color,avatar,bio,text,media,time,edited,deleted) "
                    "VALUES(?,?,?,?,?,?,?,?,?,0,0)",
                    (m["id"], m["room"], m["from"], m["color"], m["avatar"], m["bio"],
                     m["text"], json.dumps(m["media"]) if m.get("media") else None, m["time"]))
        con.commit(); con.close()

def db_msg_edit(rid, mid, text):
    with _db_lock:
        con = _db(); con.execute("UPDATE messages SET text=?,edited=1 WHERE id=? AND room=?", (text, mid, rid)); con.commit(); con.close()

def db_msg_delete(rid, mid):
    with _db_lock:
        con = _db(); con.execute("UPDATE messages SET deleted=1 WHERE id=? AND room=?", (mid, rid)); con.commit(); con.close()

def db_history(rid, limit=200):
    con = _db()
    rows = con.execute("SELECT id,room,\"from\",color,avatar,bio,text,media,time,edited,deleted FROM messages "
                       "WHERE room=? ORDER BY rowid DESC LIMIT ?", (rid, limit)).fetchall()
    con.close()
    out = []
    for r in reversed(rows):
        out.append({"id": r[0], "room": r[1], "from": r[2], "color": r[3], "avatar": r[4], "bio": r[5],
                    "text": r[6], "media": json.loads(r[7]) if r[7] else None, "time": r[8],
                    "edited": bool(r[9]), "deleted": bool(r[10])})
    return out

def load_rooms_from_db():
    con = _db(); rows = con.execute("SELECT id,type,name,owner,members FROM rooms").fetchall(); con.close()
    for r in rows:
        rid = r[0]
        rooms[rid] = {"id": rid, "type": r[1], "name": r[2], "owner": r[3],
                      "members": set(json.loads(r[4]) if r[4] else []), "history": db_history(rid)}
    rooms[GLOBAL]["history"] = db_history(GLOBAL)

db_init()


def uid():
    return uuid.uuid4().hex


def now():
    return datetime.now().strftime("%H:%M")


def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        s.close()


# ---------- helpers ----------
def online_users():
    return [
        {"name": v["name"], "color": v["color"], "bio": v.get("bio", ""),
         "avatar": v.get("avatar", "👤")}
        for v in sessions.values()
    ]


def user_rooms(name):
    result = [rooms[GLOBAL]]
    for r in rooms.values():
        if r["id"] != GLOBAL and name in r["members"]:
            result.append(r)
    return result


def room_summary(room, for_name):
    summ = {"id": room["id"], "type": room["type"], "name": room["name"],
            "owner": room.get("owner"), "members": list(room["members"])}
    if room["type"] == "dm":
        other = [m for m in room["members"] if m != for_name]
        summ["other"] = other[0] if other else None
        summ["name"] = summ["other"] or "گفتگو"
    return summ


def rooms_full(name):
    return [
        {**room_summary(r, name), "history": r["history"]}
        for r in user_rooms(name)
    ]


async def push_rooms_to(names):
    for n in names:
        ws = name_ws.get(n)
        if ws:
            await send_obj(ws, {"type": "rooms", "rooms": rooms_full(n)})


def room_targets(room):
    if room["type"] == "global":
        return list(name_ws.values())
    return [name_ws[n] for n in room["members"] if n in name_ws]


async def send_obj(ws, obj):
    try:
        await ws.send(json.dumps(obj, ensure_ascii=False))
    except Exception:
        pass


async def deliver(room, obj, exclude=None):
    data = json.dumps(obj, ensure_ascii=False)
    stale = []
    for ws in room_targets(room):
        if ws is exclude:
            continue
        try:
            await ws.send(data)
        except Exception:
            stale.append(ws)
    for ws in stale:
        name_ws.pop(ws, None)


async def broadcast_all(obj):
    data = json.dumps(obj, ensure_ascii=False)
    stale = []
    for ws in list(name_ws.values()):
        try:
            await ws.send(data)
        except Exception:
            stale.append(ws)
    for ws in stale:
        name_ws.pop(ws, None)


async def broadcast_others(exclude, obj):
    data = json.dumps(obj, ensure_ascii=False)
    stale = []
    for ws in list(name_ws.values()):
        if ws is exclude:
            continue
        try:
            await ws.send(data)
        except Exception:
            stale.append(ws)
    for ws in stale:
        name_ws.pop(ws, None)


def add_history(room, msg):
    room["history"].append(msg)
    if len(room["history"]) > HISTORY_CAP:
        room["history"] = room["history"][-HISTORY_CAP:]


def ensure_dm(a, b):
    rid = "dm:" + ":".join(sorted([a, b]))
    if rid not in rooms:
        rooms[rid] = {"id": rid, "type": "dm", "name": b,
                      "owner": None, "members": {a, b}, "history": []}
        db_room_save(rid, "dm", b, None, {a, b})
    return rooms[rid]


# ---------- websocket server ----------
async def process_request(connection, request):
    if (request.headers.get("upgrade") or "").lower() == "websocket":
        return None
    return Response(426, "Upgrade Required",
                    headers=Headers({"Content-Type": "text/plain"}),
                    body=b"WebSocket only")


async def handler(websocket):
    me = None
    try:
        raw = await websocket.recv()
        msg = json.loads(raw)
        if msg.get("type") != "join":
            await send_obj(websocket, {"type": "error", "text": "باید اول نام وارد کنی"})
            return

        name = (msg.get("name") or "").strip()[:24] or "مهمان"
        existing = set(name_ws.keys())
        base, i = name, 1
        while name in existing:
            name, i = f"{base} ({i})", i + 1

        color = msg.get("color") or random.choice(COLORS)
        if color not in COLORS:
            color = random.choice(COLORS)
        avatar = msg.get("avatar") or random.choice(AVATARS)
        bio = (msg.get("bio") or "").strip()[:120]

        prof = db_profile_get(name)
        if prof:
            avatar = prof["avatar"] or avatar
            color = prof["color"] or color
            bio = prof["bio"] or ""
        else:
            db_profile_save(name, avatar, color, bio)

        sessions[websocket] = {"name": name, "color": color,
                               "bio": bio, "avatar": avatar}
        name_ws[name] = websocket
        rooms[GLOBAL]["members"].add(name)
        me = name

        await send_obj(websocket, {
            "type": "welcome",
            "you": {"name": name, "color": color, "bio": bio, "avatar": avatar},
            "rooms": rooms_full(name),
            "users": online_users(),
            "profiles": db_profiles_all(),
        })
        await broadcast_others(websocket, {
            "type": "user_joined", "name": name,
            "text": f"{name} به پارتی پیوست 🎉",
            "users": online_users(),
        })
        await push_rooms_to(list(name_ws.keys()))

        async for raw in websocket:
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            await route(websocket, me, msg)

    except Exception:
        pass
    finally:
        if me:
            sessions.pop(websocket, None)
            name_ws.pop(me, None)
            rooms[GLOBAL]["members"].discard(me)
            for rid, r in list(rooms.items()):
                if rid != GLOBAL and me in r["members"]:
                    r["members"].discard(me)
                    if not r["members"]:
                        rooms.pop(rid, None)
                    else:
                        await deliver(r, {
                            "type": "system", "room": rid,
                            "text": f"{me} پارتی رو ترک کرد 👋",
                        })
            await broadcast_all({
                "type": "user_left", "name": me,
                "text": f"{me} پارتی رو ترک کرد 👋",
                "users": online_users(),
            })
            await push_rooms_to(list(name_ws.keys()))


async def route(ws, me, msg):
    t = msg.get("type")
    room_id = msg.get("room")
    room = rooms.get(room_id)

    if t == "message":
        if not room or me not in room["members"]:
            return
        text = (msg.get("text") or "").strip()
        media = msg.get("media")
        if not text and not media:
            return
        m = {
            "id": uid(), "room": room_id, "from": me,
            "color": sessions[ws]["color"], "avatar": sessions[ws]["avatar"],
            "bio": sessions[ws]["bio"], "text": text[:2000],
            "media": media, "time": now(), "edited": False,
        }
        add_history(room, m)
        db_msg_add(m)
        await deliver(room, {"type": "message", **m})

    elif t == "edit":
        if not room or me not in room["members"]:
            return
        mid = msg.get("id")
        text = (msg.get("text") or "").strip()
        for m in room["history"]:
            if m["id"] == mid and m["from"] == me:
                m["text"] = text[:2000]
                m["edited"] = True
                db_msg_edit(room_id, mid, m["text"])
                await deliver(room, {"type": "edited", "id": mid,
                                     "room": room_id, "text": m["text"],
                                     "edited": True, "time": now()})
                break

    elif t == "delete":
        if not room or me not in room["members"]:
            return
        mid = msg.get("id")
        for idx, m in enumerate(room["history"]):
            if m["id"] == mid:
                if m["from"] == me or room.get("owner") == me:
                    room["history"].pop(idx)
                    db_msg_delete(room_id, mid)
                    await deliver(room, {"type": "deleted", "id": mid, "room": room_id})
                break

    elif t == "typing":
        if not room or me not in room["members"]:
            return
        await deliver(room, {"type": "typing", "room": room_id,
                             "name": me, "isTyping": bool(msg.get("isTyping"))},
                      exclude=ws)

    elif t == "dm-open":
        other = (msg.get("with") or "").strip()
        if other and other != me and (other in name_ws or db_profile_get(other)):
            r = ensure_dm(me, other)
            await push_rooms_to([m for m in r["members"] if m in name_ws])

    elif t == "group-create":
        gname = (msg.get("name") or "گروه").strip()[:30]
        members = [m for m in (msg.get("members") or []) if m in name_ws and m != me]
        members = list(dict.fromkeys(members))[:50]
        rid = "grp:" + uid()[:8]
        rooms[rid] = {"id": rid, "type": "group", "name": gname,
                      "owner": me, "members": {me, *members}, "history": []}
        r = rooms[rid]
        db_room_save(rid, "group", gname, me, {me, *members})
        await deliver(r, {"type": "system", "room": rid,
                          "text": f"گروه «{gname}» ساخته شد 🎉"})
        await push_rooms_to(list(r["members"]))

    elif t == "group-add":
        if not room or room.get("owner") != me:
            return
        new = (msg.get("member") or "").strip()
        if new in name_ws and new not in room["members"]:
            room["members"].add(new)
            db_room_set_members(room_id, room["members"])
            await deliver(room, {"type": "system", "room": room_id,
                                 "text": f"{new} به گروه اضافه شد ➕"})
            await push_rooms_to(list(room["members"]))

    elif t == "group-leave":
        if not room or me not in room["members"]:
            return
        room["members"].discard(me)
        if not room["members"]:
            rooms.pop(room_id, None)
            db_room_delete(room_id)
        else:
            db_room_set_members(room_id, room["members"])
            await deliver(room, {"type": "system", "room": room_id,
                                 "text": f"{me} گروه رو ترک کرد 👋"})
            await push_rooms_to(list(room["members"]))

    elif t == "profile-update":
        s = sessions.get(ws)
        if not s:
            return
        if "bio" in msg:
            s["bio"] = (msg["bio"] or "").strip()[:120]
        if "avatar" in msg and msg["avatar"]:
            s["avatar"] = msg["avatar"][:8]
        if "color" in msg and msg["color"] in COLORS:
            s["color"] = msg["color"]
        await broadcast_all({"type": "profile", "name": me,
                             "bio": s["bio"], "avatar": s["avatar"], "color": s["color"]})


async def run_ws():
    async with serve(handler, "0.0.0.0", WS_PORT, process_request=process_request):
        await asyncio.get_running_loop().create_future()


# ---------- http server (flask) ----------
flask_app = Flask(__name__, static_folder=STATIC_DIR, static_url_path="/static")

ALLOWED_EXT = {
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp", ".ico",
    ".mp4", ".webm", ".ogg", ".mov", ".mkv", ".avi", ".mp3", ".wav", ".m4a",
    ".pdf", ".zip", ".txt", ".md", ".csv", ".doc", ".docx", ".xls", ".xlsx",
}


@flask_app.route("/")
def index():
    return send_file(os.path.join(STATIC_DIR, "index.html"))


@flask_app.route("/upload", methods=["POST"])
def upload():
    f = request.files.get("file")
    if not f or not f.filename:
        return jsonify(error="فایلی انتخاب نشده"), 400
    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in ALLOWED_EXT:
        return jsonify(error="فرمت فایل پشتیبانی نمی‌شه"), 415
    fname = uid() + ext
    path = os.path.join(UPLOAD_DIR, fname)
    try:
        f.save(path)
    except Exception:
        return jsonify(error="ذخیره نشد"), 500
    size = os.path.getsize(path)
    if size > MAX_UPLOAD:
        os.remove(path)
        return jsonify(error="فایل خیلی بزرگه (بیشتر از ۶۰ مگابایت)"), 413
    ct = f.content_type or "application/octet-stream"
    if ct.startswith("image/"):
        kind = "image"
    elif ct.startswith("video/"):
        kind = "video"
    elif ct.startswith("audio/"):
        kind = "audio"
    else:
        kind = "file"
    return jsonify(url="/uploads/" + fname, kind=kind,
                   name=f.filename, size=size)


@flask_app.route("/uploads/<name>")
def uploaded(name):
    path = os.path.join(UPLOAD_DIR, os.path.basename(name))
    if not os.path.isfile(path):
        return jsonify(error="not found"), 404
    return send_file(path)


def run_flask():
    flask_app.run(host="0.0.0.0", port=HTTP_PORT, threaded=True)


# ---------- main ----------
if __name__ == "__main__":
    ip = get_local_ip()
    load_rooms_from_db()
    threading.Thread(target=run_flask, daemon=True).start()
    print("\n⚡ BEACON CHAT — WEB ⚡", flush=True)
    print(f"  Web UI : http://{ip}:{HTTP_PORT}", flush=True)
    print(f"  Local  : http://127.0.0.1:{HTTP_PORT}", flush=True)
    print(f"  WS     : ws://{ip}:{WS_PORT}", flush=True)
    print("  Waiting for party guests...\n", flush=True)
    try:
        asyncio.run(run_ws())
    except KeyboardInterrupt:
        print("\nServer stopped.")
