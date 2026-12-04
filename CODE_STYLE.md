# 代码规范

本仓库分两块：`asr-miniprogram/`（微信小程序，TypeScript）与 `asr-server/`（FastAPI 后端，Python 3.12）。
`tools/` 下是回归脚本（Python 烟测 + Node 自检），`video/` 是早期演示素材生成脚本（不参与服务链路）。

规范分两层：**机器能判的写进配置**（ruff / prettier / 自检脚本），**机器判不了的写在这里**。
只写本项目真正会踩的坑，不抄教科书。

---

## 0. 一条命令跑完

```bash
# Windows
tools\lint_all.bat

# Git Bash / macOS / Linux
bash tools/lint_all.sh
```

它依次执行：`ruff check` → `prettier --check` → `check_miniprogram.js` → `test_cache.js` → `test_tabbar.js`。
任一步失败即非零退出，适合挂 pre-commit 或 CI。

单独跑：

| 目的 | 命令 |
|---|---|
| 后端 lint | `asr-server/.venv/Scripts/python.exe -m ruff check .` |
| 后端自动修复 | `asr-server/.venv/Scripts/python.exe -m ruff check . --fix` |
| 前端格式检查 | `npx prettier --check "asr-miniprogram/**/*.{ts,js,json}" "tools/**/*.js"` |
| 前端格式化 | `npx prettier --write ...` |
| 小程序静态自检 | `node tools/check_miniprogram.js` |
| 后端烟测（8 组 191 项） | 见 README「回归测试」 |

---

## 1. 配置文件与其边界

| 文件 | 管什么 | 不管什么 |
|---|---|---|
| `pyproject.toml` | 后端 + tools 的 ruff 规则、行长、豁免 | 不做全量 `ruff format`（见 §5） |
| `.prettierrc.json` | 前端 TS/JS/JSON 格式 | 不管 `.wxml` / `.wxss` |
| `.prettierignore` | 排除 `*.wxml` / `*.wxss` / `asr-server/` | — |
| `.editorconfig` | 编辑器缩进、编码、行尾 | 不强制行尾（Windows 上会误伤全仓） |
| `tools/check_miniprogram.js` | 小程序结构、tabBar、令牌、死样式 | 不查业务逻辑正确性 |

**为什么 `.wxml` / `.wxss` 不纳入 prettier**：`tools/check_wxss_coverage.py` 按 `class` 属性文本解析、
`audit_ui_tokens.py` 按行判定令牌。重排会让这些审计脚本的解析前提变化，收益不抵风险。改这两类文件靠手工对齐。

**为什么 `endOfLine: "auto"`**：仓库在 Windows 上工作副本是 CRLF，git 里是 LF。写成 `lf` 会让
`prettier --check` 对**所有**文件报错（实测 12 个文件全量误报），写成 `crlf` 又会在 Linux/CI 上反向误报。

---

## 2. 前端（小程序 / TypeScript）

### 2.1 文件与命名
- 页面四件套同名同目录：`pages/<name>/<name>.{ts,wxml,wxss,json}`。
- 管理端页面一律放 `subpackages/admin/` 分包，**不进主包**（主包体积上限 2MB，当前约 540K）。
- 工具函数放 `utils/`，一个文件一个职责（`auth` / `nav` / `cache` / `request` / `uploader` / `recorder`）。
- 变量 camelCase，常量 UPPER_SNAKE（`KEY`、`TTL_DATA`、`MAX_RETRIES`），类型/接口 PascalCase。
- 页面类里的非渲染状态（不参与 `setData`）直接挂 `this.xxx`，不要塞进 `data`。

### 2.2 角色判断必须同步
- 角色来源唯一：`utils/auth.ts#rememberRole()` 写 `globalData.role` + Storage，`currentRole()` 同步读。
- **禁止**在 `onLoad` / `attached` 里用 `await getMe()` 决定渲染哪套 UI——页面栈可被恢复（DevTools 热重载、
  切身份后回到旧页），异步会先闪一帧错误版式。`pages/record`、`pages/resources` 的 `onLoad` 里
  同步 `switchTab` 拦截管理员，就是这条规矩的落地。
- 登录后分流统一走 `utils/auth.ts#routeAfterLogin()`，不要在每个页面各写一套。

### 2.3 setData 纪律
- **列表与派生宽度必须同一次 `setData`**：`custom-tab-bar` 曾出现「列表已换、高亮还停在旧下标」的中间帧。
- 不要 `setData` 整个大数组（自检第 8 节会拦「全量数组直接进入 data / wx:for」）。
- 高频回调（录音计时）只更新必要字段，避免整页 diff。

### 2.4 请求与缓存
- 所有请求走 `utils/request.ts`，不要直接 `wx.request`。
- 读数据用 `cachedFetch(key, fetcher, ttl)`（stale-while-revalidate）；写操作后按需 `invalidate()`。
- `cachedFetch` 的**后台刷新回调是异步的**，回调里要重新判断当前页面状态（录音中就不要重定位队列，
  见 `pages/record/record.ts`）。
- 后端地址用 `127.0.0.1`，**不要用 `localhost`**：本机 `localhost` 先解析到 `::1`，后端只监听 IPv4，
  每次新建连接白等 2 秒（实测 2039ms vs 13ms）。

### 2.5 样式
- 设计令牌只在 `app.wxss` 的 `page` 选择器定义，页面只引用：字号 `var(--fs-1..15)`、
  圆角 `var(--r-xs/sm/md/lg/xl/pill)`、颜色走色彩令牌。
- **裸令牌名是无效 CSS**（`font-size: --fs-8` 会静默退回默认值），必须写 `var(...)`。
- 实心品牌色统一 `linear-gradient(135deg, var(--brand-lt), var(--brand))`；
  渐变里的亮度斜坡色标保留字面量并登记进 `align_ui_tokens.py` 的 `INTENTIONAL`。
- 不要用 `:nth-child`（微信官方选择器表里没有），同类元素错位用相邻兄弟 `.a + .a`。
- 页面左右边距唯一来源 `--page-pad-x`。

### 2.6 注释
- 注释写**为什么**，不写**是什么**。踩过的坑要写清现象与根因（例：「不能先关过渡再异步打开，
  `setData` 是否与下一次渲染合并不可控」）。
- 改了 WXML 删节点，必须同步删对应 WXSS 规则，否则留下永不生效的死样式。

---

## 3. 后端（FastAPI / Python）

### 3.1 分层
- `app/routers/` 只做参数校验、权限、事务边界；业务算法放 `app/` 下的模块（`stats` / `audio` / `storage`）。
- 响应统一 `responses.ok(...)` 信封；错误用 `HTTPException`，不要返回 200 带错误码。
- 依赖注入统一走 `app/deps.py`（`get_db` / `get_current_user` / `get_current_principal` / `require_voice_consent`）。

### 3.2 async 纪律（本项目最贵的一课）
- **CPU 密集或阻塞调用不准直接在协程里 await**，一律 `await asyncio.to_thread(...)`。
  `analyze_wav` 实测 48kHz/300s 需 3.4s，直接调用会冻住整个服务（线程池化后事件循环最大停顿 47.6ms）。
- 阻塞的文件读写同理：`open().write()/read()` 已抽成 `audio.write_file_bytes` / `read_file_bytes` 走线程池。
- 路径解析（`os.path.abspath` 依赖 `getcwd`）也放线程池，或在模块级算好。
- `ASYNC230` / `ASYNC240` 规则已开启，新代码违反会被 lint 拦下。

### 3.3 数据库
- **抢领/占位一律用带条件的原子 UPDATE**，看 `rowcount` 判断胜负：
  `UPDATE ... WHERE status='pending'`。**禁止**「先 SELECT 判断状态、再赋值」——
  实测 20 人并发时 15 人收到「抢到了」而库里只有一个赢家。
- SQLite 已开 WAL + `busy_timeout=30000`，不要自己改回默认。
- 清理临时库要连 `-wal` / `-shm` 一起删，只删 `.db` 会让残留 WAL 把旧数据带回来。
- 避免 N+1：批量取关联数据用 `IN (...)` 一次查完（`smoke_tasks_batch` 有护栏）。

### 3.4 安全边界
- 任何「按 id 取资源」的接口都必须校验**归属**，不只是校验 token 有效性
  （上传、`/files/{key}` 都踩过 IDOR）。
- 上传先查 `Content-Length`、读后按实际字节复核，超 `MAX_UPLOAD_MB` 返回 413。
- `except` 里抛新异常要带 `from None`（不泄漏内部异常链），B904 已开启。
- 生产（`ENV=prod`）下 `validate_settings()` 会强制校验密钥、关闭 `DEV_MOCK_LOGIN`、禁止 CORS `*`。

### 3.5 异常与日志
- 顶层兜底 `except Exception` 是刻意的（失败不中断主流程），但必须 `record_audit` 或记日志，
  不要静默吞掉。规则层面 `BLE001` 已豁免，靠人工守。
- 清理临时文件的 `except OSError: pass` 用 `contextlib.suppress(OSError)` 表达意图。

### 3.6 类型与注释
- 公开函数写返回类型；`dict` 载荷用 `TypedDict` 或注释说明键。
- 模块 docstring 写清「这个模块对应方案第几节」，方便回溯设计。

---

## 4. 工具脚本（tools/）

- 烟测脚本必须**开跑前清理**临时库（保证幂等重跑），跑完自清；残留 `_smoke*.db` 是设计如此，已被 gitignore。
- 每个 `check(...)` 的第三个参数要带**实际值**，失败时能直接定位，不要只写「不符合预期」。
- 工具脚本放宽 `E501` / `UP031` / `SIM115` / `S310` / `S603` / `ASYNC240`（见 `pyproject.toml` 的
  `per-file-ignores`），因为长断言消息与刻意测量阻塞是脚本的常态。

---

## 5. 格式化策略（重要）

- **lint 强制，format 不强制全量**。`ruff check` 必须 0 问题；`ruff format` 只对**新增文件**用。
- 存量不做批量 `ruff format`：36 个文件约 2500 行纯重排，会把功能修复的 diff 淹没，
  且会打散烟测里手工对齐的断言与注释表格。若将来要做，单独一个提交 + 在 `.git-blame-ignore-revs` 登记。
- 前端 prettier 已全量对齐（差异只来自「可合并的行被手动折行」），可以放心 `--write`。

---

## 6. 提交规范

格式：`主题: 一句话说清改了什么（可带后果）`

```
安全: 修掉上传/音频越权与 CORS 全开, 并补 13 项安全烟测
修掉「切换卡顿、延迟高」：根因是 localhost 的 IPv6 回退，不是小程序也不是后端逻辑
导入: Excel 表格严格只看前两列, 并适配「词条」词表模板
```

- 主题用中文，冒号后空格；一句话能读懂「改了什么 + 为什么」。
- 正文列具体文件与行为变化，验证结果（跑了哪些测试、多少项）单独一段。
- 一次提交只做一件事：安全修复不要混文档清理。

---

## 7. 已知豁免与技术债

| 项 | 状态 | 说明 |
|---|---|---|
| `B008` | 豁免 | FastAPI 的 `Depends()` / `File()` / `Form()` 只能写在默认参数里 |
| `BLE001` | 豁免 | 顶层兜底异常是刻意设计，靠 `record_audit` 兜 |
| `S101` | 豁免 | 烟测用 `assert` 表达断言 |
| `S110` | 豁免 | 清理临时文件失败无需上报 |
| `config.py` 的 `S105` | 行内 `noqa` | 该行是**比较**默认值，不是把默认值当密码用 |
| `admin.py` 的 `S324` | 行内 `noqa` | md5 用于导出包完整性校验，非密码学摘要 |
| 录音质量 `metrics` 未入库 | 技术债 | `process_upload` 算出 RMS/静音比/削波比后只派生 `quality_flags`，明细丢弃。要做音质报表需给 `Recording` 加 JSON 字段 |
| 前端无 ESLint | 技术债 | 目前靠 prettier + `tsconfig` + `check_miniprogram.js`。补 ESLint 需处理小程序全局对象（`wx` / `App` / `Page`） |
| `tsconfig.strict = false` | 技术债 | 开 `strict` 需先补齐 `miniprogram-api-typings` 并清理存量 `any` |
| 无 CI | 技术债 | 门禁脚本已就绪，缺一个 GitHub Actions 入口 |
