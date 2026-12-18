from __future__ import annotations

import importlib
import importlib.util
import inspect
import logging
import os
import pkgutil
from pathlib import Path

from src.tools.base import Tool
from src.tools.registry import ToolRegistry, get_registry

logger = logging.getLogger("desktop_agent")


def get_user_data_dir() -> Path:
    if os.name == "nt":
        base = Path(os.getenv("APPDATA", Path.home() / "AppData" / "Roaming"))
    else:
        base = Path.home() / ".local" / "share"
    d = base / "DesktopAgent"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_user_tools_dir() -> Path:
    d = get_user_data_dir() / "tools"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _collect_tools(module: object, source: str) -> list[Tool]:
    found: list[Tool] = []
    for _, obj in inspect.getmembers(module, inspect.isclass):
        if issubclass(obj, Tool) and obj is not Tool and not inspect.isabstract(obj) and obj.name:
            inst = obj()
            inst.source = source
            found.append(inst)
    return found


def _load_builtin(registry: ToolRegistry) -> None:
    import src.tools.builtin as builtin_pkg

    for info in pkgutil.iter_modules(builtin_pkg.__path__):
        try:
            mod = importlib.import_module(f"src.tools.builtin.{info.name}")
            for tool in _collect_tools(mod, "builtin"):
                registry.register(tool)
        except Exception:
            logger.exception("Failed to load builtin tool module: %s", info.name)


def _load_local(registry: ToolRegistry) -> None:
    for path in sorted(get_user_tools_dir().glob("*.py")):
        if path.name.startswith("_"):
            continue
        try:
            spec = importlib.util.spec_from_file_location(f"user_tool_{path.stem}", path)
            if spec is None or spec.loader is None:
                continue
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            for tool in _collect_tools(mod, "local"):
                registry.register(tool)
        except Exception:
            logger.exception("Failed to load local tool file: %s", path)


def _load_mcp(registry: ToolRegistry) -> None:
    """预留：读取 %APPDATA%/DesktopAgent/mcp.json 并映射远端工具（后续迭代实现）。"""
    cfg = get_user_data_dir() / "mcp.json"
    if cfg.exists():
        logger.info("mcp.json detected at %s (MCP client not implemented yet)", cfg)


def load_all_tools() -> ToolRegistry:
    """加载顺序：内置 → 本地扩展 → MCP，同名后者覆盖前者。"""
    registry = get_registry()
    registry.clear()
    _load_builtin(registry)
    _load_local(registry)
    _load_mcp(registry)
    logger.info("Loaded %d tools", len(registry.list_all()))
    return registry
