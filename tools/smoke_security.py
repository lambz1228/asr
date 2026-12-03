"""烟测：安全边界回归（越权上传 / 越权读音频 / 上传大小 / 领取角色）。

对应 2026-12-03 修复的 4 个安全硬伤，防止日后被改回去：

  1) 上传越权（IDOR）：原实现只验同意书，任意登录用户可把音频灌进别人的 task_id。
     现在必须 assignee == 当前用户，否则 403；已 approved 的任务重传 409。
  2) 音频越权：/files 原实现只验 token 有效性，知道 key 就能读任意音频。
     现在 raw/wav 仅本人或 admin/reviewer 可读，exports 等仅管理角色。
  3) 上传大小：原实现 await file.read() 全量入内存，无上限。
     现在超过 MAX_UPLOAD_MB 直接 413（本脚本设为 1MB 便于验证）。
  4) 领取角色：claim 原实现任意登录用户都能领。现在仅 collector 可领，admin 403。

使用独立临时 SQLite（_smoke_security.db），不污染开发库 asr.db。
运行：python tools/smoke_security.py
"""
import asyncio
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = os.path.join(os.path.dirname(HERE), "asr-server")
os.chdir(SERVER)
sys.path.insert(0, SERVER)
sys.stdout.reconfigure(encoding="utf-8")

os.environ["DATABASE_URL"] = "sqlite+aiosqlite:///./_smoke_security.db"
os.environ["LOCAL_STORAGE_PATH"] = "./_smoke_sec_data"
os.environ["ENV"] = "dev"
os.environ["DEV_MOCK_LOGIN"] = "true"
os.environ["SEED_DEMO"] = "false"
os.environ["FFMPEG_ENABLED"] = "false"
os.environ["MAX_UPLOAD_MB"] = "1"

DB_FILE = os.path.join(SERVER, "_smoke_security.db")
# WAL 模式下 SQLite 会额外生成 -wal / -shm 侧车文件，必须一并删除，
# 否则残留的 WAL 会把上一次的写入带回来。
for _suf in ("", "-wal", "-shm", "-journal"):
    _p = DB_FILE + _suf
    if os.path.exists(_p):
        os.remove(_p)

import httpx  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app import models  # noqa: E402
from app.db import SessionLocal, init_db  # noqa: E402
from app.jwt_utils import create_token  # noqa: E402
from main import app  # noqa: E402

PASS, FAIL = [], []


def check(name, cond, extra=""):
    (PASS if cond else FAIL).append(name)
    print(("  PASS " if cond else "  FAIL ") + name + ("  | " + extra if extra else ""))


async def main() -> int:
    await init_db()
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://t") as c:

        def H(t):
            return {"Authorization": "Bearer " + t}

        # 自建用户 + 自签 token（mock 登录固定映射 u_demo，造不出第二个采集员）
        async with SessionLocal() as db:
            db.add(models.User(user_id="u_sec_a", role="collector"))
            db.add(models.User(user_id="u_sec_b", role="collector"))
            db.add(models.User(user_id="u_sec_admin", role="admin"))
            await db.commit()

        a_t = create_token({"uid": "u_sec_a"})
        b_t = create_token({"uid": "u_sec_b"})
        ad_t = create_token({"uid": "u_sec_admin"})

        # A / B 都要先签语音同意书（否则上传会被 PIPL 门禁 409 拦在前面）
        for t in (a_t, b_t):
            await c.post("/api/auth/consent", json={"type": "voice_sensitive"}, headers=H(t))

        print("[准备] 管理员导入任务包，下发给采集员 A")
        imp = await c.post(
            "/api/admin/packages/import",
            json={
                "name": "安全烟测包",
                "assignees": ["u_sec_a"],
                "distribute": "all",
                "texts": [{"text": "安全文本一"}, {"text": "安全文本二"}],
            },
            headers=H(ad_t),
        )
        check("导入并下发给 A 成功", imp.json().get("code") == 0, str(imp.json())[:120])
        a_tasks = (await c.get("/api/tasks", headers=H(a_t))).json()["data"]["list"]
        check("A 名下 2 条任务", len(a_tasks) == 2, f"实际 {len(a_tasks)}")
        a_task = a_tasks[0]["id"]

        print("\n[1] 上传越权（IDOR）")
        r = await c.post(
            f"/api/tasks/{a_task}/upload",
            files={"file": ("t.aac", b"\x00\x01", "audio/aac")},
            data={"textId": "t", "uploadId": "sec_b_1"},
            headers=H(b_t),
        )
        check("B 上传 A 的任务 → 403", r.status_code == 403, str(r.status_code))

        r = await c.post(
            f"/api/tasks/{a_task}/upload",
            files={"file": ("t.aac", b"\x00\x01", "audio/aac")},
            data={"textId": "t", "uploadId": "sec_a_1"},
            headers=H(a_t),
        )
        check(
            "A 上传自己的任务 → 200",
            r.status_code == 200 and r.json().get("code") == 0,
            str(r.text)[:100],
        )

        print("\n[2] 音频越权读取")
        key = f"/files/raw/{a_task}/sec_a_1.aac"
        rb = await c.get(key, headers=H(b_t))
        check("B 读 A 的音频 → 403", rb.status_code == 403, str(rb.status_code))
        ra = await c.get(key, headers=H(a_t))
        check("A 读自己的音频 → 200", ra.status_code == 200, str(ra.status_code))
        rad = await c.get(key, headers=H(ad_t))
        check("admin 读任意音频 → 200", rad.status_code == 200, str(rad.status_code))
        rno = await c.get(key)
        check("无 token 读音频 → 401", rno.status_code == 401, str(rno.status_code))

        print("\n[3] 上传大小上限（MAX_UPLOAD_MB=1）")
        big = b"\x00" * (2 * 1024 * 1024)
        r = await c.post(
            f"/api/tasks/{a_task}/upload",
            files={"file": ("big.aac", big, "audio/aac")},
            data={"textId": "t", "uploadId": "sec_big"},
            headers=H(a_t),
        )
        check("2MB 上传 → 413", r.status_code == 413, str(r.status_code))

        print("\n[4] 已通过任务不可重传")
        async with SessionLocal() as db:
            asg = await db.scalar(
                select(models.TaskAssignment).where(
                    models.TaskAssignment.assignment_id == a_task
                )
            )
            asg.status = "approved"
            await db.commit()
        r = await c.post(
            f"/api/tasks/{a_task}/upload",
            files={"file": ("t.aac", b"\x00\x01", "audio/aac")},
            data={"textId": "t", "uploadId": "sec_a_2"},
            headers=H(a_t),
        )
        check("已通过任务重传 → 409", r.status_code == 409, str(r.status_code))

        print("\n[5] 领取角色边界")
        await c.post(
            "/api/admin/packages/import",
            json={"name": "安全公共池", "texts": [{"text": "公共池文本"}]},
            headers=H(ad_t),
        )
        pool = (await c.get("/api/tasks/pool", headers=H(a_t))).json()["data"]["list"]
        check("公共池有可领任务", len(pool) >= 1, f"池中 {len(pool)} 条")
        pid = pool[0]["id"]
        r = await c.post(f"/api/tasks/{pid}/claim", headers=H(ad_t))
        check("admin 领取任务 → 403", r.status_code == 403, str(r.status_code))
        r = await c.post(f"/api/tasks/{pid}/claim", headers=H(a_t))
        claimed = (r.json().get("data") or {}).get("claimed") is True
        check("采集员领取任务 → 成功", r.status_code == 200 and claimed, str(r.text)[:100])

    print(f"\n== 安全烟测结果：{len(PASS)} passed, {len(FAIL)} failed ==")
    if FAIL:
        print("失败项：" + "；".join(FAIL))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
