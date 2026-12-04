import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy import select

from .. import models
from ..audio import process_upload
from ..config import settings
from ..deps import get_db, record_audit, require_voice_consent
from ..responses import ok
from ..storage import storage

router = APIRouter()


@router.post("/tasks/{task_id}/upload")
async def upload_audio(
    task_id: str,
    request: Request,
    file: UploadFile = File(...),
    text_id: str = Form("", alias="textId"),
    upload_id: str = Form("", alias="uploadId"),
    # 端侧标记：录音过程中被来电/切后台打断（方案 §3），进 quality_flags 供审核参考
    interrupted: str = Form("", alias="interrupted"),
    principal=Depends(require_voice_consent),
    db=Depends(get_db),
):
    # 0) 大小上限预检：先看 Content-Length，避免把超大文件读进内存
    limit = settings.max_upload_mb * 1024 * 1024
    cl = request.headers.get("content-length")
    if cl and cl.isdigit() and int(cl) > limit:
        raise HTTPException(
            status_code=413,
            detail=f"音频超过 {settings.max_upload_mb}MB 上限",
        )

    # 1) 归属校验（越权防护）：只能上传自己名下的任务。
    #    原实现只验同意书，任意登录用户都能把音频灌进别人的 task_id（IDOR）。
    asg = await db.scalar(
        select(models.TaskAssignment).where(
            models.TaskAssignment.assignment_id == task_id
        )
    )
    if not asg:
        raise HTTPException(status_code=404, detail="任务不存在")
    if asg.assignee != principal["uid"]:
        raise HTTPException(status_code=403, detail="无权上传该任务")
    if asg.status == "approved":
        raise HTTPException(status_code=409, detail="该任务已审核通过，不可重复上传")

    # 2) uploadId 防重：重复提交直接返回已上传，不重复落库
    if upload_id:
        existing = await db.scalar(
            select(models.Recording).where(models.Recording.upload_id == upload_id)
        )
        if existing:
            return ok(
                {
                    "status": "uploaded",
                    "audioId": existing.recording_id,
                    "transcode": existing.transcode_status,
                    "qualityFlags": existing.quality_flags,
                }
            )

    raw = await file.read()
    # 读后复核：Content-Length 可被伪造或缺失，实际字节数再卡一次
    if len(raw) > limit:
        raise HTTPException(
            status_code=413,
            detail=f"音频超过 {settings.max_upload_mb}MB 上限",
        )
    ext = (file.filename or "aac").rsplit(".", 1)[-1].lower()
    if ext not in ("aac", "mp3", "wav", "m4a"):
        ext = "aac"

    # 3) 保存原始音频（对象存储）
    raw_key = f"raw/{task_id}/{upload_id}.{ext}"
    await storage.save(raw_key, raw)

    # 4) FFmpeg 探测 + 转码 WAV（按原始采样率）+ 质量分析
    probe: dict = {}
    flags: list = []
    wav_key = None
    tstatus = "skipped"
    if settings.ffmpeg_enabled:
        proc = await process_upload(raw, ext)
        tstatus = proc["transcode_status"]
        probe = proc["probe"]
        # 注：proc["metrics"]（RMS/静音比/削波比）当前只用于派生 quality_flags，
        # 不单独入库。若后续要做音质报表，需给 Recording 加 JSON 字段再回填。
        flags = proc["quality_flags"]
        if proc["wav_bytes"]:
            wav_key = f"wav/{task_id}/{upload_id}.wav"
            await storage.save(wav_key, proc["wav_bytes"])

    # 5) 端侧中断标记并入质量标记（不阻断提交，由审核员判断）
    flags = list(flags)
    if str(interrupted).strip().lower() in ("1", "true", "yes"):
        flags.append("recording_interrupted")

    # 6) 录音版本：退回重录递增，历史版本全部保留（方案 §10.2）。
    #    asg 已在入口做过归属校验，必然存在。
    version = asg.version + 1

    # 7) 落库：录音版本 + 关联任务
    rec_id = "r_" + uuid.uuid4().hex[:10]
    rec = models.Recording(
        recording_id=rec_id,
        assignment_id=task_id,
        upload_id=upload_id,
        version=version,
        raw_key=raw_key,
        wav_key=wav_key,
        real_sample_rate=probe.get("sample_rate"),
        real_channels=probe.get("channels"),
        real_codec=probe.get("codec"),
        duration=probe.get("duration"),
        quality_flags=flags,
        transcode_status=tstatus,
        status="uploaded",
    )
    db.add(rec)

    # 8) 更新任务状态 / 版本
    asg.version = version
    asg.status = "uploaded"

    record_audit(
        db,
        principal["uid"],
        principal["role"],
        "upload",
        "recording",
        rec_id,
        {"quality_flags": flags, "probe": probe},
    )
    await db.commit()

    return ok(
        {
            "status": "uploaded",
            "audioId": rec_id,
            "transcode": tstatus,
            "qualityFlags": flags,
            "probe": probe,
        }
    )
