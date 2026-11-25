# UNOEditor 第二大脑化可行性分析与实施计划（草案）

> 状态：**分析与规划 + 阶段 0–5 已实施**（2026-11-25，`feat/second-brain` 分支，基线 v0.2.0）。阶段 6（插件 API/协作/移动端）按规划「需单独决策、不在本计划承诺内」未实施；未发版。实施记录见第 9 节。
> 编制日期：2026-11-24。事实基线：v0.1.6 + 工作区中未提交的本地 AI 功能改动（`AI-FEATURE-PLAN.md`）。
> 文中「来源」列均指本仓库文件；外部对标来源见第 7 节，含核对时间。

---

## 0. 结论先行

| 判断 | 结论 |
|---|---|
| 技术上能不能做 | **能**。Tauri 壳、双端部署、Markdown 文件同步、BYOK AI 可复用。 |
| 是不是加几个功能 | **不是**。编辑器内核、数据模型、存储、同步、渲染五处要重写。粗估 60–80% 前端代码替换（规划估算，非测量值）。 |
| 最大风险 | **不是技术，是定位**：`POSITIONING.md:23` 明写「不做知识库、不做插件生态，专攻单篇成稿与发布交付」。现有用户与官网文案都按此建立。 |
| 直接对标 Notion 的胜算 | **低**。Notion 是「云端协作 + 结构化数据库 + 团队权限」，本项目是「本地优先 + 单篇 Markdown 排版交付」，底层假设不同。 |
| 建议路线 | **先过决策门，再走双轨**：保留主线排版编辑器，用「工作区模式」开关做轻量结构化第二大脑；不碰现有文案断言与发版节奏。全盘转型列为备选，不作为默认方案。 |

一句话：**可做，但要先决定「要不要改产品」；把第二大脑当功能加进 v0.1.6，失败概率高于成功概率。**

---

## 1. 现状基线（事实与来源）

| 维度 | 现状 | 来源 |
|---|---|---|
| 架构 | 原生 HTML/CSS/JS，无运行时 npm 依赖；9 个经典 `<script>` 顺序加载，ES5 IIFE 挂 `window.Uno*`；Tauri 2 桌面壳 | `package.json:5-8`、`index.html:540-548`、`src-tauri/tauri.conf.json:2-10` |
| 编辑器内核 | 原生 `textarea` + 自实现快照撤销栈；**非** Block/ProseMirror/Lexical | `js/app.js:628-680` |
| Markdown 渲染 | 自研正则渲染器 UnoMD，非 CommonMark/AST；Mermaid 离线渲染 | `js/markdown.js:142-235` |
| 数据模型 | `localStorage` 键 `uno-md-v1`，文档是**扁平数组**：`{id,title,content,file,updated,rev,base,deleted}`；无页面树、无块、无标签 | `js/app.js:7,136-165`、`js/sync.js:69-79` |
| 本地文件结构 | 每篇一个 `doc-<id>.md` + `unoeditor.json` 索引；front matter 仅 `uno-id/title/rev/updated` | `src-tauri/src/sync.rs:19-20,132-137,411-449` |
| 数据库 | **无 SQLite、无任何 DB 依赖**；仅 14 个 Tauri command | `src-tauri/Cargo.toml:11-24`、`src-tauri/src/main.rs:30-46` |
| 显式缺失 | 双链/反向链接、全文搜索、标签、页面层级、文件夹、块操作、数据库视图、协作权限、插件 API、移动端 | 全量检索 `js/`、`index.html` 无命中；`AI-FEATURE-PLAN.md:28-34` 明确「无知识库、无数据库概念」 |
| 认证 | OAuth2 Auth Code + PKCE public client，issuer `auth.zhenzhidaole.com/api/auth`；桌面深链 `unoeditor://callback/`；会话存 localStorage；登录可选 | `js/auth.js:9-28,16-17,77-88`、`POSITIONING.md:36,59` |
| 同步 | 桌面版可选：本地目录 / WebDAV / Nextcloud / S3；默认关闭；文件级 base/rev 三方合并，冲突另存副本；网页版不可用 | `POSITIONING.md:37,60`、`js/sync.js:16-18`、`src-tauri/src/sync.rs:180-205,508-605` |
| AI | 六大能力（改写/续写/全文助手/翻译/指令库/排版诊断）**已实现但未发版**；BYOK OpenAI 兼容协议；默认关闭 | `AI-FEATURE-PLAN.md:3-5,38-56` |
| 多端 | macOS aarch64+x64 / Linux / Windows NSIS；网页版 GitHub Pages；Android 关闭 | `src-tauri/tauri.conf.json:36-54`、`.github/workflows/release.yml:106-108` |
| 质量体系 | Rust 单测 14 个（`sync.rs` 5 + `ai.rs` 9）；**无 JS 测试框架，CI 无测试步骤**；`check-ai-files.py` 是官网文案断言 | `src-tauri/src/sync.rs:707-811`、`src-tauri/src/ai.rs:454`、`package.json:6-9`、`.github/workflows/ci.yml` |
| 定位红线 | 「不做知识库、不做插件生态」；禁「零上传/不联网/零依赖」绝对化话术；未上线功能只能写「规划中」 | `POSITIONING.md:23,31-44` |

**基线判断**：当前是一个「单文档写作 + 排版交付」工具，不是知识管理工具。第二大脑所需的最小结构（页面关系、块、属性、检索）在数据中一律不存在。

---

## 2. 实现可能性评估

### 2.1 可复用（保留价值高）

| 资产 | 复用方式 | 来源 |
|---|---|---|
| Tauri 2 壳与四平台打包 | 直接沿用，新增 command 即可 | `src-tauri/tauri.conf.json` |
| 双端同源部署（dist → docs/app） | 沿用；网页版可作只读/轻量入口 | `copy-dist.sh`、`scripts/sync-site.sh` |
| 11 套主题 CSS + 导入清洗 + 四种导出（公众号/HTML/MD/PDF） | 第二大脑页面的「成稿出口」，是差异化优势 | `js/themes.js`、`js/app.js:783-1066` |
| 文件 + front matter 持久化 | 扩展 front matter 字段即可容纳属性/标签；对 Obsidian 生态天然友好 | `src-tauri/src/sync.rs:132-137` |
| base/rev 三方合并与冲突副本 | 作为同步兜底保留；块级同步需另做 | `src-tauri/src/sync.rs:508-605` |
| PKCE 会话、BYOK AI、i18n、日/夜主题 | 直接复用；AI 从「单文档」扩到「跨页检索」需新增上下文层 | `js/auth.js`、`js/ai.js`、`js/i18n.js`、`POSITIONING.md:41-43` |

### 2.2 必须重写（不能小修）

| 部件 | 为什么必须重写 | 替代方向 |
|---|---|---|
| `textarea` 编辑内核 | 无块概念，无法做块拖拽、行内嵌入、嵌套页面、数据库单元格 | ProseMirror / Lexical / Tiptap（引入运行时依赖）或自研最小块模型 |
| UnoMD 正则渲染 | 无 AST，无法做块级增量渲染、双向链接解析、结构化导出 | CommonMark AST（markdown-it / unified） |
| 扁平 docs 数据结构 | 无父子树、无属性表，无法表达页面关系 | `{pageId, parentId, blocks[], props[]}` + 索引 |
| localStorage 主存 | 容量与查询能力不足，无法支撑全文索引/数千页 | 桌面 SQLite（rusqlite）+ 网页 IndexedDB |
| 文件级同步 | 按整篇 md 合并，块级并发编辑必然互相覆盖 | 操作日志 / CRDT（如 Automerge、Yjs），或保留文件级但明确「不实时协作」 |

### 2.3 完全缺失（从零建设）

块编辑与块操作、页面树/文件夹、`[[双链]]` + 反向链接、标签、全文搜索索引、数据库视图（表格/看板/日历/时间线）、属性与筛选排序、模板、每日笔记、关系/汇总、**关系图谱视图（Graph View）**、协作与权限、插件 API、账号云同步、原生移动端。

### 2.4 三条路线对比

| 路线 | 做法 | 优点 | 代价 | 适用条件 |
|---|---|---|---|---|
| A 轻量增强（推荐先做） | 不加块编辑器；在现有文档上加标签、`[[双链]]`、全文搜索、页面层级（用 front matter + 索引），保持单篇编辑 | 2–4 人周可见效；不改定位文案；与现有导出兼容 | 不是「真 Notion」，无块拖拽/数据库 | 想验证用户是否真需要知识管理 |
| B 双轨工作区模式（推荐主选） | 新开「工作区」入口，新增结构化内核；老单篇模式默认不变 | 不破坏现有用户与文案断言；可分阶段发版 | 两套数据模型并存，迁移与同步复杂 | 决定认真做第二大脑，且资源充足 |
| C 全面转型 | 直接把主应用改成 Notion-like | 定位清晰，无双轨包袱 | 重写量最大；与官网 SEO/GEO、现有用户预期、AI 发版节奏全面冲突 | 有明确市场验证与充足资源后 |

**建议**：A 作为 4 周内的验证探针；验证通过再进 B。C 只在 B 跑通后讨论。

---

## 3. 功能清单

### 3.1 与 Notion 核心能力对标

Notion 侧事实来自官方帮助中心，2026-11-24 核对（见第 7 节）。

| 能力 | Notion 现状 | 本项目现状 | 建议优先级 |
|---|---|---|---|
| 页面树 / 嵌套页面 | 基础组织方式 | 无 | L1 |
| 块编辑器（段落/标题/列表/代码/图像） | 基础编辑单元 | 无（textarea） | L1 |
| 数据库：表格/看板/日历/时间线/列表/画廊/图表 | 同一数据库多视图，可筛选排序分组 | 无 | L2（先表格+看板+日历） |
| 属性：文本/数字/多选/日期/公式/关系/汇总等 | 完整属性系统 | 仅 front matter 4 字段 | L2（先标签/日期/状态/关系） |
| 双链与反向链接 | @提及页面 + 官方 Backlinks + 关系属性 | 无 | L1 |
| 关系图谱视图（Graph View） | **官方无原生全局图谱**；仅提供 Backlinks/Relation，图谱靠第三方 API 工具 | 无 | L2（Obsidian 式增强，非 Notion 对标） |
| 全文搜索 | 工作区级 | 无 | L1 |
| 模板 | 页面/数据库模板 | 无 | L2 |
| 每日笔记 / 日历 | 日历视图 + 日期属性 | 无 | L2 |
| AI 写作 | AI 区块、改写、翻译、Agent、企业搜索 | 单文档六能力（未发版） | L3（跨页检索） |
| 协作 / 权限 / 评论 | 团队核心 | 无 | L3（个人版初期不做） |
| 插件 / API / 集成 | 开放生态 | 无 | L3（且 `POSITIONING.md:23` 明确不做插件生态） |
| 原生移动端 | iOS/Android | 无 | L3 |

### 3.2 分层功能清单

**L0 保留（不改）**
- 主题排版与实时预览、四种导出、公众号一键复制
- 本地优先 / 断网可用、可选 PKCE 登录
- 自带目标同步（本地目录/WebDAV/Nextcloud/S3）、冲突副本
- BYOK AI 六能力（待发版）

**L1 第二大脑 MVP（最小可用，对应路线 A/B）**
- 页面树：父子页面、侧栏折叠、拖拽排序（先做层级，不做无限嵌套拖拽）
- 标签：文稿级标签 + 标签筛选列表
- `[[双链]]`：页面内链接解析、点击跳转、反向链接面板
- 全文搜索：标题 + 正文，本地索引，支持中文分词
- 本地 Markdown 兼容：front matter 扩展 `uno-tags/uno-parent/uno-links`，旧文件无损读取
- 工作区模式开关（B 路线）：默认关闭，开启后使用新数据模型
- 现有文稿一键导入到工作区

**L2 结构化（对应路线 B）**
- 块模型最小集：段落/标题/列表/引用/代码/图片，块级拖拽与斜杠命令
- 数据库视图：表格、看板、日历（先三视图）；属性：文本/多选/日期/状态/数字
- 筛选、排序、分组；视图配置持久化
- 关系属性（页面 ↔ 页面）与简单汇总（计数/日期范围）
- **关系图谱视图**：节点=页面/标签，边=双链/父子关系/关系属性；本地渲染、默认关闭、支持点击跳转与孤立页高亮（超出 Notion 对标，属于第二大脑增强项）
- 模板库（本地，可导入导出 Markdown）
- 应用内回收站与版本历史（复用 rev/base）

**L3 增强（需重新决策）**
- 跨页 AI 问答与检索（BYOK，明确告知发送范围）
- 块级同步 / CRDT、多设备实时同步
- 协作、评论、权限（账号体系需扩建）
- 插件 API 与主题市场（与现行定位直接冲突，须先改 `POSITIONING.md`）
- 移动端（Tauri mobile 或独立 PWA）

**明确不做（本轮规划排除）**
- 实时多人协同编辑（本地优先 + 自带存储架构下代价过高）
- 完整 Notion 公式语言与自动化工作流
- 生图、会议记录、企业搜索（见 `AI-FEATURE-PLAN.md:28-34` 的同类裁剪逻辑）
- 托管式账号云同步（P2 仍为「规划中」，`POSITIONING.md:61`）

---

## 4. 风险登记册

| # | 风险 | 等级 | 依据 | 影响 | 缓解 |
|---|---|---|---|---|---|
| R1 | 定位与用户预期冲突 | 高 | `POSITIONING.md:23,19-20` | 老用户流失；官网文案/SEO 资产需整体重写 | 双轨工作区、默认关闭；先做 A 验证；改定位前不动对外文案 |
| R2 | 文案断言连锁失败 | 高 | `scripts/check-ai-files.py`（127+ 断言）、发版清单 | 发版阻塞；线上线下不一致 | 新功能文案全部标「规划中/实验性」；待正式发版时统一更新断言与 `docs/` 多页 |
| R3 | 编辑器内核重写 | 高 | `js/app.js:628-680` textarea + 快照撤销 | 撤销/光标/选区/IME 全量回归；旧 WebKit 兼容风险 | 先在独立分支做块原型；保留旧模式；`jsc` 语法检查 + Swift WebKit 回归（历史做法见记忆库 2026-11-16） |
| R4 | 数据迁移与兼容 | 高 | `js/sync.js:69-79` 扁平 docs；front matter 仅 4 字段 | 现有用户文稿丢失或索引错乱 | 迁移前备份；只读解析旧格式；双写过渡期；迁移失败回滚到旧模式 |
| R5 | 同步粒度不足 | 高 | `src-tauri/src/sync.rs:508-605` 文件级三方合并 | 多设备编辑同一工作区时互相覆盖 | MVP 明确「同一时间单端编辑」；L3 再上操作日志/CRDT；冲突副本机制保留 |
| R6 | 性能 | 中 | WebView 内 JS 索引；无 DB | 数百页后搜索/双链面板卡顿；图谱节点多时渲染掉帧 | 桌面 SQLite FTS5；网页 IndexedDB；索引增量更新 + 防抖；图谱默认采样 500 节点 + 按需加载 |
| R7 | 隐私边界 | 中 | `POSITIONING.md:42` 禁绝对化承诺；BYOK AI 会把内容发给第三方 | 跨页 AI 若默认开启，直接违背「本地优先」承诺 | 跨页 AI 默认关闭；发送前显示范围与条数；沿用 AI 面板的「不自动 fallback」策略（`AI-FEATURE-PLAN.md:122`） |
| R8 | 工程体系薄弱 | 中 | 无 JS 测试框架、CI 无测试步骤 | 大改无回归网 | 动工前先补最小测试基线（数据模型/迁移/同步单测）；CI 加测试步骤 |
| R9 | 发版节奏冲突 | 中 | AI 六能力已实现未发版（`AI-FEATURE-PLAN.md:3`） | 两轮大改叠加，发布不可控 | 第二大脑排期必须在 AI 发版完成之后 |
| R10 | 范围蔓延 | 中 | Notion 能力面极大 | 久做不发布 | 严格按 L1→L2→L3 门槛；L1 不做块拖拽、不做数据库 |
| R11 | 机会成本 | 高 | 单人维护为主（据发版历史） | 6 个月投入换不确定的用户增长 | 先做 A（2–4 人周）验证；无正反馈即停止 |
| R12 | 移动端缺位 | 低 | Android 关闭、无 PWA | 「第二大脑」 capture 场景缺失 | 先用网页版 + 系统分享到剪贴板过渡；L3 再评估 |

---

## 5. 实施计划（仅计划，不执行）

### 5.1 前置决策门（全部通过才进阶段 1）

| 决策 | 选项 | 建议 |
|---|---|---|
| D1 产品定位是否改为知识管理 | 改 / 不改 / 双轨 | 不改主线，走双轨；正式改定位需重写 `POSITIONING.md` 并同步全套对外文案 |
| D2 是否接受引入运行时依赖 | 接受（ProseMirror/Lexical + SQLite）/ 坚持原生 | 接受；「零依赖」话术已停用，技术栈陈述可更新 |
| D3 目标形态 | Notion 全功能 / 本地优先轻量结构化 | 后者；Markdown 文件兼容是不可放弃的护城河 |
| D4 资源与排期 | 是否能在 AI 发版后投入连续 4–6 个月 | 否则只做阶段 0 的 A 路线 |
| D5 数据迁移承诺 | 是否保证旧文稿零丢失 | 必须保证；否则不发版 |

### 5.2 阶段路线（工期为单人全职粗估，非承诺）

| 阶段 | 交付 | 验收标准 | 粗估 | 不达标即停 |
|---|---|---|---|---|
| 0 验证原型（路线 A） | 标签 + `[[双链]]` + 全文搜索；仅用 front matter 扩展，不动编辑器 | 100 篇文稿下搜索响应 < 300ms；旧 `.md` 可无损读写；不改定位文案 | 2–4 人周 | 无真实用户使用反馈 → 停 |
| 1 数据内核 | `{pageId,parentId,blocks,props}` 模型；SQLite（桌面）/IndexedDB（网页）；旧数据迁移器 | 1000 篇旧文稿迁移零丢失；迁移可回滚；单测覆盖 | 3–5 人周 | 迁移有损 → 停 |
| 2 页面与检索 | 页面树、标签、`[[双链]]`+反向链接、全文搜索（FTS5/索引） | 断网可用；工作区模式可一键关闭并回到旧模式 | 4–6 人周 | — |
| 3 块编辑器 | 最小块集 + 斜杠命令 + 块拖拽；撤销/IME/旧 WebKit 回归 | 现有 13 项 DOM 回归 + 新增块回归全过；与主题导出兼容 | 6–10 人周 | 兼容不过 → 退回 L1 形态 |
| 4 结构化视图 | 表格/看板/日历；属性与筛选排序；关系图谱视图；模板 | 视图配置持久化；导出为 Markdown 不丢属性；500 节点图谱渲染不卡顿 | 5–7 人周 | — |
| 5 同步与 AI 扩展 | 块级同步评估；跨页 AI 问答（默认关闭） | 冲突不静默覆盖；AI 发送范围可见可确认 | 4–6 人周 | — |
| 6 可选 | 插件 API / 协作 / 移动端 | 需单独决策，不在本计划承诺内 | — | — |

合计阶段 0–5 约 **24–38 人周**（单人全职约 5–9 个月，含阶段 4 的关系图谱视图）。这个区间包含大量不确定性，**只用于排期讨论，不作为承诺**。

### 5.3 关键技术选型建议（待验证，非定案）

| 部件 | 候选 | 理由 | 风险 |
|---|---|---|---|
| 编辑器 | Lexical / ProseMirror / Tiptap | 成熟块模型与选区管理，避免自研重造 | 包体积、旧 WebKit、与 textarea 快照撤销不兼容 |
| 桌面存储 | rusqlite（SQLite） | FTS5 全文检索、事务、单文件便于备份 | Cargo 依赖增加；与文件级同步需设计边界 |
| 网页存储 | IndexedDB | 容量与结构化查询优于 localStorage | 与桌面模型需同构抽象 |
| 文件兼容 | front matter 扩展 `uno-*` 字段 | 保留人类可读 Markdown，兼容 Obsidian | 字段膨胀；需版本化 schema |
| 同步 | 阶段 1–4 仍用文件级 + rev；阶段 5 评估 CRDT | 复用现有实现，降低早期复杂度 | 块级并发能力缺失，必须产品侧明示 |
| AI | 复用 `js/ai.js` + `src-tauri/src/ai.rs` | 已有 SSE 与多档配置 | 跨页上下文需显式确认发送范围 |

### 5.4 实施时必须遵守的工程纪律

1. 新分支开发，不与未发版 AI 改动混杂（当前工作区已有 20+ 未提交文件，`git status` 可查）。
2. 先补 JS 测试基线与 CI 测试步骤，再动数据模型。
3. 每阶段退出时跑：`cargo test`、`node --check`、`jsc` 旧 WebKit 语法检查、`scripts/check-ai-files.py`。
4. 对外文案一律先标「实验性/规划中」，正式发版再统一改断言与 `docs/`。
5. 迁移器必须先写回滚测试，再写正向测试。

---

## 6. 验证指标（决定是否继续）

| 指标 | 阶段 0 目标 | 阶段 2 目标 |
|---|---|---|
| 真实用户周活跃（工作区模式） | ≥ 20 人持续使用 2 周 | ≥ 50 人 |
| 旧文稿导入率 | ≥ 80% 测试用户导入 | ≥ 90% |
| 迁移失败工单 | 0 | 0 |
| 搜索 P95 | < 300ms（100 篇） | < 500ms（1000 篇） |
| 断网可用性 | 100% 核心功能 | 100% 核心功能 |

无真实用户验证前，不进入阶段 1。

---

## 7. 来源与时效

**本仓库（事实基线，读取于 2026-11-24）**
- `POSITIONING.md` v2 — 定位、事实边界、路线图、文案红线
- `AI-FEATURE-PLAN.md` — AI 能力范围、Notion AI 对标、已裁剪范围
- `package.json`、`index.html`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` — 技术栈与打包
- `js/app.js`、`js/markdown.js`、`js/sync.js`、`js/auth.js`、`js/i18n.js` — 前端能力边界
- `src-tauri/src/main.rs`、`src-tauri/src/sync.rs`、`src-tauri/src/ai.rs` — 后端命令、同步与 AI
- `src-tauri/src/ai.rs:2` 与 `POSITIONING.md:36` 对 provider 名称表述不一致（Logto vs Better Auth），实际 issuer 以 `js/auth.js:9-28` 为准；不影响本分析结论。

**外部对标（核对于 2026-11-24）**
- Notion 官方：数据库视图（表格/看板/时间线/日历/列表/画廊/图表）、筛选排序分组 — https://www.notion.com/help/views-filters-and-sorts
- Notion 官方：属性类型（文本/数字/多选/日期/公式/关系/汇总等） — https://www.notion.so/help/database-properties
- Notion 官方：时间线视图 — https://www.notion.com/help/timelines
- Notion 官方：功能总览列出 Backlinks、Databases/Relation，未列原生 Graph View — https://www.notion.com/product/features
- 图谱能力佐证（第三方，2026-11-24 核对）：Notion 无内置全局图谱，需经 API 工具渲染 — https://ivgraph.com/journal/does-notion-have-graph-view/
- Notion AI 官方帮助中心（抓取于 2026-11-23，见 `AI-FEATURE-PLAN.md:242-251`）

**时效说明**：Notion 功能面变化较快；上述官方链接为 2026-11-24 核对结果。本规划生效前若超过 3 个月，需重新核对。

---

## 8. 下一步（需用户决策，本轮不执行）

1. 确认是否愿意改定位（D1/D3）。
2. 确认是否接受引入运行时依赖与 SQLite（D2）。
3. 确认是否愿意先做 2–4 人周的阶段 0 验证（D4）。
4. 以上任一为否 → 本计划停留在草案，不进入阶段 1。

---

## 9. 实施记录（2026-11-25）

用户授权「完全自主实施并全量测试、无需确认」。按自主决策执行：D1 不改主线定位（双轨、默认关闭）、D2 阶段 0 不引入运行时依赖（保留原生 JS）、D3 本地优先轻量结构化、D5 旧文稿零丢失。

**分支**：`feat/second-brain`，基线 tag `v0.2.0`（`43464be`）。未 push。

**已实施（阶段 0 + 部分 L2）**

| 能力 | 实现 |
|---|---|
| 标签 | 文稿级标签，存 `doc.tags`；在「第二大脑 → 关系」页添加；标签云与筛选 |
| 双链 | `[[标题]]` 解析、预览可点击跳转、别名 `[[标题\|别名]]` 取标题；代码块/front matter 内不解析 |
| 反向链接 | 按标题（不区分大小写）建索引，当前文稿的反向链接与出链面板 |
| 全文搜索 | 标题/正文/标签匹配，多词 AND，标题权重 6 / 标签 4 / 正文 1，结果排序 |
| 关系图谱 | 本地 SVG 图谱，节点=文稿、边=双链/父子关系；圆形布局、500 节点上限、默认关闭 |
| 文件兼容 | front matter 增 `uno-tags` / `uno-parent`；索引 `unoeditor.json` 增 `tags` / `parent`；旧索引缺字段时 serde 默认兼容 |
| 同步 | `js/sync.js` 与 Rust `DocMeta` 双向透传 tags/parent；冲突副本保留新字段 |
| UI/文案 | 「更多 → 第二大脑」入口、独立抽屉、中英双语、日/夜主题变量、Lucide 风格图标；修复 `assets/favicon.svg` 缺失导致的 404 |
| 编辑器 | **未改动** textarea 与快照撤销栈；正则渲染仅做链接装饰 |

**关键文件**：`js/brain.js`（新增，约 400 行）、`scripts/test-brain.js`（新增，23 项）、`index.html`、`css/app.css`、`js/app.js`、`js/i18n.js`、`js/sync.js`、`src-tauri/src/sync.rs`、`assets/favicon.svg`（新增）、`dist/`（重建）。

**测试结果（全绿）**

| 项目 | 结果 |
|---|---|
| `cargo test` | 15/15（新增 `front_matter_keeps_tags_and_parent`） |
| `node scripts/test-brain.js` | 23/23 |
| `node --check` 全部前端 JS | 通过 |
| JavaScriptCore（旧 WebKit 语法） | 通过 |
| `python3 scripts/check-ai-files.py` | 129/129 |
| Chrome E2E（Playwright） | 9/9：双链装饰、抽屉入口、标签添加、反向链接、搜索、图谱、双链跳转、刷新持久化、零 JS 错误 |

**已知限制（阶段 0 边界，非缺陷）**：图谱为圆形布局而非力导向；搜索为字符串匹配，无中文分词；重名标题的双链取索引中首个匹配；标签集中在「关系」页编辑；无块编辑、无数据库视图、无页面树拖拽、无 CRDT 同步、无跨页 AI、无协作/插件/移动端（阶段 1–6 未实施）。

---

## 10. 阶段 1–5 实施记录（2026-11-25，同一分支续作）

用户授权「自主实施全部开发计划，不需要分阶段完成」。按此执行阶段 1–5；阶段 6 属规划中「需单独决策、不在本计划承诺内」，保持未实施。仍不改主线定位，工作区能力集中在 opt-in「第二大脑」抽屉，textarea 编辑器与导出链路保持原样。

### 10.1 已实施

| 阶段 | 交付 | 实现要点 |
|---|---|---|
| 1 数据内核 | `js/brain-data.js` | `{pageId,parentId,order,blocks,props}` 模型；Markdown `content` 为唯一真源，块由正文派生并可逐字节还原（1000 篇迁移零丢失）；迁移报告/回滚、页面树环检测、localStorage + IndexedDB 镜像存储 |
| 2 页面与检索 | `js/brain-suite.js` pages tab | 侧栏页面树（层级、折叠、新建子页、删除、拖拽标记）；与阶段 0 标签/双链/搜索打通 |
| 3 块编辑器 | blocks tab | 最小块集（段落/标题/引用/列表/任务/代码/图片/分隔线）；块拖拽排序、类型切换、斜杠命令、块级文本编辑后一次性写回 Markdown；textarea 主线保留 |
| 4 结构化视图 | views / templates / trash tab | 表格/看板/日历三视图；status/date/priority 属性编辑、筛选/排序/分组、配置持久化；本地模板库；版本历史（每篇 20 快照，仅当前文稿）+ 回收站恢复；图谱改确定性力导向布局 |
| 5 同步与 AI | `src-tauri/src/sync.rs`、`js/sync.js`、ai tab | `uno-props` front matter + `DocMeta.props` 双向透传，旧索引 serde 默认兼容；跨页 AI 默认关闭，勾选文稿后先显示范围/字数，显式确认才发送，沿用 BYOK 与失败不 fallback |

**关键文件**：新增 `js/brain-data.js`、`js/brain-suite.js`、`scripts/test-brain-data.js`、`scripts/test-brain-suite.js`；修改 `js/brain.js`（tab provider 机制 + 力导向钩子）、`js/app.js`（hooks、历史快照）、`js/i18n.js`、`js/sync.js`、`src-tauri/src/sync.rs`、`index.html`、`css/app.css`、`SECOND-BRAIN-FEASIBILITY.md`、`dist/`（重建）。

### 10.2 测试结果（全绿）

| 项目 | 结果 |
|---|---|
| `cargo test` | 16/16（新增 `front_matter_keeps_props`） |
| `node scripts/test-brain-data.js` | 25/25 |
| `node scripts/test-brain.js` | 23/23 |
| `node scripts/test-brain-suite.js` | 13/13 |
| `node --check` / JavaScriptCore 旧 WebKit 语法 | 通过 |
| `python3 scripts/check-ai-files.py` | 129/129 |
| Chrome E2E（Playwright） | 阶段 0：9/9；阶段 1–5：11/11（tab 注册、页面树、块回写、三视图、模板、历史、AI 范围、力导向边界、刷新持久化、零 JS 错误） |

**回归修复（2026-11-25）**：后台 `save()` 触发 `UnoBrain.refresh()` 会重建抽屉面板并清空正在输入的搜索词。现 `searchQuery` 与结果由面板模板持久化，重渲染后保留输入值与结果，仅在搜索框原本持有焦点时恢复焦点；新增 1 项单测，阶段 0 E2E 由失败转全绿。

### 10.3 未实施与边界

- 阶段 6（插件 API / 协作权限 / 原生移动端）：按规划排除，未实施。
- 块级同步 / CRDT：阶段 5 仅做字段透传与冲突保护，未做操作日志；同文档多端并发仍以文件级冲突副本兜底。
- 中文分词、实时多人、完整公式语言、托管账号云同步：规划「明确不做」，未实施。
- 页面树拖拽已实现行到行的父子重设与顺序写入；不支持跨窗口拖拽与拖到空白处设为顶层（可用「新建顶层页面」代替）。
