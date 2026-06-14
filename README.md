# DevTool — 本地开发助手

本机 Web 应用：Python FastAPI 后端 + 浏览器前端。在单一界面中管理项目、笔记、文件、Git 仓库、代码编辑、终端、软件启动、知识库与加密密码库。默认仅监听本机，适合个人或局域网内多账号使用。

## 功能概览

| 区域 | 功能 |
|------|------|
| **概览** | 当前用户、应用信息、服务器资源、客户帮助文档 |
| **项目区** | 笔记、文件、代码仓库、Code、ChatGPT、启动软件、终端 |
| **全局** | 知识库（用户级文档库）、密码库（加密账号） |

详细说明见 [`docs/user-guide.md`](docs/user-guide.md)（概览页也会渲染该文件）。

## 环境要求

- **操作系统**：Windows 10/11（终端 PTY 依赖 `pywinpty`）；部分功能在 Linux/macOS 上可用，但未全面测试
- **Python**：3.10 或更高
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

# 启动后端（同时提供 API 与前端静态资源）
python backend/main.py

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

## 配置说明

### `app_config.json`（项目根目录）

| 字段 | 说明 |
|------|------|
| `app_name` | 应用名称 |
| `version` | 版本号（关于页、健康检查） |
| `description` | 简介 |
| `author` / `homepage` / `repository` / `license` | 元信息 |
| `data_dir` | 用户数据根目录说明（实际路径见下文） |

### 环境变量（可选）

| 变量 | 说明 |
|------|------|
| `CURSOR_API_KEY` | 未在应用内配置时，Cursor SDK 可读取的系统级 Key（优先使用用户 `cursor.json` 内配置） |

### 客户帮助文档

- 路径：**`docs/user-guide.md`**
- 修改后刷新概览页即可更新（无需改前端）
- 亦可通过 API：`GET /api/help/user-guide`（需登录会话）

## 使用说明

1. **首次使用**：创建本地账号或导入配置 JSON；可为账号设置登录密码。
2. **项目**：侧栏顶部选择或 **+** 创建项目；笔记、终端、文件、仓库、Code 等按项目隔离。
3. **全局功能**：知识库、密码库与用户绑定，不随项目切换而丢失。
4. **设置**：点击侧栏左下角用户名 — 主题、字号、快捷键、账号备份等。
5. **语言**：侧栏左下角地球图标切换中文 / English。

### Code 页 Cursor 对话

1. 在 Code 页配置 Cursor API Key（对话栏连接区）。
2. 选择工作文件夹与对话模式（Agent / Plan / Ask 等）。
3. Key 在 [Cursor 控制台 → API Keys](https://cursor.com/dashboard) 获取。

### ChatGPT 页

在页面内配置 OpenAI 兼容 API（Key、模型等），配置保存在用户数据目录。

## 数据保存位置与格式

运行时数据默认在项目根目录下的 **`data/`**（已在 `.gitignore` 中忽略，不会进入 Git）。

```text
data/
├── .devtool_pepper          # 服务端 Pepper（加密 Cursor API Key 等，勿删）
└── users/
    ├── registry.json        # 用户注册表（id、昵称、密码哈希摘要）
    ├── sessions.json        # 登录会话 token
    └── {user_id}/           # 每个用户独立目录
        ├── projects.json    # 项目列表与配置
        ├── notes.json       # 笔记（Markdown 文本）
        ├── apps.json        # 启动软件列表
        ├── settings.json    # 用户级设置（遗留，部分已迁入 ui_state）
        ├── cursor.json      # Cursor API Key（加密）与对话偏好、会话 id
        ├── knowledge.json   # 知识库元数据（名称、路径）
        ├── knowledge/       # 新建知识库的默认文件目录
        ├── ui_state.json    # 界面状态（主题、侧栏、子标签、快捷键等）
        └── vault.enc        # 密码库（AES-256-GCM 加密二进制，非 JSON）
```

### 主要文件格式

**`registry.json`**

```json
{
  "users": [
    {
      "id": "uuid",
      "name": "显示名称",
      "created_at": "ISO8601",
      "password_hash": "pbkdf2_sha256$..." 
    }
  ]
}
```

**`projects.json`** — 项目数组：名称、颜色、路径、`config`（如默认终端 cwd、Cursor 文件夹列表等）。

**`notes.json`** — 笔记数组：`id`、`title`、`content`（Markdown）、时间戳。

**`apps.json`** — 软件项：`id`、`name`、`path`（exe 或文件夹）。

**`knowledge.json`**

```json
{
  "bases": [
    {
      "id": "uuid",
      "name": "知识库名称",
      "path": "绝对路径",
      "created_at": "..."
    }
  ]
}
```

**`ui_state.json`**

```json
{
  "version": 1,
  "global": {
    "theme": "dark",
    "font_size": "md",
    "hotkeys": { "...": "ctrl+b" },
    "active_page": "dashboard"
  },
  "projects": {
    "{project_id}": {
      "cursor.chat_history": [],
      "terminal_tabs": { ... }
    }
  }
}
```

**`vault.enc`** — 加密载荷，结构为 JSON 经 AES-GCM 加密后的二进制；解锁后条目含 `id`、`name`、`fields[]`（label/value）等。主密码 **不会** 明文写入磁盘。

### 配置备份与迁移

设置 → 账号信息 → **下载 JSON** 或 **复制到剪贴板**：导出项目、笔记、软件列表及 `vault.enc`（需配置密码）。导入时可覆盖同 ID 账号。

## 项目结构

```text
DevTool/
├── backend/           # FastAPI 服务
│   ├── main.py        # 入口、路由、静态资源
│   ├── user_manager.py
│   ├── project_manager.py
│   ├── cursor_agent.py
│   ├── terminal_pty.py
│   ├── file_preview.py
│   └── ...
├── frontend/          # 静态前端
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   └── vendor/xterm/  # 终端组件
├── docs/
│   └── user-guide.md  # 客户帮助（Markdown）
├── data/              # 运行时数据（自动创建）
├── app_config.json
├── requirements.txt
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
| GET | `/api/files/rich-preview` | 富文本预览 |
| POST | `/api/cursor/chat` | Cursor 对话（SSE） |
| GET | `/api/knowledge/bases` | 知识库列表 |

完整路由见 `backend/main.py`。请求需携带头 `X-DevTool-Session`（登录后由前端自动附加）。

## 依赖说明（节选）

| 包 | 用途 |
|----|------|
| `fastapi` / `uvicorn` | Web 服务 |
| `cursor-sdk` | Code 页本地 Agent |
| `pywinpty` | Windows 终端 PTY |
| `cryptography` | 密码库与 Key 加密 |
| `mammoth` / `openpyxl` 等 | 文件预览 |

## 安全提示

- 命令与终端具有 **与启动 Python 的用户相同的系统权限**，请仅在可信环境使用。
- 默认绑定 `127.0.0.1`；需局域网访问时使用 `python backend/main.py -l`（绑定 `0.0.0.0`）。
- 定期备份 `data/users/`；密码库丢失主密码将无法解密 `vault.enc`。

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。
