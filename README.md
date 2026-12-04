# ASR 音频采集小程序 · 快速上手

> 一句话：**双击一个脚本起后端 → 用微信开发者工具导入一个小程序目录 → 就能走通「登录 → 签同意书 → 领文本 → 录音 → 上传 → 审核 → 导出」全流程。**

工程位置：`E:/asr/`

---

## 一、三步跑起来

### 第 1 步：启动后端（首次约 1–3 分钟装依赖，之后秒起）

- **Windows**：双击 `E:\asr\start-server.bat`
- **macOS / Linux / Git Bash**：在 `E:/asr` 下执行

  ```bash
  bash start-server.sh
  ```

看到这一行就成功了：

```
Uvicorn running on http://0.0.0.0:8000
```

自检（另开一个终端）：`curl http://127.0.0.1:8000/health` → 返回 `{"status":"ok"}`
> 用 `127.0.0.1` 而不是 `localhost`：本机 `localhost` 先解析到 `::1`，而后端只监听 IPv4，
> 每次请求会白等约 2 秒才回落到 IPv4（小程序端同理，见 `app.ts` 的 baseUrl 注释）。

> 脚本会自动完成：建 `.venv` → 装依赖 → 由 `.env.example` 生成 `.env` → 以 `--reload` 启动。
> 重复运行是安全的（已存在则跳过建环境和生成 `.env`）。

### 第 2 步：导入小程序

1. 打开**微信开发者工具**（稳定版）。
2. 点「导入项目」→ 目录选 `E:/asr/asr-miniprogram`。
3. AppID 选「**测试号**」或你自己的 AppID（`project.config.json` 里当前填的是 `wx09f45a5e5c193085`，按需替换；已关闭域名校验，模拟器可直接连本机后端）。
4. 点「编译」，模拟器出现登录页即成功。

### 第 3 步：走一遍完整演示

**通路 A · 普通用户（采集）**

| # | 操作 | 预期 |
|---|---|---|
| 1 | 点「微信登录（采集员）」 | 自动跳到《语音信息单独同意书》 |
| 2 | 勾选后点「同意并提交」 | 进入「首页」（我的进度 / 我的任务） |
| 3 | 点一条任务 → 录音 → 试听 → 提交 | 提示"上传成功"，并自动跳到下一条 |
| 3b | 底部切到「我的」 | 看到账号 / 角色 / 我的进度；可**切换身份**（仅开发版）或**退出登录** |

**通路 B · 管理员（导入任务 / 审核）**

| # | 操作 | 预期 |
|---|---|---|
| 4 | 返回登录页 → 点「管理员登录（演示）」 | **直接进入首页的管理视角**（管理员不采集，无需签语音同意书） |
| 5 | 首页 →「导入任务」→ 上传 Excel（`序号`/`汉语文本` 两列）或粘贴文本 → 勾选「下发给」采集员 → 导入 | 建成任务包，并按人下发为子任务 |
| 6 | 换采集员账号登录 → 首页「我的任务」 | **直接看到已下发的任务**，照文本录音（未指派的在「公共池」领取） |
| 7 | 首页 →「录音审核」→ 试听 → 通过/退回 | 列表状态更新为"已通过"/"已退回" |
| 8 | 审核台点「导出」 | 生成含音频 + `metadata.csv` + `manifest.json` 的 ZIP |

> 两个身份**共用同一套底部导航**（首页 / 学习资源 / 语言采集 / 我的），登录后角色只决定首页展示的内容，不再切换入口页。
> 第 4 步的"管理员登录"只在本机 dev 模式生效；生产走真实微信登录，角色由后端分配后按角色自动分流。

---

## 二、演示账号说明

| 账号 | 触发方式 | 角色 | 登录后落地页 |
|---|---|---|---|
| `u_demo` | 点「微信登录（采集员）」 | 采集员 collector | 同意书 → 首页（采集视角：我的任务 / 公共池） |
| `u_admin` | 点「管理员登录（演示）」 | 管理员 admin | 首页（管理视角：导入任务 / 录音审核 / 审计日志） |

生产环境：首位管理员由 `BOOTSTRAP_ADMIN_OPENIDS` 引导自动授予，之后用 `POST /api/admin/users/{id}/role` 调整。

开发时不用回登录页换号：底部「我的」→「切换身份」，可直接在采集员 / 管理员之间切换；「退出登录」也在同一页。

---

## 三、目录结构

```
E:/asr/
├── start-server.bat / start-server.sh   # 一键启动后端
├── README.md                            # 本文件
├── CODE_STYLE.md                        # 代码规范（前后端约定 + 机器判不了的条规）
├── pyproject.toml                       # 后端 ruff 配置（lint / import 排序 / 豁免）
├── .prettierrc.json / .prettierignore   # 前端格式化配置（wxml/wxss 不纳入）
├── .editorconfig                        # 编辑器缩进与编码
├── package.json                         # 仓库级 devDependencies（仅 prettier）+ npm scripts
├── 真机录音参数验证清单.md                 # 真机验证 SOP（第五节引用）
├── 任务导入格式说明.md                    # 管理员导入任务的格式与接口（第六节引用）
├── 数据集导出说明.md                      # 导出 ZIP 结构与 metadata 字段字典（第七节引用）
├── 任务导入模板.csv                       # CSV 导入模板
├── asr-miniprogram/                     # 微信小程序（原生 + TypeScript，含管理端分包）
│   ├── pages/{home,resources,record,profile}   # 统一 tabBar：首页 / 学习资源 / 语言采集 / 我的
│   ├── custom-tab-bar/                  # 自定义 tabBar（高亮块横滑 + 图标弹跳）
│   ├── images/tabbar/                   # tabBar 图标（tools/gen_tabbar_icons.py 生成）
│   └── subpackages/admin/               # 管理分包（导入 / 审核 / 审计）
├── asr-server/                          # FastAPI 后端（PostgreSQL / 对象存储 / FFmpeg）
└── tools/
    ├── lint_all.bat / lint_all.sh       # 一键门禁：ruff → prettier → 静态自检 → 单测
    ├── verify_recording.py              # 真机录音验证脚本
    ├── check_miniprogram.js             # 小程序静态自检（TS 语法 / JSON / 页面与图标齐备 / 跳转 / WXML class / WXSS 兼容性 / 缓存层接入）
    ├── test_cache.js                    # 缓存层单测（并发去重 / TTL 命中 / 过期回旧值 + 后台刷新 / 代际失效 / 切 tab 请求数对比）
    ├── gen_tabbar_icons.py              # 生成 tabBar 图标（Pillow）
    ├── gen_style_preview.py             # 用真实 WXSS（rpx→px、view→div）生成可截图的 HTML 预览
    ├── fix_wxss_adaptive.py             # 一次性：批量修掉 calc(%)+rpx / flex gap / padding 简写含 env()
    ├── prepare_avatars.py               # 头像去水印 + 裁切成 512×512
    ├── smoke_roles.py                   # 角色通路烟测（15 项）
    ├── smoke_import.py                  # Excel 导入与统一下发烟测（26 项，含 /tasks 新增字段）
    ├── smoke_reviewer.py                # 审核员权限/版本递增/退回原因烟测（17 项）
    ├── smoke_progress_export.py         # 进度统计/导出完整性/录音中断烟测（33 项）
    ├── smoke_audit_cleanup.py           # 审计日志查询/导出过期清理烟测（49 项）
    ├── smoke_tasks_batch.py             # 退回原因批量取数 + N+1 回归护栏烟测（19 项）
    ├── smoke_concurrency.py             # 20 并发抢领 / 事件循环 / 混合读写烟测（19 项）
    └── smoke_security.py                # 安全边界：越权上传/读音频/大小上限/领取角色（13 项）
```

---

## 四、代码规范与门禁

完整规范见 **[CODE_STYLE.md](CODE_STYLE.md)**（前端约定、后端 async/DB/安全纪律、提交格式、已知豁免与技术债）。
这里只给最常用的三条命令：

```bash
tools\lint_all.bat                     # 一键门禁（Windows）
bash tools/lint_all.sh                 # 一键门禁（Git Bash / macOS / Linux）

asr-server\.venv\Scripts\python.exe -m ruff check .            # 只查后端 lint
npx prettier --check "asr-miniprogram/**/*.{ts,js,json}"       # 只查前端格式
```

门禁顺序：`ruff check`（0 问题）→ `prettier --check` → `check_miniprogram.js`（0 错 0 警）
→ `test_cache.js`（13 项）→ `test_tabbar.js`（42 项）。任一步失败即非零退出。

> 约定：**lint 强制，format 不强制全量**。`ruff format` 只用于新增文件；存量代码不做批量重排
> （36 个文件约 2500 行纯格式改动，会淹没功能修复的 diff），理由见 CODE_STYLE.md §5。

---

## 五、真机录音参数验证（你出设备，脚本收数）

```bash
# 在线模式：真机探针上报 → 后端 ffprobe 复核 → 脚本聚合出报告
python tools/verify_recording.py --api http://localhost:8000/api --token <JWT>

# 离线模式：把真机导出的音频放进一个目录，本机直接测
python tools/verify_recording.py --dir ./samples \
  --expect-format aac --expect-sample-rate 16000 --expect-channels 1
```

详细步骤见 `真机录音参数验证清单.md`。
**建议先装好 ffmpeg**（终端能跑 `ffmpeg -version` 即可），否则只能凭文件头判格式，拿不到真实采样率/声道。

---

## 六、管理员导入任务（格式）

把待录文本整理成 **Excel 两列：`序号` + `汉语文本`**（`.xlsx` 最佳；`.csv` 亦可），在首页「导入任务」里上传即可。模板见 `任务导入模板.csv`。

| 序号 | 汉语文本 |
|---|---|
| 1 | 今天有空吗？我们一起去街上逛逛，买点好吃的回来。 |
| 2 | 手机没电了，我先充一会儿电，等下再和你聊天。 |

- `序号` 列**自动忽略**（只供人工核对，不写入系统，避免跨任务包冲突）；`汉语文本` 为待录文本，**不能为空**。
- 同义表头都认：`汉语文本 / 中文文本 / 文本 / 内容 / 文本内容 / 待录制文本 / 语句 / sentence`。
- 无表头时按「第 1 列序号 + 第 2 列文本」兜底识别。旧版 `.xls` 不支持，请另存为 `.xlsx` 或 `.csv`。

**导入时决定分给谁**（这是"统一下发"的关键）：

| 场景 | 效果 |
|---|---|
| 勾选采集员 + **每人一份**（默认） | 每个采集员各拿**全部文本**，各自录一遍 |
| 勾选采集员 + **轮流分摊** | 文本按顺序均分给各采集员 |
| 一个都不勾选 | 进**公共池**，采集员自己在首页「公共池」领取 |

每条文本在每个采集员名下生成一条**子任务**，采集员登录后在首页「我的任务」里直接看到，无需领取。
接口：`POST /api/admin/packages/import`、列表 `GET /api/admin/packages`、模板 `GET /api/admin/packages/template`。

完整说明（JSON 格式、curl 示例、multipart 参数表、约束）见 **`任务导入格式说明.md`**。

## 七、导出数据集（管理员）

审核台点「导出」，把**已通过**的录音打包成 `dataset.zip`：

```
dataset.zip
├── audio/                     # 每条录音一个文件（优先转码后的 WAV，无则原始 aac/mp3）
│   └── r_xxxxxxxxxx.wav
├── metadata.csv               # 台账：编号 / 文本 / 采集人 / 时间 / 时长 / 采样率 / 声道 / 参数版本 / 审核状态
├── transcripts.txt            # 纯文本台账，每行 `音频编号<TAB>文本`，编号与音频一一对应
└── manifest.json              # 文件清单 + MD5 + 导出时间 + 总条数
```

- 单次 ≤ 1000 条：同步直接返回 ZIP；超过则**异步打包**，前台轮询进度并拿到签名下载链接。
- **完整性校验**：任一录音的音频文件在对象存储中缺失，或 ZIP 内音频数与台账行数不一致，会**中止导出并说明原因**——避免交付"台账有记录、包里没文件"的残缺数据集。
- **留存与清理**：异步导出的 ZIP 会留在对象存储里，默认**保留 7 天**（`.env` 的 `EXPORT_TTL_DAYS`，置 0 关闭）。到期自动删除并置任务状态 `expired`，触发点为「服务启动 / 异步导出完成 / 管理员手动清理」，管理台「审计日志」页底部有一键清理，也会列出各导出包的到期时间。
- 字段含义、示例与下游解析建议见 **`数据集导出说明.md`**。

---

## 八、常见问题

- **端口 8000 被占用**：改脚本里的 `--port`，同时改 `asr-miniprogram/app.ts` 的 `baseUrl`。
- **真机预览连不上后端**：真机不能用 `localhost`。需把 `app.ts` 的 `baseUrl` 改成你电脑的**局域网 HTTPS 域名**，并在小程序后台配置 request / uploadFile / downloadFile 合法域名。
- **没装 ffmpeg**：转码会降级为 `skipped`，不阻断上传；装上后自动启用真实探测。
- **生产部署**：把 `.env` 的 `ENV` 改成 `prod`，填好 `JWT_SECRET` / `WX_APPID` / `WX_SECRET`，并设 `DEV_MOCK_LOGIN=false`；否则**启动会失败**（刻意的 fail-fast）。需要数据库/存储可用 `docker compose up -d` 起 PostgreSQL + MinIO。
- **导出包自动消失**：这是设计行为——`EXPORT_TTL_DAYS`（默认 7 天）到期会删除对象存储里的导出 ZIP。需要长期留存就把该值调大或置 0，并把 ZIP 拷到别处。

---

## 九、发布上线（需真实账号与资质）

1. 注册小程序账号（mp.weixin.qq.com）→ 微信认证（企业 300 元/年）。
2. 换真实 AppID（改 `project.config.json` 的 `appid`），`baseUrl` 改 HTTPS 域名。
3. 小程序后台配置「服务器域名」，并发布《用户隐私保护指引》——**这是隐私弹窗生效的前提**。
4. 提交审核 → 发布（一般 1–7 天）。
> 语音属《个人信息保护法》中的敏感个人信息，务必按微信最新审核规范核对类目资质。

---

## 十、当前完成度

- ✅ 采集端全流程：登录 / 同意书（含撤回）/ 领文本 / 录音 / 试听 / 上传恢复 / `uploadId` 防重
- ✅ 平台隐私授权弹窗（录音前拦截）+ 麦克风权限被拒降级
- ✅ 后端：微信登录、任务、上传+转码+质检、审核、导出（含异步）、审计、角色鉴权、导出任务持久化、PIPL 单独同意门禁、生产密钥 fail-fast
- ✅ 角色通路分流：登录后按 `/auth/me` 角色进入同一套 tabBar 的统一首页，内容自适应
- ✅ **统一导航**：管理员/审核员与采集员共用同一套底部 tabBar（首页 / 学习资源 / 语言采集 / 我的），角色只改变首页内容；`utils/nav.ts` 统一 tab 路径，跨 tab 传待录任务走本地存储（`switchTab` 不支持 query）；切 tab 不再误判录音中断（改用 `wx.onAppHide`）
- ✅ **统一视觉与动效**：`app.wxss` 设计令牌 + 全局动画库；自定义 tabBar 高亮块横滑 / 图标弹跳（无震动）；页面内容交错上浮入场、进度条生长、按压反馈；录音页呼吸光晕 + 波纹扩散 + 律动波形；切换文本按方向滑入
- ✅ **性能与缓存架构**：新增 `utils/cache.ts`（内存 TTL + 并发去重 + stale-while-revalidate + 代际失效），四个 tab 页缓存直出、骨架屏只在真·首屏出现；全量列表移出 `data`（首页只 setData 20 条、资源页 30 条、审核台 30 条/页 + 加载更多）；自定义 tabBar 高亮块改 `translateX` 合成层并去掉 `backdrop-filter`；骨架屏改透明度脉冲；后端 `list_tasks` 消除退回原因 N+1（60 条退回任务：3 次 SQL / 约 11ms，修复前 60+ 次）
- ✅ 统一首页：采集员（同意书提醒 / 我的进度 / 开始采集 / 我的任务 / 公共池）与管理员（全局完成率 / 待审已采总数 / 导入·审核·审计入口 / 采集员排行 / 任务包）自适应；原「我的任务」页与管理台首页合并
- ✅ 学习资源页（采集员专属）：录音规范 6 条 + 采集前自检（同意书 / 隐私 / 审核台）+ 常见退回原因折叠；采集员可检索文本库点按直进采集。管理员的导入格式说明已移出（管理动作集中在首页）
- ✅ 管理台入口：首页 · 待审统计 + 导入任务、录音审核、审计日志入口
- ✅ 小程序静态自检：`tools/check_miniprogram.js`（TS 语法 / JSON / 页面与 tabBar 图标齐备 / 跳转路径合法 / 自定义 tabBar 组件齐备 / WXML 字面量 class 均有样式 / **WXSS 兼容性** / **缓存层接入与 setData 数据量护栏**）
- ✅ **自适应布局修复**：学习资源页两列规范卡改为纯百分比 + `space-between`（原来 `calc(50% - 8rpx)` 与 `gap` 叠加，rpx 取整后刚好超过 100%，真机上退化成单列）；全仓移除 flex `gap`（iOS 13- 不支持）与 `padding` 简写里的 `env()`；tab 页底部留白改用 `--tab-pad` 变量 + 兜底声明；新增 `tools/gen_style_preview.py` 用**真实 WXSS** 生成预览，避免手写 CSS 镜像骗人
- ✅ 导入任务：上传 Excel（`序号`/`汉语文本` 两列表）/ CSV / JSON，或粘贴多行文本（服务端用 openpyxl 解析 xlsx）
- ✅ 任务统一下发：勾选采集员后按人下发子任务——每人一份（`all`）或轮流分摊（`split`）；不指派则进公共池
- ✅ 采集端公共池领取（乐观锁防重复领取）
- ✅ 管理端审核台：试听（含 `?token` 播放）/ 通过 / 退回 / 导出
- ✅ 三角色权限：`reviewer` 审核员可审核 + 导出（此前误配为 admin-only 导致 403），导入/用户管理仅 `admin`
- ✅ 退回原因回显：审核员填写的退回原因，采集员在「我的任务」卡片上直接看到，便于针对性重录
- ✅ 录音版本递增：同一任务重录生成新版本（`version` 1→2…），历史版本保留
- ✅ 真机录音验证工装：脚本 + dev 探测接口 + 端侧探针
- ✅ 进度统计：采集端「我的进度」（已通过/总数、完成率进度条、待录/待审/退回）；管理台全局完成率 + 采集员排行 + 按任务包统计
- ✅ 录音暂停/继续（`pause`/`resume`）+ 中断处理（来电、切后台 `onInterruptionBegin`/`onAppHide` 标记中断，禁止无确认直接提交，中断标记随上传进审核队列）
- ✅ 导出数据集：`audio/` + `metadata.csv`（音频编号/文本/采集人/采集时间/时长/采样率/声道/参数版本/审核状态）+ `transcripts.txt`（编号与音频一一对应）+ `manifest.json`（含 MD5）；含 §6.1 数量一致性与音频缺失校验
- ✅ 审计日志查询：`GET /api/admin/audit-logs`（按操作类型/操作人/对象类型过滤 + 分页），管理台新增「审计日志」页；导入、上传、审核、导出、改角色、同意/撤回等操作全程留痕
- ✅ 导出文件过期清理：`EXPORT_TTL_DAYS`（默认 7 天）到期自动删除导出包并清理孤儿文件；服务启动 / 异步导出完成后 / 手动 `POST /api/admin/export/cleanup` 三处触发
- ✅ 录音采集页（队列式版式）：顶部上/下条切换 + `x/总数` 计数、突出汉语文本与编号、发音人/任务包信息条、重录替换警告、圆形录音按钮 + 计时；提交成功自动跳下一条
- ✅ 烟测脚本：`smoke_roles.py`（15）、`smoke_import.py`（26）、`smoke_reviewer.py`（17）、`smoke_progress_export.py`（33）、`smoke_audit_cleanup.py`（49）、`smoke_tasks_batch.py`（19，含 N+1 护栏）、`smoke_concurrency.py`（19）、`smoke_security.py`（13）= **191 项全通过**
- ✅ **安全边界加固**（2026-12-03）：上传校验任务归属（防 IDOR）、`/files` 按 key 前缀校验归属（raw/wav 仅本人或管理角色）、单次上传上限 `MAX_UPLOAD_MB`（默认 20MB，超限 413）、`claim` 仅采集员可领、生产强制 CORS 白名单；`tools/smoke_security.py` 13 项回归钉死
- ✅ 缓存层单测：`node tools/test_cache.js`（13 项）——并发去重、TTL 命中、过期先回旧值再后台刷新、代际失效；**切 5 次首页的请求数由 20 降到 4**
- ✅ 小程序静态自检：`node tools/check_miniprogram.js`（TS 语法 / 全部 JSON / 页面四件套 / tabBar 图标 / 自定义 tabBar 组件 / 跳转路径 / WXML class / **WXSS 兼容性：calc(%+rpx)、flex gap、padding 简写含 env()** / **缓存层接入**；当前 0 错误 0 警告）
- ⏳ 待做：真机现场验证、生产密钥托管（Vault/KMS）、真实 ASR 辅助审核

## 十一、项目介绍视频

用 `project-intro-video` 技能（Canvas2D 逐帧渲染 + ffmpeg 编码 + edge-tts 中文配音）生成的宣传片，产物在 `video/`：

| 文件 | 说明 |
|---|---|
| `video/out/asr-intro.mp4` | 成片：1920×1080 / 30fps / 59.3s / H.264 + AAC，约 3.9 MB |
| `video/config.js` | 视频文案（改这里重出片） |
| `video/gen_voiceover.py` | 中文配音生成（edge-tts → `audio/s0..s4.wav`） |
| `video/out/preview_s*.png` | 每幕抽帧预览，用于校对版式与字幕 |

片长结构：开场 → 痛点 → 核心功能 → 使用方式 → CTA（每幕时长由旁白长度决定）。

重出片（两步，均在项目根执行）：

```bash
python video/gen_voiceover.py
node "$HOME/.workbuddy/skills/project-intro-video/scripts/render-video.js" --config video/config.js --audio-dir video/audio --out video/out/asr-intro.mp4
```

## 十二、头像素材

`assets/avatars/` 下 6 张 512×512 成品头像（蓝色科技风，与视频同一套视觉），另附 `_sheet.png` 六宫格总览：

| 文件 | 用途建议 |
|---|---|
| `brand-microphone.png` | 小程序头像 / 登录页品牌标（麦克风） |
| `brand-waveform.png` | 声波柱形标，适合 App 图标、关于页 |
| `brand-soundwave.png` | 同心声波环，适合启动页、加载动画底图 |
| `user-collector-female.png` | 采集员默认头像 |
| `user-collector-male.png` | 采集员默认头像 |
| `user-reviewer-female.png` | 审核员默认头像 |

重跑：`python tools/prepare_avatars.py`（把 `assets/avatars/` 下的原图裁掉右下角水印并导出 512×512，原始图自动归档到 `_raw/`）。
