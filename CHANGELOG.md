# 更新日志

本文件记录 DevTool 的重要功能变更。版本号以 `app_config.json` 中的 `version` 为准。

## [未发布]

### 启动台

- 「启动软件」页改版为 **启动台**：快捷入口、我的软件、自定义按钮三区布局
- 自定义按钮支持打开指定目录终端、启动程序/文件夹、跳转到应用内页面
- 扫描开始菜单与注册表安装项，支持手动添加软件
- 中英文文案与项目级持久化（`launchpad.shortcuts`）

### Cursor / Code

- **消息队列**：Agent 执行中发送的消息排队展示，支持移除与停止当前任务
- 后端支持 `POST /api/cursor/chat/cancel` 取消进行中的 Agent
- 资源管理器新增**文件名搜索**（`GET /api/files/search`）
- Context Usage 工具栏改为环形占比指示，按文件夹/文件 Tab 持久化对话
- 对话输入框草稿、队列与 UI 状态迁移至 `ui_state.json`

### 文件

- 新增 **瀑布流** 视图：多列等宽，图片按宽高比排列，最短列填充
- 目录 listing 过滤 `desktop.ini`、`Thumbs.db` 等系统杂项
- 后端 `list_directory_entries` 统一 listing 逻辑

### 代码仓库

- 侧栏新增 **Fetch / Pull / Push** 按钮与对应 API

### 终端

- 集成 xterm **WebGL** 插件，上下文丢失时自动回退 Canvas
- PTY 输出合并转发、写队列批量合并，优化 PSReadLine 退格等高频小帧场景

### ChatGPT

- API Key 规范化（去 Bearer/引号/空白）、`sk-` 前缀校验
- 403/超时等错误提示更明确；连接过程按钮 loading 状态

### 密码库

- 新建条目默认仅「密码」字段；平台名称自动去重（「新密码2」…）
- 重命名时校验名称唯一

### 笔记 / Markdown

- Markdown 编辑器支持 Ctrl+B/I/K/` 行内格式化快捷键

### 缩略图

- 图片缩略图保持宽高比缩放；API 尺寸上限提升至 512px
- 缓存键更新为 `thumb_ar2_` 以区分旧方形缩略图

### 文档

- 重写 `README.md`：环境、数据目录、配置说明
- 新增客户向帮助文档 `docs/user-guide.md`，概览页可在线展示
- 新增本 `CHANGELOG.md`；同步补充启动台、瀑布流、Git 远程操作等说明

### 概览与帮助

- 概览页展示当前用户、应用配置、服务器硬件与资源占用
- 概览页新增「使用帮助」卡片，读取 `docs/user-guide.md`
- 移除侧栏底部「已连接」状态，语言切换移至左下角

### 侧栏与导航

- 统一侧栏背景样式，项目区与全局区之间增加分割线
- 修复知识库侧栏按钮无法打开页面的问题
- 知识库页面采用 Code 布局（无 Terminal / Chat），Monaco 编辑器

### 设置与快捷键

- 设置中新增「快捷键」标签，支持按分类自定义并恢复默认
- 全局快捷键：侧栏、页面切换、设置等
- 各功能页快捷键：笔记、文件、Code、终端、知识库等

### 终端

- WebSocket PTY 真终端，修复输入延迟
- 二进制帧传输，独立写线程与输出泵
- Code 页底部集成终端面板

### 文件

- 修复首次打开文件夹后空白占位布局问题
- 新增「回到初始文件夹」、标签标题固定为根目录名
- 预览面板扩大，支持 Markdown、Office、PDF、媒体等富预览
- 后端 `file_preview` 模块与相关 Python 依赖

### Code（Cursor 工作区）

- VS Code 式布局：资源管理器、编辑器标签、底部终端、AI 对话侧栏
- Cursor SDK 本地 Agent 对话（多模式、模型选择、会话续聊）
- 修复 `Agent.create()` 不应传入 `mode` 参数的问题（改由 `SendOptions` 传递）

### ChatGPT

- 独立 ChatGPT 对话页，支持模型选择与历史记录

### 知识库

- 用户级知识库，文件夹 backed，多库标签切换
- Monaco 编辑与 Markdown 预览

### 启动软件

- 移除顶部 tab 栏，「+」以与图标同高的方形按钮列在软件列表末尾

### 笔记、仓库、密码库等

- 笔记 Markdown 预览、子标签与 UI 状态同步
- 代码仓库 Sublime Merge 风格界面优化
- 密码库全局加密存储与侧栏状态提示

### 后端与数据

- 多用户会话与 `data/users/{id}/` 数据隔离
- `ui_state.json` 统一保存界面偏好与子标签状态
- 用户帮助 API：`GET /api/help/user-guide`

### 国际化

- 中文 / English 切换，界面文案与快捷键说明双语

---

## [0.0.1] — 历史基线

- 多用户本地账号、项目、笔记、文件浏览
- Git 代码仓库、启动软件、终端子标签
- 全局密码库（AES-GCM 加密 `vault.enc`）
- 主题与字号等个性化设置
