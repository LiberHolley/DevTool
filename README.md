# DevTool

**定位**：面向开发者与本机用户的 **本地开发工作台** —— 不是服务器运维面板（如宝塔），也不是完整 IDE。DevTool 把日常开发中分散在终端、资源管理器、Git 客户端、笔记与 AI 工具里的操作，收拢到一个浏览器界面；数据保存在本机，默认仅服务自己或局域网内的小团队。

**简介**：DevTool 是 Python FastAPI 后端 + 浏览器前端的 Web 应用。作为 **Velis 子模块** 时，使用 Steam 单用户（由 Velis 注入 `VELIS_STEAM_ID_64` / 昵称 / 头像），全部可保存数据落在 `%APPDATA%/Velis/{64BitSteamID}/DevTool`。独立开发时可无 Steam 环境，数据落在 `%APPDATA%/Velis/Development/DevTool`。

详细功能说明见 [`docs/user-guide.md`](docs/user-guide.md)（概览页也会渲染该文件）。

## 目录

- [功能概览](#功能概览)
- [环境要求](#环境要求)
- [安装与启动](#安装与启动)
- [数据目录](#数据目录)
- [配置说明](#配置说明)
- [使用说明](#使用说明)
- [打包与发布](#打包与发布)
- [项目结构](#项目结构)
- [常用 API](#常用-api节选)
- [依赖与安全](#依赖说明节选)
- [Steam 单用户与局域网](#steam-单用户与局域网)
- [更新记录](#更新记录)

## 功能概览

| 区域 | 功能 |
|------|------|
| **概览** | 当前用户、应用信息、服务器资源、客户帮助文档 |
| **项目区** | 笔记、文件（含瀑布流）、代码仓库（Fetch/Pull/Push）、Code、启动台、终端 |
| **全局** | 知识库、密码库、ChatGPT、数据库、网络助手、Everything |
| **账号** | Steam 单用户（Velis 鉴权文件启动，无登录页） |

## 环境要求

- **操作系统**：Windows 10/11（终端 PTY 依赖 `pywinpty`）；部分功能在 Linux/macOS 上可用，但未全面测试
- **Python**：3.10 或更高（源码开发）；便携版内嵌 Python，用户无需安装
- **Node.js**：使用 Code 页 Cursor SDK 本地对话时需要（SDK 桥接）
- **浏览器**：Chrome、Edge 等现代浏览器（推荐 Chromium 内核）

## 安装与启动

```bash
# 进入项目根目录
cd DevTool

# 建议虚拟环境
python -m venv .venv
.venv\Scripts\activate          # Windows
# source .venv/bin/activate     # Linux/macOS

# 安装依赖
pip install -r requirements.txt

# 启动 DevTool 后端（API + 前端）
python backend/main.py
# 或: start-backend.bat

# 由 Velis 启动时会注入：
#   VELIS_STEAM_ID_64 / VELIS_STEAM_PERSONA_NAME / VELIS_STEAM_AVATAR_URL

# 允许局域网访问（监听 0.0.0.0）
python backend/main.py -l
```

启动成功后终端会显示：

```text
DevTool: http://127.0.0.1:55555
```

使用 `-l` 时还会显示本机局域网地址，例如 `http://192.168.x.x:55555`。同网段设备用该地址访问；若无法连接，请在 Windows 防火墙中放行 TCP **55555**。

在浏览器打开上述地址。若端口被占用，程序会尝试结束本机上旧的 DevTool 进程后重新绑定。

**历史端口**：`29173`、`8765` 为旧版本默认端口，当前默认 **`55555`**。

修改应用名称、版本等：编辑根目录 `app_config.json` 后 **重启后端**。

## 数据目录

所有可保存项（项目、笔记、知识库、密码库、UI 状态等）统一保存在 **Velis 用户目录** 下：

| 场景 | 路径 |
|------|------|
| 有 Steam ID（Velis 注入） | `%APPDATA%\Velis\{64BitSteamID}\DevTool` |
| 无 Steam（本地开发） | `%APPDATA%\Velis\Development\DevTool` |

可用环境变量：

| 变量 | 说明 |
|------|------|
| `VELIS_STEAM_ID_64` | Steam 64 位 ID（决定数据子目录名） |
| `VELIS_STEAM_PERSONA_NAME` | 显示名 |
| `VELIS_STEAM_AVATAR_URL` | 头像 URL 或 data URL |
| `DEVTOOL_DATA_DIR` / `VELIS_DEVTOOL_DATA_DIR` | 直接覆盖 DevTool 数据根目录 |
| `DEVTOOL_PACKAGED` | 设为 `1` 表示便携/生产部署 |

> **打包版首次运行**：若安装目录内残留旧的 `data/` 且用户数据目录为空，会自动迁移到上表路径。

### DevTool 客户端目录结构

客户端 `data/` 已在 `.gitignore` 中忽略。数据按 **账号** 与 **项目** 两级组织：

| 范围 | 内容 |
|------|------|
| **账号级（全局）** | 知识库、密码库、ChatGPT（API Key + 对话历史）、Cursor API Key、界面主题/快捷键 |
| **项目级** | 笔记、启动软件、代码仓库配置、Code 文件夹、终端/文件子标签、Cursor 对话历史与会话 |

```text
data/
├── .devtool_pepper          # 服务端 Pepper（加密 API Key 等，勿删）
├── backup_config.json       # 自动备份配置（可选）
├── lan_access.json          # 局域网访问配置（可选）
└── users/
    ├── registry.json        # 用户注册表
    ├── sessions.json        # 登录会话 token
    └── {user_id}/           # 每个用户独立目录
        ├── account.json     # 账号偏好（当前项目 id 等）
        ├── projects.json    # 项目列表与配置（git_repos、cursor_folders、default_cwd…）
        ├── ui_state.json      # 界面状态（global + projects/{id}/ 分桶）
        ├── chatgpt.json       # ChatGPT API Key（加密）、模型、对话 history
        ├── cursor.json        # Cursor API Key（加密）、默认 mode/model
        ├── knowledge.json     # 知识库元数据
        ├── knowledge/         # 新建知识库的默认文件目录
        ├── vault.enc          # 密码库（AES-256-GCM 加密）
        ├── icons/             # 应用图标缓存
        └── projects/
            └── {project_id}/
                ├── notes.json           # 该项目下的笔记
                ├── apps.json            # 该项目下的启动软件列表
                └── cursor_sessions.json # Code 页 Agent 会话 id（按工作目录）
```

首次登录或升级后，后端会自动将旧版扁平文件（如根目录 `notes.json`、`apps.json`、`settings.json`）**迁移**到上述结构，并将原文件重命名为 `*.bak`。

<details>
<summary>主要 JSON 格式（点击展开）</summary>

**`account.json`**

```json
{
  "active_project_id": "uuid",
  "data_layout_version": 2,
  "migrated_at": "ISO8601"
}
```

**`projects.json`** — 项目数组：名称、颜色、路径、`config`（如 `git_repos`、`cursor_folders`、`default_cwd` 等）。

**`projects/{id}/notes.json`** — 笔记数组：`id`、`title`、`content`（Markdown）、时间戳。

**`chatgpt.json`** — 加密的 `api_key_enc`、`model`、`history`（对话消息数组）。

**`ui_state.json`** — `version`、`global`（主题、快捷键、当前页等）、`projects.{id}`（各子页状态）。

**`vault.enc`** — 加密载荷；主密码 **不会** 明文写入磁盘。

</details>

**配置备份与迁移**：设置 → 账号信息 → **下载 JSON** 或 **复制到剪贴板**，可导出项目、笔记/软件、知识库、ChatGPT/Cursor 配置及 `vault.enc`（需配置密码）。导入时可覆盖同 ID 账号。

定期备份 **`data/users/`**（便携版为 `%LOCALAPPDATA%\DevTool\data\users\`）；密码库丢失主密码将无法解密 `vault.enc`。


## 配置说明

### `app_config.json`（项目根目录）

| 字段 | 说明 |
|------|------|
| `app_name` | 应用名称 |
| `version` | 版本号（关于页、健康检查；客户端打包时写入） |
| `description` | 简介 |
| `author` / `homepage` / `repository` / `license` | 元信息 |
| `data_dir` | 说明性字段，实际路径见 [数据目录](#数据目录) |

### 环境变量（可选）

| 变量 | 说明 |
|------|------|
| `CURSOR_API_KEY` | 未在应用内配置时，Cursor SDK 可读取的系统级 Key（优先使用用户 `cursor.json` 内配置） |

### 客户帮助文档

- 路径：**`docs/user-guide.md`**
- 修改后刷新概览页即可更新（无需改前端）
- 亦可通过 API：`GET /api/help/user-guide`（需登录会话）

## 使用说明

1. **首次使用**：由 Velis 写入鉴权文件后启动 DevTool；前端自动建立 Steam 会话，无需登录页。
2. **项目**：侧栏顶部选择或 **+** 创建项目；笔记、终端、文件、仓库、Code 等按项目隔离。
3. **全局功能**：知识库、密码库与用户绑定，不随项目切换而丢失。
4. **设置**：点击侧栏左下角用户名 — 主题、字号、快捷键、账号备份等。
5. **语言**：侧栏左下角地球图标切换中文 / English。

### Code 页 Cursor 对话

1. 在 Code 页配置 Cursor API Key（对话栏连接区）。
2. 选择工作文件夹与对话模式（Agent / Plan / Ask 等）。
3. Agent 执行中可继续发送消息，会进入**消息队列**按顺序执行；可单独移除队列项或停止当前任务。
4. 资源管理器支持**文件名搜索**；对话栏可查看 **Context Usage** 估算占比。
5. Key 在 [Cursor 控制台 → API Keys](https://cursor.com/dashboard) 获取。

### 文件浏览

- 视图模式：详细信息、中等图标、缩略图、**瀑布流**（多列等宽，图片按原始比例排列）。
- 目录列表自动隐藏 `desktop.ini`、`Thumbs.db` 等系统杂项。
- 支持在当前目录下按文件名搜索（Code 页资源管理器与文件 API 共用后端搜索）。

### 启动台

- **快捷启动**：项目终端、Code、文件、仓库、在资源管理器中打开项目目录。
- **我的软件**：扫描或手动添加本地程序。
- **自定义按钮**：一键打开指定目录终端、启动程序/文件夹或跳转到应用内页面。

### 代码仓库 / 终端 / ChatGPT

- 侧栏 **Fetch / Pull / Push** 对应当前选中仓库的 Git 远程操作（需本机已配置 remote 与凭据）。
- 终端基于 xterm.js，可选 **WebGL** 渲染；PTY 针对 Windows / PSReadLine 做了合并与批量优化。
- ChatGPT 页在页面内配置 OpenAI 兼容 API，配置保存在用户 `data/` 目录。

## 打包与发布

项目提供 **DevTool 客户端** 打包流程（内嵌 Python 便携版，可选 Inno Setup），目标机器 **无需** 单独安装 Python。

| 产物 | 入口脚本 | 支持平台 | 版本写入 |
|------|----------|----------|----------|
| **DevTool 客户端** | `package.bat` | Windows x64 | `app_config.json` → `version` |

### 打包机环境

| 工具 | 说明 |
|------|------|
| Windows 10/11 x64 | 必须 |
| PowerShell 5.1+ | 系统自带 |
| 网络 | 下载 Python embed 与 pip 包 |
| Inno Setup 6（可选） | 生成 `.exe` 安装程序 |

构建脚本默认 **Python 3.11.9 embed**。手动指定客户端版本与 Python：

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build-portable.ps1 -PythonVersion 3.12.7 -Version 0.1.0
```

### DevTool 客户端（Windows）

在项目根目录双击 **`package.bat`**，或在 PowerShell 中：

```powershell
cd D:\Work\DevTool
.\package.bat
```

按提示输入 **版本号**（例如 `0.1.0`）。非交互：

```powershell
powershell -ExecutionPolicy Bypass -File packaging\package.ps1 -Version 0.1.0
```

加 `-SkipInstaller` 可跳过 Inno Setup。

| 输出 | 路径 |
|------|------|
| 便携版目录 | `dist/DevTool-{version}-win64/` |
| 安装程序（已装 Inno Setup 6 时） | `dist/DevTool-{version}-setup.exe` |

便携版目录结构：

```text
dist/DevTool-0.1.0-win64/
├── python/                 # 嵌入式 Python + 依赖
├── backend/
├── frontend/
├── docs/
├── app_config.json
├── start-devtool.bat       # 本机访问
├── start-devtool-lan.bat   # 局域网模式
└── BUILD_INFO.txt
```

- 双击 **`start-devtool.bat`** 启动；**`start-devtool-lan.bat`** 为局域网模式。
- 用户数据写入 **`%LOCALAPPDATA%\DevTool\data`**（首次运行自动创建；打包时 **不包含** 开发机 `data/`）。


## 项目结构

```text
DevTool/
├── backend/              # FastAPI 服务
├── frontend/             # 静态前端
├── docs/user-guide.md    # 客户帮助
├── packaging/            # 构建脚本、启动脚本、Inno Setup / WebView2 壳
├── app_config.json
├── requirements.txt
├── package.bat           # 一键打包
├── CHANGELOG.md
└── README.md
```

## 常用 API（节选）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查 |
| GET | `/api/app-config` | 应用配置 |
| GET | `/api/help/user-guide` | 客户帮助 Markdown |
| GET | `/api/users/me` | 当前用户 |
| GET | `/api/system/stats` | 服务器硬件与占用 |
| GET | `/api/files?path=` | 列出目录 |
| GET | `/api/files/search?path=&q=` | 当前目录下按文件名搜索 |
| POST | `/api/cursor/chat` | Cursor 对话（SSE） |
| POST | `/api/projects/{id}/git/fetch` | Git fetch |

完整路由见 `backend/main.py`。请求需携带头 `X-DevTool-Session`（Steam 会话建立后由前端自动附加）。会话入口：`POST /api/steam/session`（校验 Velis 鉴权文件）。

## 依赖说明（节选）

| 包 | 用途 |
|----|------|
| `fastapi` / `uvicorn` | Web 服务 |
| `cursor-sdk` | Code 页本地 Agent |
| `pywinpty` | Windows 终端 PTY |
| `cryptography` | 密码库与 Key 加密 |

## 安全提示

- 命令与终端具有 **与启动 Python 的用户相同的系统权限**，请仅在可信环境使用。
- 默认绑定 `127.0.0.1`；需局域网访问时使用 `python backend/main.py -l`（绑定 `0.0.0.0`）。
- 定期备份 `%APPDATA%\Velis\{SteamID|Development}\DevTool\`。

## Steam 单用户与局域网

DevTool 现为 **Steam / Velis 单用户**：由 Velis 写入鉴权文件后启动，前端调用 `POST /api/steam/session` 建会话，**无登录/注册页**。局域网 PIN 门控仍可用于限制非本机访问。

| 能力 | 说明 |
|------|------|
| Steam 会话 | 校验 `%APPDATA%/Velis/.../DevTool/steam-entitlement.json` 后自动建会话 |
| 局域网 PIN | 非本机访问时可要求 PIN |
| 局域网远程提示 | 非本机访问时顶部横幅提醒：终端/文件在 **服务端** 执行 |

**尚未支持**：在访问者本机执行终端/命令、公网级安全、全模块实时协同与自动合并。

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。
