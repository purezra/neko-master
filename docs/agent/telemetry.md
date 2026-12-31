# Linux WAN 与系统遥测

协议 2 的同一个 Go 二进制支持独立遥测与原有流量模式。直连 Honk 保持原 URL、密钥和监听状态，在路由器本机运行独立实例。该实例只访问 collector 的 `POST /api/telemetry/report` 和本机明确配置的可选检测目标。采样无需 Honk 令牌、网关 URL 或流量探针令牌。非 Linux 系统可继续运行流量模式。

## 升级和回退

1. 保留原二进制、管理器、实例配置和 collector 数据库备份。下载或编译与目标 CPU 匹配、支持协议 2 的二进制和同版管理器。不要假设公开的 latest 已包含此功能。
2. 先逐台升级已有流量 Agent，暂不开启系统采样。在旧 collector 上核实心跳、配置和流量。当前 Go 版本已用旧版 `62a3a6f8` 的本地 HTTP 夹具验证这三项。旧 collector 不支持遥测上报。
3. 所有流量 Agent 满足协议 2 后，再切新 collector。`MIN_AGENT_PROTOCOL_VERSION` 最低为 2，低于 2 的环境值无效。流量上报、心跳、配置、策略和遥测接口对缺失或过低的协议返回 HTTP 426。若设置了 `MIN_AGENT_VERSION`，还要核对原流量 Agent 的构建版本。
4. 最后逐个启用遥测。回退时先停止遥测并撤销授权，恢复旧 collector，最后再切旧 Agent。管理器通过同目录临时文件替换二进制和脚本；升级不是跨文件事务，失败时分别复原备份。

## 授权与测量位置

开启面板登录，使用管理员会话选择单个网关，进入系统页的「探针授权」。每个网关允许一个探针，配置 1–8 个接口。先在获授权设备核对 `ip route`、`ip -d link`、PPPoE 和 VLAN，选择一个统计层级。不要同时选择 PPPoE、其底层网卡、桥和 VPN。确认 RX 为下载且 TX 为上传后才勾选路由器。其他主机保持默认主机模式。签约带宽为可选的十进制 Mbps，界面输入的值逐接口应用。不同接口带宽可通过 API 分别配置。多接口独立显示，综合对账不会自动相加。

也可在启用登录后用管理员 Cookie 或 Bearer 向 `POST /api/telemetry/bindings` 提交以下例子，返回 `{binding,token}`。凭据仅签发一次。读取 `GET /api/telemetry/bindings?backendId=7` 仅返回配置，吊销用 `DELETE /api/telemetry/bindings?backendId=7&revision=<当前代次>`。同名重绑也必须重新签发。展示模式关闭全部遥测接口。

```json
{
  "backendId": 7, "agentId": "edge7", "location": "router",
  "interfaces": [{"name": "pppoe-wan", "downloadBps": 1000000000, "uploadBps": 50000000}],
  "targets": ["dns1", "web1"]
}
```

在路由器使用 `umask 077`，将页面签发的 JSON 保存为 `/etc/neko-agent/wan7.json`，权限设为 `0600`。如下仅示意结构，实际版本和令牌必须来自签发结果。默认 `targets` 为空数组。启用本机检测时，先授权 ID，再在本机加入对应目标。最多 8 个目标，每分钟按序各执行一次，单次限时 4 秒，HTTP GET 禁止重定向，无远程命令及 ICMP。质量页按 `agent.edge7` 展示，路由器本机观测不能证明转发流量的路径。保持探针与 collector 时钟同步，优先使用 HTTPS，避免凭据进入 shell 历史或日志。

```json
{
  "backendId": 7, "agentId": "edge7", "bindingRevision": 123,
  "interfaces": ["pppoe-wan"], "token": "REPLACE_WITH_ISSUED_TOKEN",
  "targets": [
    {"targetId": "dns1", "type": "dns", "address": "example.org"},
    {"targetId": "web1", "type": "http", "address": "https://example.org/"}
  ]
}
```

## 启动

从 `apps/agent` 构建匹配架构的二进制。例如 Linux ARM64 使用 `CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o neko-agent .`。将二进制和本目录的 `nekoagent` 放在同一安装目录。先前台验证，退出后再启用服务，避免重复采集。

```sh
./neko-agent --mode telemetry-only --server-url https://collector.example \
  --backend-id 7 --agent-id edge7 --telemetry-config /etc/neko-agent/wan7.json

export NEKO_INSTALL_DIR=/usr/local/bin
nekoagent init wan7 NEKO_MODE=telemetry-only NEKO_SERVER=https://collector.example \
  NEKO_BACKEND_ID=7 NEKO_AGENT_ID=edge7 NEKO_TELEMETRY_CONFIG=/etc/neko-agent/wan7.json
nekoagent enable-autostart wan7
nekoagent status wan7
```

`init` 会覆盖同名实例。请使用独立名称。无 systemd/procd 时使用 `nekoagent start wan7`。使用安装脚本时导出上述五个 `NEKO_` 变量，并指定 `NEKO_INSTANCE_NAME` 和已确认支持协议 2 的 `NEKO_AGENT_VERSION`，执行 `sh install.sh`。已有 Clash/Surge 流量实例在原命令上添加 `--system-metrics --agent-id edge7 --telemetry-config /etc/neko-agent/wan7.json`，或在原实例配置里添加 `NEKO_AGENT_ID` 与 `NEKO_TELEMETRY_CONFIG`，重新生成自启动脚本。两种模式二选一，同一接口有本地排他锁。流量模式的遥测初始化失败仅关闭遥测。

## 读数与检查

- 每 5 秒采样，`--sample-interval` 可设 2s–15s。每 15 秒合并发送，最多缓存 4 批，单批至多尝试 3 次。重试复用请求 ID，退出排空最多 5 秒。重启、断档、回退、接口索引变化、时钟漂移和序号跳跃都会断开速率基线。清空统计后保留授权、增加代次，探针丢弃旧批并自动学习新代次。磁盘配置保持只读，若之后重启会再次协商。解绑保留已存历史，删除后端同时删除授权和历史。
- `GET /api/telemetry/latest?backendId=7` 与 `GET /api/telemetry/series?backendId=7&start=2027-01-01T00:00:00Z&end=2027-01-02T00:00:00Z` 支持可选 `interface=pppoe-wan`。累计值以十进制字符串传输，差值按样本结束 UTC 分钟归属。时窗左闭右开，剔除未闭合分钟。短时段用分钟，长时段整小时读小时汇总，边界读分钟。保留期跟随连接日志和小时统计，默认 7/30 天。90 天须有相应的小时历史，不补造历史。缺少传感器显示空值，CPU、内存、温度和连接跟踪按有效时长加权。
- 独立观测只写 SQLite 遥测表，启用 `CH_ENABLED=1` 和 `CH_WRITE_ENABLED=1` 时每 10 秒按桶版本投影至 ClickHouse，清理任务同步排队。即使流量使用 CH-only，SQLite 仍保存遥测原始基线和桶以校验投影。严格读取遇到缺失版本报错，普通读取显示回退。暂停网关会拒收上报，设备本地定时器仍运行；要完全停止本机检测，请同时停止服务。
- 在获授权设备核对同一接口前后两次 `/sys/class/net/<接口>/statistics/{rx_bytes,tx_bytes}`。对齐样本结束分钟后核对差值。遥测不增加连接流量、策略或订阅用量。离线回归使用 `go test ./...` 和 `sh telemetry-install-test.sh`。
