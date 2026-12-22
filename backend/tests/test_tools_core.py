from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from src.tools.base import ToolContext
from src.tools.loader import load_all_tools
from src.tools.loop_guard import LoopGuard
from src.tools.permissions import (
    PermissionAction,
    combine_actions,
    evaluate_permission,
    extract_command_prefix,
)
from src.tools.sandbox import detect_sandbox_status
from src.tools.truncation import truncate_and_spill


@pytest.fixture(autouse=True)
def _isolate_appdata(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path / "appdata"))


def test_load_all_builtin_tools() -> None:
    registry = load_all_tools()
    all_names = {t.name for t in registry.list_all()}
    eager_names = {t.name for t in registry.list_for_session()}

    expected_eager = {
        "read",
        "glob",
        "grep",
        "edit",
        "write",
        "shell",
        "web_fetch",
        "ask_user",
        "tool_search",
    }
    expected_deferred = {
        "pdf_read",
        "excel_tool",
        "docx_tool",
        "image_tool",
        "email_tool",
        "clipboard",
        "open_path",
        "archive_tool",
        "todo_write",
    }
    assert expected_eager.issubset(eager_names)
    assert expected_deferred.isdisjoint(eager_names)
    assert expected_deferred.issubset(all_names)
    assert {"job_output", "job_list", "job_kill"}.isdisjoint(all_names)


def test_deferred_tool_search_and_mounting() -> None:
    registry = load_all_tools()
    search_tool = registry.get("tool_search")
    assert search_tool is not None

    res = asyncio.run(search_tool.run(query="excel image email"))
    assert res.ok is True
    activated = set(res.metadata.get("activated_tools") or [])
    assert {"excel_tool", "image_tool", "email_tool"}.issubset(activated)

    session_names = {t.name for t in registry.list_for_session(activated)}
    assert {"excel_tool", "image_tool", "email_tool"}.issubset(session_names)


def test_excel_image_archive_tools(tmp_path: Path) -> None:
    from PIL import Image

    registry = load_all_tools()
    ctx = ToolContext(conversation_id="c1", user_id="u1", role="admin", workspace_root=tmp_path)

    excel_tool = registry.get("excel_tool")
    image_tool = registry.get("image_tool")
    archive_tool = registry.get("archive_tool")
    assert excel_tool and image_tool and archive_tool

    async def _run() -> None:
        # Excel write + read
        r_w = await excel_tool.run(context=ctx, action="write", path="data.xlsx", rows=[["Name", "Score"], ["Alice", 95]])
        assert r_w.ok is True
        r_r = await excel_tool.run(context=ctx, action="read", path="data.xlsx")
        assert r_r.ok is True and "Alice" in r_r.output

        # Image info + resize
        img_path = tmp_path / "sample.png"
        Image.new("RGB", (100, 80), color=(255, 0, 0)).save(img_path)
        r_info = await image_tool.run(context=ctx, action="info", path="sample.png")
        assert r_info.ok is True and "100 x 80" in r_info.output
        r_res = await image_tool.run(context=ctx, action="resize", path="sample.png", output_path="small.png", width=50, height=40)
        assert r_res.ok is True and (tmp_path / "small.png").exists()

        # Archive pack + list
        r_pack = await archive_tool.run(context=ctx, action="pack", path="small.png", dest="out.zip")
        assert r_pack.ok is True
        r_list = await archive_tool.run(context=ctx, action="list", path="out.zip")
        assert r_list.ok is True and "small.png" in r_list.output

    asyncio.run(_run())


def test_permission_lattice_and_monotonic_guards(tmp_path: Path) -> None:
    assert combine_actions(PermissionAction.ALLOW, PermissionAction.ASK) == PermissionAction.ASK
    assert combine_actions(PermissionAction.ALLOW, PermissionAction.DENY, PermissionAction.ASK) == PermissionAction.DENY

    registry = load_all_tools()
    ctx = ToolContext(conversation_id="c1", user_id="u1", role="admin", workspace_root=tmp_path)

    # .git/hooks 写入必须被单调守卫硬拒绝，即使会话规则里强行放行
    write_tool = registry.get("write")
    assert write_tool is not None
    git_hook = tmp_path / ".git" / "hooks" / "pre-commit"
    dec = evaluate_permission(
        write_tool,
        {"path": str(git_hook), "content": "echo hacked"},
        ctx,
        session_allow_rules={("write", str(git_hook.parent.resolve()))},
    )
    assert dec.action == PermissionAction.DENY
    assert dec.is_monotonic_deny is True

    # web_fetch 访问本机回环地址必须被单调守卫硬拒绝
    web_tool = registry.get("web_fetch")
    assert web_tool is not None
    ssrf_dec = evaluate_permission(web_tool, {"url": "http://127.0.0.1:8000/health"}, ctx)
    assert ssrf_dec.action == PermissionAction.DENY
    assert ssrf_dec.is_monotonic_deny is True


def test_command_prefix_narrowing() -> None:
    assert extract_command_prefix("git status -s") == "git status"
    assert extract_command_prefix("npm test -- --watch") == "npm test"
    assert extract_command_prefix("pytest -q") == "pytest"
    # 不可静态分析的命令禁止保存“不再询问”
    assert extract_command_prefix("eval 'rm -rf /'") is None
    assert extract_command_prefix("git status && rm -rf /") is None
    assert extract_command_prefix("echo $(whoami)") is None


def test_truncation_and_spill() -> None:
    big_text = "\n".join(f"line-{i}" for i in range(2500))
    res = truncate_and_spill(big_text, tool_name="grep")
    assert res.truncated is True
    assert res.spill_path is not None
    assert Path(res.spill_path).exists()
    assert "line-0" in res.text
    assert "line-2499" in res.text
    Path(res.spill_path).unlink(missing_ok=True)


def test_loop_guard() -> None:
    guard = LoopGuard()
    for i in range(1, 9):
        res = guard.check("grep", {"pattern": "foo"})
        if i in (3, 5):
            assert res.blocked is False
            assert res.reminder is not None
        elif i == 8:
            assert res.blocked is True
        else:
            assert res.blocked is False

    # ask_user 重置计数
    reset_res = guard.check("ask_user", {"question": "next?"})
    assert reset_res.blocked is False
    after = guard.check("grep", {"pattern": "foo"})
    assert after.repeat_count == 1


def test_sandbox_honest_downgrade() -> None:
    status = detect_sandbox_status()
    assert status.mode == "approval-only"


def test_no_workspace_blocks_implicit_cwd(tmp_path: Path) -> None:
    registry = load_all_tools()
    ctx = ToolContext(conversation_id="c1", user_id="u1", role="admin", workspace_root=None)

    shell_tool = registry.get("shell")
    read_tool = registry.get("read")
    assert shell_tool and read_tool

    # 未绑定项目文件夹且未传绝对 cwd，直接 DENY
    dec_shell = evaluate_permission(shell_tool, {"command": "git status --short"}, ctx)
    assert dec_shell.action == PermissionAction.DENY

    # 未绑定项目文件夹且传相对路径，直接 DENY
    dec_rel = evaluate_permission(read_tool, {"path": "README.md"}, ctx)
    assert dec_rel.action == PermissionAction.DENY

    # 未绑定项目文件夹但传绝对路径，升级为 ASK 弹窗审批
    abs_file = tmp_path / "hello.txt"
    dec_abs = evaluate_permission(read_tool, {"path": str(abs_file)}, ctx)
    assert dec_abs.action == PermissionAction.ASK


def test_read_write_edit_tools(tmp_path: Path) -> None:
    registry = load_all_tools()
    ctx = ToolContext(conversation_id="c1", user_id="u1", role="admin", workspace_root=tmp_path)

    write_tool = registry.get("write")
    edit_tool = registry.get("edit")
    read_tool = registry.get("read")
    assert write_tool and edit_tool and read_tool

    async def _run() -> None:
        r1 = await write_tool.run(context=ctx, path="demo.txt", content="hello\nworld\n")
        assert r1.ok is True

        r2 = await edit_tool.run(context=ctx, path="demo.txt", old_string="world", new_string="agent")
        assert r2.ok is True

        r3 = await read_tool.run(context=ctx, path="demo.txt", offset=1, limit=10)
        assert r3.ok is True
        assert "agent" in r3.output

    asyncio.run(_run())
