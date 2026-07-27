# DevTool

**定位**：面向开发者与本机用户的 **本地开发工作台** —— 不是服务器运维面板，也不是完整 IDE。把日常分散在终端、资源管理器、Git 客户端、笔记与 AI 工具里的操作，收拢到同一套桌面窗口；数据保存在本机。

**与 Velis 的关系**：DevTool 以 **Velis 的 Steam DLC**（包名 `dev_tool`，Steam DLC AppID `3367080`）发布。本仓库通常作为 Velis 的 Git 子模块（`dev-tool/`）开发。

| 职责 | 由谁负责 |
|------|----------|
| 安装 / 卸载 / 启停 / Steam 权益校验 | **Velis**（`src-tauri` 内 `devtool_launcher` + DLC 状态） |
| 工作台 UI 与业务功能 | **DevTool**（WebView2 壳 + FastAPI 后端） |
| 账号体系 / 中心服务器 | **已移除**；不再有独立登录/注册或 `center_server` |

由 Velis 启动时注入 `VELIS_STEAM_ID_64` / 昵称 / 头像，并写入鉴权文件；DevTool 经 `POST /api/steam/session` 建会话，**无登录页**。数据落在：

| 场景 | 路径 |
|------|------|
| 有 Steam ID（Velis 注入） | `%APPDATA%\Velis\{64BitSteamID}\DevTool` |
| 无 Steam（本地开发） | `%APPDATA%\Velis\Development\DevTool` |

客户向帮助见 [`docs/user-guide.md`](docs/user-guide.md)（应用内「帮助」也会渲染该文件）。

## 目录

- [界面布局](#界面布局)
- [功能概览](#功能概览)
- [Velis DLC 生命周期](#velis-dlc-生命周期)
- [环境要求](#环境要求)
- [开发安装与启动](#开发安装与启动)
- [数据目录](#数据目录)
- [配置说明](#配置说明)
- [使用说明](#使用说明)
- [打包](#打包)
- [项目结构](#项目结构)
- [常用 API](#常用-api节选)
- [依赖与安全](#依赖说明节选)
- [更新记录](#更新记录)

## 界面布局

桌面端为 **无边框 WebView2 窗口**，视觉与交互对齐 Velis（主题、标题栏、壁纸、字体等可共用 Velis 资源）。

```text
┌─────────────────────────────────────────────────────────────────┐
│ [图标 DevTool] [☰] ········· 拖动区 ······· [头像 昵称] [钉][─][□][×] │  ← 自定义标题栏
├──────────────┬──────────────────────────────────────────────────┤
│ 项目选择 / + │                                                  │
│──────────────│                                                  │
│ 启动台       │              主内容区（当前页面）                 │
│ 看板         │                                                  │
│ 笔记         │                                                  │
│ 文件         │                                                  │
│ Code         │                                                  │
│ 代码仓库     │                                                  │
│ 终端         │                                                  │
│──────────────│                                                  │
│ 数据库       │                                                  │
│ 网络助手     │                                                  │
│ Everything   │                                                  │
│──────────────│                                                  │
│ 知识库       │                                                  │
│ 密码库       │                                                  │
│──────────────│                                                  │
│ （侧栏可收起）│                                                  │
└──────────────┴──────────────────────────────────────────────────┘
```

### 标题栏

| 元素 | 作用 |
|------|------|
| **品牌（图标 + DevTool）** | 打开「关于」弹窗（名称 / 版本 / 开发者） |
| **☰ 主菜单** | 设置、帮助、关于、退出 |
| **头像 / 昵称** | 打开设置（Steam 会话用户） |
| **置顶 / 最小化 / 最大化 / 关闭** | 窗口控制（置顶在最小化左侧） |

浏览器直接访问后端时，自定义标题栏隐藏，可用侧栏底部入口打开设置。

### 侧栏（自上而下）

| 分区 | 页面 | 说明 |
|------|------|------|
| **顶栏** | 项目切换 | 选择或 **+** 创建项目；笔记 / 文件 / 仓库 / Code / 终端等按项目隔离 |
| **项目区** | 启动台、看板、笔记、文件、Code、代码仓库、终端 | 依赖当前项目（无项目时部分入口受限） |
| **工具区** | 数据库、网络助手、Everything | 相对独立的本机工具 |
| **个人区** | 知识库、密码库 | 绑定当前 Steam 用户，不随项目切换丢失 |

侧栏可沿右缘收起/展开。导航项支持拖拽排序（部分固定项如启动台除外）。

### 设置

主菜单或头像打开设置，仅保留三个标签：

| 标签 | 内容 |
|------|------|
| **个性化** | 主题（Velis / 高对比度）、字体（可与 Velis 共用 `fonts/`）、字号、背景图与通透度/模糊 |
| **全局设置** | 退出确认、自动备份、局域网 PIN/白名单、界面缓存 |
| **快捷键** | 分类查看与录制快捷键 |

已移除设置中的「账户信息」「关于」标签；关于改由标题栏品牌 / 主菜单打开。

### 启动与帮助

- 启动时显示鉴权 splash（校验 Velis 写入的 `steam-entitlement.json`），通过后进入主界面。
- **帮助**：主菜单 → 帮助，全页渲染 `docs/user-guide.md`。

## 功能概览

| 区域 | 功能 |
|------|------|
| **概览** | 问候语、后端健康状态、应用信息（`app_config.json`） |
| **项目区** | 启动台、看板、笔记（Markdown）、文件（含瀑布流）、Code（Cursor Agent）、代码仓库（Fetch/Pull/Push）、终端 |
| **工具** | 数据库管理、网络助手、Everything 搜索 |
| **个人** | 知识库、密码库（AES 加密） |
| **身份** | Steam 单用户（Velis 鉴权）；无独立账号体系 / 无中心服务器 |

已移除：中心服务器、登录注册页、意见反馈、ChatGPT 页、此电脑 / 任务管理器 / 图库、嵌入式 VS Code 等。

## Velis DLC 生命周期

Velis 拥有 DevTool 伴生进程的完整生命周期（实现见 Velis 仓库 `src-tauri/src/devtool_launcher.rs`）：

| 事件 | Velis 行为 |
|------|------------|
| **拥有 / 启用 DLC** | 写入鉴权缓存、配置开始菜单启动项、标记 `configured`，可从标题栏图标启动 |
| **启动** | 注入 Steam 环境变量，拉起 DevTool 启动器 / 后端（默认 `http://127.0.0.1:55555`） |
| **关闭** | 随用户退出窗口或由 Velis 侧停止伴生进程 |
| **未拥有 / 禁用 DLC** | 停止进程、移除开始菜单与相关 AppData 安装痕迹、清除 `configured` |

鉴权缓存路径：

```text
%APPDATA%/Velis/{steamId64|Development}/DevTool/steam-entitlement.json
```

建议将该 `DevTool/` 目录排除出 Steam Auto-Cloud，避免鉴权快照被云同步覆盖。

本地开发可直接 `python backend/main.py`，无需 Steam；无 `VELIS_STEAM_ID_64` 时数据落在 `Development` 目录。

## 环境要求

- **操作系统**：Windows 10/11（终端 PTY 依赖 `pywinpty`；正式作为 Velis DLC 的目标平台）
- **Python**：3.10+（源码开发）；便携/打包版内嵌 Python
- **Node.js**：Code 页使用 Cursor SDK 本地对话时需要
- **运行壳**：打包桌面端为 WebView2；开发时也可用浏览器访问后端

## 开发安装与启动

```bash
# 在 Velis 仓库内（子模块）或独立克隆本仓库
cd dev-tool   # 或 DevTool 根目录

python -m venv .venv
.venv\Scripts\activate          # Windows
pip install -r requirements.txt

python backend/main.py
# 或: start-backend.bat

# 局域网监听（0.0.0.0）
python backend/main.py -l
```

成功后终端显示：

```text
DevTool: http://127.0.0.1:55555
```

由 Velis 启动时会注入：`VELIS_STEAM_ID_64` / `VELIS_STEAM_PERSONA_NAME` / `VELIS_STEAM_AVATAR_URL`。

历史端口 `29173`、`8765` 已废弃，当前默认 **`55555`**。修改 `app_config.json` 后需 **重启后端**。

## 数据目录

| 变量 | 说明 |
|------|------|
| `VELIS_STEAM_ID_64` | Steam 64 位 ID（数据子目录名） |
| `VELIS_STEAM_PERSONA_NAME` | 显示名 |
| `VELIS_STEAM_AVATAR_URL` | 头像 URL 或 data URL |
| `DEVTOOL_DATA_DIR` / `VELIS_DEVTOOL_DATA_DIR` | 覆盖 DevTool 数据根目录 |
| `DEVTOOL_PACKAGED` | `1` 表示便携/生产部署 |

### 客户端数据组织

按 **用户** 与 **项目** 两级组织（`data/` 已在 `.gitignore`）：

| 范围 | 内容 |
|------|------|
| **用户级** | 知识库、密码库、Cursor API Key、主题/快捷键/壁纸等 UI 状态 |
| **项目级** | 笔记、启动软件、仓库配置、Code 文件夹、终端/文件子标签、Cursor 会话 |

```text
data/
├── .devtool_pepper
├── backup_config.json       # 可选：自动备份
├── lan_access.json          # 可选：局域网 PIN / 白名单
└── users/
    ├── registry.json
    ├── sessions.json
    └── {user_id}/
        ├── account.json
        ├── projects.json
        ├── ui_state.json
        ├── cursor.json
        ├── knowledge.json / knowledge/
        ├── vault.enc
        ├── icons/
        └── projects/{project_id}/
            ├── notes.json
            ├── apps.json
            └── cursor_sessions.json
```

升级时后端会将旧版扁平文件迁移到上述结构。请定期备份 `%APPDATA%\Velis\{SteamID|Development}\DevTool\`；密码库主密码丢失将无法解密 `vault.enc`。

<details>
<summary>主要 JSON 字段（点击展开）</summary>

- **`account.json`**：`active_project_id`、`data_layout_version` 等  
- **`projects.json`**：项目列表与 `config`（`git_repos`、`cursor_folders`、`default_cwd`…）  
- **`projects/{id}/notes.json`**：Markdown 笔记  
- **`ui_state.json`**：`global` + `projects.{id}` 分桶  
- **`vault.enc`**：加密载荷；主密码不落盘明文  

</details>

## 配置说明

### `app_config.json`

| 字段 | 说明 |
|------|------|
| `app_name` / `version` | 应用名与版本（关于弹窗、健康检查、打包写入） |
| `description` / `author` / … | 元信息 |
| `data_dir` | 说明性字段；实际路径见 [数据目录](#数据目录) |

### 其他

| 项 | 说明 |
|----|------|
| `CURSOR_API_KEY` | 系统级 Cursor Key（优先用用户 `cursor.json`） |
| `docs/user-guide.md` | 客户帮助；`GET /api/help/user-guide` |

## 使用说明

1. **正式用户**：在 Steam 拥有 Velis + DevTool DLC → 打开 Velis → 标题栏 DevTool 图标启动。  
2. **开发者**：本地起后端，或由 Velis 开发构建联调子模块。  
3. **项目**：侧栏选择或创建项目后，再使用笔记 / 终端 / 文件 / 仓库 / Code。  
4. **设置**：标题栏头像或 ☰ → 设置。  
5. **语言**：首次可由 Velis 鉴权文件中的 `locale` 种子；之后 DevTool 与 Velis 各自独立保存。

### Code（Cursor）

1. 配置 Cursor API Key。  
2. 选择工作文件夹与模式（Agent / Plan / Ask 等）。  
3. Agent 执行中可排队消息；可取消当前任务。  
4. Key：[Cursor Dashboard → API Keys](https://cursor.com/dashboard)。

### 文件 / 启动台 / 仓库 / 终端

- 文件：详细信息 / 图标 / 缩略图 / 瀑布流；支持目录内文件名搜索。  
- 启动台：快捷入口、本机软件、自定义按钮。  
- 仓库：侧栏 Fetch / Pull / Push（需本机 Git 凭据）。  
- 终端：xterm.js + Windows PTY；可选 WebGL。

## 打包

面向 Windows x64 的客户端打包（内嵌 Python，可选 Inno Setup）：

```powershell
.\package.bat
# 或
powershell -ExecutionPolicy Bypass -File packaging\package.ps1 -Version 0.1.0
```

| 输出 | 路径 |
|------|------|
| 便携版 | `dist/DevTool-{version}-win64/` |
| 安装包（可选） | `dist/DevTool-{version}-setup.exe` |

桌面壳为 `packaging/launcher`（WebView2）。**Steam 分发与安装卸载以 Velis DLC 流程为准**；独立 `package.bat` 主要用于开发构建与便携调试。

便携目录要点：`python/`、`backend/`、`frontend/`、`docs/`、`app_config.json`、启动脚本。用户数据仍写入 Velis 用户目录（或打包约定的 AppData），**不**打进安装包。

## 项目结构

```text
dev-tool/                 # Velis 子模块路径；独立仓库亦可
├── backend/              # FastAPI
├── frontend/             # 静态前端 + WebView2 页面
├── docs/user-guide.md
├── packaging/            # 便携构建、Inno、WebView2 启动器
├── app_config.json
├── requirements.txt
├── package.bat
├── CHANGELOG.md
└── README.md
```

Velis 侧相关代码（不在本仓库）：

- `src-tauri/src/devtool_launcher.rs` — 启停 / 安装卸载 / 鉴权写入  
- `src/api/devtool.ts`、`TitleBar` DevTool 入口  
- `src/types/dlc.ts` — `DLC_PACKAGE_DEV_TOOL`、`DEV_TOOL_STEAM_DLC_APP_ID`

## 常用 API（节选）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查 |
| GET | `/api/app-config` | 应用配置 |
| GET | `/api/help/user-guide` | 帮助 Markdown |
| POST | `/api/steam/session` | Steam 鉴权建会话 |
| GET | `/api/users/me` | 当前用户 |
| GET | `/api/files?path=` | 列目录 |
| POST | `/api/cursor/chat` | Cursor 对话（SSE） |
| POST | `/api/projects/{id}/git/fetch` | Git fetch |

完整路由见 `backend/main.py`。前端自动附加 `X-DevTool-Session`。登录/注册/中心相关旧接口返回 **410**。

局域网非本机访问时，可选 PIN 门控；终端与文件均在 **服务端进程** 所在机器执行。

## 依赖说明（节选）

| 包 | 用途 |
|----|------|
| `fastapi` / `uvicorn` | Web 服务 |
| `cursor-sdk` | Code 页本地 Agent |
| `pywinpty` | Windows 终端 PTY |
| `cryptography` | 密码库与 Key 加密 |

## 安全提示

- 命令与终端权限等同启动进程的系统用户，仅在可信环境使用。  
- 默认绑定 `127.0.0.1`；`-l` 绑定 `0.0.0.0` 时请配合 PIN / 白名单。  
- 无公网级加固；不适合直接暴露到公网。

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。
