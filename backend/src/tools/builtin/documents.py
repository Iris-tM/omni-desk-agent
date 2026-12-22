from __future__ import annotations

import csv
from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult


def _resolve(raw: str, context: ToolContext | None) -> Path:
    p = Path(raw)
    if not p.is_absolute() and context and context.workspace_root:
        p = context.workspace_root / p
    return p.resolve()


class PdfReadTool(Tool):
    name = "pdf_read"
    description = "解析本地 PDF 文件：获取总页数与元信息，并按页码范围（start_page/end_page，1-indexed）提取文本。"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "PDF 文件路径"},
            "start_page": {"type": "integer", "description": "起始页码（1-indexed，默认 1）", "minimum": 1},
            "end_page": {"type": "integer", "description": "结束页码（含，默认 start_page + 9）", "minimum": 1},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.SAFE
    deferred = True
    tags = ("pdf", "document", "文档", "解析")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        raw_path = str(kwargs.get("path") or "").strip()
        if not raw_path:
            return ToolResult(False, error="缺少 path 参数")
        target = _resolve(raw_path, context)
        if not target.exists() or not target.is_file():
            return ToolResult(False, error=f"PDF 文件不存在：{target}")

        try:
            from pypdf import PdfReader

            reader = PdfReader(str(target))
            total = len(reader.pages)
            start = max(1, int(kwargs.get("start_page") or 1))
            end = min(total, int(kwargs.get("end_page") or (start + 9)))
            parts = [f"# {target.name} (共 {total} 页，当前提取第 {start}-{end} 页)"]
            for idx in range(start - 1, end):
                txt = (reader.pages[idx].extract_text() or "").strip()
                parts.append(f"\n--- Page {idx + 1} ---\n{txt or '[本页无文本层]'}")
            return ToolResult(True, "\n".join(parts))
        except Exception as exc:
            return ToolResult(False, error=f"解析 PDF 失败：{exc}")


class ExcelTool(Tool):
    name = "excel_tool"
    description = "读写 Excel (.xlsx) 或 CSV 表格：action='sheets' 列出工作表；action='read' 读取行列预览；action='write' 写入二维数组到新表或覆盖。"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["sheets", "read", "write"], "description": "操作类型，默认 read"},
            "path": {"type": "string", "description": ".xlsx 或 .csv 文件路径"},
            "sheet": {"type": "string", "description": "工作表名（默认第一个工作表）"},
            "max_rows": {"type": "integer", "description": "read 时最多返回行数（默认 50，最大 500）"},
            "rows": {
                "type": "array",
                "items": {"type": "array", "items": {}},
                "description": "write 时要写入的二维表格数据（每项为一行）",
            },
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.CONFIRM
    deferred = True
    tags = ("excel", "xlsx", "csv", "spreadsheet", "表格", "数据")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        action = str(kwargs.get("action") or "read").strip().lower()
        raw_path = str(kwargs.get("path") or "").strip()
        if not raw_path:
            return ToolResult(False, error="缺少 path 参数")
        target = _resolve(raw_path, context)
        is_csv = target.suffix.lower() == ".csv"

        try:
            if action == "write":
                rows = kwargs.get("rows")
                if not isinstance(rows, list):
                    return ToolResult(False, error="write 操作需要提供 rows 二维数组")
                target.parent.mkdir(parents=True, exist_ok=True)
                if is_csv:
                    with target.open("w", encoding="utf-8-sig", newline="") as fp:
                        writer = csv.writer(fp)
                        for r in rows:
                            writer.writerow(r if isinstance(r, list) else [r])
                else:
                    import openpyxl

                    wb = openpyxl.Workbook()
                    ws = wb.active
                    if kwargs.get("sheet"):
                        ws.title = str(kwargs["sheet"])
                    for r in rows:
                        ws.append(r if isinstance(r, list) else [r])
                    wb.save(str(target))
                return ToolResult(True, f"已写入表格 {target}（共 {len(rows)} 行）。")

            if not target.exists():
                return ToolResult(False, error=f"文件不存在：{target}")

            if is_csv:
                if action == "sheets":
                    return ToolResult(True, f"CSV 文件仅包含默认单表：{target.name}")
                max_rows = min(500, max(1, int(kwargs.get("max_rows") or 50)))
                lines: list[str] = []
                with target.open("r", encoding="utf-8-sig", errors="replace", newline="") as fp:
                    reader = csv.reader(fp)
                    for idx, row in enumerate(reader, start=1):
                        lines.append(f"{idx}: " + " | ".join(row))
                        if idx >= max_rows:
                            break
                return ToolResult(True, "\n".join(lines) if lines else "（空 CSV）")

            import openpyxl

            wb = openpyxl.load_workbook(str(target), read_only=True, data_only=True)
            try:
                if action == "sheets":
                    return ToolResult(True, "工作表列表：\n" + "\n".join(f"- {s}" for s in wb.sheetnames))
                sheet_name = str(kwargs.get("sheet") or wb.sheetnames[0])
                if sheet_name not in wb.sheetnames:
                    return ToolResult(False, error=f"工作表 `{sheet_name}` 不存在，可选：{wb.sheetnames}")
                ws = wb[sheet_name]
                max_rows = min(500, max(1, int(kwargs.get("max_rows") or 50)))
                lines = [f"# {target.name} :: {sheet_name}"]
                for idx, row in enumerate(ws.iter_rows(values_only=True), start=1):
                    vals = ["" if v is None else str(v) for v in row]
                    lines.append(f"{idx}: " + " | ".join(vals))
                    if idx >= max_rows:
                        break
                return ToolResult(True, "\n".join(lines))
            finally:
                wb.close()
        except Exception as exc:
            return ToolResult(False, error=f"处理表格失败：{exc}")


class DocxTool(Tool):
    name = "docx_tool"
    description = "读写 Word (.docx) 文档：action='read' 提取段落与表格文本；action='write' 将文本按段落生成新的 .docx 文档。"
    parameters = {
        "type": "object",
        "properties": {
            "action": {"type": "string", "enum": ["read", "write"], "description": "操作类型，默认 read"},
            "path": {"type": "string", "description": ".docx 文件路径"},
            "content": {"type": "string", "description": "action=write 时要写入的文本内容（按换行分段）"},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.CONFIRM
    deferred = True
    tags = ("word", "docx", "document", "文档")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        action = str(kwargs.get("action") or "read").strip().lower()
        raw_path = str(kwargs.get("path") or "").strip()
        if not raw_path:
            return ToolResult(False, error="缺少 path 参数")
        target = _resolve(raw_path, context)

        try:
            import docx

            if action == "write":
                content = str(kwargs.get("content") or "")
                target.parent.mkdir(parents=True, exist_ok=True)
                doc = docx.Document()
                for line in content.splitlines():
                    doc.add_paragraph(line)
                doc.save(str(target))
                return ToolResult(True, f"已生成 Word 文档：{target}")

            if not target.exists():
                return ToolResult(False, error=f"文件不存在：{target}")
            doc = docx.Document(str(target))
            parts = [p.text for p in doc.paragraphs if p.text.strip()]
            for t_idx, table in enumerate(doc.tables, start=1):
                parts.append(f"\n[Table {t_idx}]")
                for row in table.rows:
                    parts.append(" | ".join(c.text.strip() for c in row.cells))
            return ToolResult(True, "\n".join(parts) if parts else "（空文档）")
        except Exception as exc:
            return ToolResult(False, error=f"处理 Word 文档失败：{exc}")
