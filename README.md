# DevTool

**定位**：面向开发者与本机用户的 **本地开发工作台** —— 不是服务器运维面板（如宝塔），也不是完整 IDE。DevTool 把日常开发中分散在终端、资源管理器、Git 客户端、笔记与 AI 工具里的操作，收拢到一个浏览器界面；数据保存在本机，默认仅服务自己或局域网内的小团队。

**简介**：DevTool 是 Python FastAPI 后端 + 浏览器前端的 Web 应用。按 **项目** 管理笔记、文件浏览、Git 仓库、内置 Code 编辑与终端、软件快捷启动；按 **账号** 提供知识库、加密密码库、ChatGPT / Cursor 对话等全局能力。支持多用户与局域网访问，适合 Windows 个人开发机或内网共享一台工作机，无需安装 Nginx、数据库等服务器组件。

## 功能概览

| 区域 | 功能 |
|------|------|
| **概览** | 当前用户、应用信息、服务器资源、客户帮助文档 |
| **项目区** | 笔记、文件（含瀑布流）、代码仓库（Fetch/Pull/Push）、Code、启动台、终端 |
| **全局** | 知识库、密码库、ChatGPT、数据库、网络助手、Everything、此电脑、任务管理器 |
| **中心服务** | 在线注册/登录、头像、反馈、通知（需单独部署 `center_server`） |

在线账号需连接 **中心服务器**（默认 `http://127.0.0.1:55666`，配置见 `backend/central_config.py`）。开发时分别运行 `start-center-server.bat` 与 `start-backend.bat`。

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

```bash
# 启动 DevTool 后端（API + 前端）
python backend/main.py

# 启动中心服务器（在线注册、头像、反馈等）
python center_server/main.py

# 或使用根目录脚本（Windows）
# start-backend.bat
# start-center-server.bat
```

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

1. **首次使用**：创建本地账号并登录；登录后可在设置 → 配置备份中导入 JSON。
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

### 代码仓库

侧栏提供 **Fetch / Pull / Push**，对应当前选中仓库执行 Git 远程操作（需本机已配置 remote 与凭据）。

### 终端

- 基于 xterm.js，可选 **WebGL** 渲染以提升大量输出时的流畅度。
- PTY 读写针对 Windows / PSReadLine 等场景做了合并与批量优化。

### ChatGPT 页

在页面内配置 OpenAI 兼容 API（Key、模型等），配置保存在用户数据目录。

## 数据保存位置与格式

运行时数据默认在项目根目录下的 **`data/`**（已在 `.gitignore` 中忽略，不会进入 Git）。

数据按 **账号** 与 **项目** 两级组织：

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

### 主要文件格式

**`account.json`**

```json
{
  "active_project_id": "uuid",
  "data_layout_version": 2,
  "migrated_at": "ISO8601"
}
```

**`projects.json`** — 项目数组：名称、颜色、路径、`config`（如 `git_repos`、`cursor_folders`、`default_cwd` 等）。

**`projects/{id}/notes.json`** — 笔记数组：`id`、`title`、`content`（Markdown）、时间戳（不再含 `project_id` 字段）。

**`projects/{id}/apps.json`** — 软件项：`id`、`name`、`path`（exe 或文件夹）。

**`chatgpt.json`** — 加密的 `api_key_enc`、`model`、`history`（对话消息数组）。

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
    "active_page": "dashboard",
    "knowledge": { "active_base_id": "..." }
  },
  "projects": {
    "{project_id}": {
      "notes": { "active_note_id": "...", "preview_open": true },
      "repos": { "active_repo_id": "..." },
      "cursor": { "chat_history": [], "active_folder_id": "..." },
      "terminal": { "tabs": [], "activeId": null },
      "files": { "tabs": [], "activeId": null }
    }
  }
}
```

**`vault.enc`** — 加密载荷；解锁后条目含 `id`、`name`、`fields[]`（label/value）等。主密码 **不会** 明文写入磁盘。

### 配置备份与迁移

设置 → 账号信息 → **下载 JSON** 或 **复制到剪贴板**：导出项目、各项目下的笔记/软件、知识库、ChatGPT/Cursor 配置及 `vault.enc`（需配置密码）。导入时可覆盖同 ID 账号。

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
├── center_server/     # 中心服务器（在线账号、SMTP、头像、反馈）
├── packaging/         # Windows 打包脚本
│   ├── package.ps1    # 一键打包（平台 + 版本）
│   ├── build-portable.ps1
│   ├── start-devtool.bat
│   └── devtool-installer.iss
├── package.bat        # 双击或命令行启动打包向导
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
| GET | `/api/files/thumbnail?path=&size=` | 文件缩略图（32–512px，保持宽高比） |
| GET | `/api/files/rich-preview` | 富文本预览 |
| POST | `/api/cursor/chat` | Cursor 对话（SSE） |
| POST | `/api/cursor/chat/cancel` | 取消当前 Cursor 对话 |
| POST | `/api/projects/{id}/git/fetch` | Git fetch |
| POST | `/api/projects/{id}/git/pull` | Git pull |
| POST | `/api/projects/{id}/git/push` | Git push |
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

## 多用户与局域网

DevTool 支持 **单机多账号**：每个账号独立 `data/users/{id}/` 目录。局域网模式下多台设备访问 **同一台** 运行 DevTool 的服务端，数据都写在服务端磁盘上。

| 能力 | 说明 |
|------|------|
| 多账号 | 门控页创建/登录不同账号，数据隔离 |
| 设置内切换账号 | 账号设置 → 切换账号（需目标账号密码） |
| 多设备同账号 | 默认允许多 session；登录时可勾选「单设备登录」，或在设置 → 登录设备 → 注销其他设备 |
| 局域网远程提示 | 非本机访问时顶部横幅提醒：终端/文件在 **服务端** 执行 |
| 笔记冲突检测 | 多设备同时编辑同一项目笔记时，保存若检测到文件已被修改会提示重新加载（其他模块仍为后写覆盖） |

**尚未支持（架构限制）**：在访问者本机执行终端/命令、公网级安全、全模块实时协同与自动合并。客户端远程代理不在当前版本范围内。

## Windows 打包（一键）

面向 **Windows 10/11 x64**，内嵌 Python，用户无需单独安装 Python。

### 快速打包

在项目根目录双击 **`package.bat`**，或在 PowerShell 中：

```powershell
cd D:\Work\DevTool
.\package.bat
```

按提示输入 **版本号**（例如 `0.1.0`，会写入 `app_config.json`），脚本会自动打包**当前支持的所有平台**（客户端目前仅 `win64`）。

完成后生成：

| 输出 | 路径 |
|------|------|
| 便携版目录 | `dist/DevTool-{version}-win64/` |
| 安装程序（已装 Inno Setup 6 时） | `dist/DevTool-{version}-setup.exe` |

非交互示例：

```powershell
powershell -ExecutionPolicy Bypass -File packaging\package.ps1 -Version 0.1.0
```

跳过 Inno Setup：加参数 `-SkipInstaller`。

便携版内双击 **`start-devtool.bat`** 启动；**`start-devtool-lan.bat`** 为局域网模式。用户数据写入安装目录下 **`data/`**（首次运行自动创建，打包时不含开发机数据）。

### 中心服务器打包

在线账号功能需单独部署中心服务器。只需输入 **版本号**，会自动打包当前机器能构建的**全部支持平台**：

| 平台 | 说明 |
|------|------|
| `win64` | Windows x64 便携版 + 可选 Inno Setup |
| `linux-x64` | Linux x64 便携版 + `.tar.gz`（Win 上通过 WSL 构建） |

#### Windows 开发机（推荐）

```powershell
.\package-center.bat
```

一次打包：`win64` + WSL 内的 `linux-x64`（若已装 WSL）。版本写入 `center_server/config.py` 的 `VERSION`。

非交互：

```powershell
powershell -ExecutionPolicy Bypass -File packaging\package-center.ps1 -Version 0.1.0
```

| 输出 | 路径 |
|------|------|
| Windows 便携版 | `dist/CenterServer-{version}-win64/` |
| Windows 安装程序 | `dist/CenterServer-{version}-setup.exe` |
| Linux x64 便携版 | `dist/CenterServer-{version}-linux-x64/` |
| Linux x64 压缩包 | `dist/CenterServer-{version}-linux-x64.tar.gz` |

Windows 启动：双击 **`start-center-server.bat`**。

#### Linux 主机 / WSL 内

```bash
chmod +x package-center.sh packaging/*.sh
./package-center.sh
```

在 x86_64 Linux 上打 `linux-x64`。

非交互：

```bash
./package-center.sh -Version 0.1.0
```

部署：解压 tar.gz 后 **`./start-center-server.sh`**，监听 `0.0.0.0:55666`。

管理后台：`http://127.0.0.1:55666/admin/`。运行时数据在 **`center_server/data/`**（打包时不含开发机数据）。客户端需在 **`backend/central_config.py`** 中指向该中心地址（例如 `http://192.168.1.100:55666`）。

> 客户端便携包**不包含**中心服务器。

### 打包机环境

| 工具 | 说明 |
|------|------|
| Windows 10/11 x64 | 必须 |
| PowerShell 5.1+ | 系统自带 |
| 网络 | 下载 Python embed 与 pip 包 |
| Inno Setup 6（可选） | 生成 `.exe` 安装程序 |

构建脚本默认 **Python 3.11.9 embed**。手动指定：

```powershell
powershell -ExecutionPolicy Bypass -File packaging\build-portable.ps1 -PythonVersion 3.12.7 -Version 0.1.0
```

### 便携版目录结构

```text
dist/DevTool-0.1.0-win64/
├── python/                 # 嵌入式 Python + 依赖
├── backend/
├── frontend/
├── docs/
├── app_config.json
├── start-devtool.bat
├── start-devtool-lan.bat
└── BUILD_INFO.txt
```

中心服务器便携版结构：

```text
dist/CenterServer-0.1.0-win64/
├── python/
├── center_server/          # 不含 data/
├── backend/server_util.py  # 端口占用检测
├── start-center-server.bat
└── BUILD_INFO.txt
```

中心服务器便携版结构（Linux）：

```text
dist/CenterServer-0.1.0-linux-x64/
├── python/                 # 独立 Python 运行时
├── center_server/
├── backend/server_util.py
├── start-center-server.sh
└── BUILD_INFO.txt
```

### 手动步骤与 Inno Setup

若 `package.ps1` 失败，可单独运行 `packaging\build-portable.ps1`，再用 Inno Setup 打开 `packaging\devtool-installer.iss` 编译（脚本会自动更新其中的版本与 `SourceDir`）。

<details>
<summary>手动构建与常见问题（点击展开）</summary>

#### 手动构建概要

1. 下载 [Python embeddable amd64](https://www.python.org/downloads/windows/) 解压到 `dist\...\python\`
2. 编辑 `python*._pth` 启用 `import site` 与 `Lib\site-packages`
3. `python.exe get-pip.py` 后 `pip install -r requirements.txt`
4. 复制 `backend/`、`frontend/`、`docs/`、`app_config.json` 及启动脚本
5. **不要**包含 `data/`、`.venv/`、`.git/`

#### 发布检查清单

- [ ] 更新 `CHANGELOG.md`
- [ ] 运行 `package.bat` 或 `package.ps1 -Version x.y.z`
- [ ] 在未装 Python 的机器上测试 `start-devtool.bat`
- [ ] 确认 `dist` 内无 `vault.enc`、`registry.json` 等用户文件

#### 常见问题

**Q: 双击 start-devtool.bat 闪退？**  
在 cmd 中运行查看报错；常见为杀毒拦截、缺少 `python\python.exe`、端口 55555 被占用。

**Q: pip 安装失败？**  
检查网络；Corporate 环境可配置 pip 镜像。重试时加 `-SkipPipCache`。

**Q: 终端不可用？**  
`pywinpty` 仅支持 Windows，需使用 amd64 embed 包构建。

**Q: 构建下载慢？**  
可手动将 embed zip 放到 `packaging\.cache\python-{version}-embed-amd64.zip` 后重跑。

</details>

---

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。
