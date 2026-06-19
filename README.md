# DevTool

**定位**：面向开发者与本机用户的 **本地开发工作台** —— 不是服务器运维面板（如宝塔），也不是完整 IDE。DevTool 把日常开发中分散在终端、资源管理器、Git 客户端、笔记与 AI 工具里的操作，收拢到一个浏览器界面；数据保存在本机，默认仅服务自己或局域网内的小团队。

**简介**：DevTool 是 Python FastAPI 后端 + 浏览器前端的 Web 应用。按 **项目** 管理笔记、文件浏览、Git 仓库、内置 Code 编辑与终端、软件快捷启动；按 **账号** 提供知识库、加密密码库、ChatGPT / Cursor 对话等全局能力。支持多用户与局域网访问，适合 Windows 个人开发机或内网共享一台工作机，无需安装 Nginx、数据库等服务器组件。

在线账号需连接 **中心服务器**（默认 `http://127.0.0.1:55666`）。中心服使用 **JSON 文件** 存储用户与消息，**无需 MongoDB**。开发时分别运行 `start-center-server.bat` 与 `start-backend.bat`；打包与生产部署见下文 [打包与发布](#打包与发布)、[中心服务器部署](#中心服务器部署)。

详细功能说明见 [`docs/user-guide.md`](docs/user-guide.md)（概览页也会渲染该文件）。

## 目录

- [功能概览](#功能概览)
- [环境要求](#环境要求)
- [安装与启动](#安装与启动)
- [数据目录](#数据目录)
- [配置说明](#配置说明)
- [使用说明](#使用说明)
- [打包与发布](#打包与发布)
- [中心服务器部署](#中心服务器部署)
- [项目结构](#项目结构)
- [常用 API](#常用-api节选)
- [依赖与安全](#依赖说明节选)
- [多用户与局域网](#多用户与局域网)
- [更新记录](#更新记录)

## 功能概览

| 区域 | 功能 |
|------|------|
| **概览** | 当前用户、应用信息、服务器资源、客户帮助文档 |
| **项目区** | 笔记、文件（含瀑布流）、代码仓库（Fetch/Pull/Push）、Code、启动台、终端 |
| **全局** | 知识库、密码库、ChatGPT、数据库、网络助手、Everything、此电脑、任务管理器 |
| **中心服务** | 在线注册/登录、头像、反馈、通知（需单独部署 `center_server`） |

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

# 启动中心服务器（在线注册、头像、反馈等）
python center_server/main.py

# 或使用根目录脚本（Windows）
# start-backend.bat
# start-center-server.bat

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

DevTool **客户端**与 **中心服务器** 的数据相互独立。便携版 / 安装包均将数据写在 **用户应用数据目录**（不在程序安装目录内），升级或卸载程序不会误删数据。

| 组件 | 开发运行 | 便携版 / 安装包（Windows） | Linux x64 |
|------|----------|---------------------------|----------------------|
| **DevTool 客户端** | 项目根目录 `data/` | `%LOCALAPPDATA%\DevTool\data` | — |
| **中心服务器 · 数据** | `center_server/data/` | `%LOCALAPPDATA%\DevToolCenter\data` | `~/.local/share/DevToolCenter/data` |
| **中心服务器 · 备份** | `center_server/backups/` | `%LOCALAPPDATA%\DevToolCenter\backups` | `~/.local/share/DevToolCenter/backups` |
| **中心服务器 · 日志** | `center_server/log/` | `%LOCALAPPDATA%\DevToolCenter\log` | `~/.local/share/DevToolCenter/log` |

可用环境变量覆盖默认路径：

| 变量 | 作用对象 | 说明 |
|------|----------|------|
| `DEVTOOL_DATA_DIR` | 客户端 | 用户数据根目录 |
| `DEVTOOL_PACKAGED` | 客户端 | 设为 `1` 表示便携/生产部署（与 `BUILD_INFO.txt` 等效） |
| `CENTER_DATA_DIR` | 中心服 | 业务 JSON 与头像目录 |
| `CENTER_BACKUP_DIR` | 中心服 | 管理后台导出的 ZIP 备份 |
| `CENTER_LOG_DIR` | 中心服 | 运行日志 |
| `CENTER_PACKAGED` | 中心服 | 设为 `1` 表示便携/生产部署（与 `BUILD_INFO.txt` 等效） |
| `DEVTOOL_CENTRAL_SERVER_URL` | 客户端 | 覆盖中心服地址（见 [客户端指向中心服](#客户端指向中心服)） |

> **打包版首次运行**：若安装目录内残留旧的 `data/` 且用户数据目录为空，客户端与中心服会自动 **迁移** 到上表对应路径（正常发布包不含开发机数据，通常不会触发）。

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

### 中心服务器目录结构

`data/` 目录内主要文件：

```text
data/
├── users.json              # 在线用户
├── admins.json             # 管理员
├── user_sessions.json      # 用户会话 token
├── admin_sessions.json     # 管理员会话 token
├── messages.json           # 用户消息
├── notifications.json      # 更新通知 / 公告
├── email_codes.json        # 注册验证码（临时）
├── smtp_settings.json      # SMTP（可选）
├── feedback_usage.json     # 反馈每日限额
└── avatars/                # {user_id}.png
```

管理后台 → **数据备份** 可导出 ZIP；也可直接复制整个 `CENTER_DATA_DIR` 目录。

## 配置说明

### `app_config.json`（项目根目录）

| 字段 | 说明 |
|------|------|
| `app_name` | 应用名称 |
| `version` | 版本号（关于页、健康检查；客户端打包时写入） |
| `description` | 简介 |
| `author` / `homepage` / `repository` / `license` | 元信息 |
| `data_dir` | 说明性字段，实际路径见 [数据目录](#数据目录) |

中心服务器版本号在 **`center_server/config.py`** 的 `VERSION`（中心服打包时写入）。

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

### 代码仓库 / 终端 / ChatGPT

- 侧栏 **Fetch / Pull / Push** 对应当前选中仓库的 Git 远程操作（需本机已配置 remote 与凭据）。
- 终端基于 xterm.js，可选 **WebGL** 渲染；PTY 针对 Windows / PSReadLine 做了合并与批量优化。
- ChatGPT 页在页面内配置 OpenAI 兼容 API，配置保存在用户 `data/` 目录。

## 打包与发布

项目提供 **两套独立打包流程**，产物互不包含，需分别构建与部署：

| 产物 | 入口脚本 | 支持平台 | 版本写入 |
|------|----------|----------|----------|
| **DevTool 客户端** | `package.bat` | Windows x64 | `app_config.json` → `version` |
| **中心服务器** | `package-center.bat` | Windows x64 + Linux x64 | `center_server/config.py` → `VERSION` |

两者均为 **内嵌 Python 的便携版**（可选 Inno Setup 安装程序），目标机器 **无需** 单独安装 Python 或数据库。

### 打包机环境

| 工具 | 说明 |
|------|------|
| Windows 10/11 x64 | 必须 |
| PowerShell 5.1+ | 系统自带 |
| 网络 | 下载 Python embed 与 pip 包 |
| Inno Setup 6（可选） | 生成 `.exe` 安装程序 |
| WSL + Ubuntu（中心服 Linux 包） | 在 Windows 上交叉构建 `linux-x64` 时需要 |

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
- 便携包 **不包含** 中心服务器。

### 中心服务器（Windows + Linux）

在项目根目录双击 **`package-center.bat`**：

```powershell
.\package-center.bat
```

一次构建 **`win64`** 与 WSL 内的 **`linux-x64`**（需已安装 WSL + Ubuntu）。仅 Linux 环境可单独运行：

```bash
chmod +x packaging/build-center-linux.sh
./packaging/build-center-linux.sh -Version 0.1.0
```

非交互（Windows）：

```powershell
powershell -ExecutionPolicy Bypass -File packaging\package-center.ps1 -Version 0.1.0
```

| 输出 | 路径 |
|------|------|
| Windows 便携版 | `dist/CenterServer-{version}-win64/` |
| Windows 安装程序 | `dist/CenterServer-{version}-setup.exe` |
| Linux x64 便携版 | `dist/CenterServer-{version}-linux-x64/` |
| Linux x64 压缩包 | `dist/CenterServer-{version}-linux-x64.tar.gz` |

便携包目录结构（**不含** `center_server/data/`，数据见 [中心服务器数据](#中心服务器数据)）：

```text
dist/CenterServer-0.1.0-win64/          # 或 -linux-x64/
├── python/
├── center_server/
├── backend/server_util.py
├── start-center-server.bat             # Windows；Linux 为 .sh
└── BUILD_INFO.txt
```

Windows 启动：双击 **`start-center-server.bat`**（后台运行）；开始菜单安装版可用「控制台」入口查看输出。Linux 见 [中心服务器部署](#中心服务器部署)。

### 发布检查清单

- [ ] 更新 `CHANGELOG.md`
- [ ] 客户端：`package.bat` 或 `package.ps1 -Version x.y.z`
- [ ] 中心服：`package-center.bat` 或 `package-center.ps1 -Version x.y.z`
- [ ] 在未装 Python 的机器上测试 `start-devtool.bat` / `start-center-server.bat`
- [ ] 确认 `dist` 内无 `registry.json`、`vault.enc`、`users.json` 等开发/用户数据

<details>
<summary>手动构建与常见问题（点击展开）</summary>

#### 手动构建概要（客户端）

1. 下载 [Python embeddable amd64](https://www.python.org/downloads/windows/) 解压到 `dist\...\python\`
2. 编辑 `python*._pth` 启用 `import site` 与 `Lib\site-packages`
3. `python.exe get-pip.py` 后 `pip install -r requirements.txt`（中心服用 `packaging/center-requirements.txt`）
4. 复制源码与启动脚本；**不要**包含 `data/`、`.venv/`、`.git/`
5. 客户端可用 Inno Setup 打开 `packaging\devtool-installer.iss`；中心服用 `packaging\center-installer.iss`

#### 常见问题

**Q: 双击 start-devtool.bat 闪退？**  
在 cmd 中运行查看报错；常见为杀毒拦截、缺少 `python\python.exe`、端口 55555 被占用。

**Q: pip 安装失败？**  
检查网络；Corporate 环境可配置 pip 镜像。重试时加 `-SkipPipCache`。

**Q: 终端不可用？**  
`pywinpty` 仅支持 Windows，需使用 amd64 embed 包构建。

**Q: 构建下载慢？**  
可手动将 embed zip 放到 `packaging\.cache\python-{version}-embed-amd64.zip` 后重跑。

**Q: 中心服 Linux 包在 Windows 上构建失败？**  
确认 WSL 与 Ubuntu 已安装；或仅在 Linux 上运行 `build-center-linux.sh`。

</details>

## 中心服务器部署

DevTool **中心服务器**（`center_server/`）提供在线注册/登录、头像、用户消息、通知下发与管理后台。监听 **`0.0.0.0:55666`**（外网访问需放行防火墙 TCP **55666**）。

- **存储**：JSON 文件 + `avatars/*.png`，无 MongoDB
- **管理后台**：`http://<服务器IP>:55666/admin/`（默认账号 `admin` / `123456`，上线后请修改）

### 客户端指向中心服

编辑 `backend/central_config.py`：

| 场景 | 配置项 | 示例 |
|------|--------|------|
| 源码开发 | `CENTRAL_SERVER_DEV_URL` | `http://127.0.0.1:55666` |
| 打包客户端 | `CENTRAL_SERVER_PACKAGED_URL` | `http://你的公网IP:55666` |

便携版会根据 `BUILD_INFO.txt` 自动选用 `CENTRAL_SERVER_PACKAGED_URL`。也可用环境变量 **`DEVTOOL_CENTRAL_SERVER_URL`** 覆盖（无需改代码）。

### Windows 本机 / 服务器

解压 `CenterServer-{version}-win64` 或运行安装程序后，双击 **`start-center-server.bat`**。

数据默认在 **`%LOCALAPPDATA%\DevToolCenter\data`**（不在安装目录内）。升级时替换程序文件即可，**勿删** 上述数据目录。

### Linux 服务器（宝塔 · 进程守护管理器）

推荐用宝塔 **进程守护管理器**（Supervisor）长期运行。**不要** 与「Python 项目管理器」同时守护同一服务（会重复占用 55666 端口）。

#### 1. 上传并解压

在 Windows 开发机执行 `.\package-center.bat`，将 `dist/CenterServer-{version}-linux-x64.tar.gz` 上传到服务器：

```bash
mkdir -p /srv/DevToolCenterServer
cd /srv/DevToolCenterServer
tar -xzf /path/to/CenterServer-0.1.0-linux-x64.tar.gz --strip-components=1
# 若 tar 解压出子目录，则 cd 进入该目录，保证根目录含 python/ 与 center_server/
```

解压后根目录应含 `python/bin/python3`、`center_server/`、`start-center-server.sh`、`BUILD_INFO.txt`。

#### 2. 前台试跑

```bash
cd /srv/DevToolCenterServer
./python/bin/python3 center_server/main.py --console
```

确认终端打印的 **数据目录**、**监听 55666** 无误后 Ctrl+C 退出。

#### 3. 进程守护管理器

宝塔 → **进程守护管理器** → 添加守护进程：

| 配置项 | 示例值 |
|--------|--------|
| 名称 | `DevToolCenter` |
| 运行目录 | `/srv/DevToolCenterServer` |
| 启动命令 | `/srv/DevToolCenterServer/python/bin/python3 /srv/DevToolCenterServer/center_server/main.py` |

**注意：**

- 启动命令 **不要** 加 `--console`
- 使用便携包内的 `python/bin/python3`，**不要** 用系统 `python3`
- 若用 **root** 跑守护进程，务必设置 `CENTER_DATA_DIR`，否则数据会写到 `/root/.local/share/...`

环境变量示例（按实际路径修改）：

```ini
CENTER_PACKAGED=1,CENTER_DATA_DIR="/srv/xyx/center-data",CENTER_BACKUP_DIR="/srv/xyx/center-backup",CENTER_LOG_DIR="/srv/xyx/center-log"
```

保存后 **启动** 守护进程；改配置后 **重启** 守护进程即可，无需重启整台服务器。

#### 4. 验证与运维

| 操作 | 说明 |
|------|------|
| 本机验证 | `curl -I http://127.0.0.1:55666/admin/` |
| 外网验证 | 浏览器打开 `http://<公网IP>:55666/admin/` |
| 查看日志 | 守护进程日志 + `CENTER_LOG_DIR` |
| 备份 | 管理后台 → 数据备份；或复制 `CENTER_DATA_DIR` |
| 升级 | 停守护 → 替换程序目录内代码（**保留** `CENTER_DATA_DIR`）→ 启守护 |

#### 常见问题（Linux）

**Q: 守护进程反复退出？**  
前台运行 `./python/bin/python3 center_server/main.py --console` 查看报错；常见为端口占用、路径错误或误用系统 `python3`。

**Q: 数据在哪？升级会丢吗？**  
业务数据在 `CENTER_DATA_DIR`（默认 `~/.local/share/DevToolCenter/data`），不在 `/srv/DevToolCenterServer` 安装目录内。

**Q: 外网客户端连不上？**  
检查云安全组、宝塔防火墙是否放行 **55666**，以及 `CENTRAL_SERVER_PACKAGED_URL` 是否为公网地址。

## 项目结构

```text
DevTool/
├── backend/              # FastAPI 服务（客户端）
├── frontend/             # 静态前端
├── docs/user-guide.md    # 客户帮助
├── data/                 # 客户端运行时数据（开发；gitignore）
├── center_server/        # 中心服务器
│   ├── data/             # 中心服开发时数据（gitignore）
│   ├── backups/          # 开发时备份
│   └── log/              # 开发时日志
├── app_config.json
├── requirements.txt
├── package.bat           # 客户端一键打包
├── package-center.bat    # 中心服一键打包
├── packaging/            # 构建脚本、启动脚本、Inno Setup 模板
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

完整路由见 `backend/main.py`。请求需携带头 `X-DevTool-Session`（登录后由前端自动附加）。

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
- 定期备份客户端 `%LOCALAPPDATA%\DevTool\data\users\`（开发环境为项目根 `data/users/`）与中心服 `CENTER_DATA_DIR`。

## 多用户与局域网

DevTool 支持 **单机多账号**：每个账号独立 `data/users/{id}/` 目录。局域网模式下多台设备访问 **同一台** 运行 DevTool 的服务端，数据都写在服务端磁盘上。

| 能力 | 说明 |
|------|------|
| 多账号 | 门控页创建/登录不同账号，数据隔离 |
| 设置内切换账号 | 账号设置 → 切换账号（需目标账号密码） |
| 多设备同账号 | 默认允许多 session；可勾选「单设备登录」或注销其他设备 |
| 局域网远程提示 | 非本机访问时顶部横幅提醒：终端/文件在 **服务端** 执行 |
| 笔记冲突检测 | 多设备同时编辑同一项目笔记时，保存若检测到文件已被修改会提示重新加载 |

**尚未支持**：在访问者本机执行终端/命令、公网级安全、全模块实时协同与自动合并。

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。
