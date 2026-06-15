# DevTool

**定位**：面向开发者与本机用户的 **本地开发工作台** —— 不是服务器运维面板（如宝塔），也不是完整 IDE。DevTool 把日常开发中分散在终端、资源管理器、Git 客户端、笔记与 AI 工具里的操作，收拢到一个浏览器界面；数据保存在本机，默认仅服务自己或局域网内的小团队。

**简介**：DevTool 是 Python FastAPI 后端 + 浏览器前端的 Web 应用。按 **项目** 管理笔记、文件浏览、Git 仓库、内置 Code 编辑与终端、软件快捷启动；按 **账号** 提供知识库、加密密码库、ChatGPT / Cursor 对话等全局能力。支持多用户与局域网访问，适合 Windows 个人开发机或内网共享一台工作机，无需安装 Nginx、数据库等服务器组件。

## 功能概览

| 区域 | 功能 |
|------|------|
| **概览** | 当前用户、应用信息、服务器资源、客户帮助文档 |
| **项目区** | 笔记、文件（含瀑布流）、代码仓库（Fetch/Pull/Push）、Code、启动台、终端 |
| **全局** | 知识库、密码库、ChatGPT（OpenAI API Key） |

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
├── packaging/         # Windows 安装包构建脚本（见下文）
│   ├── build-portable.ps1
│   ├── start-devtool.bat
│   ├── start-devtool-lan.bat
│   └── devtool-installer.iss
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

## Windows 安装包打包（A1：嵌入式 Python）

面向最终用户的推荐方案：**内嵌 Python 运行时 + 便携目录 + 可选 Inno Setup 安装向导**。用户无需单独安装 Python；前端与后端仍由同一进程提供，无需 `npm build`。

### 方案说明

| 项目 | 说明 |
|------|------|
| 运行时 | [Python Embeddable Package](https://www.python.org/downloads/windows/)（zip，amd64） |
| 应用结构 | `python/` + `backend/` + `frontend/` + 启动脚本 |
| 输出目录 | `dist/DevTool-{version}-win64/` |
| 安装包（可选） | Inno Setup 将 `dist` 目录打成 `DevTool-x.x.x-setup.exe` |
| 目标系统 | Windows 10/11 x64 |

打包完成后目录示例：

```text
dist/DevTool-0.0.1-win64/
├── python/                 # 嵌入式 Python + site-packages
├── backend/
├── frontend/
├── docs/
├── app_config.json
├── start-devtool.bat       # 本机访问（127.0.0.1）
├── start-devtool-lan.bat   # 局域网访问（0.0.0.0）
└── BUILD_INFO.txt
```

用户数据仍写入 **`data/`**（与开发模式相同），**首次运行自动创建**；构建脚本与安装包均**不会**包含开发机或测试产生的 `data/` 内容。

### 一、打包机环境（只需在你自己的电脑上配置一次）

在一台 **Windows 10/11 x64** 机器上准备：

| 工具 | 用途 | 获取 |
|------|------|------|
| PowerShell 5.1+ | 运行构建脚本 | 系统自带 |
| 网络 | 下载 Python embed 与 pip 包 | — |
| Git（可选） | 拉取源码 | [git-scm.com](https://git-scm.com/) |
| Inno Setup 6（可选） | 生成 `.exe` 安装程序 | [jrsoftware.org/isinfo.php](https://jrsoftware.org/isinfo.php) |

**不需要**在打包机上预先安装 Python（脚本会自动下载 embed 包）。若已安装 Python 3.10+，仅用于日常开发调试，与打包流程无关。

构建脚本默认使用 **Python 3.11.9 embed**。可在命令行指定其他 3.10+ 版本：

```powershell
-File packaging\build-portable.ps1 -PythonVersion 3.12.7
```

### 二、一键构建便携版（推荐）

在项目根目录打开 **PowerShell**：

```powershell
cd D:\Work\DevTool

# 若首次运行脚本被策略拦截：
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass

# 构建（约 3–10 分钟，取决于网络）
powershell -ExecutionPolicy Bypass -File packaging\build-portable.ps1
```

成功后在 `dist\DevTool-{version}-win64\` 生成完整目录。

**本地验证：**

1. 进入 `dist\DevTool-0.0.1-win64\`
2. 双击 **`start-devtool.bat`**
3. 浏览器应自动打开 `http://127.0.0.1:55555`
4. 创建账号，检查笔记、密码库、终端等核心功能

**局域网验证：** 双击 `start-devtool-lan.bat`，同网段设备访问终端显示的局域网地址；首次启用会打印 **LAN PIN**。

### 三、手动构建步骤（便于排查问题）

若自动脚本失败，可按下列顺序手工操作：

#### 1. 下载嵌入式 Python

从 [Python Windows 下载页](https://www.python.org/downloads/windows/) 获取 **Windows embeddable package (64-bit)**，例如 `python-3.11.9-embed-amd64.zip`，解压到：

```text
dist\DevTool-manual\python\
```

#### 2. 启用 pip

编辑 `python\python311._pth`（版本号随 Python 变化）：

```text
python311.zip
.
Lib\site-packages
import site
```

取消 `# import site` 注释，并增加一行 `Lib\site-packages`。

下载 [get-pip.py](https://bootstrap.pypa.io/get-pip.py)，执行：

```powershell
cd dist\DevTool-manual
.\python\python.exe get-pip.py
.\python\python.exe -m pip install -r ..\..\requirements.txt
```

#### 3. 复制应用文件

将以下内容复制到 `dist\DevTool-manual\`：

- `backend/`（排除 `__pycache__`）
- `frontend/`
- `docs/`
- `app_config.json`
- `requirements.txt`（可选，便于用户排查）
- `packaging\start-devtool.bat`
- `packaging\start-devtool-lan.bat`

**不要**打包 `data/`、`.venv/`、`.git/`。构建脚本会在输出目录删除 `data/` 并校验是否含 `vault.enc`、`registry.json` 等用户文件；若检测到则构建失败。

#### 4. 测试启动

```powershell
cd dist\DevTool-manual
.\start-devtool.bat
```

### 四、制作安装程序（Inno Setup）

1. 安装 [Inno Setup 6](https://jrsoftware.org/isinfo.php)
2. 用文本编辑器打开 `packaging/devtool-installer.iss`
3. 修改顶部宏，使其与 `dist` 输出一致：

   ```iss
   #define MyAppVersion "0.0.1"
   #define SourceDir "..\dist\DevTool-0.0.1-win64"
   ```

4. 在 Inno Setup 中 **Compile** 生成 `DevTool-0.0.1-setup.exe`
5. 在干净虚拟机或另一台未装 Python 的 Windows 上安装并测试

安装程序会：

- 复制到 `{autopf}\DevTool`
- 创建开始菜单快捷方式（本机 / 局域网）
- 可选桌面图标
- 安装完成后可立即启动

> **卸载与数据**：模板中 `[UninstallDelete]` 会在卸载时删除 `{app}\data`。若希望保留用户数据，请删除或注释该段。

### 五、分发给用户

**最简说明（可附在安装包或帮助文档中）：**

1. 运行 `DevTool-x.x.x-setup.exe` 完成安装（或解压便携 zip）
2. 双击桌面 / 开始菜单 **DevTool**
3. 浏览器自动打开；首次使用请 **创建账号**
4. 数据保存在安装目录下的 `data\` 文件夹

**可选高级功能：**

| 功能 | 用户额外要求 |
|------|----------------|
| Code 页 Cursor SDK 对话 | 安装 [Node.js LTS](https://nodejs.org/) |
| Monaco 代码编辑器 | 首次需能访问 CDN（`cdn.jsdelivr.net`） |
| 局域网访问 | 使用「局域网」快捷方式；防火墙放行 TCP **55555** |

### 六、版本升级与发布检查清单

发布新版本前：

- [ ] 更新 `app_config.json` 中的 `version`
- [ ] 更新 `CHANGELOG.md`
- [ ] 运行 `packaging\build-portable.ps1` 重新构建
- [ ] 更新 `devtool-installer.iss` 中的 `MyAppVersion` 与 `SourceDir`
- [ ] 在未安装 Python 的 Windows 上完整走一遍：安装 → 启动 → 建号 → 密码库 → 终端
- [ ] 确认 `dist` 体积合理（通常约 **120–200 MB**，含依赖）

升级时建议：**安装到新目录或先备份 `data/`**，再覆盖除 `data/` 外的文件；或使用安装程序覆盖安装并保留数据目录。

### 七、常见问题

**Q: 双击 `start-devtool.bat` 闪退？**  
在 cmd 中手动运行查看报错。常见原因：杀毒软件拦截、`python\python.exe` 缺失、端口 55555 被非 DevTool 进程占用。

**Q: `pip install` 失败？**  
检查网络与代理；可加 `-SkipPipCache` 重试。Corporate 环境可能需要配置 `pip` 镜像源。

**Q: 终端不可用？**  
`pywinpty` 仅支持 Windows；确认构建在 win32 平台完成（embed amd64 包即可）。

**Q: 能否用 PyInstaller 单文件 exe？**  
不推荐作为首选：需额外处理 `frontend/`、`docs/` 静态目录与 `data/` 路径，调试成本高。嵌入式 Python 目录方案更易维护和升级。

**Q: 构建脚本下载慢？**  
可手动下载 embed zip 放到 `packaging\.cache\python-{version}-embed-amd64.zip` 后重新运行脚本（会跳过下载）。

---

## 更新记录

见 [CHANGELOG.md](CHANGELOG.md)。
