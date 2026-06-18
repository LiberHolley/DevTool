"""中心服务器配置。部署到树莓派时请修改 CENTRAL_HOST 为实际 IP。"""

from pathlib import Path

# 中心服务器监听地址（DevTool 客户端通过 central_config 连接此地址）
CENTRAL_HOST = "127.0.0.1"
PORT = 55666

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(__file__).resolve().parent / "data"

# 默认管理员（首次启动自动创建）
DEFAULT_ADMIN_USERNAME = "admin"
DEFAULT_ADMIN_PASSWORD = "123456"

# 邮箱验证码
EMAIL_CODE_TTL_SECONDS = 600
EMAIL_CODE_LENGTH = 6
EMAIL_DEV_MODE = True  # True: 验证码打印到控制台（开发/无 SMTP 时）

# SMTP（可选，留空则仅 dev 模式）
SMTP_HOST = ""
SMTP_PORT = 587
SMTP_USER = ""
SMTP_PASSWORD = ""
SMTP_FROM = "devtools@localhost"

SESSION_TTL_SECONDS = 30 * 24 * 3600
ADMIN_SESSION_TTL_SECONDS = 8 * 3600
MIN_PASSWORD_LEN = 6
PBKDF2_ITERATIONS = 600_000
