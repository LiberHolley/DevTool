"""DevTool 客户端连接中心服务器的配置（硬编码地址）。"""

# 中心服务器地址 — 部署到树莓派后改为实际 IP，例如 http://192.168.1.100:55666
CENTRAL_SERVER_BASE_URL = "http://127.0.0.1:55666"

# HTTP 请求超时（秒）
CENTRAL_REQUEST_TIMEOUT = 15.0
