OpenVSCode Server（DevTool 内置 VS Code 页）
============================================

重要：官方仅提供 Linux 版（.tar.gz），没有 Windows 安装包。
DevTool 在 Windows 上会通过 WSL 自动运行该 Linux 版。

下载（Windows / Linux 通用，选 linux-x64）
------------------------------------------
版本 v1.96.4，Linux x64：

https://github.com/gitpod-io/openvscode-server/releases/download/openvscode-server-v1.96.4/openvscode-server-v1.96.4-linux-x64.tar.gz

全部版本：

https://github.com/gitpod-io/openvscode-server/releases

放置位置
--------
解压到 DevTool 安装根目录下的 vscode 文件夹。

若解压后出现子目录 openvscode-server-v1.x.x/，请将其中的文件移到 vscode/ 根下。

最终必须存在：

  vscode\bin\openvscode-server

示例（开发仓库）：

  D:\Work\DevTool\
    backend\
    frontend\
    vscode\
      bin\
        openvscode-server
      ...

Windows 额外要求
----------------
1. 安装 WSL：在 PowerShell（管理员）运行  wsl --install  并重启
2. 下载上面的 linux-x64.tar.gz（不是 zip，也没有 win32 版）
3. 解压到 DevTool\vscode\

可用 tar 解压（Windows 10+ 自带）：

  mkdir D:\Work\DevTool\vscode
  tar -xzf openvscode-server-v1.96.4-linux-x64.tar.gz -C D:\Work\DevTool\vscode
  （再把子目录里的文件移到 vscode 根下）

或运行脚本自动下载解压：

  powershell -ExecutionPolicy Bypass -File packaging\fetch-openvscode.ps1 -Root D:\Work\DevTool

环境变量（高级）
----------------
  DEVTOOL_OPENVSCODE_BIN  指定 openvscode-server 可执行文件路径
  DEVTOOL_OPENVSCODE_DIR  指定 vscode 根目录
