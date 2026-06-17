// --- 界面国际化（中文 / English） ---

const LOCALE_STORAGE_KEY = 'devtools_locale';
const SUPPORTED_LOCALES = ['zh', 'en'];

const MESSAGES = {
  zh: {
    'app.title': 'DevTool - 本地开发助手',
    'nav.dashboard': '概览',
    'dashboard.helpTitle': '使用帮助',
    'dashboard.helpDesc': '面向客户的产品说明与常见问题',
    'dashboard.helpMissing': '帮助文档未找到，请在项目根目录创建 {path}',
    'dashboard.helpError': '无法加载帮助文档：{message}',
    'dashboard.diskLabel': '磁盘 {mount}',
    'dashboard.diskBitLockerLocked': 'BitLocker 已锁定，无法读取容量',
    'nav.main': '主导航',
    'nav.boards': '看板',
    'nav.notes': '笔记',
    'nav.files': '文件',
    'nav.repos': '代码仓库',
    'nav.code': 'Code',
    'nav.chatgpt': 'ChatGPT',
    'nav.netassist': '网络助手',
    'nav.apps': '启动台',
    'nav.terminal': '终端',
    'nav.global': '个人',
    'nav.knowledge': '知识库',
    'nav.gallery': '图库',
    'nav.vault': '密码库',
    'launchpad.title': '启动台',
    'launchpad.subtitle': '一键打开终端、常用页面与本地软件',
    'launchpad.appsTitle': '我的软件',
    'launchpad.customTitle': '自定义按钮',
    'launchpad.addShortcut': '添加按钮',
    'launchpad.customHint': '可将指定目录终端、程序或页面保存为一键启动按钮；拖动图标可调整顺序',
    'launchpad.customEmpty': '暂无自定义按钮，点击 + 添加',
    'launchpad.addApp': '添加软件',
    'launchpad.addAppTitle': '添加软件',
    'launchpad.shortcutModalTitle': '添加启动按钮',
    'launchpad.editShortcutTitle': '编辑启动按钮',
    'launchpad.editShortcut': '编辑',
    'launchpad.confirmSave': '保存',
    'launchpad.shortcutKind': '类型',
    'launchpad.kindTerminal': '打开终端（指定目录）',
    'launchpad.kindCommand': '执行命令',
    'launchpad.kindPs1': '运行 PowerShell 脚本',
    'launchpad.kindBat': '运行批处理脚本',
    'launchpad.kindPath': '启动程序 / 打开文件夹',
    'launchpad.kindPage': '跳转到页面',
    'launchpad.kindUrl': '浏览器页面',
    'launchpad.shortcutName': '按钮名称',
    'launchpad.shortcutNamePlaceholder': '显示在按钮上的名称',
    'launchpad.shortcutTarget': '工作目录',
    'launchpad.terminalCwdPlaceholder': '留空则使用项目默认目录',
    'launchpad.pathTarget': '程序或文件夹路径',
    'launchpad.pathTargetPlaceholder': '选择或输入路径',
    'launchpad.commandTarget': '命令',
    'launchpad.commandTargetPlaceholder': 'npm run dev',
    'launchpad.commandRequired': '请输入命令',
    'launchpad.scriptCwd': '工作目录（可选）',
    'launchpad.scriptCwdPlaceholder': '留空则使用脚本所在目录',
    'launchpad.ps1CwdPlaceholder': '留空则使用脚本所在目录',
    'launchpad.ps1Target': 'PowerShell 脚本 (.ps1)',
    'launchpad.batTarget': '批处理脚本 (.bat)',
    'launchpad.scriptTargetPlaceholder': '选择或输入脚本路径',
    'launchpad.scriptRequired': '请选择或输入脚本路径',
    'launchpad.scriptArgs': '启动参数（可选）',
    'launchpad.scriptArgsPlaceholder': '-Env dev 或 arg1 arg2',
    'launchpad.scriptClosePrevious': '启动时关闭上一次运行的该脚本',
    'launchpad.urlTarget': '网址',
    'launchpad.urlTargetPlaceholder': 'https://example.com',
    'launchpad.urlRequired': '请输入网址',
    'launchpad.urlInvalid': '请输入有效的 http 或 https 网址',
    'launchpad.shortcutPage': '页面',
    'launchpad.pickPath': '选择',
    'pathPicker.folder': '点击选择文件夹',
    'pathPicker.folderOptional': '点击选择文件夹（可选）',
    'pathPicker.folderOptionalTerminal': '点击选择文件夹（留空则用项目默认）',
    'pathPicker.exe': '点击选择程序',
    'pathPicker.fileProgram': '点击选择程序或文件夹',
    'pathPicker.script': '点击选择 .ps1 脚本',
    'pathPicker.scriptBat': '点击选择 .bat 脚本',
    'pathPicker.repo': '点击选择 Git 仓库文件夹',
    'launchpad.projectCwd': '项目目录',
    'launchpad.noProjectPath': '当前项目未配置工作目录',
    'launchpad.launchFailed': '启动失败',
    'launchpad.pickFailed': '选择失败',
    'launchpad.pathRequired': '请选择或输入路径',
    'launchpad.removeShortcutConfirm': '移除此启动按钮？',
    'launchpad.removeAppConfirm': '从列表中移除此软件？',
    'launchpad.installedEmpty': '未找到匹配的软件',
    'launchpad.installedEmptyHint': '请使用「选择程序」或「选择文件夹」手动添加',
    'launchpad.sourceStartMenu': '开始菜单',
    'launchpad.sourceRegistry': '已安装',
    'launchpad.sourceManual': '手动',
    'launchpad.addFailed': '添加失败',
    'launchpad.scanFailed': '扫描失败',
    'launchpad.cancel': '取消',
    'launchpad.confirmAdd': '添加',
    'locale.switch': '切换语言',
    'locale.zh': '中文',
    'locale.en': 'English',
    'status.connecting': '连接中…',
    'status.online': '已连接',
    'status.offline': '未连接',
    'status.healthOnline': '运行中',
    'status.healthOffline': '离线',
    'gate.subtitle': '本地看板 · 快速定位文件与项目',
    'gate.login': '登录',
    'gate.create': '创建账号',
    'gate.import': '导入配置',
    'gate.selectAccount': '选择账号',
    'gate.password': '密码',
    'gate.loginPasswordPlaceholder': '请输入密码',
    'gate.loginSubmit': '登录',
    'gate.displayName': '昵称',
    'gate.displayNamePlaceholder': '显示名称',
    'gate.loginNamePlaceholder': '输入昵称',
    'gate.loginNameRequired': '请输入昵称',
    'gate.loginNameNotFound': '账号不存在',
    'gate.loginNameAmbiguous': '存在多个同名账号',
    'gate.passwordMin': '密码（至少 6 位）',
    'gate.confirmPassword': '确认密码',
    'gate.createSubmit': '创建并进入',
    'gate.configFile': '配置文件',
    'gate.importJsonPlaceholder': '或粘贴导出的 JSON 配置…',
    'gate.configPassword': '配置密码',
    'gate.importReplace': '覆盖本地同 ID 账号（若存在）',
    'gate.importHint': '配置包含项目、笔记、软件列表及加密密码库（vault.enc）',
    'gate.importSubmit': '导入并进入',
    'gate.setPasswordTitle': '设置登录密码',
    'gate.setPasswordDesc': '当前账号「{name}」尚未设置密码，请先设置后才能使用 DevTool。',
    'gate.newPassword': '新密码',
    'gate.setPasswordNewPlaceholder': '新密码（至少 6 位）',
    'gate.newPasswordPlaceholder': '至少 6 位',
    'gate.setPasswordSubmit': '设置并继续',
    'gate.logout': '退出登录',
    'sidebar.openSettings': '打开设置',
    'sidebar.userTitle': '当前账号：{name} · 点击打开设置',
    'sidebar.collapse': '收起侧边栏',
    'sidebar.expand': '展开侧边栏',
    'project.emptyTitle': '还没有项目',
    'project.emptyDesc': '请先创建一个项目。创建后可使用概览、终端、文件浏览、代码仓库、启动软件与笔记等功能。',
    'project.emptyCreate': '+ 新建项目',
    'ctx.copy': '复制内容',
    'ctx.copyOutput': '复制输出',
    'ctx.refresh': '刷新页面',
    'ctx.viewOutput': '查看输出',
    'ctx.rerun': '重新执行',
    'ctx.deleteFromHistory': '从历史删除',
    'ctx.copyCmd': '复制命令',
    'ctx.openFile': '打开文件',
    'ctx.expandCollapse': '展开/折叠',
    'ctx.openInCursor': '在 Cursor 中打开',
    'ctx.copyPath': '复制路径',
    'ctx.openKnowledge': '打开知识库',
    'ctx.openFolder': '打开文件夹',
    'ctx.openFileShort': '打开文件',
    'ctx.moveToTrash': '移到回收站',
    'ctx.viewDiff': '查看 Diff',
    'ctx.unstage': '取消暂存',
    'ctx.stage': '暂存',
    'ctx.discard': '丢弃修改',
    'ctx.openNote': '打开笔记',
    'ctx.deleteNote': '删除笔记',
    'ctx.renameBoard': '重命名',
    'ctx.deleteBoard': '删除看板',
    'ctx.open': '打开',
    'ctx.copyClipboard': '复制到剪贴板',
    'ctx.copyRelPath': '复制相对路径',
    'ctx.copyAbsPath': '复制绝对路径',
    'ctx.properties': '属性',
    'ctx.launch': '启动',
    'ctx.edit': '编辑',
    'ctx.clone': '克隆',
    'ctx.removeFromList': '从列表移除',
    'ctx.closeTab': '关闭标签',
    'ctx.copyValue': '复制内容',
    'ctx.deletePassword': '删除此密码',
    'subtab.closeConfirm': '确定关闭此标签页？',
    'terminal.closeTabConfirm': '确定关闭终端标签「{title}」？',
    'files.closeTabConfirm': '确定关闭文件夹标签「{title}」？',
    'files.goRoot': '回到初始文件夹',
    'vault.aria.checking': '检测中',
    'vault.aria.notLoggedIn': '未登录',
    'vault.aria.locked': '已锁定',
    'vault.aria.notSetup': '未设置',
    'vault.aria.error': '连接失败',
    'vault.aria.unlocked': '已解锁',
    'fontSize.xs': '特小',
    'fontSize.sm': '较小',
    'fontSize.md': '标准',
    'fontSize.lg': '较大',
    'fontSize.xl': '特大',
    'theme.light': '明亮',
    'theme.lightDesc': '标准浅色，清晰干净',
    'theme.soft': '柔和白',
    'theme.softDesc': '偏暖浅色，减少刺眼白光',
    'theme.dark': '深色',
    'theme.darkDesc': '经典暗色，适合夜间与低光环境',
    'theme.slate': '石墨',
    'theme.slateDesc': '灰蓝暗色，沉稳低调',
    'theme.warm': '护眼暖色',
    'theme.warmDesc': '暖调暗色，长时间浏览更舒适',
    'theme.contrast': '高对比度',
    'theme.contrastDesc': '黑白高对比，强化文字与边界',
    'cursorChat.changesNone': '无更改的文件',
    'cursorChat.changesCount': '{count} 个未保存的文件',
    'cursorChat.thinking': '正在思考',
    'cursorChat.generating': '生成回复中',
    'cursorChat.inputPlaceholder': 'Enter 发送 · Shift+Enter 换行',
    'cursorChat.mode.agent': 'Agent',
    'cursorChat.mode.agentDesc': '实现功能、重构与修复',
    'cursorChat.mode.plan': 'Plan',
    'cursorChat.mode.planDesc': '先规划方案，再执行修改',
    'cursorChat.mode.debug': 'Debug',
    'cursorChat.mode.debugDesc': '收集证据定位根因',
    'cursorChat.mode.multitask': 'Multitask',
    'cursorChat.mode.multitaskDesc': '并行拆分复杂任务',
    'cursorChat.mode.ask': 'Ask',
    'cursorChat.mode.askDesc': '只读分析，不修改文件',
    'cursorChat.model.auto': 'Auto',
    'cursorChat.model.autoDesc': '自动选择模型',
    'cursorChat.model.configure': '配置显示模型',
    'cursorChat.model.modalTitle': '显示模型',
    'cursorChat.model.modalHint': '勾选要在下拉框中显示的模型。默认按系列保留最新型号（GPT 2 个，Flash 等 3 个）。',
    'cursorChat.model.resetDefault': '恢复默认',
    'cursorChat.model.save': '保存',
    'cursorChat.model.cancel': '取消',
    'cursorChat.model.familyDefaultHint': '默认显示最新 {count} 个',
    'cursorChat.model.family.gpt': 'GPT',
    'cursorChat.model.family.composer': 'Composer',
    'cursorChat.model.family.claude': 'Claude',
    'cursorChat.model.family.gemini': 'Gemini',
    'cursorChat.model.family.flash': 'Flash',
    'cursorChat.model.family.grok': 'Grok',
    'cursorChat.model.family.codex': 'Codex',
    'cursorChat.model.family.kimi': 'Kimi',
    'cursorChat.model.family.other': '其他',
    'cursorChat.proxy.enable': '启用代理',
    'cursorChat.proxy.host': '主机',
    'cursorChat.proxy.port': '端口',
    'cursorChat.proxy.gptOnly': '仅 API 校验使用代理（对话在启用代理后始终走代理）',
    'cursorChat.proxy.hint': '会写入 Cursor 用户设置（http.proxy），本地 Agent 桥接通过代理访问 Cursor API。请确认代理软件已运行且端口正确（如 7890）。',
    'cursorChat.connect.title': '尚未连接 Cursor',
    'cursorChat.connect.desc': '每位登录用户使用各自的 Cursor API Key，对话在本地工作区运行。',
    'cursorChat.connect.settingsHint': '请在 Cursor 设置中配置 API Key 与代理。',
    'cursorChat.settings.open': '打开 Cursor 设置',
    'cursorChat.settings.title': 'Cursor 设置',
    'cursorChat.settings.subtitle': 'API Key 与代理配置',
    'cursorChat.settings.close': '关闭',
    'cursorChat.settings.apiKey': 'API Key',
    'cursorChat.settings.apiKeyLabel': 'API Key',
    'cursorChat.settings.apiKeyLink': '在 Cursor 控制台 → API Keys 获取',
    'cursorChat.settings.connect': '连接',
    'cursorChat.settings.connected': '已连接',
    'cursorChat.settings.disconnect': '断开连接',
    'cursorChat.settings.disconnectConfirmTitle': '断开连接',
    'cursorChat.settings.disconnectConfirm': '确定断开 Cursor API Key 连接？断开后将无法继续使用 Cursor 对话。',
    'cursorChat.settings.proxy': '代理',
    'cursorChat.promptPlaceholder': '选择提示词…',
    'cursorChat.promptCustom': '自定义…',
    'cursorChat.promptsModalTitle': '自定义提示词',
    'cursorChat.promptsModalHint': '拖拽左侧手柄调整顺序。每行一条提示词，选择后会填入输入框。',
    'cursorChat.promptsAddRow': '添加一行',
    'cursorChat.promptsSave': '保存',
    'cursorChat.promptsCancel': '取消',
    'cursorChat.promptsDrag': '拖拽排序',
    'cursorChat.promptsRemove': '删除',
    'cursorChat.promptsInputPlaceholder': '输入提示词内容',
    'cursorChat.addFile': '添加文件',
    'cursorChat.contextUsage': 'Context',
    'cursorChat.contextUsageTitle': 'Context Usage',
    'cursorChat.contextUsageRefresh': 'Refresh',
    'cursorChat.contextUsageEstimated': 'Token 用量为估算值，实际以 Cursor Agent 为准。',
    'cursorChat.contextUsageLoadFailed': '无法加载 Context Usage',
    'cursorChat.context.systemPrompt': 'System prompt',
    'cursorChat.context.toolDefinitions': 'Tool definitions',
    'cursorChat.context.rules': 'Rules',
    'cursorChat.context.skills': 'Skills',
    'cursorChat.context.mcp': 'MCP',
    'cursorChat.context.subagentDefinitions': 'Subagent definitions',
    'cursorChat.context.summarizedConversation': 'Summarized conversation',
    'cursorChat.context.conversation': 'Conversation',
    'cursorChat.queueTitle': '消息队列',
    'cursorChat.queueRunning': '执行中',
    'cursorChat.queueRemove': '移除',
    'cursorChat.queueStop': '停止',
    'cursorChat.cancelled': '已取消',
    'cursorChat.workspace': '工作区',
    'netassist.title': '网络助手',
    'netassist.connect': '连接',
    'netassist.disconnect': '断开',
    'netassist.disconnected': '未连接',
    'netassist.wsReady': '就绪',
    'netassist.wsFailed': 'WebSocket 连接失败',
    'netassist.wsNotReady': 'WebSocket 未连接',
    'netassist.notRunning': '请先连接',
    'netassist.networkSettings': '网络设置',
    'netassist.modeTcpServer': 'TCP Server',
    'netassist.modeTcpClient': 'TCP Client',
    'netassist.modeUdp': 'UDP',
    'netassist.localHost': '本地地址',
    'netassist.localPort': '本地端口',
    'netassist.remoteHost': '远程地址',
    'netassist.remotePort': '远程端口',
    'netassist.broadcast': '广播 (255.255.255.255)',
    'netassist.clients': '已连接客户端',
    'netassist.noClients': '暂无客户端连接',
    'netassist.dataLog': '数据日志',
    'netassist.dataSend': '数据发送',
    'netassist.displayFormat': '显示',
    'netassist.sendFormat': '发送',
    'netassist.checksum': '校验',
    'netassist.checksumNone': '无',
    'netassist.checksumSum': '累加和',
    'netassist.checksumXor': '异或',
    'netassist.checksumCrc16': 'CRC16 Modbus',
    'netassist.showTimestamp': '时间戳',
    'netassist.autoScroll': '自动滚动',
    'netassist.appendNewline': '附加 CR+LF',
    'netassist.loopSend': '循环发送',
    'netassist.loopInterval': '间隔 ms',
    'netassist.loopCount': '次数',
    'netassist.send': '发送',
    'netassist.sendPlaceholder': '输入要发送的数据…',
    'netassist.clearLog': '清空日志',
    'netassist.exportLog': '导出日志',
    'netassist.presets': '快捷指令',
    'netassist.savePreset': '保存当前',
    'netassist.noPresets': '暂无快捷指令',
    'netassist.presetEmpty': '发送区为空，无法保存',
    'netassist.presetName': '快捷指令名称',
    'netassist.presetDefaultName': '指令',
    'netassist.stats': '收 {recvBytes} B / {recvCount} 包 · 发 {sentBytes} B / {sentCount} 包',
    'gallery.unlockTitle': '解锁图库',
    'gallery.setupTitle': '初始化图库',
    'gallery.unlockDesc': '输入图库独立密码以查看和管理本地图片与媒体文件',
    'gallery.setupDesc': '首次使用请设置图库独立密码，用于加密本地图库配置',
    'gallery.unlockSubmit': '解锁',
    'gallery.setupSubmit': '创建并解锁',
    'gallery.setupPasswordPlaceholder': '设置图库独立密码（至少 6 位）',
    'gallery.confirmPasswordPlaceholder': '确认图库独立密码',
    'gallery.unlockPasswordPlaceholder': '输入图库独立密码',
    'gallery.passwordMin': '图库独立密码至少 6 个字符',
    'gallery.passwordMismatch': '两次输入的图库独立密码不一致',
    'gallery.passwordRequired': '请输入图库独立密码',
    'gallery.passwordWrong': '图库独立密码错误，还可尝试 {n} 次',
    'gallery.tooManyAttempts': '连续输错 3 次图库独立密码，已退出登录',
    'gallery.actionFailed': '操作失败',
    'gallery.statusError': '无法获取图库状态',
    'gallery.newAlbum': '新建图库',
    'gallery.albumName': '图库名称',
    'gallery.albumDefaultName': '我的图库',
    'gallery.noAlbums': '暂无图库，点击 + 添加',
    'gallery.deleteAlbumConfirm': '删除此图库？仅移除配置，不会删除磁盘文件。',
    'gallery.root': '根目录',
    'gallery.changeRoot': '更换根目录',
    'gallery.refresh': '刷新',
    'gallery.changePassword': '修改图库密码',
    'gallery.lock': '锁定',
    'gallery.securityBanner': '已解锁 · 相册配置 AES 加密 · 仅浏览本地媒体文件，不修改磁盘内容',
    'gallery.emptyFolder': '当前文件夹没有可显示的图片或媒体文件',
    'gallery.changePasswordTitle': '修改图库独立密码',
    'gallery.currentPassword': '当前图库独立密码',
    'gallery.newPassword': '新图库独立密码（至少 6 位）',
    'gallery.confirmNewPassword': '确认新图库独立密码',
    'gallery.confirmChange': '确认修改',
    'gallery.cancel': '取消',
    'gallery.newPasswordMin': '新图库独立密码至少 6 个字符',
    'gallery.newPasswordMismatch': '两次输入的新图库独立密码不一致',
    'gallery.passwordChanged': '图库独立密码已修改',
    'gallery.aria.checking': '检查中',
    'gallery.aria.locked': '已锁定',
    'gallery.aria.unlocked': '已解锁',
    'gallery.aria.notSetup': '未初始化',
    'gallery.aria.error': '状态异常',
    'gallery.aria.notLoggedIn': '未登录',
    'settings.title': '设置',
    'settings.subtitle': '管理账号、外观与全局偏好',
    'settings.close': '关闭',
    'settings.tabAccount': '账号信息',
    'settings.tabAppearance': '个性化',
    'settings.tabGlobal': '全局设置',
    'settings.tabShortcuts': '快捷键',
    'settings.tabAbout': '关于',
    'settings.backupDest': '备份目录',
    'settings.deleteAccountTitle': '注销账号',
    'settings.deleteAccountHint': '验证账号密码与密码库密码后，账号将在 7 天后彻底删除，期间可取消。',
    'settings.deleteAccountBtn': '注销账号…',
    'settings.deleteAccountModalTitle': '注销账号',
    'settings.deleteAccountStepMeta': '步骤 {step} / {total}',
    'settings.deleteAccountStep1Hint': '请输入当前账号的登录密码以继续。',
    'settings.deleteAccountStep2Hint': '请输入密码库独立密码以继续。',
    'settings.deleteAccountStep2SkipHint': '您尚未初始化密码库，无需验证密码库密码，点击下一步继续。',
    'settings.deleteAccountStep3Hint': '确认后，账号将进入 7 天注销冷静期。到期后将永久删除账号、项目与密码库数据，且无法恢复。',
    'settings.deleteAccountWarn1': '所有项目与笔记将被删除',
    'settings.deleteAccountWarn2': '密码库数据将被删除',
    'settings.deleteAccountWarn3': '7 天内可在设置中取消注销',
    'settings.deleteAccountPassword': '账号密码',
    'settings.deleteAccountVaultPassword': '密码库密码',
    'settings.deleteAccountVaultRequired': '请输入密码库独立密码',
    'settings.deleteAccountPrev': '上一步',
    'settings.deleteAccountNext': '下一步',
    'settings.deleteAccountConfirm': '确认注销',
    'settings.deleteAccountFinalConfirm': '确定注销账号？7 天后将永久删除所有数据。',
    'settings.deleteAccountScheduled': '注销申请已提交，账号将于 {date} 彻底删除。在此之前您仍可取消注销。',
    'settings.deletionPendingText': '账号将于 {date} 彻底删除。在此之前您仍可正常使用，也可取消注销。',
    'settings.cancelDeletion': '取消注销',
    'settings.cancelDeletionConfirm': '确定取消账号注销？',
    'settings.cancelDeletionDone': '已取消账号注销',
    'settings.accountStatusDeleting': '注销中',
    'settings.accountStatusPasswordSet': '已设置登录密码',
    'settings.accountStatusNoPassword': '尚未设置登录密码',
    'settings.cancel': '取消',
    'settings.shortcutsTitle': '键盘快捷键',
    'hotkeys.hint': '按分类查看快捷键；点击「更改」可录制新的组合键，Esc 取消录制。',
    'hotkeys.change': '更改',
    'hotkeys.reset': '恢复默认',
    'hotkeys.resetAll': '恢复全部默认',
    'hotkeys.resetAllConfirm': '确定恢复全部快捷键为默认？',
    'hotkeys.recording': '请按下…',
    'hotkeys.conflict': '快捷键已被「{action}」使用',
    'hotkeys.cat.global': '全局',
    'hotkeys.cat.notes': '笔记',
    'hotkeys.cat.files': '文件',
    'hotkeys.cat.repos': '代码仓库',
    'hotkeys.cat.code': 'Code',
    'hotkeys.cat.chatgpt': 'ChatGPT',
    'hotkeys.cat.apps': '启动软件',
    'hotkeys.cat.terminal': '终端',
    'hotkeys.cat.knowledge': '知识库',
    'hotkeys.cat.vault': '密码库',
    'hotkeys.global.openSettings': '打开设置',
    'hotkeys.global.openShortcuts': '打开快捷键设置',
    'hotkeys.global.commandPalette': '命令面板（全局搜索）',
    'hotkeys.global.toggleSidebar': '收起/展开侧栏',
    'hotkeys.global.goDashboard': '打开概览',
    'hotkeys.global.pageNotes': '切换到笔记',
    'hotkeys.global.pageFiles': '切换到文件',
    'hotkeys.global.pageRepos': '切换到代码仓库',
    'hotkeys.global.pageCode': '切换到 Code',
    'hotkeys.global.pageChatgpt': '切换到 ChatGPT',
    'hotkeys.global.pageApps': '切换到启动软件',
    'hotkeys.global.pageTerminal': '切换到终端',
    'hotkeys.global.pageKnowledge': '切换到知识库',
    'hotkeys.global.pageVault': '切换到密码库',
    'hotkeys.global.closeModal': '关闭弹窗',
    'hotkeys.notes.new': '新建笔记',
    'hotkeys.notes.togglePreview': '切换 Markdown 预览',
    'hotkeys.files.newTab': '新建文件夹标签',
    'hotkeys.files.togglePreview': '切换文件预览',
    'hotkeys.files.goRoot': '回到初始文件夹',
    'hotkeys.repos.refresh': '刷新仓库状态',
    'hotkeys.code.save': '保存文件',
    'hotkeys.code.toggleChat': '切换 Cursor 面板',
    'code.explorerSearchPlaceholder': '搜索文件…',
    'code.explorerSearchNoResults': '未找到匹配文件',
    'code.sidebar.explorer': '资源管理器',
    'code.sidebar.search': '搜索',
    'code.search.queryPlaceholder': '搜索',
    'code.search.replacePlaceholder': '替换',
    'code.search.includePlaceholder': 'files to include',
    'code.search.excludePlaceholder': 'files to exclude',
    'code.search.replaceAll': '全部替换',
    'code.search.noResults': '未找到结果',
    'code.search.searching': '搜索中…',
    'code.search.resultSummary': '{count} 个结果，{files} 个文件',
    'code.search.replaceAllConfirm': '将在工作区内替换所有匹配项，是否继续？',
    'code.search.replaceDone': '已替换 {count} 处，涉及 {files} 个文件',
    'hotkeys.chatgpt.newChat': '新对话',
    'hotkeys.apps.add': '添加软件',
    'hotkeys.terminal.newTab': '新建终端标签',
    'hotkeys.knowledge.togglePreview': '切换 Markdown 预览',
    'hotkeys.vault.focusUnlock': '聚焦解锁/新增',
  },
  en: {
    'app.title': 'DevTool - Local Dev Assistant',
    'nav.dashboard': 'Dashboard',
    'dashboard.helpTitle': 'Help',
    'dashboard.helpDesc': 'Product guide and FAQ for customers',
    'dashboard.helpMissing': 'Help file not found. Create {path} in the project root.',
    'dashboard.helpError': 'Failed to load help: {message}',
    'dashboard.diskLabel': 'Disk {mount}',
    'dashboard.diskBitLockerLocked': 'BitLocker locked — capacity unavailable',
    'nav.main': 'Main navigation',
    'nav.boards': 'Boards',
    'nav.notes': 'Notes',
    'nav.files': 'Files',
    'nav.repos': 'Repositories',
    'nav.code': 'Code',
    'nav.chatgpt': 'ChatGPT',
    'nav.netassist': 'Network assistant',
    'nav.apps': 'Launch pad',
    'nav.terminal': 'Terminal',
    'nav.global': 'Personal',
    'nav.knowledge': 'Knowledge',
    'nav.gallery': 'Gallery',
    'nav.vault': 'Password Vault',
    'launchpad.title': 'Launch pad',
    'launchpad.subtitle': 'Open terminal, pages, and apps in one click',
    'launchpad.appsTitle': 'My apps',
    'launchpad.customTitle': 'Custom buttons',
    'launchpad.addShortcut': 'Add button',
    'launchpad.customHint': 'Save a terminal cwd, app path, or page as a one-click button; drag tiles to reorder',
    'launchpad.customEmpty': 'No custom buttons yet. Click + to add.',
    'launchpad.addApp': 'Add app',
    'launchpad.addAppTitle': 'Add app',
    'launchpad.shortcutModalTitle': 'Add launch button',
    'launchpad.editShortcutTitle': 'Edit launch button',
    'launchpad.editShortcut': 'Edit',
    'launchpad.confirmSave': 'Save',
    'launchpad.shortcutKind': 'Type',
    'launchpad.kindTerminal': 'Open terminal (custom cwd)',
    'launchpad.kindCommand': 'Run command',
    'launchpad.kindPs1': 'Run PowerShell script',
    'launchpad.kindBat': 'Run batch script',
    'launchpad.kindPath': 'Launch app / open folder',
    'launchpad.kindPage': 'Go to page',
    'launchpad.kindUrl': 'Browser page',
    'launchpad.shortcutName': 'Button name',
    'launchpad.shortcutNamePlaceholder': 'Label shown on the button',
    'launchpad.shortcutTarget': 'Working directory',
    'launchpad.terminalCwdPlaceholder': 'Leave empty to use project default',
    'launchpad.pathTarget': 'App or folder path',
    'launchpad.pathTargetPlaceholder': 'Pick or enter a path',
    'launchpad.commandTarget': 'Command',
    'launchpad.commandTargetPlaceholder': 'npm run dev',
    'launchpad.commandRequired': 'Enter a command',
    'launchpad.scriptCwd': 'Working directory (optional)',
    'launchpad.scriptCwdPlaceholder': 'Leave empty to use the script folder',
    'launchpad.ps1CwdPlaceholder': 'Leave empty to use the script folder',
    'launchpad.ps1Target': 'PowerShell script (.ps1)',
    'launchpad.batTarget': 'Batch script (.bat)',
    'launchpad.scriptTargetPlaceholder': 'Pick or enter a script path',
    'launchpad.scriptRequired': 'Pick or enter a script path',
    'launchpad.scriptArgs': 'Arguments (optional)',
    'launchpad.scriptArgsPlaceholder': '-Env dev or arg1 arg2',
    'launchpad.scriptClosePrevious': 'Close the previous run of this script when launching',
    'launchpad.urlTarget': 'URL',
    'launchpad.urlTargetPlaceholder': 'https://example.com',
    'launchpad.urlRequired': 'Enter a URL',
    'launchpad.urlInvalid': 'Enter a valid http or https URL',
    'launchpad.shortcutPage': 'Page',
    'launchpad.pickPath': 'Browse',
    'pathPicker.folder': 'Click to choose folder',
    'pathPicker.folderOptional': 'Click to choose folder (optional)',
    'pathPicker.folderOptionalTerminal': 'Click to choose folder (empty = project default)',
    'pathPicker.exe': 'Click to choose program',
    'pathPicker.fileProgram': 'Click to choose program or folder',
    'pathPicker.script': 'Click to choose .ps1 script',
    'pathPicker.scriptBat': 'Click to choose .bat script',
    'pathPicker.repo': 'Click to choose Git repo folder',
    'launchpad.projectCwd': 'Project directory',
    'launchpad.noProjectPath': 'This project has no working directory configured',
    'launchpad.launchFailed': 'Launch failed',
    'launchpad.pickFailed': 'Selection failed',
    'launchpad.pathRequired': 'Pick or enter a path',
    'launchpad.removeShortcutConfirm': 'Remove this launch button?',
    'launchpad.removeAppConfirm': 'Remove this app from the list?',
    'launchpad.installedEmpty': 'No matching apps found',
    'launchpad.installedEmptyHint': 'Use “Pick executable” or “Pick folder” to add manually',
    'launchpad.sourceStartMenu': 'Start menu',
    'launchpad.sourceRegistry': 'Installed',
    'launchpad.sourceManual': 'Manual',
    'launchpad.addFailed': 'Add failed',
    'launchpad.scanFailed': 'Scan failed',
    'launchpad.cancel': 'Cancel',
    'launchpad.confirmAdd': 'Add',
    'locale.switch': 'Change language',
    'locale.zh': '中文',
    'locale.en': 'English',
    'status.connecting': 'Connecting…',
    'status.online': 'Connected',
    'status.offline': 'Disconnected',
    'status.healthOnline': 'Running',
    'status.healthOffline': 'Offline',
    'gate.subtitle': 'Local dashboard · Find files and projects quickly',
    'gate.login': 'Sign in',
    'gate.create': 'Create account',
    'gate.import': 'Import config',
    'gate.selectAccount': 'Account',
    'gate.password': 'Password',
    'gate.loginPasswordPlaceholder': 'Enter password',
    'gate.loginSubmit': 'Sign in',
    'gate.displayName': 'Display name',
    'gate.displayNamePlaceholder': 'Display name',
    'gate.loginNamePlaceholder': 'Enter display name',
    'gate.loginNameRequired': 'Enter display name',
    'gate.loginNameNotFound': 'Account not found',
    'gate.loginNameAmbiguous': 'Multiple accounts with this name',
    'gate.passwordMin': 'Password (min. 6 characters)',
    'gate.confirmPassword': 'Confirm password',
    'gate.createSubmit': 'Create and enter',
    'gate.configFile': 'Config file',
    'gate.importJsonPlaceholder': 'Or paste exported JSON…',
    'gate.configPassword': 'Config password',
    'gate.importReplace': 'Replace local account with same ID (if exists)',
    'gate.importHint': 'Includes projects, notes, apps, and encrypted vault (vault.enc)',
    'gate.importSubmit': 'Import and enter',
    'gate.setPasswordTitle': 'Set login password',
    'gate.setPasswordDesc': 'Account “{name}” has no password yet. Set one to use DevTool.',
    'gate.newPassword': 'New password',
    'gate.setPasswordNewPlaceholder': 'New password (min. 6 characters)',
    'gate.newPasswordPlaceholder': 'At least 6 characters',
    'gate.setPasswordSubmit': 'Set and continue',
    'gate.logout': 'Sign out',
    'sidebar.openSettings': 'Open settings',
    'sidebar.userTitle': 'Account: {name} · Click to open settings',
    'sidebar.collapse': 'Collapse sidebar',
    'sidebar.expand': 'Expand sidebar',
    'project.emptyTitle': 'No projects yet',
    'project.emptyDesc': 'Create a project first to use dashboard, terminal, files, repos, apps, and notes.',
    'project.emptyCreate': '+ New project',
    'ctx.copy': 'Copy content',
    'ctx.copyOutput': 'Copy output',
    'ctx.refresh': 'Refresh page',
    'ctx.viewOutput': 'View output',
    'ctx.rerun': 'Run again',
    'ctx.deleteFromHistory': 'Remove from history',
    'ctx.copyCmd': 'Copy command',
    'ctx.openFile': 'Open file',
    'ctx.expandCollapse': 'Expand / collapse',
    'ctx.openInCursor': 'Open in Cursor',
    'ctx.copyPath': 'Copy path',
    'ctx.openKnowledge': 'Open knowledge base',
    'ctx.openFolder': 'Open folder',
    'ctx.openFileShort': 'Open file',
    'ctx.moveToTrash': 'Move to trash',
    'ctx.viewDiff': 'View diff',
    'ctx.unstage': 'Unstage',
    'ctx.stage': 'Stage',
    'ctx.discard': 'Discard changes',
    'ctx.openNote': 'Open note',
    'ctx.deleteNote': 'Delete note',
    'ctx.renameBoard': 'Rename',
    'ctx.deleteBoard': 'Delete board',
    'ctx.open': 'Open',
    'ctx.copyClipboard': 'Copy to clipboard',
    'ctx.copyRelPath': 'Copy relative path',
    'ctx.copyAbsPath': 'Copy absolute path',
    'ctx.properties': 'Properties',
    'ctx.launch': 'Launch',
    'ctx.edit': 'Edit',
    'ctx.clone': 'Clone',
    'ctx.removeFromList': 'Remove from list',
    'ctx.closeTab': 'Close tab',
    'ctx.copyValue': 'Copy value',
    'ctx.deletePassword': 'Delete entry',
    'subtab.closeConfirm': 'Close this tab?',
    'terminal.closeTabConfirm': 'Close terminal tab “{title}”?',
    'files.closeTabConfirm': 'Close folder tab “{title}”?',
    'files.goRoot': 'Go to initial folder',
    'vault.aria.checking': 'Checking',
    'vault.aria.notLoggedIn': 'Not signed in',
    'vault.aria.locked': 'Locked',
    'vault.aria.notSetup': 'Not set up',
    'vault.aria.error': 'Connection failed',
    'vault.aria.unlocked': 'Unlocked',
    'fontSize.xs': 'Extra small',
    'fontSize.sm': 'Small',
    'fontSize.md': 'Medium',
    'fontSize.lg': 'Large',
    'fontSize.xl': 'Extra large',
    'theme.light': 'Light',
    'theme.lightDesc': 'Clean standard light theme',
    'theme.soft': 'Soft white',
    'theme.softDesc': 'Warm light theme, less glare',
    'theme.dark': 'Dark',
    'theme.darkDesc': 'Classic dark, good for night use',
    'theme.slate': 'Slate',
    'theme.slateDesc': 'Muted gray-blue dark theme',
    'theme.warm': 'Warm dark',
    'theme.warmDesc': 'Warm dark theme for long sessions',
    'theme.contrast': 'High contrast',
    'theme.contrastDesc': 'High contrast for readability',
    'cursorChat.changesNone': 'No changed files',
    'cursorChat.changesCount': '{count} unsaved file(s)',
    'cursorChat.thinking': 'Thinking',
    'cursorChat.generating': 'Generating',
    'cursorChat.inputPlaceholder': 'Enter to send · Shift+Enter for newline',
    'cursorChat.mode.agent': 'Agent',
    'cursorChat.mode.agentDesc': 'Build features, refactor, fix bugs',
    'cursorChat.mode.plan': 'Plan',
    'cursorChat.mode.planDesc': 'Plan first, then implement',
    'cursorChat.mode.debug': 'Debug',
    'cursorChat.mode.debugDesc': 'Gather evidence to find root cause',
    'cursorChat.mode.multitask': 'Multitask',
    'cursorChat.mode.multitaskDesc': 'Split complex work in parallel',
    'cursorChat.mode.ask': 'Ask',
    'cursorChat.mode.askDesc': 'Read-only analysis, no file edits',
    'cursorChat.model.auto': 'Auto',
    'cursorChat.model.autoDesc': 'Pick model automatically',
    'cursorChat.model.configure': 'Configure visible models',
    'cursorChat.model.modalTitle': 'Visible models',
    'cursorChat.model.modalHint': 'Choose which models appear in the dropdown. By default, the newest models per family are shown (GPT: 2, Flash and others: 3).',
    'cursorChat.model.resetDefault': 'Reset to default',
    'cursorChat.model.save': 'Save',
    'cursorChat.model.cancel': 'Cancel',
    'cursorChat.model.familyDefaultHint': 'Default: newest {count}',
    'cursorChat.model.family.gpt': 'GPT',
    'cursorChat.model.family.composer': 'Composer',
    'cursorChat.model.family.claude': 'Claude',
    'cursorChat.model.family.gemini': 'Gemini',
    'cursorChat.model.family.flash': 'Flash',
    'cursorChat.model.family.grok': 'Grok',
    'cursorChat.model.family.codex': 'Codex',
    'cursorChat.model.family.kimi': 'Kimi',
    'cursorChat.model.family.other': 'Other',
    'cursorChat.proxy.enable': 'Enable proxy',
    'cursorChat.proxy.host': 'Host',
    'cursorChat.proxy.port': 'Port',
    'cursorChat.proxy.gptOnly': 'Proxy for API validation only (chat always uses proxy when enabled)',
    'cursorChat.proxy.hint': 'Writes http.proxy to Cursor user settings so the local Agent bridge can reach Cursor API. Ensure your proxy is running (e.g. port 7890).',
    'cursorChat.connect.title': 'Cursor not connected',
    'cursorChat.connect.desc': 'Each signed-in user uses their own Cursor API Key; chat runs in the local workspace.',
    'cursorChat.connect.settingsHint': 'Configure API Key and proxy in Cursor settings.',
    'cursorChat.settings.open': 'Open Cursor settings',
    'cursorChat.settings.title': 'Cursor settings',
    'cursorChat.settings.subtitle': 'API Key and proxy',
    'cursorChat.settings.close': 'Close',
    'cursorChat.settings.apiKey': 'API Key',
    'cursorChat.settings.apiKeyLabel': 'API Key',
    'cursorChat.settings.apiKeyLink': 'Get key at Cursor Dashboard → API Keys',
    'cursorChat.settings.connect': 'Connect',
    'cursorChat.settings.connected': 'Connected',
    'cursorChat.settings.disconnect': 'Disconnect',
    'cursorChat.settings.disconnectConfirmTitle': 'Disconnect',
    'cursorChat.settings.disconnectConfirm': 'Disconnect your Cursor API Key? You will not be able to use Cursor chat until you connect again.',
    'cursorChat.settings.proxy': 'Proxy',
    'cursorChat.promptPlaceholder': 'Select prompt…',
    'cursorChat.promptCustom': 'Customize…',
    'cursorChat.promptsModalTitle': 'Custom prompts',
    'cursorChat.promptsModalHint': 'Drag the handle to reorder. One prompt per line; selecting fills the input.',
    'cursorChat.promptsAddRow': 'Add row',
    'cursorChat.promptsSave': 'Save',
    'cursorChat.promptsCancel': 'Cancel',
    'cursorChat.promptsDrag': 'Drag to reorder',
    'cursorChat.promptsRemove': 'Remove',
    'cursorChat.promptsInputPlaceholder': 'Prompt text',
    'cursorChat.addFile': 'Add file',
    'cursorChat.contextUsage': 'Context',
    'cursorChat.contextUsageTitle': 'Context Usage',
    'cursorChat.contextUsageRefresh': 'Refresh',
    'cursorChat.contextUsageEstimated': 'Token usage is estimated; actual usage depends on the Cursor Agent.',
    'cursorChat.contextUsageLoadFailed': 'Failed to load Context Usage',
    'cursorChat.context.systemPrompt': 'System prompt',
    'cursorChat.context.toolDefinitions': 'Tool definitions',
    'cursorChat.context.rules': 'Rules',
    'cursorChat.context.skills': 'Skills',
    'cursorChat.context.mcp': 'MCP',
    'cursorChat.context.subagentDefinitions': 'Subagent definitions',
    'cursorChat.context.summarizedConversation': 'Summarized conversation',
    'cursorChat.context.conversation': 'Conversation',
    'cursorChat.queueTitle': 'Message queue',
    'cursorChat.queueRunning': 'Running',
    'cursorChat.queueRemove': 'Remove',
    'cursorChat.queueStop': 'Stop',
    'cursorChat.cancelled': 'Cancelled',
    'cursorChat.workspace': 'Workspace',
    'netassist.title': 'Network assistant',
    'netassist.connect': 'Connect',
    'netassist.disconnect': 'Disconnect',
    'netassist.disconnected': 'Disconnected',
    'netassist.wsReady': 'Ready',
    'netassist.wsFailed': 'WebSocket connection failed',
    'netassist.wsNotReady': 'WebSocket not connected',
    'netassist.notRunning': 'Connect first',
    'netassist.networkSettings': 'Network settings',
    'netassist.modeTcpServer': 'TCP Server',
    'netassist.modeTcpClient': 'TCP Client',
    'netassist.modeUdp': 'UDP',
    'netassist.localHost': 'Local host',
    'netassist.localPort': 'Local port',
    'netassist.remoteHost': 'Remote host',
    'netassist.remotePort': 'Remote port',
    'netassist.broadcast': 'Broadcast (255.255.255.255)',
    'netassist.clients': 'Connected clients',
    'netassist.noClients': 'No clients connected',
    'netassist.dataLog': 'Data log',
    'netassist.dataSend': 'Send data',
    'netassist.displayFormat': 'Display',
    'netassist.sendFormat': 'Send as',
    'netassist.checksum': 'Checksum',
    'netassist.checksumNone': 'None',
    'netassist.checksumSum': 'Sum',
    'netassist.checksumXor': 'XOR',
    'netassist.checksumCrc16': 'CRC16 Modbus',
    'netassist.showTimestamp': 'Timestamp',
    'netassist.autoScroll': 'Auto scroll',
    'netassist.appendNewline': 'Append CR+LF',
    'netassist.loopSend': 'Loop send',
    'netassist.loopInterval': 'Interval ms',
    'netassist.loopCount': 'Count',
    'netassist.send': 'Send',
    'netassist.sendPlaceholder': 'Data to send…',
    'netassist.clearLog': 'Clear log',
    'netassist.exportLog': 'Export log',
    'netassist.presets': 'Quick commands',
    'netassist.savePreset': 'Save current',
    'netassist.noPresets': 'No quick commands',
    'netassist.presetEmpty': 'Send area is empty',
    'netassist.presetName': 'Command name',
    'netassist.presetDefaultName': 'Command',
    'netassist.stats': 'Rx {recvBytes} B / {recvCount} pkts · Tx {sentBytes} B / {sentCount} pkts',
    'gallery.unlockTitle': 'Unlock gallery',
    'gallery.setupTitle': 'Set up gallery',
    'gallery.unlockDesc': 'Enter your gallery password to browse and manage local images and media',
    'gallery.setupDesc': 'Set a gallery password to encrypt album configuration locally',
    'gallery.unlockSubmit': 'Unlock',
    'gallery.setupSubmit': 'Create and unlock',
    'gallery.setupPasswordPlaceholder': 'Gallery password (min 6 characters)',
    'gallery.confirmPasswordPlaceholder': 'Confirm gallery password',
    'gallery.unlockPasswordPlaceholder': 'Enter gallery password',
    'gallery.passwordMin': 'Gallery password must be at least 6 characters',
    'gallery.passwordMismatch': 'Gallery passwords do not match',
    'gallery.passwordRequired': 'Enter gallery password',
    'gallery.passwordWrong': 'Wrong gallery password. {n} attempts left',
    'gallery.tooManyAttempts': 'Too many failed attempts. Signed out.',
    'gallery.actionFailed': 'Action failed',
    'gallery.statusError': 'Could not load gallery status',
    'gallery.newAlbum': 'New album',
    'gallery.albumName': 'Album name',
    'gallery.albumDefaultName': 'My gallery',
    'gallery.noAlbums': 'No albums yet. Click + to add one.',
    'gallery.deleteAlbumConfirm': 'Remove this album? Files on disk are not deleted.',
    'gallery.root': 'Root',
    'gallery.changeRoot': 'Change root folder',
    'gallery.refresh': 'Refresh',
    'gallery.changePassword': 'Change gallery password',
    'gallery.lock': 'Lock',
    'gallery.securityBanner': 'Unlocked · Album config encrypted · Read-only media browsing',
    'gallery.emptyFolder': 'No images or media in this folder',
    'gallery.changePasswordTitle': 'Change gallery password',
    'gallery.currentPassword': 'Current gallery password',
    'gallery.newPassword': 'New gallery password (min 6 characters)',
    'gallery.confirmNewPassword': 'Confirm new gallery password',
    'gallery.confirmChange': 'Confirm',
    'gallery.cancel': 'Cancel',
    'gallery.newPasswordMin': 'New password must be at least 6 characters',
    'gallery.newPasswordMismatch': 'New passwords do not match',
    'gallery.passwordChanged': 'Gallery password updated',
    'gallery.aria.checking': 'Checking',
    'gallery.aria.locked': 'Locked',
    'gallery.aria.unlocked': 'Unlocked',
    'gallery.aria.notSetup': 'Not set up',
    'gallery.aria.error': 'Error',
    'gallery.aria.notLoggedIn': 'Not signed in',
    'settings.title': 'Settings',
    'settings.subtitle': 'Account, appearance, and preferences',
    'settings.close': 'Close',
    'settings.tabAccount': 'Account',
    'settings.tabAppearance': 'Appearance',
    'settings.tabGlobal': 'General',
    'settings.tabShortcuts': 'Shortcuts',
    'settings.tabAbout': 'About',
    'settings.backupDest': 'Backup folder',
    'settings.deleteAccountTitle': 'Delete account',
    'settings.deleteAccountHint': 'After verifying your login and vault passwords, your account will be permanently deleted in 7 days. You can cancel during that period.',
    'settings.deleteAccountBtn': 'Delete account…',
    'settings.deleteAccountModalTitle': 'Delete account',
    'settings.deleteAccountStepMeta': 'Step {step} / {total}',
    'settings.deleteAccountStep1Hint': 'Enter your account password to continue.',
    'settings.deleteAccountStep2Hint': 'Enter your vault password to continue.',
    'settings.deleteAccountStep2SkipHint': 'Your vault is not set up yet. No vault password is required — click Next to continue.',
    'settings.deleteAccountStep3Hint': 'After confirmation, your account enters a 7-day grace period. All account, project, and vault data will then be permanently deleted.',
    'settings.deleteAccountWarn1': 'All projects and notes will be deleted',
    'settings.deleteAccountWarn2': 'Vault data will be deleted',
    'settings.deleteAccountWarn3': 'You can cancel within 7 days in Settings',
    'settings.deleteAccountPassword': 'Account password',
    'settings.deleteAccountVaultPassword': 'Vault password',
    'settings.deleteAccountVaultRequired': 'Enter your vault password',
    'settings.deleteAccountPrev': 'Back',
    'settings.deleteAccountNext': 'Next',
    'settings.deleteAccountConfirm': 'Confirm deletion',
    'settings.deleteAccountFinalConfirm': 'Delete this account? All data will be permanently removed in 7 days.',
    'settings.deleteAccountScheduled': 'Deletion scheduled. Your account will be permanently deleted on {date}. You can cancel before then.',
    'settings.deletionPendingText': 'Your account will be permanently deleted on {date}. You can keep using DevTool until then, or cancel deletion.',
    'settings.cancelDeletion': 'Cancel deletion',
    'settings.cancelDeletionConfirm': 'Cancel account deletion?',
    'settings.cancelDeletionDone': 'Account deletion cancelled',
    'settings.accountStatusDeleting': 'Pending deletion',
    'settings.accountStatusPasswordSet': 'Login password set',
    'settings.accountStatusNoPassword': 'No login password yet',
    'settings.cancel': 'Cancel',
    'settings.shortcutsTitle': 'Keyboard shortcuts',
    'hotkeys.hint': 'Shortcuts by category. Click Change to record a new key combo; Esc cancels recording.',
    'hotkeys.change': 'Change',
    'hotkeys.reset': 'Reset',
    'hotkeys.resetAll': 'Reset all to defaults',
    'hotkeys.resetAllConfirm': 'Reset all shortcuts to defaults?',
    'hotkeys.recording': 'Press keys…',
    'hotkeys.conflict': 'Shortcut already used by “{action}”',
    'hotkeys.cat.global': 'Global',
    'hotkeys.cat.notes': 'Notes',
    'hotkeys.cat.files': 'Files',
    'hotkeys.cat.repos': 'Repositories',
    'hotkeys.cat.code': 'Code',
    'hotkeys.cat.chatgpt': 'ChatGPT',
    'hotkeys.cat.apps': 'Apps',
    'hotkeys.cat.terminal': 'Terminal',
    'hotkeys.cat.knowledge': 'Knowledge',
    'hotkeys.cat.vault': 'Password vault',
    'hotkeys.global.openSettings': 'Open settings',
    'hotkeys.global.openShortcuts': 'Open shortcuts settings',
    'hotkeys.global.commandPalette': 'Command palette (search)',
    'hotkeys.global.toggleSidebar': 'Toggle sidebar',
    'hotkeys.global.goDashboard': 'Open dashboard',
    'hotkeys.global.pageNotes': 'Go to Notes',
    'hotkeys.global.pageFiles': 'Go to Files',
    'hotkeys.global.pageRepos': 'Go to Repositories',
    'hotkeys.global.pageCode': 'Go to Code',
    'hotkeys.global.pageChatgpt': 'Go to ChatGPT',
    'hotkeys.global.pageApps': 'Go to Apps',
    'hotkeys.global.pageTerminal': 'Go to Terminal',
    'hotkeys.global.pageKnowledge': 'Go to Knowledge',
    'hotkeys.global.pageVault': 'Go to Password vault',
    'hotkeys.global.closeModal': 'Close dialog',
    'hotkeys.notes.new': 'New note',
    'hotkeys.notes.togglePreview': 'Toggle Markdown preview',
    'hotkeys.files.newTab': 'New folder tab',
    'hotkeys.files.togglePreview': 'Toggle file preview',
    'hotkeys.files.goRoot': 'Go to root folder',
    'hotkeys.repos.refresh': 'Refresh repo status',
    'hotkeys.code.save': 'Save file',
    'hotkeys.code.toggleChat': 'Toggle Cursor panel',
    'code.explorerSearchPlaceholder': 'Search files…',
    'code.explorerSearchNoResults': 'No matching files',
    'code.sidebar.explorer': 'Explorer',
    'code.sidebar.search': 'Search',
    'code.search.queryPlaceholder': 'Search',
    'code.search.replacePlaceholder': 'Replace',
    'code.search.includePlaceholder': 'files to include',
    'code.search.excludePlaceholder': 'files to exclude',
    'code.search.replaceAll': 'Replace All',
    'code.search.noResults': 'No results found',
    'code.search.searching': 'Searching…',
    'code.search.resultSummary': '{count} results in {files} files',
    'code.search.replaceAllConfirm': 'Replace all matches in the workspace?',
    'code.search.replaceDone': 'Replaced {count} occurrences in {files} files',
    'hotkeys.chatgpt.newChat': 'New chat',
    'hotkeys.apps.add': 'Add app',
    'hotkeys.terminal.newTab': 'New terminal tab',
    'hotkeys.knowledge.togglePreview': 'Toggle Markdown preview',
    'hotkeys.vault.focusUnlock': 'Focus unlock / add',
  },
};

let currentLocale = detectDefaultLocale();
let localeMenuEl = null;

function detectBrowserLocale() {
  const nav = (navigator.language || navigator.userLanguage || 'en').toLowerCase();
  return nav.startsWith('zh') ? 'zh' : 'en';
}

function detectDefaultLocale() {
  return detectBrowserLocale();
}

async function fetchServerDefaultLocale() {
  try {
    const apiBase = typeof API === 'string' ? API : '/api';
    const res = await fetch(`${apiBase}/locale/detect`);
    if (!res.ok) throw new Error('detect failed');
    const data = await res.json();
    if (data.locale === 'zh' || data.locale === 'en') return data.locale;
  } catch {
    /* fallback below */
  }
  return detectBrowserLocale();
}

async function initGateLocaleFromServer() {
  const locale = await fetchServerDefaultLocale();
  setLocale(locale, false);
}

function getLocale() {
  return currentLocale;
}

function t(key, params = {}) {
  const dict = MESSAGES[currentLocale] || MESSAGES.en;
  let str = dict[key] ?? MESSAGES.en[key] ?? key;
  for (const [k, v] of Object.entries(params)) {
    str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
  }
  return str;
}

function setLocale(locale, persist = true) {
  if (!SUPPORTED_LOCALES.includes(locale)) return;
  currentLocale = locale;
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  if (persist) {
    if (typeof uiSetGlobal === 'function' && typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      uiSetGlobal('locale', locale);
    }
    persistUserLocale(locale);
  }
  applyDocumentI18n();
  updateLocaleMenuState();
  document.dispatchEvent(new CustomEvent('localechange', { detail: { locale } }));
}

async function persistUserLocale(locale) {
  const token = typeof getSessionToken === 'function' ? getSessionToken() : null;
  if (!token) return;
  try {
    await api('/users/me/locale', {
      method: 'PUT',
      body: JSON.stringify({ locale }),
    });
  } catch (e) {
    console.warn('保存用户语言偏好失败', e);
  }
}

function applyDocumentI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.placeholder = t(key);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.title = t(key);
  });
  document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    const key = el.getAttribute('data-i18n-aria-label');
    if (key) el.setAttribute('aria-label', t(key));
  });
  const docTitle = document.querySelector('title[data-i18n-doc]');
  if (docTitle) {
    const key = docTitle.getAttribute('data-i18n-doc');
    if (key) document.title = t(key);
  }
  document.querySelectorAll('[data-i18n-status]').forEach((el) => {
    const key = el.getAttribute('data-i18n-status');
    if (!key) return;
    el.textContent = t(key);
  });
}

function syncLocaleFromUiState() {
  if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
    const loc = uiGetGlobal('locale');
    if (loc === 'zh' || loc === 'en') {
      setLocale(loc, true);
      return;
    }
    if (typeof uiSetGlobal === 'function') {
      uiSetGlobal('locale', getLocale());
    }
  }
}

async function applyUserLocale(user) {
  let locale = user?.locale;
  if (locale !== 'zh' && locale !== 'en') {
    if (typeof isUiStateLoaded === 'function' && isUiStateLoaded()) {
      locale = uiGetGlobal('locale');
    }
  }
  if (locale === 'zh' || locale === 'en') {
    setLocale(locale, true);
    return;
  }
  setLocale(await fetchServerDefaultLocale(), true);
}

function hideLocaleMenu() {
  if (!localeMenuEl) return;
  localeMenuEl.classList.add('hidden');
  const btn = document.getElementById('locale-toggle-btn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function updateLocaleMenuState() {
  if (!localeMenuEl) return;
  localeMenuEl.querySelectorAll('[data-locale]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.locale === currentLocale);
  });
}

function showLocaleMenu(anchor) {
  if (!localeMenuEl) return;
  const rect = anchor.getBoundingClientRect();
  localeMenuEl.classList.remove('hidden');
  localeMenuEl.style.visibility = 'hidden';
  const mw = localeMenuEl.offsetWidth;
  const mh = localeMenuEl.offsetHeight;
  const inFooter = anchor.closest('.sidebar-footer');
  let left;
  let top;
  if (inFooter) {
    left = rect.left;
    top = rect.top - mh - 8;
    if (top < 8) top = rect.bottom + 8;
    if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
  } else {
    left = rect.right + 8;
    top = rect.top;
    if (left + mw > window.innerWidth - 8) left = rect.left - mw - 8;
    if (top + mh > window.innerHeight - 8) top = window.innerHeight - mh - 8;
  }
  localeMenuEl.style.left = `${Math.max(8, left)}px`;
  localeMenuEl.style.top = `${Math.max(8, top)}px`;
  localeMenuEl.style.visibility = '';
  anchor.setAttribute('aria-expanded', 'true');
  updateLocaleMenuState();
}

function initLocaleToggle() {
  const btn = document.getElementById('locale-toggle-btn');
  if (!btn || btn.dataset.bound === '1') return;
  btn.dataset.bound = '1';

  localeMenuEl = document.createElement('div');
  localeMenuEl.id = 'locale-menu';
  localeMenuEl.className = 'locale-menu hidden';
  localeMenuEl.innerHTML = SUPPORTED_LOCALES.map((loc) => `
    <button type="button" class="locale-menu-item" data-locale="${loc}">${escapeHtml(t(`locale.${loc}`))}</button>
  `).join('');
  document.body.appendChild(localeMenuEl);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (localeMenuEl.classList.contains('hidden')) showLocaleMenu(btn);
    else hideLocaleMenu();
  });

  localeMenuEl.addEventListener('click', (e) => {
    const item = e.target.closest('[data-locale]');
    if (!item) return;
    setLocale(item.dataset.locale, true);
    hideLocaleMenu();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#locale-menu, #locale-toggle-btn')) hideLocaleMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideLocaleMenu();
  });

  document.addEventListener('localechange', () => {
    if (localeMenuEl) {
      localeMenuEl.querySelectorAll('[data-locale]').forEach((el) => {
        el.textContent = t(`locale.${el.dataset.locale}`);
      });
    }
  });
}

function initI18n() {
  document.documentElement.lang = currentLocale === 'zh' ? 'zh-CN' : 'en';
  applyDocumentI18n();
  initLocaleToggle();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initI18n);
} else {
  initI18n();
}

window.t = t;
window.getLocale = getLocale;
window.setLocale = setLocale;
window.applyDocumentI18n = applyDocumentI18n;
window.syncLocaleFromUiState = syncLocaleFromUiState;
window.applyUserLocale = applyUserLocale;
window.fetchServerDefaultLocale = fetchServerDefaultLocale;
window.initGateLocaleFromServer = initGateLocaleFromServer;
