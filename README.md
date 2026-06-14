# DevTool - 本地开发助手

本机 Web 应用：后端 API + 浏览器前端，用于日常开发中的命令执行、文件浏览和笔记管理。

## 功能

- **命令行** — 在本机执行 Shell 命令（PowerShell / CMD），查看 stdout / stderr
- **文件浏览** — 浏览本地目录，双击目录可设为命令行工作目录
- **笔记** — 创建、编辑、删除开发备忘（数据保存在 `data/notes.json`）

## 快速启动

```bash
# 1. 安装依赖
pip install -r requirements.txt

# 2. 启动服务
python backend/main.py
```

浏览器打开 **http://127.0.0.1:29173**

## 项目结构

```
DevTool/
├── backend/
│   └── main.py          # FastAPI 后端
├── frontend/
│   ├── index.html       # 页面
│   ├── styles.css       # 样式
│   └── app.js           # 前端逻辑
├── data/                # 运行时数据（自动创建）
│   └── notes.json
├── requirements.txt
└── README.md
```

## API 接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查 |
| POST | `/api/exec` | 执行命令 |
| GET | `/api/files?path=` | 列出目录 |
| GET | `/api/notes` | 获取所有笔记 |
| POST | `/api/notes` | 创建笔记 |
| PUT | `/api/notes/{id}` | 更新笔记 |
| DELETE | `/api/notes/{id}` | 删除笔记 |

## 注意事项

- 本工具在本地运行，命令执行具有与启动用户相同的系统权限，请谨慎使用
- 默认仅监听 `127.0.0.1`，不对外网暴露
- 数据存储在本地 `data/` 目录
