# 12 · Docker Compose 部署

[总览](../README.md) · [安全边界](03-security.md) · [运维、升级与回滚](05-operations.md)

适用于 Linux x86_64、Docker Engine 和 Compose v2。镜像包含 Node.js 24、Codex CLI、Web UI 及其运行依赖，不占用宿主机已安装的 Node 或 Codex 环境。Web UI 仍只通过本机 loopback 地址访问，认证、Host/Origin 校验和单实例限制保持不变。Docker 部署从源码仓库构建，不以预构建发行压缩包为构建上下文。

## 快速开始

在包含 `compose.yaml` 的仓库根目录执行。首次构建需要从 npm 和发行版软件源下载依赖，耗时取决于网络。

```sh
cp .env.example .env    # 可选，用于修改端口、CLI 版本或文件属主
docker compose build
docker compose run --rm --entrypoint codex codex-webui login --device-auth
docker compose up -d
docker compose exec codex-webui node apps/bff/open.mts --link
```

若本机 `43101` 已被其他实例占用，在 `.env` 中设置 `CODEX_WEBUI_PORT=43102`；容器监听、宿主机发布、配对链接和浏览器访问统一使用该端口，不要只改端口映射。

设备登录命令打印一个网址和验证码，在任意浏览器完成授权。随后打开最后一条命令打印的 `http://127.0.0.1:43101/?token=…`，该链接 30 天有效。服务启动后若才完成登录，执行 `docker compose restart codex-webui`，再重新取得配对链接。

也可使用 API key 登录，不需要交互式浏览器：

```sh
printf '%s' "$OPENAI_API_KEY" | docker compose run --rm -T --entrypoint codex codex-webui login --with-api-key
```

`docker compose ps` 用于查看状态，`docker compose logs -f codex-webui` 用于查看启动诊断。健康检查只核对静态页面能否返回，不代表账号已登录或模型可访问。

### 页面登录限制

容器内 Codex CLI 的网页 OAuth 回调监听在容器自己的本机端口，不会自动到达宿主机浏览器。首次登录和重新登录使用上面的 `codex login --device-auth`；不要依赖 Web UI 的“登录 ChatGPT”按钮完成容器内登录。配对链接只解锁 Web UI，不登录 Codex 账号。

## 数据与项目目录

默认使用两个命名卷：

| 卷 | 容器路径 | 内容 |
| --- | --- | --- |
| `webui-home` | `/home/node` | Codex 登录、原生会话与配置、Web UI 项目和偏好、SSH 密钥、Git 配置 |
| `codex-workspace` | `/home/node/workspace` | 可供 Web UI 授权的项目目录 |

实际卷名会带 Compose 项目前缀，可用 `docker volume ls` 查看。项目浏览器以 `/home/node` 为起点，`workspace` 可直接选择；在终端中把仓库克隆到 `/home/node/workspace`，或把宿主机目录绑定到该路径：

```yaml
# compose.override.yaml
services:
  codex-webui:
    volumes:
      - type: bind
        source: /absolute/path/to/repositories
        target: /home/node/workspace
```

同一目标路径会覆盖默认的 `codex-workspace` 卷。绑定目录需要能被容器内用户读写；默认 UID/GID 是 `1000:1000`。若宿主机用户不同，在首次构建前于 `.env` 中设置 `PUID`、`PGID`，使镜像内 `node` 用户与宿主机目录属主一致，然后重新构建：

```sh
PUID=$(id -u) PGID=$(id -g) docker compose build
```

命名卷在创建时继承镜像内用户属主。更改 `PUID`/`PGID` 后，已有卷需要自行调整属主或迁移数据，不会自动递归改写。默认不挂载宿主机的 `~/.codex`，避免把同一个 `CODEX_HOME` 同时交给宿主 Web UI 和容器 Web UI；容器与宿主机的 `/tmp` 不共享，实例锁不能代替这种隔离。

## 远程访问

Compose 只发布 `127.0.0.1`。在另一台电脑上通过 SSH 本地端口转发使用，不要开放公网端口、反向代理或 `network_mode: host`：

```sh
ssh -N -L 127.0.0.1:43101:127.0.0.1:43101 user@server
```

远程执行 `docker compose exec codex-webui node apps/bff/open.mts --link` 取得链接，在本机浏览器打开该链接。两端端口要保持一致；若修改 `CODEX_WEBUI_PORT`，SSH 转发的两端端口也一起修改。必须使用 `127.0.0.1:<端口>`，不要换成 `localhost`；访问层校验的 Host 和页面 Origin 固定为 `http://127.0.0.1:<端口>`，并拒绝代理转发头。

## 升级与回滚

先等待运行中的任务和待审批请求结束，停止服务，再备份需要保留的数据：

```sh
docker image tag codex-webui:local codex-webui:previous
docker compose stop codex-webui
docker compose run --rm --no-deps --entrypoint tar codex-webui \
  czf - -C /home/node --exclude=./workspace . > webui-home-backup.tgz
```

备份包含 Codex 登录、SSH 密钥和会话，按凭据保护。绑定挂载的项目由宿主机自行备份；使用命名卷时，可另用同样的 `tar` 命令备份 `/home/node/workspace`。恢复前先停服务，再执行：

```sh
docker compose run --rm --no-deps --entrypoint tar codex-webui \
  xzf - -C /home/node < webui-home-backup.tgz
docker compose up -d
```

更新源码或 `CODEX_VERSION` 后重建并替换容器：

```sh
docker compose build --pull
docker compose up -d --force-recreate
```

镜像内的 Codex CLI 由 `CODEX_VERSION` 固定，默认 `0.178.0`。不在运行中的容器里执行 `codex update`，因为更新可能落在镜像层并在下次替换时丢失；通过重建镜像更新 CLI。回退时用保留的旧镜像和与当前 CLI 数据兼容的版本：

```sh
docker compose stop codex-webui
CODEX_WEBUI_IMAGE=codex-webui:previous docker compose up -d --no-build --force-recreate
```

`webui-home` 中的数据在替换镜像时保留。升级 Codex CLI 前先备份，并核对新 CLI 是否仍满足[架构与协议](02-architecture.md)要求；界面重启后需要重新取得配对链接。

## 扩展运行环境

镜像内置 Node.js 24、npm、Git、Bash、Python 3、ripgrep、bubblewrap、curl 和 OpenSSH 客户端。需要其他语言工具链时，基于已构建的镜像增加一层，再用 Compose 使用该标签：

```dockerfile
# Dockerfile.local
FROM codex-webui:local
USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends golang-go \
  && rm -rf /var/lib/apt/lists/*
USER node
```

```sh
docker build -f Dockerfile.local -t codex-webui:custom .
CODEX_WEBUI_IMAGE=codex-webui:custom docker compose up -d --no-build --force-recreate
```

## 故障排查

| 现象 | 检查与处理 |
| --- | --- |
| 页面返回 403 | 使用 `127.0.0.1:<端口>` 和对应 Origin，不使用 `localhost`、反向代理或额外转发头；确认端口与 `CODEX_WEBUI_PORT` 一致。 |
| 页面打不开、容器不断重启 | 查看 `docker compose logs codex-webui`；确认端口未被占用、`CODEX_WEBUI_PORT` 在 1024–65535、卷权限没有异常。 |
| 配对命令提示先启动服务 | 先 `docker compose up -d`，确认 `docker compose ps` 中容器运行，再执行 `open.mts --link`。 |
| 登录后仍提示未登录 | 用 `docker compose exec codex-webui codex login status` 核对；网页登录按钮不适用于容器回调，改用设备登录并重启服务。 |
| 链接失效或登录数过多 | 重新执行 `open.mts --link`；需要撤销旧链接和关联窗口时执行 `open.mts --rotate`。令牌只放在浏览器中，不写入工单或日志。 |
| Git 视图不可用 | 确认宿主内核允许非特权用户命名空间，并保留 Compose 中的 `seccomp=unconfined`、`apparmor=unconfined`；bubblewrap 需要创建嵌套的用户和挂载命名空间。受限容器运行时中此项可能无法启用。 |
| 项目目录不可写 | 将 `.env` 的 `PUID`/`PGID` 设为宿主机目录属主后重新构建；已有命名卷需按上节调整属主。确认绑定源不是只读挂载。 |
| 图片或字体异常 | 检查反代或浏览器扩展是否注入了额外脚本；应用 CSP 只允许同源资源。 |

## 安全边界

镜像内进程以非 root 的 `node` 用户运行，丢弃全部 Linux capabilities，Compose 只发布宿主机 loopback 端口。为了容纳 Codex 和 Git 使用的 bubblewrap，Compose 关闭了 Docker 默认 seccomp 与 AppArmor 配置；这会让容器内进程拥有更大的系统调用集合。该部署按可信本机开发环境设计，不要同时挂载 Docker socket、宿主主目录或扩大端口绑定范围。终端和模型执行的操作仍受 Codex 自身权限与沙箱控制；容器不是额外的强隔离层。
