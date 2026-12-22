from __future__ import annotations

import asyncio
import email
import imaplib
import os
import smtplib
import subprocess
import zipfile
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult


def _resolve(raw: str, context: ToolContext | None) -> Path:
    p = Path(raw)
    if not p.is_absolute() and context and context.workspace_root:
        p = context.workspace_root / p
    return p.resolve()


class ImageTool(Tool):
    name = "image_tool"
    description = "本地图片处理：action='info' 查看尺寸与格式；action='resize' 缩放；action='crop' 裁剪；action='convert' 转换格式（PNG/JPG/WEBP）。"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["info", "resize", "crop", "convert"], "description": "操作类型，默认 info"},
            "path": {"type": "string", "description": "源图片路径"},
            "output_path": {"type": "string", "description": "输出图片路径（写操作必填）"},
            "width": {"type": "integer", "description": "resize 目标宽度"},
            "height": {"type": "integer", "description": "resize 目标高度"},
            "box": {
                "type": "array",
                "items": {"type": "integer"},
                "description": "crop 裁剪区域 [left, top, right, bottom]",
            },
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.CONFIRM
    deferred = True
    tags = ("image", "picture", "photo", "png", "jpg", "webp", "resize", "crop", "图片", "裁剪", "缩放")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        action = str(kwargs.get("action") or "info").strip().lower()
        raw_path = str(kwargs.get("path") or "").strip()
        if not raw_path:
            return ToolResult(False, error="缺少 path 参数")
        target = _resolve(raw_path, context)
        if not target.exists():
            return ToolResult(False, error=f"图片不存在：{target}")

        try:
            from PIL import Image

            with Image.open(target) as img:
                if action == "info":
                    return ToolResult(
                        True,
                        f"文件：{target.name}\n格式：{img.format}\n尺寸：{img.width} x {img.height}\n色彩模式：{img.mode}",
                    )
                out_raw = str(kwargs.get("output_path") or "").strip()
                if not out_raw:
                    return ToolResult(False, error="写操作必须提供 output_path 参数")
                out_path = _resolve(out_raw, context)
                out_path.parent.mkdir(parents=True, exist_ok=True)

                result_img = img
                if action == "resize":
                    w = int(kwargs.get("width") or img.width)
                    h = int(kwargs.get("height") or img.height)
                    result_img = img.resize((w, h))
                elif action == "crop":
                    box = kwargs.get("box")
                    if not isinstance(box, list) or len(box) != 4:
                        return ToolResult(False, error="crop 需要提供 [left, top, right, bottom]")
                    result_img = img.crop(tuple(int(v) for v in box))

                if out_path.suffix.lower() in (".jpg", ".jpeg") and result_img.mode in ("RGBA", "P"):
                    result_img = result_img.convert("RGB")
                result_img.save(out_path)
                return ToolResult(True, f"图片已保存至 {out_path}（{result_img.width}x{result_img.height}）。")
        except Exception as exc:
            return ToolResult(False, error=f"图片处理失败：{exc}")


class EmailTool(Tool):
    name = "email_tool"
    description = (
        "邮件收发工具（需在环境变量配置 SMTP_HOST/SMTP_USER/SMTP_PASS 或 IMAP_HOST/IMAP_USER/IMAP_PASS）："
        "action='send' 发送邮件；action='list' 读取最近收件箱邮件摘要。"
    )
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["send", "list"], "description": "操作类型：send 或 list"},
            "to": {"type": "string", "description": "action=send 时的收件人邮箱"},
            "subject": {"type": "string", "description": "action=send 时的邮件主题"},
            "body": {"type": "string", "description": "action=send 时的正文内容"},
            "limit": {"type": "integer", "description": "action=list 时最多返回封数（默认 10）"},
        },
        "required": ["action"],
    }
    risk_level = RiskLevel.DANGEROUS
    deferred = True
    tags = ("email", "mail", "smtp", "imap", "邮件", "发邮件", "收件箱")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        action = str(kwargs.get("action") or "").strip().lower()
        if action == "send":
            host = os.getenv("SMTP_HOST", "").strip()
            port = int(os.getenv("SMTP_PORT", "465"))
            user = os.getenv("SMTP_USER", "").strip()
            pwd = os.getenv("SMTP_PASS", "").strip()
            if not (host and user and pwd):
                return ToolResult(False, error="未配置 SMTP 环境变量（SMTP_HOST / SMTP_USER / SMTP_PASS），请在 .env 中配置后重试。")
            to_addr = str(kwargs.get("to") or "").strip()
            subject = str(kwargs.get("subject") or "").strip()
            body = str(kwargs.get("body") or "")
            if not to_addr:
                return ToolResult(False, error="缺少收件人 to 参数")

            def _send() -> None:
                msg = EmailMessage()
                msg["From"] = user
                msg["To"] = to_addr
                msg["Subject"] = subject
                msg.set_content(body)
                with smtplib.SMTP_SSL(host, port, timeout=15) as server:
                    server.login(user, pwd)
                    server.send_message(msg)

            try:
                await asyncio.to_thread(_send)
                return ToolResult(True, f"邮件已发送至 {to_addr}（主题：{subject}）。")
            except Exception as exc:
                return ToolResult(False, error=f"发送邮件失败：{exc}")

        if action == "list":
            host = os.getenv("IMAP_HOST", "").strip()
            user = os.getenv("IMAP_USER", os.getenv("SMTP_USER", "")).strip()
            pwd = os.getenv("IMAP_PASS", os.getenv("SMTP_PASS", "")).strip()
            if not (host and user and pwd):
                return ToolResult(False, error="未配置 IMAP 环境变量（IMAP_HOST / IMAP_USER / IMAP_PASS）。")
            limit = min(30, max(1, int(kwargs.get("limit") or 10)))

            def _fetch() -> list[str]:
                items: list[str] = []
                with imaplib.IMAP4_SSL(host) as mail:
                    mail.login(user, pwd)
                    mail.select("INBOX", readonly=True)
                    _, data = mail.search(None, "ALL")
                    ids = (data[0] or b"").split()[-limit:]
                    for msg_id in reversed(ids):
                        _, msg_data = mail.fetch(msg_id, "(RFC822.HEADER)")
                        raw_hdr = msg_data[0][1] if msg_data and isinstance(msg_data[0], tuple) else b""
                        parsed = email.message_from_bytes(raw_hdr)
                        items.append(f"- [{parsed.get('Date', '')}] {parsed.get('From', '')} | {parsed.get('Subject', '(无主题)')}")
                return items

            try:
                lines = await asyncio.to_thread(_fetch)
                return ToolResult(True, "\n".join(lines) if lines else "收件箱为空。")
            except Exception as exc:
                return ToolResult(False, error=f"读取收件箱失败：{exc}")

        return ToolResult(False, error="action 仅支持 send 或 list")


class ClipboardTool(Tool):
    name = "clipboard"
    description = "读取或写入系统剪贴板文本（action='read' 或 'write'）。"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["read", "write"], "description": "操作类型，默认 read"},
            "text": {"type": "string", "description": "action=write 时要写入剪贴板的文本"},
        },
    }
    risk_level = RiskLevel.CONFIRM
    deferred = True
    tags = ("clipboard", "copy", "paste", "剪贴板", "复制")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        action = str(kwargs.get("action") or "read").strip().lower()
        try:
            if action == "read":
                if os.name == "nt":
                    out = subprocess.check_output(
                        ["powershell.exe", "-NoProfile", "-Command", "Get-Clipboard"],
                        text=True,
                        timeout=5,
                    )
                else:
                    out = subprocess.check_output(["pbpaste"], text=True, timeout=5)
                return ToolResult(True, out or "（剪贴板为空）")
            if action == "write":
                text = str(kwargs.get("text") or "")
                if os.name == "nt":
                    subprocess.run(
                        ["powershell.exe", "-NoProfile", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd())"],
                        input=text,
                        text=True,
                        check=True,
                        timeout=5,
                    )
                else:
                    subprocess.run(["pbcopy"], input=text, text=True, check=True, timeout=5)
                return ToolResult(True, f"已写入系统剪贴板（{len(text)} 字符）。")
            return ToolResult(False, error="action 仅支持 read 或 write")
        except Exception as exc:
            return ToolResult(False, error=f"剪贴板操作失败：{exc}")


class OpenPathTool(Tool):
    name = "open_path"
    description = "使用操作系统默认程序打开本地文件、文件夹或公网 URL。"
    parameters = {
        "type": "object",
        "properties": {
            "target": {"type": "string", "description": "文件路径、文件夹路径或 http/https URL"},
        },
        "required": ["target"],
    }
    risk_level = RiskLevel.CONFIRM
    deferred = True
    tags = ("open", "launch", "explorer", "finder", "打开", "文件夹")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        raw = str(kwargs.get("target") or "").strip()
        if not raw:
            return ToolResult(False, error="缺少 target 参数")
        try:
            if raw.startswith(("http://", "https://")):
                target_str = raw
            else:
                p = _resolve(raw, context)
                if not p.exists():
                    return ToolResult(False, error=f"路径不存在：{p}")
                target_str = str(p)

            if os.name == "nt":
                os.startfile(target_str)  # type: ignore[attr-defined]
            elif os.uname().sysname == "Darwin":  # type: ignore[attr-defined]
                subprocess.Popen(["open", target_str])
            else:
                subprocess.Popen(["xdg-open", target_str])
            return ToolResult(True, f"已使用系统默认程序打开：{target_str}")
        except Exception as exc:
            return ToolResult(False, error=f"打开失败：{exc}")


class ArchiveTool(Tool):
    name = "archive_tool"
    description = "处理 .zip 压缩包：action='list' 查看包内目录；action='extract' 解压到指定目录；action='pack' 将文件/目录打包为 .zip。"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["list", "extract", "pack"], "description": "操作类型，默认 list"},
            "path": {"type": "string", "description": ".zip 文件路径（pack 时为源路径）"},
            "dest": {"type": "string", "description": "extract 时的目标目录，或 pack 时的输出 .zip 路径"},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.CONFIRM
    deferred = True
    tags = ("zip", "archive", "unzip", "compress", "压缩", "解压")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        action = str(kwargs.get("action") or "list").strip().lower()
        raw_path = str(kwargs.get("path") or "").strip()
        if not raw_path:
            return ToolResult(False, error="缺少 path 参数")
        src = _resolve(raw_path, context)

        try:
            if action == "list":
                if not src.exists():
                    return ToolResult(False, error=f"压缩包不存在：{src}")
                with zipfile.ZipFile(src, "r") as zf:
                    names = zf.namelist()[:200]
                return ToolResult(True, "\n".join(names) if names else "（空压缩包）")

            dest_raw = str(kwargs.get("dest") or "").strip()
            if not dest_raw:
                return ToolResult(False, error=f"{action} 操作需要提供 dest 参数")
            dest = _resolve(dest_raw, context)

            if action == "extract":
                if not src.exists():
                    return ToolResult(False, error=f"压缩包不存在：{src}")
                dest.mkdir(parents=True, exist_ok=True)
                with zipfile.ZipFile(src, "r") as zf:
                    # 防止 Zip Slip 路径穿越
                    for member in zf.namelist():
                        out_member = (dest / member).resolve()
                        out_member.relative_to(dest.resolve())
                    zf.extractall(dest)
                return ToolResult(True, f"已解压 {src.name} 至 {dest}")

            if action == "pack":
                if not src.exists():
                    return ToolResult(False, error=f"源路径不存在：{src}")
                dest.parent.mkdir(parents=True, exist_ok=True)
                with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as zf:
                    if src.is_file():
                        zf.write(src, arcname=src.name)
                    else:
                        for f in src.rglob("*"):
                            if f.is_file():
                                zf.write(f, arcname=f.relative_to(src).as_posix())
                return ToolResult(True, f"已打包至 {dest}")

            return ToolResult(False, error="action 仅支持 list / extract / pack")
        except Exception as exc:
            return ToolResult(False, error=f"压缩包操作失败：{exc}")
