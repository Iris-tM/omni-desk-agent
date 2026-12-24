from __future__ import annotations

from contextlib import asynccontextmanager
from collections.abc import AsyncIterator

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from src.api.routes_audio import router as audio_router
from src.api.routes_auth import router as auth_router
from src.api.routes_chat import router as chat_router
from src.api.routes_tools import router as tools_router
from src.apps.ai_gateway import close_http_client, gateway_router, init_http_client, openai_router
from src.apps.knowledge_base.router import router as kb_router
from src.apps.knowledge_base.storage import init_kb_db
from src.core.logger import setup_logging
from src.storage.database import init_db
from src.tools.loader import load_all_tools
from src.tools.truncation import cleanup_expired_tool_outputs

load_dotenv()
logger = setup_logging()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    logger.info("Desktop Agent backend starting up...")
    await init_db()
    await init_kb_db()
    await init_http_client()
    load_all_tools()
    cleanup_expired_tool_outputs()
    logger.info("Desktop Agent backend ready.")
    try:
        yield
    finally:
        logger.info("Desktop Agent backend shutting down...")
        await close_http_client()


app = FastAPI(
    title="Desktop Agent Backend",
    version="0.1.0",
    lifespan=lifespan,
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    logger.exception("Unhandled error on %s %s: %s", request.method, request.url.path, exc)
    return JSONResponse(status_code=500, content={"detail": f"Internal server error: {exc}"})

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


app.include_router(auth_router)
app.include_router(gateway_router)
app.include_router(kb_router)
app.include_router(chat_router)
app.include_router(tools_router)
app.include_router(openai_router)
app.include_router(audio_router)
