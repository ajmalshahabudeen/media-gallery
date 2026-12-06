#!/usr/bin/env python3
"""
RedGifs API & stream proxy microservice built strictly on scrazzz/redgifs.

Supports two execution modes:
1. Persistent local HTTP server (started by docker-entrypoint.sh on 127.0.0.1:38480)
   keeping an aiohttp session + cached /v2/auth/temporary token warm.
2. CLI single-shot mode (`--cli <action> --params '<json>'`) as a local dev fallback
   when the background service is not running.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

import aiohttp
from aiohttp import web

try:
    import redgifs
    from redgifs.aio import API as AsyncRedgifsAPI
    from redgifs.enums import MediaType, NicheGifOrder, NicheOrder, Order
    from redgifs.errors import HTTPException as RedgifsHTTPException
    from redgifs.errors import InvalidTag, RedGifsError
    from redgifs.http import Route
    from redgifs.parser import parse_search
except Exception as import_err:  # pragma: no cover - surfaced clearly at runtime
    redgifs = None
    AsyncRedgifsAPI = None
    Order = None
    MediaType = None
    NicheOrder = None
    NicheGifOrder = None
    RedgifsHTTPException = Exception
    InvalidTag = Exception
    RedGifsError = Exception
    Route = None
    parse_search = None
    _IMPORT_ERROR = str(import_err)
else:
    _IMPORT_ERROR = ""

TOKEN_TTL_SECONDS = 6 * 3600
DEFAULT_COUNT = 30
MAX_COUNT = 60


def is_allowed_redgifs_url(raw_url: str) -> bool:
    try:
        parsed = urlparse(raw_url)
        if parsed.scheme != "https":
            return False
        host = (parsed.hostname or "").lower()
        return host == "redgifs.com" or host.endswith(".redgifs.com")
    except Exception:
        return False


def serialize_gif(gif: Any) -> Dict[str, Any]:
    if isinstance(gif, dict):
        urls = gif.get("urls") or {}
        hd = urls.get("hd") or urls.get("sd")
        sd = urls.get("sd") or urls.get("hd")
        poster = urls.get("poster") or urls.get("thumbnail")
        thumbnail = urls.get("thumbnail") or urls.get("poster")
        vthumbnail = urls.get("vthumbnail")
        gif_id = str(gif.get("id") or "")
        web_url = urls.get("web_url") or f"https://redgifs.com/watch/{gif_id}"
        create_date = gif.get("createDate")
        created_iso = None
        if isinstance(create_date, (int, float)) and create_date > 0:
            created_iso = datetime.fromtimestamp(create_date, tz=timezone.utc).isoformat()
        elif isinstance(create_date, str):
            created_iso = create_date

        return {
            "id": gif_id,
            "username": str(gif.get("userName") or gif.get("username") or ""),
            "verified": bool(gif.get("verified", False)),
            "likes": int(gif.get("likes") or 0),
            "views": int(gif.get("views") or 0) if gif.get("views") is not None else 0,
            "duration": float(gif.get("duration") or 0),
            "hasAudio": bool(gif.get("hasAudio", False)),
            "width": int(gif.get("width") or 0),
            "height": int(gif.get("height") or 0),
            "tags": list(gif.get("tags") or []),
            "avgColor": gif.get("avgColor"),
            "createdAt": created_iso,
            "urls": {
                "hd": hd,
                "sd": sd,
                "poster": poster,
                "thumbnail": thumbnail,
                "vthumbnail": vthumbnail,
                "webUrl": web_url,
            },
        }

    urls = getattr(gif, "urls", None)
    hd = getattr(urls, "hd", None) if urls else None
    sd = getattr(urls, "sd", None) if urls else None
    poster = getattr(urls, "poster", None) if urls else None
    thumbnail = getattr(urls, "thumbnail", None) if urls else None
    vthumbnail = getattr(urls, "vthumbnail", None) if urls else None
    web_url = getattr(urls, "web_url", None) if urls else f"https://redgifs.com/watch/{gif.id}"

    created = getattr(gif, "create_date", None)
    created_iso = created.isoformat() if created else None

    return {
        "id": str(gif.id),
        "username": str(getattr(gif, "username", "") or ""),
        "verified": bool(getattr(gif, "verified", False)),
        "likes": int(getattr(gif, "likes", 0) or 0),
        "views": int(getattr(gif, "views", 0) or 0) if getattr(gif, "views", None) is not None else 0,
        "duration": float(getattr(gif, "duration", 0) or 0),
        "hasAudio": bool(getattr(gif, "has_audio", False)),
        "width": int(getattr(gif, "width", 0) or 0),
        "height": int(getattr(gif, "height", 0) or 0),
        "tags": list(getattr(gif, "tags", []) or []),
        "avgColor": getattr(gif, "avg_color", None),
        "createdAt": created_iso,
        "urls": {
            "hd": hd or sd,
            "sd": sd or hd,
            "poster": poster or thumbnail,
            "thumbnail": thumbnail or poster,
            "vthumbnail": vthumbnail,
            "webUrl": web_url,
        },
    }


def serialize_creator(user: Any) -> Dict[str, Any]:
    if isinstance(user, dict):
        username = str(user.get("username") or user.get("userName") or "")
        return {
            "username": username,
            "name": user.get("name") or username,
            "verified": bool(user.get("verified", False)),
            "followers": int(user.get("followers") or 0),
            "gifs": int(user.get("publishedGifs") or user.get("gifs") or 0),
            "thumbnail": user.get("profileImageUrl") or user.get("thumbnail") or user.get("poster"),
        }
    return {
        "username": str(getattr(user, "username", "") or ""),
        "name": getattr(user, "name", None) or getattr(user, "username", ""),
        "verified": bool(getattr(user, "verified", False)),
        "followers": int(getattr(user, "followers", 0) or 0),
        "gifs": int(getattr(user, "published_gifs", 0) or getattr(user, "gifs", 0) or 0),
        "thumbnail": getattr(user, "profile_image_url", None) or getattr(user, "thumbnail", None),
    }


def serialize_niche(niche: Any) -> Dict[str, Any]:
    if isinstance(niche, dict):
        return {
            "id": str(niche.get("id") or ""),
            "name": str(niche.get("name") or niche.get("id") or ""),
            "gifs": int(niche.get("gifs") or 0),
            "subscribers": int(niche.get("subscribers") or 0),
            "thumbnail": niche.get("thumbnail"),
        }
    return {
        "id": str(getattr(niche, "id", "") or ""),
        "name": str(getattr(niche, "name", "") or ""),
        "gifs": int(getattr(niche, "gifs", 0) or 0),
        "subscribers": int(getattr(niche, "subscribers", 0) or 0),
        "thumbnail": getattr(niche, "thumbnail", None),
    }


def filter_video_gif_dicts(raw_gifs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for raw_gif in raw_gifs:
        if not isinstance(raw_gif, dict):
            continue
        urls = raw_gif.get("urls") or {}
        if not (urls.get("hd") or urls.get("sd")):
            continue
        items.append(serialize_gif(raw_gif))
    return items


def resolve_order(order_str: Optional[str]) -> Any:
    mapping = {
        "trending": Order.TRENDING,
        "top": Order.TOP,
        "top7": Order.TOP7,
        "top28": Order.TOP28,
        "latest": Order.LATEST,
        "recent": Order.LATEST,
        "score": Order.SCORE,
        "best": Order.TRENDING,
    }
    return mapping.get((order_str or "trending").lower(), Order.TRENDING)


def resolve_creator_order(order_str: Optional[str]) -> str:
    # /v2/users/{username}/search returns 0 items for order=trending; use latest/top instead.
    norm = (order_str or "latest").lower()
    if norm in ("top", "top7", "top28", "best", "score"):
        return "top"
    return "latest"


def resolve_niche_gif_order(order_str: Optional[str]) -> str:
    # RedGifs /v2/niches/{id}/gifs rejects order=trending with 400 BadOrder; web frontend maps trending -> hot.
    norm = (order_str or "hot").lower()
    if norm in ("top", "top7", "top28"):
        return "top"
    if norm == "best":
        return "best"
    if norm in ("latest", "recent", "new"):
        return "latest"
    if norm == "oldest":
        return "oldest"
    return "hot"


class RedgifsServiceRuntime:
    def __init__(self) -> None:
        self._session: Optional[aiohttp.ClientSession] = None
        self._guest_token: Optional[str] = None
        self._guest_token_at: float = 0.0
        self._token_lock = asyncio.Lock()

    async def ensure_session(self) -> aiohttp.ClientSession:
        if self._session is None or self._session.closed:
            timeout = aiohttp.ClientTimeout(total=45, connect=10)
            self._session = aiohttp.ClientSession(timeout=timeout)
        return self._session

    async def close(self) -> None:
        if self._session and not self._session.closed:
            await self._session.close()

    async def get_guest_token(self, force_refresh: bool = False) -> str:
        async with self._token_lock:
            now = time.time()
            if (
                not force_refresh
                and self._guest_token
                and (now - self._guest_token_at) < TOKEN_TTL_SECONDS
            ):
                return self._guest_token

            # Note: Do NOT pass `session=` to AsyncRedgifsAPI — scrazzz/redgifs has
            # `if session is not None and session is not isinstance(...)` which raises RuntimeError.
            api = AsyncRedgifsAPI()
            try:
                await api.login()
                auth_header = api.http.headers.get("authorization", "")
                token = auth_header.replace("Bearer ", "").strip()
                if not token:
                    raise RuntimeError("RedGifs temporary token login returned empty token")
                self._guest_token = token
                self._guest_token_at = now
                return token
            finally:
                await api.close()

    async def build_api(
        self,
        user_token: Optional[str] = None,
        force_guest_refresh: bool = False,
        user_agent: Optional[str] = None,
    ) -> tuple[Any, str]:
        if AsyncRedgifsAPI is None:
            raise RuntimeError(f"redgifs Python package is not installed: {_IMPORT_ERROR}")

        api = AsyncRedgifsAPI()
        cleaned = (user_token or "").strip()
        if cleaned:
            if cleaned.lower().startswith("bearer "):
                cleaned = cleaned[7:].strip()
            api.http.headers["authorization"] = f"Bearer {cleaned}"
            if user_agent and user_agent.strip():
                api.http.headers["User-Agent"] = user_agent.strip()
            return api, "account"

        try:
            token = await self.get_guest_token(force_refresh=force_guest_refresh)
        except Exception:
            await api.close()
            raise
        api.http.headers["authorization"] = f"Bearer {token}"
        return api, "guest"

    async def run_with_auth(
        self,
        user_token: Optional[str],
        fn,
        user_agent: Optional[str] = None,
    ):
        api, auth_mode = await self.build_api(
            user_token=user_token,
            force_guest_refresh=False,
            user_agent=user_agent,
        )
        try:
            data = await fn(api)
            return data, auth_mode
        except RedgifsHTTPException as exc:
            status = getattr(getattr(exc, "response", None), "status", None)
            if status in (401, 403):
                # If a user WebView token expired or was rejected, fall back to scrazzz/redgifs login()
                fallback_mode = "guest_fallback" if auth_mode == "account" else "guest"
                api_fb, _ = await self.build_api(user_token=None, force_guest_refresh=True)
                try:
                    data = await fn(api_fb)
                    return data, fallback_mode
                finally:
                    await api_fb.close()
            raise
        finally:
            await api.close()

    async def fetch_feed(
        self,
        *,
        mode: str = "trending",
        page: int = 1,
        count: int = DEFAULT_COUNT,
        user_token: Optional[str] = None,
        user_agent: Optional[str] = None,
    ) -> Dict[str, Any]:
        safe_page = max(1, int(page))
        safe_count = min(MAX_COUNT, max(1, int(count)))
        normalized_mode = (mode or "trending").lower()

        async def _op(api: Any) -> Dict[str, Any]:
            if normalized_mode == "top7":
                res = await api.get_top_this_week(count=safe_count, page=safe_page, type=MediaType.GIF)
                return {
                    "items": [serialize_gif(g) for g in res.gifs],
                    "page": res.page,
                    "pages": res.pages,
                    "total": res.total,
                }

            order_val = {
                "top28": Order.TOP28.value,
                "top": Order.TOP.value,
                "latest": Order.LATEST.value,
            }.get(normalized_mode, Order.TRENDING.value)

            # RedGifs strips boosted/filtered slots out of small counts; request >= 20 so trending never returns 0 items
            upstream_count = max(safe_count, 20)
            raw = await api.http.request(
                Route(
                    "GET",
                    "/v2/gifs/search?type=g&order={order}&count={count}&page={page}",
                    order=order_val,
                    count=upstream_count,
                    page=safe_page,
                )
            )
            parsed = parse_search(normalized_mode, raw, MediaType.GIF)
            items = [serialize_gif(g) for g in parsed.gifs][:safe_count]
            if not items and normalized_mode == "trending" and safe_page == 1:
                top_res = await api.get_top_this_week(count=max(safe_count, 20), page=1, type=MediaType.GIF)
                items = [serialize_gif(g) for g in top_res.gifs][:safe_count]
                return {
                    "items": items,
                    "page": top_res.page,
                    "pages": top_res.pages,
                    "total": top_res.total,
                }
            return {
                "items": items,
                "page": parsed.page,
                "pages": parsed.pages,
                "total": parsed.total,
            }

        payload, auth_mode = await self.run_with_auth(user_token, _op, user_agent=user_agent)
        payload["authMode"] = auth_mode
        payload["mode"] = normalized_mode
        return payload

    async def search_content(
        self,
        *,
        query: str,
        mode: str = "gifs",
        order: str = "trending",
        page: int = 1,
        count: int = DEFAULT_COUNT,
        user_token: Optional[str] = None,
        user_agent: Optional[str] = None,
    ) -> Dict[str, Any]:
        q = (query or "").strip()
        safe_page = max(1, int(page))
        safe_count = min(MAX_COUNT, max(1, int(count)))
        search_mode = (mode or "gifs").lower()
        order_enum = resolve_order(order)

        async def _op(api: Any) -> Dict[str, Any]:
            if search_mode == "suggest":
                if not q:
                    all_tags = await api.get_tags()
                    sorted_tags = sorted(
                        all_tags,
                        key=lambda t: int(t.get("count", 0) or 0),
                        reverse=True,
                    )
                    return {
                        "suggestions": [
                            {"name": t.get("name", ""), "count": int(t.get("count", 0) or 0)}
                            for t in sorted_tags[:25]
                            if t.get("name")
                        ],
                        "items": [],
                    }
                raw_sug = await api.http.request(
                    Route("GET", "/v2/search/suggest?query={query}", query=q)
                )
                sug_list = raw_sug if isinstance(raw_sug, list) else []
                suggestions: List[Dict[str, Any]] = []
                for s in sug_list:
                    if not isinstance(s, dict):
                        continue
                    s_name = str(s.get("name") or s.get("text") or "").strip()
                    if not s_name:
                        continue
                    s_count = int(s.get("count") or s.get("gifs") or 0)
                    suggestions.append({"name": s_name, "count": s_count})
                return {
                    "suggestions": suggestions[:25],
                    "items": [],
                }

            if search_mode == "creators":
                clean_q = q.lstrip("@").strip()
                upstream_count = max(safe_count, 20)
                if not clean_q:
                    raw = await api.http.request(
                        Route(
                            "GET",
                            "/v2/creators/search?order=trending&page={page}&count={count}",
                            page=safe_page,
                            count=upstream_count,
                        )
                    )
                else:
                    raw = await api.http.request(
                        Route(
                            "GET",
                            "/v2/creators/search?order=best_match&page={page}&count={count}&query={query}",
                            page=safe_page,
                            count=upstream_count,
                            query=clean_q,
                        )
                    )
                creators = [
                    serialize_creator(u)
                    for u in (raw.get("items") or [])
                    if isinstance(u, dict) and (u.get("username") or u.get("userName"))
                ][:safe_count]
                return {
                    "creators": creators,
                    "items": [],
                    "page": int(raw.get("page") or safe_page),
                    "pages": int(raw.get("pages") or 1),
                    "total": int(raw.get("total") or len(creators)),
                }

            if search_mode == "creator":
                clean_q = q.lstrip("@").strip()
                if not clean_q:
                    return {"items": [], "page": 1, "pages": 1, "total": 0}

                creator_order = resolve_creator_order(order)
                upstream_count = max(safe_count, 20)

                async def _fetch_user_gifs(uname: str) -> Dict[str, Any]:
                    raw_user = await api.http.request(
                        Route(
                            "GET",
                            "/v2/users/{username}/search?page={page}&count={count}&order={order}&type=g",
                            username=uname,
                            page=safe_page,
                            count=upstream_count,
                            order=creator_order,
                        )
                    )
                    items = filter_video_gif_dicts(raw_user.get("gifs") or [])[:safe_count]
                    users = raw_user.get("users") or []
                    creator_info = serialize_creator(users[0]) if users else {"username": uname}
                    return {
                        "items": items,
                        "page": int(raw_user.get("page") or safe_page),
                        "pages": int(raw_user.get("pages") or 1),
                        "total": int(raw_user.get("total") or len(items)),
                        "creator": creator_info,
                    }

                try:
                    result = await _fetch_user_gifs(clean_q)
                    if result["items"]:
                        return result
                except (RedgifsHTTPException, RedGifsError):
                    result = {"items": [], "page": safe_page, "pages": 0, "total": 0}

                # Fallback: resolve partial or display name via /v2/creators/search
                try:
                    lookup = await api.http.request(
                        Route(
                            "GET",
                            "/v2/creators/search?order=best_match&page=1&count=5&query={query}",
                            query=clean_q,
                        )
                    )
                    candidates = lookup.get("items") or []
                    if candidates and isinstance(candidates[0], dict):
                        matched_username = str(
                            candidates[0].get("username") or candidates[0].get("userName") or ""
                        ).strip()
                        if matched_username and matched_username.lower() != clean_q.lower():
                            return await _fetch_user_gifs(matched_username)
                except (RedgifsHTTPException, RedGifsError):
                    pass
                return result

            if search_mode == "niches":
                upstream_count = max(safe_count, 20)
                if not q:
                    raw = await api.http.request(
                        Route(
                            "GET",
                            "/v2/niches/search?order=subscribers&page={page}&count={count}",
                            page=safe_page,
                            count=upstream_count,
                        )
                    )
                else:
                    raw = await api.http.request(
                        Route(
                            "GET",
                            "/v2/niches/search?order=best_match&page={page}&count={count}&query={query}",
                            page=safe_page,
                            count=upstream_count,
                            query=q,
                        )
                    )
                niches = [serialize_niche(n) for n in (raw.get("niches") or [])][:safe_count]
                return {
                    "niches": niches,
                    "items": [],
                    "page": int(raw.get("page") or safe_page),
                    "pages": int(raw.get("pages") or 1),
                    "total": int(raw.get("total") or len(niches)),
                }

            if search_mode == "niche":
                if not q:
                    raw = await api.http.request(
                        Route(
                            "GET",
                            "/v2/niches/search?order=subscribers&page=1&count=25",
                        )
                    )
                    return {
                        "niches": [serialize_niche(n) for n in (raw.get("niches") or [])][:25],
                        "items": [],
                    }

                niche_id = q
                niche_name = q
                # Resolve free-text search terms (spaces/etc.) to a real niche ID
                if " " in q or any(ch.isupper() for ch in q):
                    try:
                        matched = await api.http.request(
                            Route(
                                "GET",
                                "/v2/niches/search?order=best_match&page=1&count=1&query={query}",
                                query=q,
                            )
                        )
                        found_niches = matched.get("niches") or []
                        if found_niches and isinstance(found_niches[0], dict):
                            niche_id = str(found_niches[0].get("id") or niche_id)
                            niche_name = str(found_niches[0].get("name") or niche_name)
                    except (RedgifsHTTPException, RedGifsError):
                        pass

                niche_order = resolve_niche_gif_order(order)
                upstream_count = max(safe_count, 20)
                api.http.headers["X-Session-Id"] = str(uuid.uuid4())

                async def _fetch_niche_gifs(nid: str, ord_val: str) -> Dict[str, Any]:
                    raw_niche = await api.http.request(
                        Route(
                            "GET",
                            "/v2/niches/{niche_id}/gifs?order={order}&count={count}&page={page}",
                            niche_id=nid,
                            order=ord_val,
                            count=upstream_count,
                            page=safe_page,
                        )
                    )
                    items = filter_video_gif_dicts(raw_niche.get("gifs") or [])[:safe_count]
                    return {
                        "items": items,
                        "page": int(raw_niche.get("page") or safe_page),
                        "pages": int(raw_niche.get("pages") or 1),
                        "total": int(raw_niche.get("total") or len(items)),
                    }

                try:
                    return await _fetch_niche_gifs(niche_id, niche_order)
                except RedgifsHTTPException as exc:
                    status = getattr(getattr(exc, "response", None), "status", None)
                    if status == 400:
                        # Retry alternate orders or resolve slug if query wasn't an exact niche id
                        for alt_order in ("hot", "latest", "top"):
                            if alt_order == niche_order:
                                continue
                            try:
                                return await _fetch_niche_gifs(niche_id, alt_order)
                            except RedgifsHTTPException:
                                pass
                    if status in (400, 404):
                        try:
                            matched = await api.http.request(
                                Route(
                                    "GET",
                                    "/v2/niches/search?order=best_match&page=1&count=1&query={query}",
                                    query=q,
                                )
                            )
                            found_niches = matched.get("niches") or []
                            if found_niches and isinstance(found_niches[0], dict):
                                alt_id = str(found_niches[0].get("id") or "")
                                niche_name = str(found_niches[0].get("name") or niche_name)
                                if alt_id and alt_id != niche_id:
                                    return await _fetch_niche_gifs(alt_id, "hot")
                        except (RedgifsHTTPException, RedGifsError):
                            pass
                    if status == 429:
                        # Fallback when /v2/niches/*/gifs hits RedGifs per-endpoint rate limit
                        niche_tags: List[str] = []
                        try:
                            meta = await api.http.request(
                                Route("GET", "/v2/niches/{niche_id}", niche_id=niche_id)
                            )
                            meta_niche = meta.get("niche") if isinstance(meta, dict) else None
                            if isinstance(meta_niche, dict):
                                niche_name = str(meta_niche.get("name") or niche_name)
                        except (RedgifsHTTPException, RedGifsError):
                            pass
                        try:
                            prev = await api.http.request(
                                Route(
                                    "GET",
                                    "/v2/niches/search/previews?order=best_match&page=1&count=15&query={query}",
                                    query=niche_name,
                                )
                            )
                            preview_gifs: List[Dict[str, Any]] = []
                            for p_entry in prev.get("previews") or []:
                                if isinstance(p_entry, dict) and isinstance(p_entry.get("gif"), dict):
                                    preview_gifs.append(p_entry["gif"])
                                    if isinstance(p_entry.get("niche"), dict) and not niche_tags:
                                        niche_tags = list(p_entry["niche"].get("tags") or [])
                            fallback_query = (
                                niche_tags[0]
                                if niche_tags
                                else niche_name.replace("-", " ")
                            )
                            search_raw = await api.http.request(
                                Route(
                                    "GET",
                                    "/v2/gifs/search?type=g&order=trending&count={count}&page={page}&query={query}",
                                    count=upstream_count,
                                    page=safe_page,
                                    query=fallback_query,
                                )
                            )
                            combined = preview_gifs + list(search_raw.get("gifs") or [])
                            deduped: List[Dict[str, Any]] = []
                            seen_ids = set()
                            for g_item in filter_video_gif_dicts(combined):
                                if g_item["id"] not in seen_ids:
                                    seen_ids.add(g_item["id"])
                                    deduped.append(g_item)
                            if deduped:
                                return {
                                    "items": deduped[:safe_count],
                                    "page": safe_page,
                                    "pages": int(search_raw.get("pages") or 1),
                                    "total": int(search_raw.get("total") or len(deduped)),
                                }
                        except (RedgifsHTTPException, RedGifsError):
                            pass
                    raise

            # Default "gifs" tag / keyword search
            if not q:
                return await self.fetch_feed(
                    mode=order, page=safe_page, count=safe_count, user_token=user_token
                )

            upstream_count = max(safe_count, 20)
            raw = await api.http.request(
                Route(
                    "GET",
                    "/v2/gifs/search?type=g&order={order}&count={count}&page={page}&query={query}",
                    order=order_enum.value,
                    count=upstream_count,
                    page=safe_page,
                    query=q,
                )
            )
            items = filter_video_gif_dicts(raw.get("gifs") or [])[:safe_count]
            if not items and safe_page == 1:
                # Fallback to exact tag lookup if free-text query returned empty
                try:
                    res = await api.search(q, order=order_enum, count=upstream_count, page=safe_page)
                    items = [serialize_gif(g) for g in res.gifs][:safe_count]
                    return {
                        "items": items,
                        "page": res.page,
                        "pages": res.pages,
                        "total": res.total,
                    }
                except (InvalidTag, RedGifsError, RedgifsHTTPException):
                    pass
            return {
                "items": items,
                "page": int(raw.get("page") or safe_page),
                "pages": int(raw.get("pages") or 1),
                "total": int(raw.get("total") or len(items)),
            }

        payload, auth_mode = await self.run_with_auth(user_token, _op, user_agent=user_agent)
        payload["authMode"] = auth_mode
        return payload

    async def get_single_gif(
        self,
        gif_id: str,
        user_token: Optional[str] = None,
        user_agent: Optional[str] = None,
    ) -> Dict[str, Any]:
        async def _op(api: Any) -> Dict[str, Any]:
            gif = await api.get_gif(gif_id)
            return {"item": serialize_gif(gif)}

        payload, auth_mode = await self.run_with_auth(user_token, _op, user_agent=user_agent)
        payload["authMode"] = auth_mode
        return payload


runtime = RedgifsServiceRuntime()


async def handle_health(_request: web.Request) -> web.Response:
    return web.json_response({"ok": AsyncRedgifsAPI is not None, "error": _IMPORT_ERROR or None})


async def handle_feed(request: web.Request) -> web.Response:
    try:
        mode = request.query.get("mode", "trending")
        page = int(request.query.get("page", "1"))
        count = int(request.query.get("count", str(DEFAULT_COUNT)))
        user_token = request.headers.get("X-Redgifs-Token")
        user_agent = request.headers.get("X-Redgifs-User-Agent")
        data = await runtime.fetch_feed(
            mode=mode,
            page=page,
            count=count,
            user_token=user_token,
            user_agent=user_agent,
        )
        return web.json_response(data)
    except (RedgifsHTTPException, RedGifsError, Exception) as exc:
        return web.json_response({"error": str(exc)}, status=502)


async def handle_search(request: web.Request) -> web.Response:
    try:
        q = request.query.get("q", "")
        mode = request.query.get("mode", "gifs")
        order = request.query.get("order", "trending")
        page = int(request.query.get("page", "1"))
        count = int(request.query.get("count", str(DEFAULT_COUNT)))
        user_token = request.headers.get("X-Redgifs-Token")
        user_agent = request.headers.get("X-Redgifs-User-Agent")
        data = await runtime.search_content(
            query=q,
            mode=mode,
            order=order,
            page=page,
            count=count,
            user_token=user_token,
            user_agent=user_agent,
        )
        return web.json_response(data)
    except (RedgifsHTTPException, RedGifsError, Exception) as exc:
        return web.json_response({"error": str(exc)}, status=502)


async def handle_gif(request: web.Request) -> web.Response:
    gif_id = (request.query.get("id") or "").strip()
    if not gif_id:
        return web.json_response({"error": "Missing id"}, status=400)
    try:
        user_token = request.headers.get("X-Redgifs-Token")
        user_agent = request.headers.get("X-Redgifs-User-Agent")
        data = await runtime.get_single_gif(gif_id, user_token=user_token, user_agent=user_agent)
        return web.json_response(data)
    except (RedgifsHTTPException, RedGifsError, Exception) as exc:
        return web.json_response({"error": str(exc)}, status=502)


async def handle_stream(request: web.Request) -> web.StreamResponse:
    raw_url = (request.query.get("url") or "").strip()
    if not raw_url or not is_allowed_redgifs_url(raw_url):
        return web.json_response({"error": "Invalid RedGifs media URL"}, status=400)

    pkg_version = getattr(redgifs, "__version__", "2.4.0") if redgifs else "2.4.0"
    default_ua = f"redgifs (https://github.com/scrazzz/redgifs {pkg_version}) Python/{sys.version[:3]}"
    upstream_headers: Dict[str, str] = {
        "User-Agent": default_ua,
        "Referer": "https://www.redgifs.com/",
        "Origin": "https://www.redgifs.com",
    }
    range_header = request.headers.get("Range")
    if range_header:
        upstream_headers["Range"] = range_header

    session = await runtime.ensure_session()
    try:
        async with session.get(raw_url, headers=upstream_headers) as upstream:
            if upstream.status >= 400:
                return web.json_response(
                    {"error": f"Upstream media error ({upstream.status})"},
                    status=upstream.status,
                )

            resp_headers: Dict[str, str] = {
                "Cache-Control": "public, max-age=3600",
            }
            for hdr in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"):
                if hdr in upstream.headers:
                    resp_headers[hdr] = upstream.headers[hdr]
            if "Accept-Ranges" not in resp_headers:
                resp_headers["Accept-Ranges"] = "bytes"

            if request.method == "HEAD":
                return web.Response(status=upstream.status, headers=resp_headers)

            response = web.StreamResponse(status=upstream.status, headers=resp_headers)
            await response.prepare(request)
            async for chunk in upstream.content.iter_chunked(64 * 1024):
                await response.write(chunk)
            await response.write_eof()
            return response
    except (asyncio.CancelledError, ConnectionResetError):
        return web.Response(status=499)
    except Exception as exc:
        return web.json_response({"error": str(exc)}, status=502)


async def on_cleanup(_app: web.Application) -> None:
    await runtime.close()


def create_app() -> web.Application:
    app = web.Application()
    app.router.add_get("/health", handle_health)
    app.router.add_get("/feed", handle_feed)
    app.router.add_get("/search", handle_search)
    app.router.add_get("/gif", handle_gif)
    app.router.add_route("GET", "/stream", handle_stream)
    app.router.add_route("HEAD", "/stream", handle_stream)
    app.on_cleanup.append(on_cleanup)
    return app


async def run_cli(action: str, params: Dict[str, Any]) -> Dict[str, Any]:
    try:
        user_token = params.get("userToken")
        user_agent = params.get("userAgent")
        if action == "feed":
            return await runtime.fetch_feed(
                mode=str(params.get("mode", "trending")),
                page=int(params.get("page", 1)),
                count=int(params.get("count", DEFAULT_COUNT)),
                user_token=user_token,
                user_agent=user_agent,
            )
        if action == "search":
            return await runtime.search_content(
                query=str(params.get("q", "")),
                mode=str(params.get("mode", "gifs")),
                order=str(params.get("order", "trending")),
                page=int(params.get("page", 1)),
                count=int(params.get("count", DEFAULT_COUNT)),
                user_token=user_token,
                user_agent=user_agent,
            )
        if action == "gif":
            return await runtime.get_single_gif(
                str(params.get("id", "")),
                user_token=user_token,
                user_agent=user_agent,
            )
        raise ValueError(f"Unknown action: {action}")
    finally:
        await runtime.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="scrazzz/redgifs service bridge")
    parser.add_argument("--host", default=os.environ.get("REDGIFS_SERVICE_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("REDGIFS_SERVICE_PORT", "38480")))
    parser.add_argument("--cli", choices=["feed", "search", "gif"], help="Run single-shot CLI call")
    parser.add_argument("--params", default="{}", help="JSON payload for --cli")
    args = parser.parse_args()

    if args.cli:
        try:
            payload = json.loads(args.params)
            result = asyncio.run(run_cli(args.cli, payload))
            sys.stdout.write(json.dumps(result))
        except Exception as exc:
            sys.stderr.write(json.dumps({"error": str(exc)}))
            sys.exit(1)
        return

    print(f"[redgifs_service] Starting scrazzz/redgifs HTTP service on {args.host}:{args.port}", flush=True)
    web.run_app(create_app(), host=args.host, port=args.port, print=None)


if __name__ == "__main__":
    main()
