#!/usr/bin/env python3
"""
夜光同行 Lighthouse — 雙人即時互動與本機展示伺服器
零外部相依套件（Python 3 標準函式庫 + 即時狀態同步 API）
"""

from __future__ import annotations

import argparse
import json
import math
import mimetypes
import re
import threading
import time
import uuid
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

BASE_DIR = Path(__file__).resolve().parent
PRIVACY_THRESHOLD = 2  # 區域內達 2 人以上才顯示互助提示（便於雙人實測同時保留單人隱私門檻）
NEARBY_TTL_SECONDS = 30 * 60
NEARBY_RADIUS_KM = 1.5
CLIENT_TIMEOUT_SECONDS = 15.0


def round_coarse_coord(val: float | None) -> float | None:
    """將經緯度模糊化至約 550 公尺網格（0.005 度），不保留精準定位。"""
    if val is None or val == "":
        return None
    return round(round(float(val) * 200.0) / 200.0, 3)


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def normalize_zone_tokens(text: str) -> set[str]:
    cleaned = text.strip().lower()
    for noise in ("捷運", "公車", "車站", "周邊", "附近", "出口", "驗票閘門", "旁", "區"):
        cleaned = cleaned.replace(noise, " ")
    parts = [p for p in re.split(r"[\s,，、/｜|]+", cleaned) if len(p) >= 2]
    tokens = set(parts)
    compact = re.sub(r"[\s,，、/｜|]+", "", cleaned)
    if len(compact) >= 2:
        for i in range(len(compact) - 1):
            tokens.add(compact[i : i + 2])
    return tokens


def zones_match(a: dict[str, Any], b: dict[str, Any]) -> bool:
    if (
        a.get("lat") is not None
        and a.get("lng") is not None
        and b.get("lat") is not None
        and b.get("lng") is not None
    ):
        if haversine_km(a["lat"], a["lng"], b["lat"], b["lng"]) <= NEARBY_RADIUS_KM:
            return True

    text_a = (a.get("zoneText") or "").strip()
    text_b = (b.get("zoneText") or "").strip()
    if text_a and text_b:
        if text_a.lower() in text_b.lower() or text_b.lower() in text_a.lower():
            return True
        if normalize_zone_tokens(text_a) & normalize_zone_tokens(text_b):
            return True
    return False


class LighthouseState:
    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.active_clients: dict[str, float] = {}  # clientId -> last_seen
        self.waiting_queue: list[dict[str, Any]] = []
        self.pairs: dict[str, dict[str, Any]] = {}
        self.client_pair: dict[str, str] = {}
        self.client_finished: dict[str, dict[str, Any]] = {}
        self.blessings: list[str] = [
            "我剛走完今天的夜路，也祝你一路順利。",
        ]
        self.nearby_watchers: dict[str, dict[str, Any]] = {}
        self.help_requests: list[dict[str, Any]] = []
        self.map_markers: list[dict[str, Any]] = [
            {
                "id": "m1",
                "title": "捷運 2 號出口北側轉角",
                "category": "issue",
                "statusLabel": "待改善 · 累計 6 筆回報",
                "period": "近 14 日夜間 22:00–00:30",
                "summary": "轉角第二盞路燈不亮且樹蔭遮蔽，夜間視線明顯偏暗，建議先走對側騎樓。",
                "x": 195,
                "y": 95,
            },
            {
                "id": "m2",
                "title": "公園南側連通騎樓",
                "category": "positive",
                "statusLabel": "正向經驗",
                "period": "近 30 日彙整",
                "summary": "這段騎樓照明連續且店面營業至深夜，曾有夜歸者記錄「店員曾協助聯絡站務人員」（與正式合作店家分開標示）。",
                "x": 410,
                "y": 120,
            },
            {
                "id": "m3",
                "title": "站前深夜便利商店（合作店家）",
                "category": "partner",
                "statusLabel": "正式承諾合作店家",
                "period": "24 小時夜間駐點",
                "summary": "已簽署夜間互助指引之合作店家，可協助暫留與代為聯絡站務或警政人員。",
                "x": 280,
                "y": 195,
            },
            {
                "id": "m4",
                "title": "和平巷口人行道端點",
                "category": "resolved",
                "statusLabel": "已轉介並完成改善",
                "period": "10 月轉介里辦／工務單位，11 月更新",
                "summary": "先前多名市民回報夜間施工照明不足，已由管理單位加裝警示燈與臨時照明。",
                "x": 455,
                "y": 235,
            },
        ]

    def _cleanup_expired_locked(self) -> None:
        now = time.time()
        expired_watchers = [
            cid
            for cid, w in self.nearby_watchers.items()
            if w.get("expiresAt", 0) <= now
        ]
        for cid in expired_watchers:
            del self.nearby_watchers[cid]

        stale_clients = [
            cid
            for cid, last_seen in self.active_clients.items()
            if now - last_seen > CLIENT_TIMEOUT_SECONDS
        ]
        for cid in stale_clients:
            del self.active_clients[cid]
            self.waiting_queue = [
                w for w in self.waiting_queue if w["clientId"] != cid
            ]

    def touch_client(self, client_id: str) -> None:
        if not client_id:
            return
        with self.lock:
            self.active_clients[client_id] = time.time()

    def disconnect_client(self, client_id: str) -> None:
        if not client_id:
            return
        with self.lock:
            self.active_clients.pop(client_id, None)
            self.waiting_queue = [
                w for w in self.waiting_queue if w["clientId"] != client_id
            ]

    def get_snapshot(self, client_id: str) -> dict[str, Any]:
        with self.lock:
            if client_id:
                self.active_clients[client_id] = time.time()
            self._cleanup_expired_locked()
            return self._build_client_snapshot_locked(client_id)

    def _build_client_snapshot_locked(self, client_id: str) -> dict[str, Any]:
        waiting_entry = next(
            (w for w in self.waiting_queue if w["clientId"] == client_id), None
        )
        pair_id = self.client_pair.get(client_id)

        if pair_id and pair_id in self.pairs:
            pair = self.pairs[pair_id]
            my_idx = 0 if pair["users"][0]["clientId"] == client_id else 1
            peer_idx = 1 - my_idx
            me = pair["users"][my_idx]
            peer = pair["users"][peer_idx]
            companion: dict[str, Any] = {
                "status": "paired",
                "pairStage": pair["stage"],
                "myRole": me["role"],
                "peerRole": peer["role"],
                "greeterIsMe": pair["greeterId"] == client_id,
                "greetingText": pair["greetingText"],
                "replyText": pair["replyText"],
            }
        elif waiting_entry:
            companion = {
                "status": "waiting",
                "myRole": waiting_entry["role"],
                "latestBlessing": self.blessings[-1] if self.blessings else None,
            }
        elif client_id in self.client_finished:
            companion = self.client_finished[client_id]
        else:
            companion = {
                "status": "idle",
                "latestBlessing": self.blessings[-1] if self.blessings else None,
            }

        my_watcher = self.nearby_watchers.get(client_id)
        nearby_count = 0
        if my_watcher:
            nearby_count = sum(
                1
                for w in self.nearby_watchers.values()
                if zones_match(my_watcher, w)
            )

        nearby = {
            "active": bool(my_watcher),
            "zoneText": my_watcher["zoneText"] if my_watcher else "",
            "hasGps": (my_watcher["lat"] is not None if my_watcher else False),
            "approxCoords": (
                f"{my_watcher['lat']}°N, {my_watcher['lng']}°E"
                if my_watcher and my_watcher["lat"] is not None
                else None
            ),
            "expiresAt": my_watcher["expiresAt"] if my_watcher else None,
            "zoneWatcherCount": nearby_count,
            "showZonePresence": nearby_count >= PRIVACY_THRESHOLD,
        }

        my_active_request = next(
            (
                r
                for r in reversed(self.help_requests)
                if r["requesterId"] == client_id and not r["resolved"]
            ),
            None,
        )

        incoming_requests = []
        if my_watcher:
            for r in self.help_requests:
                if r["resolved"] or r["requesterId"] == client_id:
                    continue
                if zones_match(my_watcher, r):
                    incoming_requests.append(
                        {
                            "id": r["id"],
                            "need": r["need"],
                            "landmark": r["landmark"],
                            "approxCoords": (
                                f"{r['lat']}°N, {r['lng']}°E"
                                if r["lat"] is not None
                                else None
                            ),
                            "stage": r["stage"],
                            "claimedByMe": r["helperId"] == client_id,
                            "claimedBySomeone": r["helperId"] is not None,
                            "createdAt": r["createdAt"],
                        }
                    )

        help_state = {
            "myRequest": (
                {
                    "id": my_active_request["id"],
                    "need": my_active_request["need"],
                    "landmark": my_active_request["landmark"],
                    "approxCoords": (
                        f"{my_active_request['lat']}°N, {my_active_request['lng']}°E"
                        if my_active_request["lat"] is not None
                        else None
                    ),
                    "stage": my_active_request["stage"],
                    "notifiedCount": my_active_request["notifiedCount"],
                    "createdAt": my_active_request["createdAt"],
                }
                if my_active_request
                else None
            ),
            "incomingRequests": incoming_requests,
        }

        return {
            "onlineCount": max(1, len(self.active_clients)),
            "waitingCount": len(self.waiting_queue),
            "activeWatchersTotal": len(self.nearby_watchers),
            "companion": companion,
            "nearby": nearby,
            "help": help_state,
            "mapMarkers": self.map_markers,
        }

    # --- Companion Actions ---
    def join_companion(self, client_id: str, role: str) -> dict[str, Any]:
        if role not in ("walker", "online"):
            role = "walker"
        with self.lock:
            self.touch_client(client_id)
            self.client_finished.pop(client_id, None)
            if role == "online":
                # 居家線上陪伴者不參與現場附近留意
                self.nearby_watchers.pop(client_id, None)

            if client_id in self.client_pair:
                return {"ok": True, "state": self.get_snapshot(client_id)}

            self.waiting_queue = [
                w for w in self.waiting_queue if w["clientId"] != client_id
            ]

            match_idx = None
            for idx, w in enumerate(self.waiting_queue):
                if w["clientId"] == client_id:
                    continue
                if role == "online" and w["role"] != "walker":
                    continue
                match_idx = idx
                break

            if match_idx is not None:
                partner = self.waiting_queue.pop(match_idx)
                pair_id = str(uuid.uuid4())
                self.pairs[pair_id] = {
                    "id": pair_id,
                    "users": [
                        {"clientId": partner["clientId"], "role": partner["role"]},
                        {"clientId": client_id, "role": role},
                    ],
                    "stage": "matched",
                    "greeterId": None,
                    "greetingText": "",
                    "replyText": "",
                }
                self.client_pair[partner["clientId"]] = pair_id
                self.client_pair[client_id] = pair_id
                self.client_finished.pop(partner["clientId"], None)
            else:
                self.waiting_queue.append(
                    {"clientId": client_id, "role": role, "joinedAt": time.time()}
                )
            return {"ok": True, "state": self.get_snapshot(client_id)}

    def cancel_waiting(self, client_id: str) -> dict[str, Any]:
        with self.lock:
            self.waiting_queue = [
                w for w in self.waiting_queue if w["clientId"] != client_id
            ]
            self.client_finished.pop(client_id, None)
            return {"ok": True, "state": self.get_snapshot(client_id)}

    def greet_peer(self, client_id: str) -> dict[str, Any]:
        with self.lock:
            pair_id = self.client_pair.get(client_id)
            pair = self.pairs.get(pair_id) if pair_id else None
            if not pair or pair["stage"] != "matched":
                return {
                    "ok": False,
                    "error": "尚未配對或已打過招呼",
                    "state": self.get_snapshot(client_id),
                }
            my_entry = next(u for u in pair["users"] if u["clientId"] == client_id)
            pair["stage"] = "greeted"
            pair["greeterId"] = client_id
            pair["greetingText"] = (
                "我在，陪你走一段" if my_entry["role"] == "online" else "我也在路上"
            )
            return {"ok": True, "state": self.get_snapshot(client_id)}

    def reply_peer(self, client_id: str) -> dict[str, Any]:
        with self.lock:
            pair_id = self.client_pair.get(client_id)
            pair = self.pairs.get(pair_id) if pair_id else None
            if not pair or pair["stage"] != "greeted" or pair["greeterId"] == client_id:
                return {
                    "ok": False,
                    "error": "目前沒有待回覆的問候",
                    "state": self.get_snapshot(client_id),
                }
            greeter_entry = next(
                u for u in pair["users"] if u["clientId"] == pair["greeterId"]
            )
            pair["stage"] = "active"
            pair["replyText"] = (
                "收到，謝謝你" if greeter_entry["role"] == "online" else "收到，陪你走一段"
            )
            return {"ok": True, "state": self.get_snapshot(client_id)}

    def arrive_or_leave(
        self,
        client_id: str,
        mode: str,
        farewell_note: str = "",
        public_blessing: str = "",
    ) -> dict[str, Any]:
        with self.lock:
            if public_blessing.strip():
                self.blessings.append(public_blessing.strip()[:80])

            pair_id = self.client_pair.pop(client_id, None)
            if not pair_id or pair_id not in self.pairs:
                self.client_finished.pop(client_id, None)
                return {"ok": True, "state": self.get_snapshot(client_id)}

            pair = self.pairs.pop(pair_id)
            me = next(u for u in pair["users"] if u["clientId"] == client_id)
            peer = next(u for u in pair["users"] if u["clientId"] != client_id)
            self.client_pair.pop(peer["clientId"], None)

            if mode == "arrive":
                note = farewell_note.strip() or "祝你剩下這段路順利"
                self.client_finished[client_id] = {
                    "status": "ended",
                    "reason": "self-arrived",
                    "message": "這次同行已結束。歡迎回家！",
                    "canLeaveBlessing": True,
                }
                self.client_finished[peer["clientId"]] = {
                    "status": "ended",
                    "reason": "peer-arrived",
                    "message": f"對方已抵達，留給你一句話：{note}",
                    "canLeaveBlessing": True,
                }
            else:
                self.client_finished[client_id] = {
                    "status": "idle",
                    "latestBlessing": self.blessings[-1] if self.blessings else None,
                }
                peer_msg = (
                    "線上陪伴者已先下線了，祝你接下來一路順利。"
                    if me["role"] == "online"
                    else "對方已結束這次同行。"
                )
                self.client_finished[peer["clientId"]] = {
                    "status": "ended",
                    "reason": "peer-left",
                    "message": peer_msg,
                    "canLeaveBlessing": False,
                }
            return {"ok": True, "state": self.get_snapshot(client_id)}

    def add_blessing(self, client_id: str, blessing: str) -> dict[str, Any]:
        text = blessing.strip()[:80]
        with self.lock:
            if text:
                self.blessings.append(text)
            return {"ok": True, "state": self.get_snapshot(client_id)}

    # --- Nearby Actions ---
    def _is_online_companion_locked(self, client_id: str) -> bool:
        if any(
            w["clientId"] == client_id and w["role"] == "online"
            for w in self.waiting_queue
        ):
            return True
        pair_id = self.client_pair.get(client_id)
        if pair_id and pair_id in self.pairs:
            me = next(
                (u for u in self.pairs[pair_id]["users"] if u["clientId"] == client_id),
                None,
            )
            if me and me["role"] == "online":
                return True
        return False

    def join_nearby(
        self, client_id: str, zone_text: str, lat: float | None, lng: float | None
    ) -> dict[str, Any]:
        c_lat = round_coarse_coord(lat)
        c_lng = round_coarse_coord(lng)
        clean_text = zone_text.strip()[:40]
        with self.lock:
            if self._is_online_companion_locked(client_id):
                return {
                    "ok": False,
                    "error": "你目前是居家「線上陪伴者」，為避免誤接現場請求，需結束線上陪伴後才能開啟現場留意。",
                    "state": self.get_snapshot(client_id),
                }
            if not clean_text and c_lat is None:
                return {
                    "ok": False,
                    "error": "請輸入大致地點或開啟定位",
                    "state": self.get_snapshot(client_id),
                }
            self.nearby_watchers[client_id] = {
                "clientId": client_id,
                "zoneText": clean_text or f"定位區域（{c_lat}°N, {c_lng}°E）",
                "lat": c_lat,
                "lng": c_lng,
                "expiresAt": time.time() + NEARBY_TTL_SECONDS,
            }
            return {"ok": True, "state": self.get_snapshot(client_id)}

    def leave_nearby(self, client_id: str) -> dict[str, Any]:
        with self.lock:
            self.nearby_watchers.pop(client_id, None)
            return {"ok": True, "state": self.get_snapshot(client_id)}

    def check_nearby_zone(
        self, zone_text: str, lat: float | None, lng: float | None
    ) -> dict[str, Any]:
        probe = {
            "zoneText": zone_text.strip()[:40],
            "lat": round_coarse_coord(lat),
            "lng": round_coarse_coord(lng),
        }
        with self.lock:
            self._cleanup_expired_locked()
            count = sum(
                1 for w in self.nearby_watchers.values() if zones_match(probe, w)
            )
        return {
            "ok": True,
            "count": count,
            "showZonePresence": count >= PRIVACY_THRESHOLD,
        }

    # --- Help Actions ---
    def create_help(
        self,
        client_id: str,
        need: str,
        landmark: str,
        lat: float | None,
        lng: float | None,
    ) -> dict[str, Any]:
        c_lat = round_coarse_coord(lat)
        c_lng = round_coarse_coord(lng)
        clean_landmark = landmark.strip()[:60]
        if not clean_landmark and c_lat is None:
            return {
                "ok": False,
                "error": "請輸入公共地標或開啟定位",
                "state": self.get_snapshot(client_id),
            }

        probe = {
            "zoneText": clean_landmark,
            "lat": c_lat,
            "lng": c_lng,
        }
        with self.lock:
            self._cleanup_expired_locked()
            for r in self.help_requests:
                if r["requesterId"] == client_id:
                    r["resolved"] = True

            matched_watchers = [
                w
                for cid, w in self.nearby_watchers.items()
                if cid != client_id and zones_match(probe, w)
            ]
            req = {
                "id": str(uuid.uuid4()),
                "requesterId": client_id,
                "need": need.strip()[:60] or "請幫我通知站務人員",
                "landmark": clean_landmark or f"定位周邊（{c_lat}°N, {c_lng}°E）",
                "zoneText": clean_landmark,
                "lat": c_lat,
                "lng": c_lng,
                "stage": 1 if matched_watchers else 0,
                "notifiedCount": len(matched_watchers),
                "helperId": None,
                "resolved": False,
                "createdAt": time.time(),
            }
            self.help_requests.append(req)
            return {
                "ok": True,
                "notifiedCount": len(matched_watchers),
                "state": self.get_snapshot(client_id),
            }

    def respond_help(
        self, client_id: str, request_id: str, action: str
    ) -> dict[str, Any]:
        with self.lock:
            req = next(
                (r for r in self.help_requests if r["id"] == request_id and not r["resolved"]),
                None,
            )
            if not req:
                return {
                    "ok": False,
                    "error": "找不到進行中的求助",
                    "state": self.get_snapshot(client_id),
                }
            if action == "resolve" and req["requesterId"] == client_id:
                req["resolved"] = True
            elif action == "willing" and req["requesterId"] != client_id:
                if req["helperId"] in (None, client_id):
                    req["helperId"] = client_id
                    req["stage"] = max(req["stage"], 2)
            elif action == "acted" and req["helperId"] == client_id:
                req["stage"] = 3
            else:
                return {
                    "ok": False,
                    "error": "無效的操作狀態",
                    "state": self.get_snapshot(client_id),
                }
            return {"ok": True, "state": self.get_snapshot(client_id)}

    # --- Map Actions ---
    def add_map_report(
        self, client_id: str, title: str, category: str, summary: str
    ) -> dict[str, Any]:
        coords = {
            "捷運 2 號出口北側轉角": (225, 112),
            "和平巷口圍籬施工段": (470, 170),
            "公園南側連通騎樓": (375, 145),
        }
        x, y = coords.get(title, (260, 140))
        is_positive = category == "positive"
        marker = {
            "id": f"m-{int(time.time() * 1000)}",
            "title": title[:40],
            "category": "positive" if is_positive else "issue",
            "statusLabel": "正向經驗（剛新增）" if is_positive else "待改善（剛新增）",
            "period": "剛剛回報 · 公開彙整示意",
            "summary": summary.strip()[:120]
            or (
                "市民留下正向經驗，協助標示夜間較友善的步行路段。"
                if is_positive
                else "市民抵達後回報路況，已納入街區觀察彙整。"
            ),
            "x": x,
            "y": y,
        }
        with self.lock:
            self.map_markers.append(marker)
            return {
                "ok": True,
                "marker": marker,
                "state": self.get_snapshot(client_id),
            }


STATE = LighthouseState()


class LighthouseHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, code: int, data: dict[str, Any]) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/state":
            qs = parse_qs(parsed.query)
            client_id = (qs.get("clientId") or [""])[0].strip()
            self._send_json(HTTPStatus.OK, STATE.get_snapshot(client_id))
            return

        rel_path = "index.html" if parsed.path == "/" else parsed.path.lstrip("/")
        target = (BASE_DIR / rel_path).resolve()
        if not str(target).startswith(str(BASE_DIR)) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        mime, _ = mimetypes.guess_type(str(target))
        content_type = mime or "application/octet-stream"
        if content_type.startswith("text/") or content_type == "application/javascript":
            content_type = f"{content_type}; charset=utf-8"

        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        try:
            body = self._read_json()
        except json.JSONDecodeError:
            self._send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "invalid json"})
            return

        client_id = str(body.get("clientId", "")).strip()

        if parsed.path == "/api/disconnect":
            STATE.disconnect_client(client_id)
            self._send_json(HTTPStatus.OK, {"ok": True})
            return

        routes = {
            "/api/companion/join": lambda: STATE.join_companion(
                client_id, str(body.get("role", "walker"))
            ),
            "/api/companion/cancel": lambda: STATE.cancel_waiting(client_id),
            "/api/companion/greet": lambda: STATE.greet_peer(client_id),
            "/api/companion/reply": lambda: STATE.reply_peer(client_id),
            "/api/companion/arrive": lambda: STATE.arrive_or_leave(
                client_id,
                "arrive",
                str(body.get("farewellNote", "")),
                str(body.get("publicBlessing", "")),
            ),
            "/api/companion/leave": lambda: STATE.arrive_or_leave(client_id, "leave"),
            "/api/companion/blessing": lambda: STATE.add_blessing(
                client_id, str(body.get("blessing", ""))
            ),
            "/api/nearby/join": lambda: STATE.join_nearby(
                client_id,
                str(body.get("zoneText", "")),
                body.get("lat"),
                body.get("lng"),
            ),
            "/api/nearby/leave": lambda: STATE.leave_nearby(client_id),
            "/api/nearby/check": lambda: STATE.check_nearby_zone(
                str(body.get("zoneText", "")),
                body.get("lat"),
                body.get("lng"),
            ),
            "/api/help/create": lambda: STATE.create_help(
                client_id,
                str(body.get("need", "")),
                str(body.get("landmark", "")),
                body.get("lat"),
                body.get("lng"),
            ),
            "/api/help/respond": lambda: STATE.respond_help(
                client_id,
                str(body.get("requestId", "")),
                str(body.get("action", "")),
            ),
            "/api/map/report": lambda: STATE.add_map_report(
                client_id,
                str(body.get("title", "")),
                str(body.get("category", "issue")),
                str(body.get("summary", "")),
            ),
        }

        handler = routes.get(parsed.path)
        if not handler:
            self._send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "not found"})
            return

        result = handler()
        self._send_json(HTTPStatus.OK, result)


def main() -> None:
    parser = argparse.ArgumentParser(description="Lighthouse 雙人即時互動伺服器")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), LighthouseHandler)
    print(f"Lighthouse server listening on http://{args.host}:{args.port}/", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
