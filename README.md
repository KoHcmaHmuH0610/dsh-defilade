# dsh-defilade

Defilade 的 DSH 插件：**左侧栏入口** + **对话框上方开关**，并且只有开关打开的会话才获得知识库能力。

## 它做什么

| 部分 | 位置 | 作用 |
|---|---|---|
| 开关 | 对话框（输入框）上方整行 | 为**当前会话**开启/关闭 Defilade；状态写进用户级激活表，其他对话不受影响 |
| 左侧栏入口 | 左侧栏图标列 | 打开「Defilade」面板：知识库、体检、历史经验草稿、工作流槽位、已激活会话 |
| 自动整合 | 开启开关的瞬间 + 系统提示 | 开启时自动把**本对话历史里 Defilade 相关片段**抽成草稿；同时给该会话注入一段「已开启」的系统提示（含知识库路径、草稿区、工具用法） |
| agent 工具 `defilade` | 仅激活的会话 | `status / list / read / search / digest / audit / fix / slots / capture` |
| 知识库体检 + 修复 | 面板按钮、工具 `audit` / `fix` | 检出缺版本行、缺更新日期、编号冲突、引用失效、README 未登记；修复前先备份，只补元数据、不动正文 |

## 三条流程

### 1. 自动整合历史经验

- 开关打开 → 后端读该会话的活日志（`sessions.get(id).deriveMessages()`），按 Defilade 关键词过滤（`.gd` / `.pck` / Godot / DemoFront / MapGen / 注入 / 反编译 / 汉化 / 联机 / 社区包 …），去重、去工具噪音。
- 产出 `D:\deep\defilade-inbox\digests\<日期>-<会话短 id>.md`，带来源会话与命中统计。
- 同时该会话的系统提示多出一段「Defilade 会话已开启」，agent 会主动用 `capture` / `digest` 继续积累。
- 草稿区只写草稿，**不改 01–11 册**；并入项目线（12+ 编号）需要你点头。

### 2. 工作流槽位（可视化填充）

面板 → 工作流槽位：

- **导入目录**：填一个含 `workflow.json` 的绝对路径 → 整个目录复制进槽位目录；
- **新建槽位**：填 `id` / `标题` / `入口` → 生成目录 + `workflow.json`；
- **退役**：移进 `.trash/<时间戳>-<id>`，不硬删。

槽位目录默认为 `<cwd>/defilade-workflows`（本机 `D:\deep\defilade-workflows`），`still/` 已预置占位说明。

```json
{ "id": "still", "title": "STILL 工作流", "entry": "index.js", "match": "ingest" }
```

### 3. 检测与更新（体检 → 方案 → 二次确认 → 自动修复）

面板 → 知识库体检：

1. **检测知识库**（只读，覆盖全库）：结构问题（缺版本行 / 缺更新日期 / 编号冲突 / 过短 / 引用失效 / 未登记）+ **进度问题**（对照全库最新 `> 更新`，落后 ≥14 天的册子单独标出）+ **陈旧问题**（文件名或首屏自称"被取代 / 已停用 / 作废"）+ **索引漂移**（README 指向不存在的文件、缺受管区块）。
2. **生成修复方案**：把检测结果翻译成可执行项，弹二级窗口：
   - `add-version` / `add-updated`：版本号、日期可改（默认勾选）
   - `rename`：编号冲突 → 副册改 `NN-附-…`；编号不连续 → 提供 01..N 重排（默认不勾选）
   - `archive`：自称被取代的册子移入 `_archive/`（默认不勾选）
   - `rebuild-index`：重建 README 里的受管索引区块（默认勾选）
   - `manual`：需要人判断的项（无编号、引用失效），只提示
3. **执行选中项**：逐项勾选、逐项改值后落盘。改前备份到 `<知识库>/.defilade-backups/<时间戳>/`；重命名两阶段执行（先暂存再落名，避免 01↔02 互相覆盖），并同步替换其它册子与 README 里的旧文件名引用；索引最后重建，因此总反映最终文件名。

索引区块由程序维护，幂等重建，不覆盖 README 正文：

```markdown
<!-- defilade:index:start -->
| 编号 | 文件 | 标题 | 版本 | 更新 | 行数 |
...
<!-- defilade:index:end -->
```

工具侧同样先方案后执行：`defilade action=fix` 只返回方案，带 `confirm=true` 才执行（不带 `kinds` 时只做默认勾选项，归档与重排必须显式指定）。

### 4. 一键整合并更新册子（含旧版/新版分界）

「历史经验整合」卡的主按钮 **整合并更新册子**（`defilade action=sync`）一次做完三件事：

1. 把当前会话的历史抽成草稿；
2. 并入唯一的会话经验册（只追加新条目，升中位版本）；
3. 扫一遍整册并标注过时条目。

**旧版 / 新版**：第一次同步会在册子里写一条分界标记

```markdown
<!-- defilade:experience:cutoff 2026-12-11T05:07:58.061Z -->
## 新版 · 自 2026-12-11 05:07 起
```

标记以上是旧版——只留档，**不再参与检索、去重与标注**；标记以下是当前版本，之后所有追加都落在新版区。这样"插件与知识库更新前积累的经验"整体停用，更新后重新开始积累。

「整理过期条目」（`action=prune`）只扫新版区，命中行加行尾 `⚠ 已失效 · 不再启用：…` 或 `⚠ 已过时 · 不再启用：…`，幂等、改前备份。


历史经验整合卡里点「生成册子」：

- 库里**已有**会话经验册（文件名含「会话经验」）→ **并入**：只追加册内没有的条目，加一节 `## 追加 · <日期> · 会话 <id8>`，版本升中位（`2.0.0 → 2.1.0`），`> 更新` 改今天；重复条目计入 skipped
- 库里**没有** → 新建 `NN-会话经验.md`，标题 `# 会话经验（第 N 册）`，版本 1.0.0
- 两种情况都会把原草稿归档到 `digests/.promoted/`，并重建 README 索引
- 合并前把旧册复制到 `.defilade-backups/undo-<时间戳>/`；「撤销生成」带 `backupFile` 时**还原**到合并前，新建模式下则是移走该册

结果里会写明 `新增 N 条 / 跳过重复 M 条 / 标注待核对 K 条 / 版本 → X.Y.0`，同一批草稿重复点不会产生重复内容。

### 5. 过时内容的检索与标注

写入前和整理时都会拿草稿逐条比对当前知识库，三类会被拦下并标注（不静默丢弃）：

| 判据 | 说明 |
|---|---|
| 引用失效 | 条目里 `NN-xxx.md` 指向的文件已不存在（归档或改名） |
| 结论被修正 | 命中库内已知修正清单：`source_code` 反推、必须 patch 字节码、`resource_path` 恒空、`map_gen.gd` 路径、`override.cfg` 注入 autoload、靠反射猜签名 |
| 版本落后 | 条目提到的 `vX.Y.Z` 低于手册里的目标游戏版本 |

- 写入时：新条目进 `## 追加`，可疑条目进 `## 待核对 · <日期>`，每条带 `⚠ 原因`
- 整理存量：面板「整理过期条目」（`defilade action=prune`）扫描整册，给命中行加行尾 `⚠ 原因`，幂等（已标注的跳过），改前备份
- 两条路径的标注都不会删原文，确认后人工删或改

`fix` 方案里的项都**可执行**，勾选并二次确认后由插件真正改写文件（改前备份）。当前能自动修的：

| 原问题（`audit` kind） | 自动修复（`fix` kind） |
|---|---|
| `broken-link`：`[x](y.md)` 指向不存在的文件 | `fix-link`：按同名 / 同词干 / 标题匹配找到唯一候选，把链接改指过去 |
| `section-ref`：`第N册 §X` 但第 N 册没有 §X | `fix-section-ref`：找到真正含 §X 的册，把册号改对（`第14册 §1` → `第2册 §1`） |
| `title-number`：标题自称第 N 册，文件名是 M | `fix-title-number`：按文件名改标题尾部的册号 |
| `fence-unbalanced`：``` 数量为奇数 | `fix-fence`：文件末尾补闭合围栏 |
| `fence-quote`：代码块内混入 `> ` 引用行 | `fix-fence-quote`：把这些行移出围栏 |
| `broken-reference`：正文提到不存在的 `NN-x.md` | `fix-reference`：行尾加 HTML 注释标注失效（不删原文） |
| `index-ghost` / `unindexed`：索引块与实际目录不同步 | `rebuild-index`：按实际目录重写受管索引块 |
| `missing-version` / `missing-updated` | `add-version` / `add-updated`：补元数据行 |
| `unnumbered` | `renumber-file`：重命名为 `NN-<原名>`（默认不勾，需你确认） |
| `thin` | `archive-thin`：移入 `_archive/`（默认不勾） |

`duplicate-block`（跨册重复段落）与 `number-gap`（册号空洞）只列不自动改 —— 前者要人判断哪一份该留，后者要决定补号还是改引用。

每条仍附 1)2)3) 的处理步骤，想自己动手就按步骤来。

### 体检维度

| 检查 | 级别 |
|---|---|
| 链接存在性（正文与索引块内的 `](x.md)`） | warn |
| 跨册节号引用（`第N册 §X` 是否真在那一册） | warn |
| 标题册号 vs 文件名 | warn |
| 册号唯一性（排除 `NN-附-`） | warn |
| 册号连续性（1..max 的空洞） | info |
| 代码围栏配对、围栏内混入 `> ` 行 | warn / info |
| 跨册 3 行段落重复 | warn |
| 版本行、更新行、过短册、自我声明停用 | warn / info |
| 索引块漏登 / 死链 | info / warn |
| 落后全库最新进度（≥14 天） | info |

标题、`> 版本`、`> 更新` 的提取全部**跳过代码围栏** —— 代码块里的 `# 注释` 不会再被当成册子标题。






## 安装

```bash
dsh plugin --profile desktop add <本目录>
```

## 配置

| 变量 | 默认 | 说明 |
|---|---|---|
| `DEFILADE_KB` | 依次尝试 `<cwd>/defilade-kb`、`<cwd>/defilade-mod-kb`、`<默认工作区>/…`、`~/…` | 知识库目录 |
| `DEFILADE_CONFIG` | `~/.dsh/defilade-plugin/config.json` | 用户级配置：`knowledgeBase` / `workflows` / `inbox` |
| `DEFILADE_INBOX` | `<知识库同级>/defilade-inbox` | 草稿区（`digests/`、`capture-*.md`） |
| `DEFILADE_WORKFLOWS` | `<cwd>/defilade-workflows` | 工作流槽位根目录 |
| `DEFILADE_STATE` | `~/.dsh/defilade-plugin/state.json` | 激活表，无 BOM UTF-8；文件时间戳变化自动重读 |
| `seedAuto` | `true` | `config.json` 中可设 false，关闭首次安装自动生成基础库 |

本机 `~/.dsh/defilade-plugin/config.json`：

```json
{ "knowledgeBase": "D:\\deep\\defilade-mod-kb", "workflows": "D:\\deep\\defilade-workflows" }
```

## 随插件附带的游戏本体基础库

插件包内含 `seed/`：一套只讨论 Defilade 游戏本体、不含具体模组的基础知识库（8 册 + `manifest.json`）。内容为概念级、去标识化描述，不列脚本文件名、内部对象名、路径、常量名或代码片段。

- `01-手册.md` 导读、证据等级、阅读路径
- `02-引擎与运行环境.md` 引擎、导出形态、子系统规模
- `03-资源包与运行机制.md` 加密资源包、项目设置、字节码与反射
- `04-脚本与场景架构.md` 主场景与脚本架构
- `05-核心对象与数据契约.md` 主控、士兵、班、载具、弹药的概念性契约
- `06-联机协议与同步模型.md` 会话、消息类别、主键与同步
- `07-门禁地图与对局机制.md` 门禁分层、对局配置、地图生成、AI 层级
- `08-版本基线与差异.md` Demo 与 EA 版本特征和差异

行为：

- 其他用户首次安装，若本机没有任何候选知识库目录，会自动创建默认库并写入这 8 册
- 新建空知识库（`bootstrap mode=new`）会自动带入基础库
- 已有知识库目录不会被注入或覆盖；接管已有目录（`mode=adopt`）不写入基础库
- 手动补入：`defilade action=seed`（或 `POST /defilade/api/seed`），只对空库生效，已有文件时返回 `not-empty`
- `config.json` 设 `"seedAuto": false` 可关闭首次安装自动生成

已装库的身体体检结果：8 册、编号连续、0 warn / 0 info。

## 接口（Client ↔ Host，同源 cookie 鉴权）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/defilade/api/state?session=<id>` | 快照：激活表、知识库、册子、槽位、草稿列表 |
| POST | `/defilade/api/toggle` | `{session, enabled}`；开启时顺带生成草稿 |
| POST | `/defilade/api/digest` | `{session}` 重新整合该会话历史 |
| GET | `/defilade/api/audit` | 体检报告（结构 + 进度 + 陈旧 + 索引漂移） |
| GET | `/defilade/api/plan` | 修复方案（只读，不写盘） |
| POST | `/defilade/api/plan/apply` | `{items:[…]}` 备份后执行选中的方案项 |
| POST | `/defilade/api/digest/promote` | `{file?}` 草稿转正为编号册子 |
| POST | `/defilade/api/digest/promote/undo` | `{file}` 撤销生成 |
| POST | `/defilade/api/seed` | 向空知识库写入随包基础库；已有内容时返回 `not-empty` |
| GET | `/defilade/api/workflows` | 槽位列表 |
| POST | `/defilade/api/workflows/import` | `{path}` 导入目录 |
| POST | `/defilade/api/workflows/create` | `{id,title,entry}` 新建槽位 |
| POST | `/defilade/api/workflows/remove` | `{id}` 退役到 `.trash/` |

所有路由先过连接鉴权：新版 DSH 使用 `connection.admit()`（在局部注入 `connection` 与 `connection.authentication` 后调用），旧版 DSH 回退到 `connection.requestRejection()`；未授权按 401/403 拒绝。

界面文字在 `client.js` 的 `DICTIONARIES` 中（`en`、`zh`，另保留 `zh-CN` 别名）；`locale/*.json` 只用于插件元数据（标题与描述）。

## 更新

面板顶部有一张「更新」卡：打开面板就查一次 GitHub 的 latest Release，与本地 `package.json` 的版本比对。

| 动作 | 行为 |
|---|---|
| 检查更新 | `GET api.github.com/repos/<updateRepo>/releases/latest`；失败或限流时降级读 `raw.githubusercontent.com/<repo>/main/package.json`。结果缓存 10 分钟 |
| 下载 | 优先 Release 资产 `dsh-defilade-<v>.tgz`，没有则用 `codeload.github.com/.../refs/tags/v<v>` 的 tar.gz。落到 `~/.dsh/defilade-plugin/updates/<v>/`，解包后校验：`package.json` 版本等于目标、`index.js`/`client.js`/`cordis.patch.yml` 齐全，缺一项即删目录报错 |
| 安装 | 先把插件目录备份到 `~/.dsh/defilade-plugin/plugin-backups/plugin-<旧版>-<时间戳>/`（排除 `node_modules`、`.git`），再逐项替换文件。**需要二次确认** |
| 回滚 | 用最近一次备份还原 |

上限：包体积 5 MB，超时 20 s；全部走 https，仓库名限定 `owner/name`。

**link 安装的保护**：如果插件是 `link:` 方式装进 profile（开发目录），安装会覆盖源码，因此默认拒绝 —— 要在 `config.json` 里显式写 `"allowDevOverwrite": true`，且 `git status` 必须干净，否则拒绝并列出未提交文件。

配置项：

| 键 | 默认 | 说明 |
|---|---|---|
| `updateRepo` | `KoHcmaHmuH0610/dsh-defilade` | 更新来源仓库 |
| `updateAuto` | `true` | 打开面板时自动检查 |
| `allowDevOverwrite` | `false` | link 安装是否允许被更新覆盖 |

安装完成后：刷新页面加载新前端；host 半需要重载插件（或重启 DSH）才生效。

## 经验整合（取代早先的「会话经验册」）

结论先说：**不再有会话经验册**。经验不再堆进一本 `NN-会话经验.md`，而是读遍本机所有会话，按主题直接归入已有的册子。

### 会话从哪来

`~/.dsh/sessions/<工作区>/<uuid>/session.v4.jsonl.zstd`。这个文件是**多帧 zstd** 拼接，单帧解压只能拿到开头几百字节，必须扫 `28 B5 2F FD` 逐帧解。解析后取：

- `user/message` → `data.content[].text`
- `assistant/message` → `data.message.content[]`（丢弃 `reasoning`，`tool-call` 收敛成 `[tool:name]`）

解过一遍的会话按 `mtime:size` 缓存在 `~/.dsh/defilade-plugin/transcripts/`。

### 提炼成什么

按句切分，四类：

| 类别 | 判据 |
|---|---|
| `pitfall` 错误示范 | 失败 / 报错 / 崩溃 / 白屏 / 无效 / 踩坑 / 回退 … |
| `method` 方法论 | 流程 / 步骤 / 先…再 / 正确做法 / 规范 / 必须 / 统一走 … |
| `decision` 结论 | 结论 / 最终 / 定了 / 决定用 … |
| `fact` 事实 | 版本号、路径、文件名、命令、`§` |

硬过滤：Harness 注入的 `<system-reminder>`、`Current runtime context`、`<available_instructions>` 一类整段丢弃；不含 Defilade 领域词的句子丢弃；长度 16–160 字。各类有配额（错误示范 140 / 方法论 120 / 结论 80 / 事实 60），不让事实把经验挤掉。

### 归到哪一册

1. 先看主题词：注入 / 联机 / 翻译 / 安装器 / 排障 / 工程化 / 版本规则 / 玩法 / 世代 / 框架 → 直接指向对应册
2. 再按标题与章节词的 token 重合度兜底（阈值 0.1）
3. 都没命中 → 进「无归属」，同类 ≥3 条时建议新建册

同一 (册, 主题, 类别) 的分组合成一个新节，例如「注入 · 错误示范」，不会给每句话开一个小节。

### 过时与冲突

| 判定 | 处理 |
|---|---|
| 库里已有同一句（前 40 字命中） | `stale`，跳过 |
| 库里同一主题的册版本更高 | `stale`，报告写明被谁取代 |
| 同名小节但主题词不重合 | `conflict`，不写，留给人判断 |

### 写入

- 默认只给计划，`confirm` 才动文件
- 写前把被改的册备份到 `<知识库>/_archive/lessons-<时间戳>/`
- 每条写入带锚点 `<!-- dfl:lesson:<key> -->`，已写过的 key 记在 `~/.dsh/defilade-plugin/lessons.json`，重复执行不会重复加
- 写完重建 `README` 索引并立刻复检

### 退役旧册

库里若存在 `NN-会话经验*.md`，`action=migrate` 会：抽条 → 按同一套逻辑归册 → 原件复制到 `_archive/session-experience/` → 从库根移除。

## 体检：册间连接

`/defilade/api/connections` 与体检配套使用，回答「这本册和别的册是什么关系」：

- `orphan-book`：既不引用别人、也没被别人引用
- `topic-overlap`：两册的标题 + 章节词重合 ≥60%，建议合并或建立互引
- `broken-section-target`：写「第N册 §X」，但那册没有这一节
- 连接图统计：`hub` 枢纽册、边数、孤立册数

## 知识库从零开始：识别 / 生成 / 注入 / 整合

每台设备各有一套知识库，插件不上传、不同步、不读别人的库。新设备装好后面板显示「本机还没有知识库」，四步即可建起自己的库并接纳别人的库。

### 1. 识别本机已有知识（`detect`）

```bash
defilade action=detect                 # 扫当前目录 / 桌面 / 文档 / 用户目录
defilade action=detect root=D:/notes   # 只扫指定目录
```

扫描根默认包含 `DEFILADE_KB`、`config.knowledgeBase`、当前工作目录、`~/Documents`、`~/Desktop`、`~`（限深 2 层）。评分证据：`.md` 数量、`NN-名称.md` 命名、README 是否带索引、是否有 `> 版本 X.Y.Z`、总行数；`score ≥ 5` 判为知识库，其余标记为 `notes` / `repo-docs`。

### 2. 生成或采用知识库（`bootstrap`）

```bash
defilade action=bootstrap mode=new    path=D:/notes/my-kb   # 新建空库
defilade action=bootstrap mode=adopt  path=D:/notes/old-kb  # 接管已有目录
```

- `new`：若目录为空库，写入随包基础库（8 册），再补 `README.md`、`imports/`、`library.json`；若已有书则跳过基础库
- `adopt`：**不移动任何文件**，只补缺的 `01-手册.md`、重建 README 索引、写 `library.json`；编号与元数据漂移交给 `fix`
- 两种模式都会把 `knowledgeBase` 写进 `config.json`
- 手动补基础库：`defilade action=seed`

### 3. 注入别人的库（`import` / `export`）

```bash
defilade action=export target=D:/share/my-kb      # 别人：导出成可分发目录
defilade action=import source=D:/share/my-kb label="某某的库"   # 你：导入
```

来源支持目录、`.zip`、单个 `.md`，落在 `<知识库>/imports/<名称>-<hash8>/`，带 `manifest.json`（每个文件的 sha256/行数）与 `.readonly` 标记。单库上限 200 个文件 / 50 MB。**导入不改写本机册子一个字节**。

每次刷新面板会顺手做一遍检查：

- 目录里**一个文件都没有**的空壳 → 直接删除，记录写进 `imports/.cleanup.json`（含 slug、来源、删除时间、原因）
- 顶层没有 `.md`、但子目录里有 → 不删，列表显示「深层 N 个 .md」（这类整包导入的目录整合读不到顶层，需要重新整理成扁平结构）

### 4. 整合（`integrate`）

```bash
defilade action=integrate                      # 只出报告
defilade action=integrate confirm=true picks=[cluster-1,cluster-2]   # 执行选中的簇
```

报告按「标题相似 0.6 + 内容 2-gram 相似 0.4」把导入册与本机册配对（阈值 0.25），每簇给：

- `overlap` 与导入册重复的条目数
- `appendCount` 本机没有、可并入的条目数
- `conflictCount` 命中「已被本库修正的结论」的条目数（**只列不写**）
- 建议动作 `append` / `conflict` / `skip`

执行时有两种模式：

- **默认（只出报告）**：把涉及的源库整份归档到 `外部参考/<slug>/`，写一份 `_archive/integrate-<时间戳>/REPORT.md`，**不在知识库根目录生成任何新册**。报告按「建议并入的本地册 / 建议新建册 / 与你结论冲突 / 未产出条目的来册 / 原库索引」分节，供人或上层会话选择性融合。
- **`merge: true`（整段并入）**：按 `##` 章节整体追加，不逐行摘录。写入前备份到 `.defilade-backups/integrate-<时间戳>/`。

按章节切分是硬约束：一个块必须以原文的标题行开头，否则视为碎片，不写入。同一来源重复整合会被 `imports/.integrated.json` 记录，第二次只更新报告不重复追加。

### 隔离保证

| 位置 | 谁能写 |
|---|---|
| `<知识库>/*.md` | 只有本机（整合、经验并入、修复方案） |
| `<知识库>/imports/**` | 只有 `import` 写入一次，之后只读 |
| `<知识库>/.defilade-backups/` | 每次改动前自动备份，含 `undo-`、`integrate-` 两类 |

## 已知边界

- 开关只改「这一会话」的激活，不改 profile 清单、不写 BOM。
- 插件本体不含任何册子内容（知识库与插件分离）。
- 历史整合依赖会话处于运行中（活日志）；已关闭的会话读不到消息，会返回 `session-not-live`。
- 卸载后删掉 `~/.dsh/defilade-plugin/` 即可，其余不留痕迹。
