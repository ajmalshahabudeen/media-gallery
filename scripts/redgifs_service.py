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
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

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
                suggestions = await api.fetch_tag_suggestions(q)
                return {
                    "suggestions": [
                        {
                            "name": s["text"] if isinstance(s, dict) else s.name,
                            "count": int((s.get("gifs") if isinstance(s, dict) else s.count) or 0),
                        }
                        for s in suggestions[:25]
                    ],
                    "items": [],
                }

            if search_mode == "creator":
                if not q:
                    return {"items": [], "page": 1, "pages": 1, "total": 0}
                try:
                    creator_res = await api.search_creator(
                        q,
                        page=safe_page,
                        count=safe_count,
                        order=order_enum,
                        type=MediaType.GIF,
                    )
                    return {
                        "items": [serialize_gif(g) for g in creator_res.gifs],
                        "page": creator_res.page,
                        "pages": creator_res.pages,
                        "total": creator_res.total,
                        "creator": {
                            "username": creator_res.creator.username,
                            "name": creator_res.creator.name,
                            "verified": creator_res.creator.verified,
                            "followers": creator_res.creator.followers,
                            "thumbnail": creator_res.creator.thumbnail,
                        },
                    }
                except RedGifsError:
                    return {"items": [], "page": safe_page, "pages": 0, "total": 0}

            if search_mode == "niche":
                if not q:
                    niches_res = await api.search_niches("a", order=NicheOrder.SUBSCRIBERS, count=20, page=1)
                    raw_niches = niches_res["niches"] if isinstance(niches_res, dict) else niches_res.niches
                    return {
                        "niches": [
                            {
                                "id": n["id"] if isinstance(n, dict) else n.id,
                                "name": n["name"] if isinstance(n, dict) else n.name,
                                "gifs": int((n.get("gifs") if isinstance(n, dict) else n.gifs) or 0),
                                "subscribers": int((n.get("subscribers") if isinstance(n, dict) else n.subscribers) or 0),
                                "thumbnail": n.get("thumbnail") if isinstance(n, dict) else n.thumbnail,
                            }
                            for n in raw_niches
                        ],
                        "items": [],
                    }
                niche_res = await api.get_niche(
                    q, order=NicheGifOrder.TRENDING, count=safe_count, page=safe_page
                )
                return {
                    "items": [serialize_gif(g) for g in niche_res.gifs],
                    "page": niche_res.page,
                    "pages": niche_res.pages,
                    "total": niche_res.total,
                }

            # Default "gifs" tag / keyword search
            if not q:
                return await self.fetch_feed(
                    mode=order, page=safe_page, count=safe_count, user_token=user_token
                )

            try:
                res = await api.search(q, order=order_enum, count=safe_count, page=safe_page)
                return {
                    "items": [serialize_gif(g) for g in res.gifs],
                    "page": res.page,
                    "pages": res.pages,
                    "total": res.total,
                }
            except InvalidTag:
                raw = await api.http.request(
                    Route(
                        "GET",
                        "/v2/gifs/search?type=g&order={order}&count={count}&page={page}&search_text={q}",
                        order=order_enum.value,
                        count=safe_count,
                        page=safe_page,
                        q=q,
                    )
                )
                parsed = parse_search(q, raw, MediaType.GIF)
                return {
                    "items": [serialize_gif(g) for g in parsed.gifs],
                    "page": parsed.page,
                    "pages": parsed.pages,
                    "total": parsed.total,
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
