<p align="center">
  <img src="./apps/web/public/logo.png" width="200" alt="FlowLens Logo" style="margin-bottom: 16px;">
  <br>
  <b style="font-size: 32px;">观流 · FlowLens</b>
</p>

<p align="center">
  <b>让你的网络流量一目了然。</b><br>
  <span>实时监控 · 流量分析 · 连接排查 · 多网关管理</span>
</p>

<p align="center">
  <a href="./README.md">English</a> | <b>中文</b> | <a href="./README.ja.md">日本語</a>
</p>

<p align="center">
  <a href="https://github.com/purezra/neko-master/stargazers"><img src="https://img.shields.io/github/stars/purezra/neko-master?style=flat-square&color=yellow" alt="Stars"></a>
  <a href="https://github.com/purezra/neko-master/blob/main/LICENSE"><img src="https://img.shields.io/github/license/purezra/neko-master?style=flat-square&color=green" alt="License"></a>
  <img src="https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=node.js" alt="Node.js 22">
  <a href="https://github.com/purezra/neko-master/actions/workflows/docker-build.yml"><img src="https://img.shields.io/github/actions/workflow/status/purezra/neko-master/docker-build.yml?style=flat-square&label=Docker%20CI" alt="Docker CI"></a>
  <a href="./docs/architecture.md"><img src="https://img.shields.io/badge/docs-architecture-0ea5e9?style=flat-square" alt="Architecture Docs"></a>
</p>

> [!IMPORTANT]
> **免责声明**
>
> 本项目为 **网络流量分析与可视化工具**，用于展示与统计本地网关的流量数据。
>
> 本项目 **不提供任何网络接入服务、代理订阅或跨网络连接功能**。
> 所有数据均来源于用户自有网络环境。
>
> 本项目遵循 MIT 协议开源，不对因使用本软件产生的任何后果承担责任。请在合规范围内使用。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/neko-master-overview-light.png" alt="FlowLens 界面预览（浅色 1）" />
    </td>
    <td align="center" width="50%">
      <img src="./assets/neko-master-regions-light.png" alt="FlowLens 界面预览（浅色 2）" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/neko-master-rules-dark.png" alt="FlowLens 界面预览（深色 1）" />
    </td>
    <td align="center" width="50%">
      <img src="./assets/neko-master-domains-dark.png" alt="FlowLens 界面预览（深色 2）" />
    </td>
  </tr>
</table>

## 关于 FlowLens

**FlowLens（观流）** 把网络流量、连接路径与代理健康放进同一个视图里。

FlowLens 由 [purezra](https://github.com/purezra) 维护，基于 [foru17](https://github.com/foru17) 的 [Neko Master](https://github.com/foru17/neko-master) 演进而来，原项目仍单独署名致谢。

它是一个面向家庭与边缘网关环境的轻量自托管分析面板：

- **一个面板，适配多种代理内核**：直连 Clash / Mihomo（OpenClash、Nikki）、sing-box、Surge，以及 daeuniverse 系的 dae / Honk；无法直接访问的远端网关可以交给 Go Agent 上报。
- **适合跑在常开的设备上**：NAS、ARM 单板（LubanCat、树莓派）或 x86 迷你主机都可以。Docker 镜像同时支持 `linux/amd64` 与 `linux/arm64`。
- **为局域网而生**：直接通过内网轮询路由器的控制器 API，默认全部数据存在 SQLite，需要长期留存时可以选择启用 ClickHouse。

## ✨ 功能亮点

- **代理内核自动检测**：输入一个路由器 IP（或完整地址），自动探测常用控制器端口（`9527` 对应 Honk / dae，`9090` / `9091` 对应 Clash / Mihomo / OpenClash / Nikki / sing-box，`6171` 对应 Surge），返回识别到的内核与版本，并提示是否需要填写认证凭据或先在 Doona 初始化管理员。
- **原生支持 daeuniverse 系**：通过 Doona 的 `/api/v1` API 接入 **dae** 与 **Honk**，支持只读连接诊断、Honk 出站计数、订阅额度快照，以及带归属与覆盖度标注的「机场 × 策略组」用量历史。
- **多后端实时诊断**：选中多台路由器时，可以在一个视图里同时查看它们的实时连接，按路由器 / 设备 / 策略组筛选，按设备或策略组分组，切换 0.5 秒 / 1 秒 / 2 秒刷新频率，并合并展示共享同一订阅的机场额度快照。
- **连接级排查**：查看最近访问过的域名、命中规则与实际策略链，检测节点延迟，在 Selector 策略组中切换节点，断开单条连接（写操作仅支持 Clash 兼容内核与 sing-box；dae / Honk 为只读诊断）。
- **机场用量趋势**：每条订阅的剩余量 / 已用量曲线，点击相邻日期之间的线段即可查看该时段消耗的域名与设备归属。
- **网关错误日志**：采集器自己订阅 mihomo 的 `/logs` 实时流，路由器 `/tmp/openclash.log` 被轮转清空也不影响历史，可一键导出 JSON / Markdown 报告。
- **八套配色**：4 套浅色 + 4 套深色主题以及跟随系统，七项主导航，支持 PWA 安装与中英文界面。

## 📋 目录

- [关于 FlowLens](#关于-flowlens)
- [功能亮点](#-功能亮点)
- [功能](#-功能)
- [支持的网关](#支持的网关)
- [界面导览](#-界面导览)
- [深入阅读](#-深入阅读)
- [快速开始](#-快速开始)
- [首次使用](#-首次使用)
- [Agent 部署](#-agent-部署)
- [配置](#-配置)
- [反向代理与 Tunnel](#-反向代理与-tunnel)
- [ClickHouse（可选）](#-clickhouse可选)
- [认证与安全](#-认证与安全)
- [数据、保留与备份](#-数据保留与备份)
- [端口冲突解决](#-端口冲突解决)
- [常见问题](#-常见问题)
- [架构文档指引](#-架构文档指引)
- [反馈与 Issue](#-反馈与-issue)
- [项目结构](#-项目结构)
- [技术栈](#-技术栈)
- [参与贡献](#-参与贡献)
- [许可证](#-许可证)

## ✨ 功能

所有视图共用顶部的后端选择器与时间范围，切换视图不会改变你正在看的范围。

| 区域 | 作用 |
| --- | --- |
| 📊 **概览** | 实时上 / 下行与当前网速、支持「流量 / 网速」切换的趋势图，以及域名 / 代理 / 地区 Top 榜；点开任意一行（或按回车）可看该对象的按天历史或明细 |
| 🔍 **时段对比** | 今天对昨天、本周对上周，或任意时段与紧邻的上一时段对比；另有机场用量趋势与设备 / 域名对比弹窗 |
| 🌐 **流向** | 按域名（含关联 IP）、按 IP（ASN + 地理位置）、按地区在世界地图上查看，三个视图口径一致 |
| 📱 **设备** | 每个设备的总量、可编辑的备注与分组、设备 ⇄ 域名 ⇄ 规则下钻，以及单设备的按天趋势 |
| 🛣️ **路由分析** | 规则侧按顶层策略组聚合（多跳链路归并到最后一跳），代理侧按完整 `proxy.chain` 聚合，另有可交互的规则链路图 |
| ❤️ **网关状态** | 跨全部后端的健康趋势、连接诊断（单后端或聚合多后端）、Honk 出站统计，以及可导出 JSON / Markdown 的错误日志 |
| 🧩 **后端管理** | Clash / Mihomo、sing-box、Surge、dae 与 Honk 直连后端及 Agent 模式；内核自动检测；实时与已登记的版本信息；按后端隔离数据 |
| 💾 **导出数据** | 任意对象导出 JSON / CSV / XLSX，支持选择范围、分页、按设备拆 Sheet 与导出历史 |
| 🗄️ **存储** | 默认 SQLite；可选 ClickHouse 做长周期留存，支持双写与自动读路由 |
| 🔐 **访问控制** | Token 鉴权、固定 Cookie 密钥、按后端隔离数据、只读的演示模式 |
| 🌙 **日常体验** | 支持 PWA 安装、8 套配色（4 浅色 / 4 深色）+ 跟随系统、中英文界面 |

## 支持的网关

| 网关 / 内核 | 后端类型 | 连接方式 | FlowLens 能获取什么 |
| --- | --- | --- | --- |
| Clash / Mihomo（OpenClash、Nikki） | `Clash / Mihomo` | WebSocket + REST（通常端口 `9090`） | 实时流量、规则 / 代理、订阅快照、网关错误日志流，以及支持切换节点、延迟检测与断开连接的连接诊断 |
| sing-box | `sing-box` | Clash 兼容 API（通常端口 `9090`） | 流量、规则 / 代理、连接诊断 |
| Surge v5+ | `Surge` | HTTP API 轮询（通常端口 `6171`，`x-key` 鉴权，约 2 秒刷新） | 流量、规则、代理、网关错误日志；不支持直连诊断 |
| dae（Doona） | `dae / Doona` | daeuniverse 原生 `/api/v1`（通常端口 `9527`） | 用户态 TCP 流量、连接、只读连接诊断 |
| Honk（Doona） | `Honk / Doona` | daeuniverse 原生 `/api/v1`（通常端口 `9527`） | 用户态 TCP + UDP 流量、连接、只读连接诊断、Honk 出站计数、订阅额度快照与机场 × 策略组用量历史 |
| Agent（远端网关） | `Clash / Mihomo` 或 `Surge` | Go 探针运行在网关旁，通过 HTTP 上报面板 | 远端或无法直连网关的流量、规则、代理；不支持本地连接诊断与 Honk 用量 |

> **口径说明**：Honk 的流量统计覆盖采集到的用户态 TCP 与 UDP 连接，内核直通以及采样间隔内结束的连接可能未计入。dae 的流量统计覆盖采集到的用户态 TCP 连接，UDP 和内核直连流量不计入设备、域名和节点流量。网关错误日志流目前来自 mihomo 兼容的控制器。

## 🧭 界面导览

侧边栏七个入口：

| 入口 | 子页 | 说明 |
| --- | --- | --- |
| **概览** | — | 实时卡片、趋势图、Top 榜 |
| **时段对比** | 区间对比 · 机场用量 | 与基线的差异对比，以及订阅曲线 |
| **流向** | 域名 · IP · 地区 | 地区视图始终展示地图 |
| **设备** | — | 设备列表、备注与分组、下钻 |
| **路由分析** | 规则 · 代理 | 规则与代理是两种独立口径，不做相加 |
| **网关状态** | 健康 · 连接诊断 · 错误日志 | 健康是跨后端口径；诊断与错误日志跟随所选后端，选中多个后端时诊断会切换为聚合的多后端视图 |
| **导出数据** | — | 复用其它页面的查询范围 |

## 📚 深入阅读

- [机场用量趋势](./docs/features/airport-usage.md)——采样模型、归属规则、曲线为什么会断开
- [网关错误日志](./docs/features/gateway-logs.md)——日志形态、聚合口径、导出报告
- [系统架构](./docs/architecture.md)——采集、聚合、ClickHouse、实时推送
- [文档索引](./docs/README.zh.md)——本仓库全部文档

## 🚀 快速开始

### 适合跑在哪里

FlowLens 是一个常驻服务，需要能在局域网内访问路由器的控制器 API，并写入持久化存储：

- **NAS**（群晖、威联通、Unraid、飞牛 fnOS）——最合适：24 小时常开、磁盘充足（SQLite / ClickHouse）、备份方便、原生支持 Docker。
- **ARM 单板**（LubanCat、树莓派）——接 1–3 台路由器、使用 SQLite 时完全够用。数据目录尽量放在外置 USB SSD / 硬盘上，避免直接写 SD 卡或 eMMC，并定期备份 `stats.db`。
- **x86 迷你主机 / 软路由**——占用资源较少，可以和其它家庭服务跑在一起；如果装在自己的路由器系统上，建议只在路由器里跑 Go Agent。
- **VPS / 公网服务器**——可以用于集中管理，但面板无法直连家里路由器的控制器，需要走 Agent 模式，并且务必开启鉴权。
- **不建议**：把整套面板直接装在路由器本身上，或者放在会休眠的电脑上。

### 方案一：Docker Compose（推荐）

```bash
git clone https://github.com/purezra/neko-master.git
cd neko-master

# 1. 配置端口与 COOKIE_SECRET（可用 openssl rand -hex 32 生成）
cp .env.example .env

# 2. 本地构建镜像并启动
docker compose up -d --build
```

打开 <http://localhost:3000> 即可。

> 使用候选版预构建镜像时，在 `.env` 中设置 `FLOWLENS_IMAGE=ghcr.io/purezra/neko-master:1.6.0-rc.1`，再执行 `docker compose up -d --no-build`。镜像支持 AMD64 和 ARM64。也可从 [Releases](https://github.com/purezra/neko-master/releases) 下载对应架构的离线镜像，用 `docker load -i 文件名.tar.gz` 导入。
>
> 仓库自带的 `docker-compose.yml` 默认映射 `3000/3001/3002`，ClickHouse 放在 `clickhouse` profile 下（默认不启动）。

### 方案二：Docker Run

```bash
git clone https://github.com/purezra/neko-master.git
cd neko-master
docker build -t neko-master:latest .

# 先生成一个固定的 cookie 密钥（用于保持登录态）
export COOKIE_SECRET="$(openssl rand -hex 32)"

# 最小部署（只暴露 3000）
docker run -d \
  --name neko-master \
  -p 3000:3000 \
  -v "$(pwd)/data:/app/data" \
  -e COOKIE_SECRET="$COOKIE_SECRET" \
  --restart unless-stopped \
  neko-master:latest

# 实时 WS（直连或反向代理转发）
docker run -d \
  --name neko-master \
  -p 3000:3000 \
  -p 3002:3002 \
  -v "$(pwd)/data:/app/data" \
  -e COOKIE_SECRET="$COOKIE_SECRET" \
  --restart unless-stopped \
  neko-master:latest
```

打开 <http://localhost:3000> 即可。

> 前端默认使用同源 `/api`，通常不需要对外暴露 3001。如果 WS 没有打通，实时推送会自动回退到约 5 秒一次的 HTTP 轮询。

### 方案三：源码运行

需要 Node.js 22 与 pnpm 9。

```bash
# 1. 克隆仓库
git clone https://github.com/purezra/neko-master.git
cd neko-master

# 2. 安装依赖
pnpm install

# 3. 准备采集器环境变量（源码模式读取 apps/collector/.env）
cp apps/collector/.env.example apps/collector/.env

# 4. 启动开发服务
pnpm dev
```

打开 <http://localhost:3000> 即可配置。

源码方式做生产部署时，先完整构建，再分别启动进程：

```bash
pnpm --filter @neko-master/shared build
pnpm --filter @neko-master/collector build
pnpm --filter @neko-master/web build

pnpm --filter @neko-master/collector start   # 3001 API + 3002 WS
pnpm --filter @neko-master/web start         # 3000 Web UI
```

> 源码模式下采集器默认监听 `3001/3002`，Web 默认监听 `3000`。如果你改过 `API_PORT`，记得同步设置 `API_URL`（例如 `API_URL=http://localhost:4001`），让 Web 的 `/api` 重写指向正确的 API。`apps/collector/.env.local` 优先于 `apps/collector/.env`。拉取本 Fork 的更新后，请重新构建两个应用并重启采集器与 Web 进程。

## 📖 首次使用

![First Use](./assets/neko-master-setup.png)

### 第一步 — 打开面板

打开 <http://localhost:3000>，首次访问会自动弹出 **网关配置** 对话框。

### 第二步 — 添加网关

可以直接填写，也可以让 FlowLens 自动检测：

1. 点击「添加后端」。
2. **自动检测**：输入路由器 IP（例如 `192.168.1.1`）或完整地址，点击自动检测。FlowLens 会探测常用端口并列出识别结果：
   - `9527` —— Honk / dae（Doona 原生 API）
   - `9090`、`9091` —— Clash / Mihomo（OpenClash、Nikki）/ sing-box
   - `6171` —— Surge
3. 选择识别到的内核。如果提示需要认证凭据，填写 Token 后重新测试；如果提示需要初始化管理员，请先在 Doona 中完成管理员初始化。
4. **手动填写** 的流程相同：选择类型，填写主机、端口与 Token。

| 网关 | 需要开启的设置 | Token 格式 |
| --- | --- | --- |
| OpenClash / Nikki / Mihomo | 开启外部控制，默认端口 `9090` | 控制器的 `secret`（未设置则留空） |
| sing-box | Clash 兼容 API（通常 `9090`） | 配置了 API secret 就填写 |
| Surge v5+ | `http-api`（例如 `0.0.0.0:6171`），可选 `http-api-web-dashboard` | HTTP API 密码（`x-key`） |
| dae / Honk（Doona） | Doona 的 dae / Honk API，端口 `9527`；先在 Doona 初始化管理员 | Doona `用户名:密码`，或 Honk / dae API Token |

> 后端列表还会显示 **版本信息**：网关接口返回的运行版本（Honk / dae 为 `/api/v1/version`，Clash / Mihomo / sing-box 为 `/version`），以及通过 `BACKEND_RECORDED_VERSIONS` 登记的、控制器接口不提供的组件版本（例如 OpenWrt 上安装的 Nikki、OpenClash 包版本）。

### Surge HTTP API 配置示例

在 Surge 配置中开启 HTTP 远程 API：

```ini
[General]
http-api = 0.0.0.0:6171
http-api-tls = false
http-api-web-dashboard = true
```

然后在 FlowLens 中添加 **Surge** 后端，填写路由器 IP、API 端口与密码。

> Surge 使用 HTTP 轮询（约 2 秒刷新）而不是 WebSocket 流，并且不支持直连的连接诊断。

## 🤖 Agent 部署

当你想用一个集中部署的 FlowLens 服务管理多个远端设备（OpenWrt、Linux、macOS），或者网关控制器无法被面板直接访问时，使用 **Agent 模式**。Agent 运行在网关旁边，主动拉取数据并上报面板——面板永远不需要直连网关。

Agent 支持的网关类型：**Clash / Mihomo**（WebSocket 实时）与 **Surge v5+**（HTTP 轮询）。

### 快速安装（面板生成命令）

1. 在面板中打开 **设置 → 后端**，添加一个后端并选择 **Agent** 模式，再选择网关类型。
2. 点击「查看 Agent 脚本」，复制生成的一行安装命令，在目标主机上执行：

```bash
# Clash / Mihomo 网关示例
curl -fsSL https://raw.githubusercontent.com/foru17/neko-master/main/apps/agent/install.sh \
  | env NEKO_SERVER='http://your-panel:3000' \
        NEKO_BACKEND_ID='1' \
        NEKO_BACKEND_TOKEN='ag_xxx' \
        NEKO_GATEWAY_TYPE='clash' \
        NEKO_GATEWAY_URL='http://127.0.0.1:9090' \
        sh

# Surge 网关示例
curl -fsSL https://raw.githubusercontent.com/foru17/neko-master/main/apps/agent/install.sh \
  | env NEKO_SERVER='http://your-panel:3000' \
        NEKO_BACKEND_ID='2' \
        NEKO_BACKEND_TOKEN='ag_yyy' \
        NEKO_GATEWAY_TYPE='surge' \
        NEKO_GATEWAY_URL='http://127.0.0.1:6171' \
        sh
```

安装完成后，使用 `nekoagent` 管理实例：

```bash
nekoagent list               # 列出全部实例
nekoagent status <instance>  # 查看运行状态
nekoagent logs <instance>    # 实时查看日志
nekoagent restart <instance> # 重启实例
nekoagent upgrade            # 全局升级（CLI + 二进制）
```

> 安装脚本会自动检测已有安装——如果本机已有 `neko-agent`，只会新增实例而不会重复下载。同一主机可以运行多个实例（使用不同的 `NEKO_INSTANCE_NAME`），分别指向不同的网关。Agent 二进制通过上游项目的 `agent-v*` GitHub Release 分发。

### Agent 文档

- [概览](./docs/agent/overview.md)：架构、直连与 Agent 对比、安全模型
- [快速开始](./docs/agent/quick-start.md)：从面板配置到 Agent 运行的全流程
- [安装指南](./docs/agent/install.md)：安装方式与 systemd / launchd / OpenWrt 开机自启
- [配置说明](./docs/agent/config.md)：完整参数与环境变量参考
- [发布流程](./docs/agent/release.md)：版本约定与兼容策略
- [故障排查](./docs/agent/troubleshooting.md)：常见错误与修复

## ⚙️ 配置

### 端口

| 端口 | 用途 | 是否需要对外暴露 | 说明 |
| :--: | :---: | :---: | --- |
| 3000 | Web UI | ✅ | 前端入口 |
| 3001 | API | 可选 | 前端默认走同源 `/api`，一般不需要对外开放（仓库自带的 Compose 已做映射） |
| 3002 | WebSocket | 可选 | 实时推送端点；建议只给反向代理 / Tunnel 转发（仓库自带的 Compose 已做映射） |

### 环境变量

部署相关变量：

| 变量 | 默认值 | 用途 | 何时设置 |
| :-- | :-- | :-- | :-- |
| `WEB_PORT` | `3000` | Web 监听端口（容器内） | 通常不改 |
| `API_PORT` | `3001` | API 监听端口（容器内） | 通常不改 |
| `COLLECTOR_WS_PORT` | `3002` | WS 监听端口（容器内） | 通常不改 |
| `DB_PATH` | `/app/data/stats.db` | SQLite 数据路径 | 自定义数据路径时 |
| `WEB_EXTERNAL_PORT` | `3000` | `docker-compose.yml` 中的 Web 外部端口映射 | 外部 Web 端口变更 |
| `API_EXTERNAL_PORT` | `3001` | `docker-compose.yml` 中的 API 外部端口映射 | 需要从外部直连 API |
| `WS_EXTERNAL_PORT` | `3002` | `docker-compose.yml` 中的 WS 外部端口映射，也用于直连 WS 端口推断 | 无代理直连 WS 且外部端口不是 3002 |
| `NEXT_PUBLIC_API_URL` | 空 | 覆盖前端 API base URL（例如 `https://api.example.com`） | API 不是同源 `/api` |
| `NEXT_PUBLIC_WS_URL` | 空 | 覆盖前端 WS URL（绝对地址或 `/custom_ws`） | 自定义 WS 路径 / 域名 |
| `NEXT_PUBLIC_WS_PORT` | `3002` | WS 直连回退端口（**仅构建期生效，对预构建镜像运行时无效**；请改用 `WS_EXTERNAL_PORT`） | 仅自定义源码构建 |
| `API_URL` | `http://localhost:3001` | Next.js `/api` 重写目标（主要用于源码 / 自定义构建） | API 监听地址变更 |
| `COOKIE_SECRET` | 自动生成 | Cookie 签名密钥；如果不固定，数据目录又未持久化，重启后登录态会失效 | 生产环境强烈建议设置 |
| `CORS_ORIGIN` | 空 | 允许跨源携带凭据的 Origin 白名单（逗号分隔）。留空表示拒绝一切跨源请求；同源部署无需设置 | 面板与采集器不在同一源 |
| `AGENT_HEARTBEAT_TIMEOUT_MS` | `90000` | Agent 无心跳 / 上报超过该时长（毫秒，最小 `15000`）即显示离线 | 慢链路上 Agent 频繁上下线 |
| `LOG_LEVEL` | `info` | 采集器日志级别：`error`、`warn`、`info`、`debug`；`console.error` 始终输出 | 降低采集器日志量或开启调试 |
| `BACKEND_TLS_INSECURE` | 空 | 设为 `1` 时仅对网关 API 跳过 TLS 证书校验（Surge `http-api-tls`、mihomo `external-controller-tls` 自签证书） | 网关使用自签 / IP 不匹配的 HTTPS 证书 |
| `BACKEND_RECORDED_VERSIONS` | 空 | 按 `type@api-root-url` 登记控制器接口不提供的组件版本（JSON，见 `.env.example`） | 需要记录 Nikki、OpenClash 等安装包版本 |
| `GEOIP_LOOKUP_PROVIDER` | `online` | IP 地理查询来源（`online` / `local`） | 默认使用本地 MMDB 查询 |
| `GEOIP_ONLINE_API_URL` | `https://api.ipinfo.es/ipinfo` | 线上 IP 查询接口地址（需兼容默认响应结构） | 自建兼容接口时设置 |
| `FORCE_ACCESS_CONTROL_OFF` | `false` | 强制关闭访问控制（紧急找回） | 仅在丢失 Token 时临时使用 |
| `SHOWCASE_SITE_MODE` | `false` | 只读演示模式（限制敏感的写操作） | 仅用于公开演示站 |

高级调优变量（可选）：

| 变量 | 默认值 | 说明 |
| :-- | :-- | :-- |
| `FLUSH_INTERVAL_MS` | `30000` | 采集器写入缓冲区刷新间隔 |
| `FLUSH_MAX_BUFFER_SIZE` | `5000` | 缓冲区达到该条数时提前刷新 |
| `REALTIME_MAX_MINUTES` | `180` | 内存实时窗口大小（分钟） |
| `SURGE_POLICY_SYNC_INTERVAL_MS` | `600000` | Surge 策略同步间隔 |
| `GATEWAY_POLL_INTERVAL_MS` | `1000` | HTTP 轮询类网关（Surge、Agent）的轮询间隔 |
| `HONK_USAGE_POLL_MS` | `10000` | Honk 订阅 / 出站计数的后台采样间隔 |
| `HONK_USAGE_MIN_INTERVAL_MS` | `1000` | Honk 用量两次采样之间的最小间隔 |
| `WS_HEARTBEAT_INTERVAL_MS` | `10000` | 网关 WS 心跳 / 活跃检测间隔 |
| `WS_HEARTBEAT_TIMEOUT_MS` | `30000` | 网关 WS 静默超时，超过后强制重连 |
| `WS_MAX_RECONNECT_INTERVAL_MS` | `60000` | 指数退避重连的最大间隔 |
| `DB_RANGE_QUERY_CACHE_TTL_MS` | `8000` | 区间查询缓存 TTL |
| `DB_HISTORICAL_QUERY_CACHE_TTL_MS` | `300000` | 历史查询缓存 TTL |
| `DB_RANGE_QUERY_CACHE_MAX_ENTRIES` | `1024` | 区间查询缓存最大条目数 |
| `DB_RANGE_QUERY_CACHE_DISABLED` | 空 | 设为 `1` 关闭区间查询缓存 |
| `DEBUG_SURGE` | `false` | 开启 Surge 采集调试日志（`true`） |

### API / WS 解析优先级

1. API 客户端 base：`runtime-config.API_URL` → `NEXT_PUBLIC_API_URL` → 同源 `/api`
2. `/api` 服务端重写目标：`API_URL`（默认 `http://localhost:3001`，在 Next.js rewrites 中生效）
3. WS URL：`runtime-config.WS_URL` → `NEXT_PUBLIC_WS_URL` → 自动候选（设置了 `runtime-config.WS_PORT` 时优先直连端口，否则优先尝试 `/_cm_ws`）
4. WS 端口：`runtime-config.WS_PORT`（来自 `WS_EXTERNAL_PORT`）→ `NEXT_PUBLIC_WS_PORT` → `3002`
5. 正常部署一般不需要设置 `NEXT_PUBLIC_WS_URL`，除非你使用自定义 WS 路径或域名

### 生产环境基线（推荐）

```env
NODE_ENV=production
DB_PATH=/app/data/stats.db
COOKIE_SECRET=<至少 32 字节的随机字符串>

# 可选：默认使用本地 MMDB 查询
# GEOIP_LOOKUP_PROVIDER=local

# 正常运行保持 false
# FORCE_ACCESS_CONTROL_OFF=false
```

`COOKIE_SECRET` 可用 `openssl rand -hex 32` 生成。另外：

1. 挂载持久化存储（`./data:/app/data`），避免数据丢失。
2. 需要本地 MMDB 查询时，挂载 `./geoip:/app/data/geoip:ro`，并在 **设置 → 偏好设置 → IP 查询来源** 切换来源。文件要求：`GeoLite2-City.mmdb`（必需）、`GeoLite2-ASN.mmdb`（必需）、`GeoLite2-Country.mmdb`（可选）。推荐下载源：<https://github.com/P3TERX/GeoLite.mmdb>。
3. 如果使用非默认外部端口直连 WS，请设置 `WS_EXTERNAL_PORT`。

## 🌐 反向代理与 Tunnel

推荐做法：把 Web 与 WS 放在同一个域名下，按路径分流：`/` → `3000`，`/_cm_ws` → `3002`。

### Nginx 标准示例

```nginx
server {
  listen 443 ssl http2;
  server_name flowlens.example.com;

  location / {
    proxy_pass http://<flowlens-host>:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  location ^~ /_cm_ws {
    proxy_pass http://<flowlens-host>:3002;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 86400;
    proxy_send_timeout 86400;
    proxy_buffering off;
  }
}
```

### Cloudflare Tunnel 标准示例

`~/.cloudflared/config.yml`：

```yaml
tunnel: <your-tunnel-name-or-id>
credentials-file: /path/to/<credentials>.json

ingress:
  - hostname: flowlens.example.com
    path: /_cm_ws*
    service: http://localhost:3002
  - hostname: flowlens.example.com
    path: /*
    service: http://localhost:3000
  - service: http_status:404
```

使用 Zero Trust 控制台（Token 模式）管理路由时，配置同样两条路由，并确保 `/_cm_ws*` 在 `/*` 之前。

> 关键提示：不要把 WS 路径写成 `ws`（前面没有斜杠），它可能误匹配 `/_next/static/...` 并导致 `426 Upgrade Required`。WS 路由必须放在兜底的 `/*` 之前。只映射 `3000` 也能用，但实时推送会回退到约 5 秒一次的 HTTP 轮询。`beacon.min.js` 报错与应用 API / WS 数据流无关。大多数场景不需要额外配置 `/api` 反向代理规则，应用内部会转发到 `3001`。

## 🗄️ ClickHouse（可选）

SQLite 是 FlowLens 的默认存储引擎，对大多数用户已经足够。以下情况可以考虑启用 ClickHouse：

- 数据量非常大（数十万级域名 / IP 条目）
- 需要在较长时间范围（≥ 7 天）内进行快速聚合查询
- 希望把历史统计与配置 / 元数据存储分离

> ClickHouse 完全是可选的。无论是否启用 ClickHouse，SQLite 都会继续保存配置与元数据。

### 工作原理

启用 ClickHouse 后，系统进入 **双写模式**：

```
BatchBuffer.flush()
    │
    ├──→ SQLite（配置 / 元数据，始终写入）
    └──→ ClickHouse（统计流量数据，双写）
           └── Buffer 表 → SummingMergeTree 异步合并
```

读取来源由 `STATS_QUERY_SOURCE` 控制（默认 `sqlite`）。连续写失败达到 `CH_UNHEALTHY_THRESHOLD` 次后，系统会自动把 ClickHouse 标记为不健康并恢复 SQLite 写入——即使设置了 `CH_ONLY_MODE=1` 也是如此——恢复后会重新标记为健康。

### 用 Docker Compose 启用 ClickHouse

仓库自带的 `docker-compose.yml` 已包含位于 `profiles: [clickhouse]` 下的 ClickHouse 服务：

```bash
# 1. 同时启动 ClickHouse 与 FlowLens
docker compose --profile clickhouse up -d

# 2. 在 .env 中加入以下配置并重启：
# CH_ENABLED=1
# CH_WRITE_ENABLED=1
# STATS_QUERY_SOURCE=auto   # sqlite（默认）/ auto（智能路由）/ clickhouse（强制）
```

ClickHouse 数据持久化在 `./data/clickhouse`，与主应用数据目录分开。默认连接配置与仓库自带的 Compose 一致：

```env
CH_HOST=clickhouse
CH_PORT=8123
CH_DATABASE=neko_master
CH_USER=neko
CH_PASSWORD=neko_master
```

### ClickHouse 环境变量

| 变量 | 默认值 | 说明 |
| :-- | :-- | :-- |
| `CH_ENABLED` | `0` | 启用 ClickHouse 连接（设为 `1`） |
| `CH_WRITE_ENABLED` | `0` | 启用双写（需要 `CH_ENABLED=1`） |
| `CH_ONLY_MODE` | `0` | ClickHouse 健康时跳过 SQLite 统计写入（仅 CH 模式） |
| `CH_HOST` | `clickhouse` | ClickHouse 主机地址 |
| `CH_PORT` | `8123` | ClickHouse HTTP 端口 |
| `CH_DATABASE` | `neko_master` | 数据库名 |
| `CH_USER` | `neko` | 用户名 |
| `CH_PASSWORD` | `neko_master` | 密码 |
| `CH_SECURE` | `0` | 使用 HTTPS 连接 |
| `CH_REQUIRED` | `0` | ClickHouse 不可用时拒绝启动 |
| `CH_AUTO_CREATE_TABLES` | `1` | 首次启动自动建表 |
| `CH_WRITE_MAX_PENDING_BATCHES` | `200` | 待写入批次上限 |
| `CH_UNHEALTHY_THRESHOLD` | `5` | 连续失败多少次后标记不健康（自动回退 SQLite） |
| `STATS_QUERY_SOURCE` | `sqlite` | 读取来源：`sqlite` / `auto` / `clickhouse` |
| `CH_COMPARE_ENABLED` | `0` | 开启 SQLite ↔ ClickHouse 一致性比对 |
| `CH_EXTERNAL_HTTP_PORT` | `8123` | ClickHouse HTTP 外部端口（Compose 映射） |
| `CH_EXTERNAL_NATIVE_PORT` | `9000` | ClickHouse Native 外部端口（Compose 映射） |

### 已有用户的迁移路径

从仅 SQLite 升级？SQLite 文件（`./data/stats.db`）会被完整保留。推荐步骤：

1. **双写观察**——设置 `CH_ENABLED=1`、`CH_WRITE_ENABLED=1`、`STATS_QUERY_SOURCE=sqlite`，观察 `[ClickHouse Writer]` 日志确认写入成功。
2. **切换读取来源**——`STATS_QUERY_SOURCE=auto`（智能路由）或 `clickhouse`（强制）。
3. **迁移历史数据（可选）**

```bash
# 标准迁移（清空 CH 后重新导入，并做一致性校验）
./scripts/ch-migrate-docker.sh

# 追加模式（保留 CH 已有数据，增量导入）
./scripts/ch-migrate-docker.sh --append

# 指定时间窗口
./scripts/ch-migrate-docker.sh --from 2026-02-01T00:00:00Z --to 2026-02-20T00:00:00Z
```

4. **仅 CH 模式（可选）**——稳定后设置 `CH_ONLY_MODE=1`。即使如此，ClickHouse 异常时也会自动回退到 SQLite 写入。

回退到纯 SQLite：

```env
CH_ENABLED=0
CH_WRITE_ENABLED=0
CH_ONLY_MODE=0
STATS_QUERY_SOURCE=sqlite
```

重启后即可回到纯 SQLite 模式，历史数据保持完整。

## 🔐 认证与安全

FlowLens 支持访问认证来保护面板数据。

1. 设置固定的 `COOKIE_SECRET`（否则重启后登录态可能失效）。
2. 正常运行不要保持 `FORCE_ACCESS_CONTROL_OFF=true`。
3. `SHOWCASE_SITE_MODE=true` 仅用于公开演示环境（写操作会被限制）。

### 开启 / 关闭认证

1. 打开面板，点击左下角侧边栏的 **设置**。
2. 进入 **安全** 标签页。
3. 开启 / 关闭访问控制并设置 Token。

### 忘记 Token（紧急重置）

临时设置 `FORCE_ACCESS_CONTROL_OFF=true`（Docker Compose：加到 `docker-compose.yml` 的 `environment:` 下；docker run：传入 `-e FORCE_ACCESS_CONTROL_OFF=true`），重启后在 **设置 → 安全** 中重置 Token，然后立即移除该变量并再次重启。

## 💾 数据、保留与备份

- 容器数据位于 `/app/data`，挂载到宿主机（`./data:/app/data`）以持久化 `stats.db` 与自动生成的 cookie 密钥。
- 保留策略在面板 **设置 → 偏好设置 → 数据保留** 中配置（预设档位或按统计表自定义天数）。网关错误日志保留天数单独设置（默认 7 天，可设 1–30 天）。
- **备份**：

```bash
cp -r ./data ./data-backup-$(date +%Y%m%d)
```

- **恢复**：

```bash
docker compose down
cp -r ./data-backup-YYYYMMDD/. ./data/
docker compose up -d
```

## 🔧 端口冲突解决

如果遇到「端口已被占用」：

### 方案一：使用 `.env` 文件

在 `docker-compose.yml` 同目录创建 / 修改 `.env`：

```env
WEB_EXTERNAL_PORT=8080    # Web UI 端口
API_EXTERNAL_PORT=8081    # API 端口
WS_EXTERNAL_PORT=8082     # WS 外部端口（仅直连 WS 时需要）
COOKIE_SECRET=your-long-random-secret
```

然后重启：

```bash
docker compose down
docker compose up -d
```

访问 <http://localhost:8080>。

### 方案二：直接修改 `docker-compose.yml`

```yaml
ports:
  - "8080:3000" # 外部 8080 → 内部 3000
  - "8082:3002" # 外部 8082 → 内部 3002（供代理 / Tunnel 转发 WS）
```

> 如果无反向代理直连 WS 且外部 WS 端口不是 `3002`，请设置 `WS_EXTERNAL_PORT=<external-ws-port>`。

## ❓ 常见问题

### Q：只暴露 `3000:3000` 能正常使用吗？

**A：** 可以。核心功能不受影响；WS 没打通时会自动回退到约 5 秒一次的 HTTP 轮询。想要完整实时体验，请把 `/_cm_ws` 转发到 `3002`。

### Q：这个面板最适合跑在哪里？

**A：** 放在和路由器同一个局域网、且 24 小时常开的设备上——最省心的是 NAS（Docker），其次是 ARM 单板（LubanCat、树莓派）或 x86 迷你主机。不建议把整套面板装在路由器本身上，需要的话在路由器里只跑 Go Agent。`stats.db` 尽量放在 SSD / 硬盘上而不是 SD 卡或 eMMC，并定期备份。以后需要保留数月数据或接入很多后端时，再迁到 NAS / x86 并考虑 ClickHouse。

### Q：改端口后端口冲突或访问不了？

**A：** 创建 / 更新 `.env`（`WEB_EXTERNAL_PORT`、`API_EXTERNAL_PORT`、`WS_EXTERNAL_PORT`），然后执行 `docker compose down && docker compose up -d`。

### Q：重启后为什么登录态没了？

**A：** 通常是 `COOKIE_SECRET` 没固定，或者数据目录没有持久化。设置固定的 `COOKIE_SECRET` 并挂载 `./data:/app/data`。

### Q：本地 MMDB 查询需要哪些文件？

**A：** 在 `docker-compose.yml` 同目录创建 `./geoip`，放入 `GeoLite2-City.mmdb`（必需）、`GeoLite2-ASN.mmdb`（必需）、`GeoLite2-Country.mmdb`（可选）。推荐来源：<https://github.com/P3TERX/GeoLite.mmdb>；保持挂载 `./geoip:/app/data/geoip:ro`。

### Q：自动检测没找到内核怎么办？

**A：** 先确认面板所在主机能访问路由器，并且代理内核的控制器 API 已开启。自动检测会探测 `9527`（Honk / dae）、`9090` / `9091`（Clash / Mihomo / sing-box）和 `6171`（Surge）；如果内核监听在别的端口，请直接填写带端口的完整地址。使用 Honk / dae 时，如果提示需要初始化，请先在 Doona 中初始化管理员。

### Q：连不上 OpenClash / 网关？

**A：** 检查网关是否开启外部控制、主机与端口是否正确、Token / Secret 是否匹配、容器网络能否访问网关。如果网关使用自签 HTTPS 证书（Surge `http-api-tls`、mihomo `external-controller-tls`），设置 `BACKEND_TLS_INSECURE=1`。

### Q：如何备份和恢复数据？

**A：** 备份 `./data` 目录即可，详见[数据、保留与备份](#-数据保留与备份)。

## 🏗️ 架构文档指引

按这个顺序阅读可以快速理解系统设计：

1. **系统架构**：端到端分层与模块职责 → [docs/architecture.md](./docs/architecture.md)
2. **数据流**：Clash / Mihomo、sing-box、Surge、dae / Honk 与 Agent 采集管道
3. **数据模型与存储**：SQLite schema、ClickHouse Buffer 表、保留策略
4. **实时通道**：`RealtimeStore` 合并策略与 WS 推送
5. **ClickHouse 模块**：双写架构、健康回退、读取路由

完整文档索引：[docs/README.zh.md](./docs/README.zh.md)

## 🤝 反馈与 Issue

本项目使用 GitHub Issue 模板（Bug / Feature / Support）。反馈时请至少附上：

1. 部署方式（Docker Compose / Docker Run / 源码）
2. 版本信息（镜像 tag 或 commit）
3. 关键环境变量（注意脱敏，例如 `COOKIE_SECRET=***`）
4. 复现步骤与期望 / 实际行为
5. 关键日志（`docker logs`、浏览器控制台、网络错误）

## 📁 项目结构

```
flowlens/
├── docker-compose.yml      # Docker Compose 配置（本地构建镜像）
├── Dockerfile              # Docker 镜像构建
├── .env.example            # 环境变量模板
├── setup.sh                # 安装辅助脚本
├── docker-start.sh         # Docker 容器启动脚本
├── start.sh                # 源码开发启动脚本
├── docs/                   # 文档（见 docs/README.zh.md）
│   ├── README.md           # 文档索引（英文默认）
│   ├── README.zh.md        # 文档索引（中文）
│   ├── architecture.md     # 系统架构（中文）
│   ├── architecture.en.md  # 系统架构（英文）
│   ├── features/           # 功能深入文档（机场用量、网关日志）
│   ├── fork-features.md    # 本 Fork 的实现说明
│   ├── release-checklist.md
│   ├── agent/              # Agent 文档（中英双语）
│   │   ├── overview.md / overview.en.md
│   │   ├── quick-start.md / quick-start.en.md
│   │   ├── install.md / install.en.md
│   │   ├── config.md / config.en.md
│   │   ├── release.md / release.en.md
│   │   └── troubleshooting.md / troubleshooting.en.md
│   ├── research/           # 研究报告
│   └── dev/                # 内部开发文档
├── assets/                 # 截图与图标
├── apps/
│   ├── collector/          # 数据采集服务（Node.js + WebSocket）
│   │   └── src/
│   │       ├── database/schema.ts          # 表结构 DDL 的唯一来源
│   │       ├── database/repositories/      # traffic-writer、rule、backend、honk-usage、gateway-log 等
│   │       └── modules/                    # collector、realtime、stats、diagnostics、clickhouse、cleanup
│   ├── agent/              # Agent 守护进程（Go）
│   └── web/                # Next.js 前端应用
│       ├── app/[locale]/dashboard/         # 面板路由
│       ├── components/features/            # 概览、对比、流向、设备、路由、网关、导出
│       ├── lib/                            # API 客户端、查询键、tab 路由
│       └── messages/{zh,en}.json           # 国际化文案
└── packages/
    └── shared/             # 共享类型与工具函数
```

## 🛠️ 技术栈

- **前端**：[Next.js 16](https://nextjs.org/) + [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **样式**：[Tailwind CSS v4](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/)
- **图表**：[Recharts](https://recharts.org/) 与手写 SVG（机场曲线、规则链路图）
- **数据请求**：基于 REST API 的 [React Query](https://tanstack.com/query)，加上面板 WebSocket 实时推送
- **国际化**：[next-intl](https://next-intl-docs.vercel.app/)（中文默认，英文镜像）
- **后端**：[Node.js](https://nodejs.org/) + [Fastify](https://www.fastify.io/) + WebSocket
- **数据库**：[SQLite](https://www.sqlite.org/)（[better-sqlite3](https://github.com/WiseLibs/better-sqlite3)）+ [ClickHouse](https://clickhouse.com/)（可选）
- **Agent**：[Go](https://go.dev/)（单个静态二进制）
- **构建**：[pnpm](https://pnpm.io/) + [Turborepo](https://turbo.build/)

## 🤝 参与贡献

欢迎参与贡献！

- 🐛 [提交 Bug](https://github.com/purezra/neko-master/issues/new)
- 💡 [请求新功能](https://github.com/purezra/neko-master/issues/new)
- 🔧 [贡献代码](https://github.com/purezra/neko-master/pulls)

提交 PR 前请先阅读 [CONTRIBUTING.zh.md](./CONTRIBUTING.zh.md)（工作流、检查项、i18n / 深色模式要求）。

**使用 AI 编码工具开发？**（Claude Code、Copilot、Cursor、Codex 等）请让工具读取 [AGENTS.md](./AGENTS.md)——其中的约定、关键契约与项目地图，以及 [`.claude/skills/`](./.claude/skills/) 下的任务工作流指南。Claude Code 会自动加载两者。

## 📄 许可证

[MIT](LICENSE) © [foru17](https://github.com/foru17)。本 Fork 由 [purezra](https://github.com/purezra) 维护。

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=purezra/neko-master&type=date&legend=top-left)](https://www.star-history.com/#purezra/neko-master&type=date&legend=top-left)

---

<p align="center">
  <sub>基于 <a href="https://github.com/foru17/neko-master">Neko Master</a>（作者 <a href="https://github.com/foru17">@foru17</a>）· 由 <a href="https://github.com/purezra">purezra</a> 维护</sub><br>
  <sub>如果这个项目对你有帮助，欢迎点一个 ⭐</sub>
</p>
