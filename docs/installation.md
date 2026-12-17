# 安装与维护

[English](installation.en.md) · **简体中文** · [首页](../README.zh-CN.md) · [Docker 部署](docker.md) · [下载发行包](https://github.com/xqcherry/Codex-WebUI/releases)

Linux x64（x86_64）或 ARM64（aarch64），Node.js 24.12+、已登录的 Codex CLI、系统 Python 3 和 `flock`。在线安装需要 `curl`，桌面安装还需 PyGObject、GTK 3 和浏览器。Git 功能需要 Git、bubblewrap 和非特权用户命名空间。

## 桌面安装

使用运行 Codex 的普通用户，按[快速开始](../README.zh-CN.md#快速开始)安装。从应用菜单打开 **Codex Web UI**，选择「打开工作区」。

离线安装时，将同一版本的压缩包、校验文件和安装脚本放在同一目录，执行：

```sh
bash install-codex-webui.sh --from-dir .
```

## 无桌面环境

下载[发行版](https://github.com/xqcherry/Codex-WebUI/releases/latest)的安装脚本。若 `bash install-codex-webui.sh --help` 列出 `--server`，可直接安装，无需 GTK：

```sh
bash install-codex-webui.sh --server
~/.local/bin/codex-webui open    # 服务启动后获取链接
```

首次安装通过环境检查后，脚本会启动 systemd 用户服务。若未启动，用 `~/.local/bin/codex-webui doctor` 排查。无 systemd 时，用 `~/.local/bin/codex-webui start --foreground` 前台运行，再在另一终端获取链接。

**旧版脚本或手动安装**：下载 Linux 压缩包及同名的 `.sha256` 文件。将版本号换成下载的版本，在下载目录执行：

```sh
version=2.3.1
arch=x64    # ARM64: arch=arm64
name="codex-webui-$version-linux-$arch"
sha256sum --strict -c "$name.tar.gz.sha256" &&
  dir=$(mktemp -d "$HOME/codex-webui.XXXXXXXX") &&
  tar -xzf "$name.tar.gz" -C "$dir" &&
  cd "$dir/$name" &&
  sha256sum --strict --quiet -c SHA256SUMS
```

校验通过后，在解压目录安装用户服务并获取访问链接：

```sh
node deploy/service.mjs install
systemctl --user enable --now codex-webui.service
node apps/bff/open.mts --link
```

不使用 systemd 时，改用 `node apps/bff/main.mts` 前台运行，在另一个终端从相同目录获取链接。

## 从源码运行

在仓库根目录使用 pnpm 12.9.1：

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

在另一个终端运行 `pnpm open`。默认端口为 `43101`，数据目录为 `~/.codex`。并行运行多个实例时，分别设置不同的 `PORT` 和 `CODEX_HOME`，获取链接时使用对应的数据目录。

## 访问与数据

- 访问链接有效期为 30 天，请勿分享。泄露后在启动器重置密钥，或执行 `node apps/bff/open.mts --rotate` 撤销旧链接及关联登录。
- 远程使用时，通过 SSH 转发端口，再打开服务端生成的链接。不要直接将服务暴露到公网。
- 原生会话和登录由 Codex CLI 管理。Web UI 的项目列表和偏好保存在 `$CODEX_HOME/webui/` 下，项目文件仍在原目录。

```sh
ssh -N -L 127.0.0.1:43101:127.0.0.1:43101 user@server
```

## 升级、回滚与卸载

先保存文件，等待任务和审批结束，备份项目文件和 Web UI 配置。

**脚本安装**：若已有 `~/.local/bin/codex-webui`，用 `codex-webui update --check` 检查更新，`update` 升级，`rollback` 回退，`uninstall` 卸载。若命令不在 `PATH` 中，请使用完整路径。

**手动安装或旧版**：

1. 停止服务，保留旧程序目录。
2. 将新版本解压到独立目录并校验。桌面端在「安装与服务管理 → 切换程序目录」选择新目录。手动安装的用户服务先执行 `systemctl --user stop codex-webui.service`，再从新目录重复安装和启动步骤。
3. 保持原有端口与数据目录，重新连接并检查项目和历史。回滚时停服，按相同步骤切回旧目录。
4. 卸载时，在启动器移除用户服务和菜单入口。命令行安装的服务可在程序目录执行 `node deploy/service.mjs uninstall`。仅删除不再使用的程序目录，保留项目和 Codex 数据。
