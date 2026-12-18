# 开发与编码规范 (Coding Rules)

本文件定义 AI 在编写或修改项目代码时必须遵循的工程规范。

## 1. 文档先行（强制）
- **先查文档再写代码**：在实现新功能、修改接口、调整数据表结构或改动架构前，必须先查阅 `docs/` 目录下的对应设计文档：
  - 架构与目录边界：[docs/architecture.md](../../docs/architecture.md)
  - 产品总纲与功能索引：[docs/prd.md](../../docs/prd.md)
  - 对应模块的细分 PRD（如 `docs/prd-ai-gateway.md`、`docs/prd-chat-ui.md` 等）
- **严格对齐设计**：代码中的表结构、接口路径、事件协议、权限逻辑与目录归属应与 `docs/` 中的设计保持一致，不得擅自偏离。
- **文档同步更新**：如果实现过程中确需调整原设计（如新增字段、修改接口或目录），必须在修改代码的同时同步更新 `docs/` 中对应的文档，并向用户说明变更点。
- **缺失设计时先确认**：若目标功能在 `docs/` 中尚无对应设计文档，应先向用户确认需求或补充文档，再开始编码。

## 2. 架构解耦约束
- 保持前后端分离（`frontend/` 与 `backend/` 仅通过约定接口通信）。
- 新增内置应用时，严格按同名目录分别放入 `frontend/src/renderer/apps/`、`backend/src/apps/`。

## 3. 编码与运行环境
- **统一字符编码**：所有源码、配置文件、文档及文件读写 I/O 均必须显式使用 `UTF-8` 编码（Python 中打开文件需显式指定 `encoding="utf-8"`）。
- **Python 运行环境**：后端开发、依赖安装与测试统一使用 Miniconda 环境 `desktop`（`conda activate desktop`），不得污染系统全局 Python 或 `base` 环境。
