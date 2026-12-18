from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

# 隔离测试数据库，不污染真实 AppData
tmp_dir = tempfile.mkdtemp(prefix="desktop_agent_test_")
os.environ["APP_DATA_DIR"] = tmp_dir

BACKEND_DIR = Path(__file__).resolve().parents[2] / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from fastapi.testclient import TestClient  # noqa: E402
from src.main import app  # noqa: E402


def main() -> None:
    with TestClient(app) as client:
        # 1. Health check
        r = client.get("/health")
        assert r.status_code == 200 and r.json()["status"] == "ok", r.text

        # 2. Default admin login
        r = client.post("/api/auth/login", json={"username": "admin", "password": "admin123"})
        assert r.status_code == 200, r.text
        admin_token = r.json()["access_token"]
        admin_headers = {"Authorization": f"Bearer {admin_token}"}

        # 3. Admin creates a standard user (only llm)
        r = client.post(
            "/api/gateway/users",
            headers=admin_headers,
            json={
                "username": "alice",
                "password": "password123",
                "role": "standard",
                "allowed_capabilities": ["llm"],
                "max_concurrency": 2,
                "is_vip": False,
            },
        )
        assert r.status_code == 201, r.text

        # 4. Admin creates a Provider with 2 pooled keys + 1 llm model + 1 video model
        r = client.post(
            "/api/gateway/providers",
            headers=admin_headers,
            json={
                "name": "DeepSeek",
                "type": "openai_compatible",
                "base_url": "https://api.deepseek.com/v1",
                "api_key": "sk-test-key-11111111",
            },
        )
        assert r.status_code == 201, r.text
        pid = r.json()["id"]

        r = client.post(
            f"/api/gateway/providers/{pid}/keys",
            headers=admin_headers,
            json={"api_key": "sk-test-key-22222222", "weight": 2, "max_concurrency": 5},
        )
        assert r.status_code == 201, r.text

        r = client.post(
            "/api/gateway/models",
            headers=admin_headers,
            json={
                "provider_id": pid,
                "model_id": "deepseek-chat",
                "display_name": "DeepSeek Chat",
                "capability": "llm",
                "is_default": True,
            },
        )
        assert r.status_code == 201, r.text

        r = client.post(
            "/api/gateway/models",
            headers=admin_headers,
            json={
                "provider_id": pid,
                "model_id": "veo-video",
                "display_name": "Video Model",
                "capability": "video",
            },
        )
        assert r.status_code == 201, r.text

        # 5. Standard user login -> sees only llm model, cannot call video model (403)
        r = client.post("/api/auth/login", json={"username": "alice", "password": "password123"})
        assert r.status_code == 200, r.text
        alice_headers = {"Authorization": f"Bearer {r.json()['access_token']}"}

        r = client.get("/api/gateway/models", headers=alice_headers)
        assert r.status_code == 200, r.text
        models = r.json()
        assert len(models) == 1 and models[0]["model_id"] == "deepseek-chat", models

        # Create conversation & test 403 on video model
        r = client.post("/api/conversations", headers=alice_headers, json={"title": "测试会话"})
        assert r.status_code == 201, r.text
        conv_id = r.json()["id"]

        r = client.post(
            "/api/chat/stream",
            headers=alice_headers,
            json={"conversation_id": conv_id, "model_id": "veo-video", "message": "hi"},
        )
        assert r.status_code == 403, f"Expected 403, got {r.status_code}: {r.text}"

    print("ALL BACKEND SMOKE TESTS PASSED!")


if __name__ == "__main__":
    main()
