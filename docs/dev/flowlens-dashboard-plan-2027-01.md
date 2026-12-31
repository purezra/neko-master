# FlowLens 综合网络面板开发计划与技术设计

[查看本次实现、升级顺序与验证范围](flowlens-dashboard-implementation-2027-01.md)

**评审稿 · 2027-01-01 · 代码基线 `main@62a3a6f8` · 产品版本 `1.6.0-rc.1` 后的主线**

本文定义待开发的行为、接口和验收用例。带“现有”的路径已在基线核对，带“新增”的文件、表和端点均为提案。所有设备名称和数值示例仅用于说明或测试。现场网关的版本、接口、拓扑、套餐关系和探测路径待实施时核实。

## 交付结果与顺序

把首页设计成一次排查的入口。用户打开页面先知道数据能否信任、网络是否异常，再选中一段时间，定位占用流量的设备、服务与出口。保留现有设备、域名、地区、规则、代理、对比、诊断、日志和导出能力。

| 阶段 | 交付里程碑 | 前置条件 | 单人有效开发日估算 |
|---|---|---|---:|
| [一](#phase1) | 流向图计量正确、连接不漏页、部分故障可见、范围可对账 | 固定基线和回放数据 | 10–15 |
| [二](#phase2) | 双网关首页、实时设备榜、峰值追踪、套餐预测 | 一的时间、身份和覆盖契约 | 13–19 |
| [三](#phase3) | 分路径服务质量、异常检测、故障时间线 | 一的健康状态，二的联动筛选与套餐身份 | 14–21 |
| [四](#phase4) | WAN 与主机遥测、服务用量、长期趋势及差异说明 | 一的边界模型，二的设备明细，三的探测调度与事件模型 | 18–27 |

合计 **55–82 人日**，假设一名熟悉仓库的全栈开发者、沿用现有 UI 和存储、含单测与集成验证。每段可单独交付。估算未含等待设备、积累真实历史、变更窗口或发布审批。第一阶段结束后用实测的历史库规模和路由器能力重估。默认以两台 Honk 网关为首要用例，保留其他内核的原有能力。

**最小可交付路径**为 1.1–1.6 → 2.1–2.4。通过后即可从异常峰值定位到设备和已有链路。2.5–2.6 负责配额和可用性收尾。第三阶段的探测与第四阶段的设备部署可以分别关闭。若无法在某个网关执行探测，仍交付该网关的被动观测。

### 用户应该能完成的六次操作

| 问题 | 首屏信息 | 下一步及判断依据 |
|---|---|---|
| 两台网关都在工作吗 | 各自的控制接口、采集时间、外网质量，正常数 / 已选数 | 点异常网关，查看最后成功时间、缺口、错误与恢复 |
| 谁在堵上行 | 上传速率、前五台设备、带宽利用率（有 WAN 和带宽配置时） | 切换上传榜，查看设备、目标和同一时段的链路 |
| 昨天同一时间没这么高，今天多在哪 | 今日与昨日等时段差值、峰值时刻 | 点峰值，查看该段主要用量和增量，两种排名分别计算 |
| 机场够用吗 | 剩余、重置时间、日预算、耗尽风险 | 点订阅，分网关、策略组看本地消耗及未归属部分 |
| 服务为什么慢 | 指定路径的近期检测、DNS 或连接错误、受影响设备 | 查看延迟变化、切换和恢复先后，保留观测证据 |
| 宽带与机场怎么对不上 | WAN、内核出站、连接观测、订阅分别展示 | 检查统计边界、时间、采样、其他客户端和倍率等可能原因 |

### 工作量分解

每列对应下文同序号工作包，单位为人日。包含该包的测试。末列包含阶段联调和回退验证。各包的区间求和得到上面的阶段估算。

| 阶段 | 第 1 包 | 第 2 包 | 第 3 包 | 第 4 包 | 第 5 包 | 第 6 包 |
|---|---|---|---|---|---|---|
| 一 | 计量 1–2 | 分页 2–3 | 健康 2–3 | 时窗 2–3 | 身份 2–3 | 回放 1 |
| 二 | 首页 2–3 | 速率 3–4 | 排行 2–3 | 峰值 2–3 | 配额 2–4 | 多屏 2 |
| 三 | 路径 2–3 | 探测 3–4 | 指标 2–3 | 事件 3–4 | 联动 2–4 | 故障演练 2–3 |
| 四 | 模式 2–3 | 协议 3–4 | 资源 4–6 | 本地检测 2–4 | 分类 3–5 | 长期对账 4–5 |

### 阅读和代码定位

下文使用四个目录简称。[C](../../apps/collector/src) 为 `apps/collector/src`，[W](../../apps/web) 为 `apps/web`，[S](../../packages/shared/src) 为 `packages/shared/src`，[G](../../apps/agent) 为 `apps/agent`。`D` 指 `W/app/[locale]/dashboard`。任务编号可直接作为后续工作单。可跳转到[共用约定](#contracts)、[数据表和接口](#persistence)、[测试和回退](#verification)。代码块是设计层的类型、参考函数或 DDL，用来明确输入输出与边界，不能直接替代工程实现。

<a id="contracts"></a>
## 所有阶段共用的数据约定

### 约定 A · 四种读数分开展示

| 数据源 | 现有入口或拟接入位置 | 可以回答 | 禁止的推断 |
|---|---|---|---|
| 连接观测 | [网关采集](../../apps/collector/src/modules/collector/gateway.collector.ts)、[流量写入](../../apps/collector/src/database/repositories/traffic-writer.repository.ts) | 已捕获的设备、目标、规则、链路和字节数 | 不能覆盖所有短连接和内核直通，也不能代替运营商账单 |
| 内核出站 | [Honk 用量](../../apps/collector/src/modules/diagnostics/honk-usage.service.ts) | 顶层策略组和内置出站的计数增量 | 节点计数与组计数存在包含关系，不能再加连接采样 |
| 订阅额度 | [Honk 快照](../../apps/collector/src/database/repositories/honk-usage.repository.ts)、[Clash 快照](../../apps/collector/src/modules/stats/airport-usage.service.ts) | 服务商报告的累计使用量、余量和到期日 | 到期日不自动等于重置日，不能按路由器重复相加 |
| WAN 接口 | 第四阶段新增路由器本地遥测 | 选定出口接口的 RX、TX、利用率 | 不代表精确的应用层字节、计费流量或每台设备的账单 |

四类指标使用独立分母。首页“今日观测量”始终能看到来源。切换为 WAN 时，不沿用连接口径的设备占比。每个视图允许显示“尚未采集”“来源不支持”“部分可用”“采集已暂停”和“有完整样本且为零”。

### 约定 B · 共享类型与身份

新增 `S/observability.ts`，从 `S/index.ts` 显式导出。既有 `S/diagnostics.ts` 保留旧字段。内部计算单位为字节、秒、毫秒，接口时间为带时区的 ISO 字符串。上游 64 位计数以十进制字符串传输，内部先用 `bigint` 求差，再对可安全表示的区间值转数值。

```ts
type Source = 'connection' | 'outbound' | 'subscription' | 'wan' | 'probe' | 'system'
type State = 'ok' | 'partial' | 'stale' | 'paused' | 'unsupported' | 'unknown' | 'error'
type ObservationRange = { start: string, end: string }
interface Coverage {
  backendId: number
  source: Source
  state: State
  observedAt: string | null
  lastSuccessAt: string | null
  expected: number | null
  observed: number | null
  unit: 'minute' | 'sample' | 'backend' | null
  reasons: string[]
}
interface WindowResult<T> {
  backendId: number
  requested: ObservationRange
  effective: ObservationRange | null
  bucketSeconds: number
  persistedThrough: string | null
  coverage: Coverage[]
  data: T | null
}
type ProviderRef = { backendId: number, kind: 'honk' | 'clash', localId: string }
type DeviceRef = { backendId: number, sourceIP: string }
```

- `observedAt` 是来源最后一次有效观测的时间，`lastSuccessAt` 是采集器收到成功结果的时间。浏览器重新请求成功不能刷新这两个时间。过期阈值按各来源采集间隔判定。
- `expected/observed` 是指定单位的覆盖量。历史没有心跳证据就返回 `null`，禁止用“有流量的分钟数”冒充在线时长。Honk 已有分钟覆盖表，单独标注缺口、重置、截断和归属不确定。
- 查询身份始终包含 `backendId`。设备默认按网关和源 IP 隔离，保留设备备注与分组。跨路由同 IP、同名节点、同名策略组均不自动视为同一实体。未知设备计入字节，但不计为已识别设备。
- 订阅局部身份优先取 Honk 的 `provider_id`。Clash 只能使用同一后端内可确认的 provider 键，变更或重名时要求重新关联。显示名称、节点名称和订阅 URL 都不用作跨网关身份。
- 现有 `honk_usage_minutes` 只存 provider 名。新增可选归属证据后，旧数据仍以历史名称展示。对新观测在节点映射时结合 `provider_id` 和 `subscription_tag` 保存来源。只有按名称猜测的映射不得作为确定证据。不得把当前选择链投射到旧时段。权威、部分、未知、多义、内置五态沿用现有枚举。

### 约定 C · 时间与多网关边界

1. 新接口对外都用左闭右开 `[start,end)`。数据库时间键为 UTC，界面按所选时区显示。既有含结束时刻的仓库方法只在适配层传 `end - 1 ms`，新 SQL 直接用 `>= start AND < end`，禁止两次扣减。
2. 首页把“当前状态”和“所选时段”分开。自定义历史默认收起实时区域，仍显示时带“现在”标签。趋势、策略组、机场消耗和明细共用一个冻结时窗。实时连接使用自身最近 1–5 分钟窗口，套餐余额标“截至最后订阅快照”。
3. 以 [事实表选择器](../../apps/collector/src/shared/utils/fact-table-routing.ts)、[导出边界](../../apps/web/lib/export/range.ts) 和 [同期比较](../../apps/collector/src/modules/stats/comparison-range.ts) 为兼容基准。新增 `C/modules/stats/dashboard-range.ts` 输出查询段列表。短窗在分钟数据可用时按分钟，长窗整小时读小时表，首尾零头有分钟数据才读取。分钟已清理时只给真实可用区间，明确缺失边界，不能将一小时平均拆成 60 个值。无完整桶就给范围提示。
4. 比较只用时长相同、互不重叠、已落盘的时间桶。按当地自然日选昨日或上周，同期处理夏令时。无法满足等长条件则缩短至共同覆盖并显示实际时间。超出原比较接口的整小时要求时按共同整小时裁齐或用新的分段聚合，原导出契约保持不变。
5. 未配置拓扑默认并排展示和“观测合计，可能重复”提示。配置独立出口后才可相加。串联按用户指定的边界网关计一次，另一个只做路径参考。跨站点汇总用相同方向、相同来源和共同时间窗。边界缺报时显示“可见部分”，不自动用下游补位。拒绝循环依赖和重复边界。

**例子。** A、B 同时报告 8 GB，若相互独立则观测合计 16 GB，若 B 经 A 出口且 A 被指定为边界，则计 8 GB。两台同时读到同一订阅已用 60 GB，确认绑定后账单仍为 60 GB。拓扑和订阅共享是两项独立设置。

<a id="phase1"></a>
## 第一阶段 · 先建立可核对的数据基线

**交付条件**为同一组样例在单网关、合并、表格、流向图和导出中均能说明差异。先提交能复现问题的测试，再逐项修复。此阶段不更换首页布局。

### 1.1 让流向图、机场卡片和统计表使用同一份汇总

**现状。** [多网关诊断](../../apps/web/components/features/diagnostics/multi-backend-diagnostics.tsx) 中的 `UsageFlowDiagram` 把同名节点的入边和出边都计入标签，`filteredRows` 也可能包含嵌套节点。Honk 的 `history().totalBytes` 直接加总所返回的行，未限定来源。旧值不得直接用于用户可见的合计。

**改动。** 新增 `S/honk-totals.ts` 和 `W/lib/honk-flow.ts`。表格保留原始计数供核查。汇总先确定来源，再按订阅和策略组筛选，最后生成边和节点。`source=all` 用分栏显示各来源，默认总数只取顶层出站，节点筛选时明确为节点视图。新增 `totalsBySource`，旧 `totalBytes` 标为兼容字段并迁移本仓所有消费处。`W/components/overview/airport-usage-summary.tsx` 与单、多网关诊断都使用同一纯函数。

```ts
type Row = { source: 'outbound' | 'connection', kind: string, totalBytes: number }
function totalFor(rows: readonly Row[], source: Row['source']): number {
  return rows.reduce((n, r) => {
    if (r.source !== source) return n
    if (source === 'outbound' && r.kind !== 'group' && r.kind !== 'builtin') return n
    return n + r.totalBytes
  }, 0)
}
function flowId(column: 'router' | 'provider' | 'group', scope: string, key: string) {
  return JSON.stringify([column, scope, key])
}
```

每一行仅给经过的三个节点各加一次值，分别创建两条边。中间节点校验 `入边之和 = 出边之和 = 节点值`。节点 ID 使用列、作用域和真实身份，短名称只显示。缺失归属与折叠后的“其他”用不同内部 ID。内置出站按已确认的 DIRECT、REJECT、DROP 及其他内置拆分，阻断优先展示次数，禁止将所有内置出站标成直连。

**验收。** 单条 1 GiB 在三列都为 1 GiB。再加同一节点 1 GiB 和连接样本 0.8 GiB，出站合计仍为 1 GiB。覆盖同名跨列、同名跨网关、折叠、内置、来源筛选和空结果。用 React 服务端渲染检查最终 SVG 文本。

### 1.2 区分连接分页、内存上限和上游截断

[RecentConnections.query](../../apps/collector/src/modules/diagnostics/recent-connections.ts) 每页 100 条、每后端保留最多 10,000 条、最长 5 分钟。合并页当前按后端固定请求 `offset=0`，又从结果中截取 200 条。上游 [dae-api.ts](../../apps/collector/src/shared/utils/dae-api.ts) 的单次请求还存在 `limit=1000` 与截断拒绝逻辑。三种限制要分别处理。

- `RecentConnections` 抽取 `matchRows`，先按时间、关键词、设备、服务、出站、活跃状态筛选，随后计算匹配总数、聚合与排序，最后分页。保持旧 `/connections` 的 `offset` 行为。新建 `GET /api/gateway/diagnostics/connection-page`，首屏返回 `snapshotId, sampledAt, matched, returned, nextCursor, truncatedReasons, rows`。
- 单网关服务端排序固定为 `lastSeen DESC, firstSeen DESC, id ASC`。每个查询会话保留有限时的不可变快照或紧凑投影，游标绑定网关、筛选、调用者与快照。建议 30 秒、每网关最多 4 个快照并另设全局字节上限，超限淘汰最旧。失效返回 `409 snapshot_expired`，提示刷新，不悄悄串到另一批数据。
- `W/components/features/diagnostics/multi-backend-diagnostics.tsx` 改为每网关独立分页和摘要，默认分组显示“已加载 / 匹配 / 当前活跃”。跨网关平铺时按排序归并各页，每个来源保留未展示的余项，只有某来源耗尽当前页才取下一页。翻页冻结，恢复实时回到首屏。排行榜的数据来自服务端全量可见集合。
- 把 `upstream_truncated`、`visibility_limited`、`memory_evicted`、`page_pending` 分开。上游截断不能把缺失连接判成已结束。拒收不完整流量快照时记录故障和最后成功时刻，沿用旧基线的保护，恢复后重新建立速率基线。只在现场证实上游有一致性分页能力时启用补页。

**验收。** 135 条中第 135 条独占 1 GiB，首屏显示 100/135，榜单可见最大设备，第二页 35 条。测试 2×135、同名 IP、1 万条淘汰、翻页期间并发新增、失效游标和上游截断。任何一次不完整快照都不能触发批量假断线。

### 1.3 重新定义健康状态，修正暂停采样

- [use-dashboard.ts](../../apps/web/app/%5Blocale%5D/dashboard/hooks/use-dashboard.ts) 当前合并状态使用 `some`。新增 `W/lib/gateway-health.ts`，向 `D/components/header/index.tsx`、侧栏、健康页传 `okCount, selectedCount, excludedCount, state` 和逐台原因。全部确认成功才绿，部分失败为橙，全部失败为红，无证据为灰，手动暂停单列。
- `C/modules/backend/backend.service.ts` 保留控制器连通检查，Honk 的版本接口只代表 API 可达。`gateway.collector.ts` 与 `surge.collector.ts` 在有效快照、失败和断开时记录采集状态，包括零连接的成功快照。Agent 使用既有心跳与最近报告，区分空闲和失联。第三阶段再填外部服务质量。
- `HonkUsageService.start/sample/history/runSample` 统一使用 `enabled && listening && supported`。参考 `AirportUsageService.canSample/isCurrent`，请求结束时重新比对配置、监听和清空代次，暂停时取消任务、清冷却、废弃旧样本。历史读取只查已保存数据，显式刷新也受相同约束。新概览查询仅复用已运行的采样服务，不启动第二个 Honk 定时任务。Honk 的持久出站状态和分钟增量需要同一事务提交，内存基线在成功提交后更新。暂停后首样重建基线，跨暂停的字节不能全部塞入恢复分钟。
- 在 `C/index.ts` 的启停、`app.ts` 的 `notifyBackendDataCleared` 与后端删除路径通知运行态服务。清除中的旧请求即使完成也不能重新写入。当前历史重置口径仍保留并标注 `reset/partial`，新速率与预测统一跨重置断开。

**验收。** API 可达但采集停滞、1 正常 1 离线、1 暂停 1 正常、全未知有不同结果。模拟暂停、清空、改地址发生在采样请求中途，断言无迟到写入。暂停后访问历史不发送网络请求，恢复后有稳定基线才计算速率。

### 1.4 策略组时间窗与 SQLite / ClickHouse 一致性

保留 `GET /api/stats/hourly-policy-groups?backendId&hours=24` 的原契约，原接口也补齐 ClickHouse 路由。新增 `GET /api/stats/policy-series?backendId&start&end&bucketSeconds`，取代首页固定 `24` 和 `slice(-24)` 的假设。旧图允许选择“固定最近 24 小时”，默认跟随全局范围。

- `C/modules/stats/stats.controller.ts` 校验范围、展示模式时长和桶数。`StatsService.getPolicySeriesWithRouting` 复用 `shouldUseForRange / failIfStrictFallback / recordRoute`。`C/database/repositories/timeseries.repository.ts` 按时间段查询 `minute_dim_stats / hourly_dim_stats`，`C/modules/clickhouse/clickhouse.reader.ts` 查 `traffic_detail_buffer`。范围查聚合结果，不传全部连接到浏览器。
- 复用写入时 [buildRuleName](../../apps/collector/src/shared/utils/rule-name.ts) 的顶层策略组契约和现有链路解析。区分原始命中规则、顶层策略组、真实叶节点。仅有出站且无完整路径的 Honk 连接只显示经证实的字段。跨网关先按源保留组 ID，明确要求同名汇总才按标签折叠。
- `W/components/features/stats/charts/hourly-policy-groups-chart.tsx` 的新输入明确 `start/end/bucketSeconds`，返回 `bucketStart, group, upload, download, isOpen, state`。支持 1/5/15/60 分钟和按天分组，按视口合并至不超过 180 点。新图表的列按真实时间键对齐，缺报留空，完整但无流量的时段才画零。当前未闭合桶单独标记，不能用于完整时段排名。旧的字节/占比、含直连/仅代理与 Top 5 + 其他保留。
- `W/lib/api.ts`、`W/lib/stats-query-keys.ts` 和 `combined-traffic-view.tsx` 同步改。缓存包含来源、后端、有效时窗、粒度、筛选，禁止切后端时沿用旧图。常规历史对齐固定桶，实时尾部只合并一次。

**验收。** UTC 跨日、北京时间午夜、6 小时边界、最近 5 分钟、非整小时、旧分钟已清理、窄窗口、7/30 天和上一个自然日。相同完整区间各组含“其他”的字节和等于该来源总量。SQLite、CH、auto、严格模式按同一数据回放。CH 不可用且本地精简写入时明确提示缺失，不能静默给出零。

### 1.5 网关拓扑与订阅身份

新增 `C/modules/observability/scope.service.ts` 和 `W/components/features/backend/observation-scope.tsx`。采用现有后端配置弹窗，记录 `networkId, parentBackendId, role, quotaBindings, revision`。旧安装默认 `unconfigured`。设置“独立出口 / 上游边界 / 下游参考”时提供汇总预览。编辑采用版本检查，避免两个标签页互相覆盖。

- `GET /api/observability/scope?backendId` 读取，`PUT /api/observability/scope` 事务内校验引用和完整网络图，返回新版本。一次跨网关调整提交受影响的全部映射，失败全部回滚。历史用具备生效时间的配置切段，缺失历史配置只显示分网关数据。
- 订阅实例用 `ProviderRef`，绑定到用户确认的 `quotaAccountId`。同名不自动合并。共享账户选择一条主时间序列，重复快照只取一次。切换采集源要检查连续性和额度，冲突展示各自快照并暂停预测。拒绝把同一累计值叠加或选最大值硬凑。
- 无需破坏旧 `honk_usage_minutes` 主键。新增小型 `provider_evidence`，存节点/组和订阅 ID 的有效区间，不另存流量。按观测时间关联，只有单一有效身份覆盖整个桶且无缺口才确定归属。桶内切换、同名多 ID 或无历史证据标记多义或未知。本地消费可分网关显示，账单按绑定去重。

### 1.6 锁定第一阶段验收数据

新增 `C/__tests__/fixtures/observability.ts` 与 Web 的脱敏夹具。固定时钟、两后端、单/多网关、同名和异名订阅、旧库、断线与重置各一组。对计量、分页、范围和暂停写下可重复的断言。冻结第一阶段输入输出样例与查询耗时，第二阶段开始后仍按同样数据复测。

<a id="phase2"></a>
## 第二阶段 · 双网关综合首页

**交付条件**为用户可以在首页发现突增，点一次看该区间的贡献设备、目标域名及可识别服务，再点一次查看带原筛选的明细。关闭某个网关或数据缺失时，其他网关仍可操作。

### 2.1 单网关和合并视图共用首页

现有 [单网关入口](../../apps/web/app/%5Blocale%5D/dashboard/components/content/index.tsx) 和 [合并视图](../../apps/web/app/%5Blocale%5D/dashboard/components/content/combined-traffic-view.tsx) 分别取数。新增 `W/components/overview/dashboard-overview.tsx`，让 `D/page.tsx` 的概览统一走该入口。`CombinedTrafficView` 暂时保留其他多网关列表。迁移后卸载旧概览查询，避免同屏轮询两套接口。

| 从上到下 | 桌面布局 | 手机布局 | 驱动组件，均在 `W/components/overview` 新增 |
|---|---|---|---|
| 现在与所选时段 | 当前上下行、活跃连接与设备、今日用量和同期、网关状态 | 2×2 组紧凑指标 | `live-summary.tsx` |
| 需要关注 | 最严重的三项问题，可查全部 | 最严重一项和剩余数量 | `attention-strip.tsx` |
| 流量与网速 | 双网关叠线或分列、昨日基线、区间选取 | 点按柱子，时间与数值固定在图下 | `gateway-trend.tsx`，复用 `trend-chart.tsx` |
| 设备与出口 | 左侧实时设备榜，右侧出口分布与策略组 | 顺序显示，可切设备榜维度 | `device-leaders.tsx`、`egress-breakdown.tsx` |
| 套餐和服务 | 共享套餐、服务矩阵与最近事件 | 优先显示有风险的套餐与服务 | `quota-forecast.tsx`，第三阶段加质量组件 |

保留原域名、代理、地区排行和明细弹窗，域名数、规则数移到次级摘要。保留原图表切换，支持卡片显隐、上移下移、重置和桌面拖动。布局以 `flowlens.overview.v1` 分设备尺寸保存在本机，不保存连接明细、订阅或令牌。固定展示采集故障提示，避免隐藏模块后误以为正常。

### 2.2 建立实时摘要和速率计算

以 [collector 启动分支](../../apps/collector/src/index.ts) 和 [诊断路由](../../apps/collector/src/modules/diagnostics/diagnostics.controller.ts) 为准。新增 `capabilities` 逐字段返回 `available / unavailable / unsupported` 和来源，前端按能力渲染，不依赖内核名称猜测数值。

| 后端 | 实时输入 | 用量与诊断边界 |
|---|---|---|
| 直连 Honk | 规范化用户态 TCP/UDP 快照 | 现有出站、订阅和只读路径。截断、可见范围、重启和归属可信度分别给出 |
| 直连 dae | 仅使用内核真实上报的连接 | 保持当前用户态观测边界，不承诺有 Honk 套餐和出站数据 |
| Clash / Mihomo | 兼容控制器的连接快照 | 订阅取现有机场快照，节点测试与控制仍按原权限 |
| sing-box | 实际兼容接口返回的连接 | 探测支持项后再展示节点能力，不强行启用 Clash 订阅历史 |
| Surge | 专用采集器中的活动请求与已结束请求 | 分开标记请求和连接，不能把历史完成请求计入并发。无直连诊断时使用历史详情 |
| 现有 Go Agent | 心跳、上报增量和策略快照 | 可展示观测吞吐与已上报维度，不能从批次条数推断并发数。新增 WAN 仍需路由器本地授权 |

新增 `C/modules/realtime/live-observation.store.ts`。在 `gateway.collector.ts` 现有 `recentConnections.observe` 附近接收一次有效快照，复用规范化连接。`dae-api.ts` 将 `instance_id, visibility, truncated` 作为快照元数据传递。Clash 重连时切换本地采集代次。Surge 依据自身可提供的活动请求计算，Agent 当前只上报增量的字段按能力返回，缺少并发快照时不伪造活跃连接。

**速率算法。** 对同网关、同采集代次、同连接 ID、同开始时间的相邻样本计算增量。开始时间缺失时至少要求实例一致、五元组稳定、相邻快照连续。新连接首样只建基线，重连、回退、实例变化、缺帧后重新建基线。展示速率与既有累计计费逻辑解耦，不能让跳过首样改变历史累计。

```ts
type Meter = { identity: string, atMs: number, up: bigint, down: bigint, complete: boolean }
function rateBetween(a: Meter | undefined, b: Meter, intervalMs: number) {
  if (!a || !a.complete || !b.complete || a.identity !== b.identity) return null
  const dt = b.atMs - a.atMs
  if (dt <= 0 || dt > 3 * intervalMs || b.up < a.up || b.down < a.down) return null
  const up = b.up - a.up, down = b.down - a.down
  if (up > BigInt(Number.MAX_SAFE_INTEGER) || down > BigInt(Number.MAX_SAFE_INTEGER)) return null
  return { uploadBps: Number(up) * 1000 / dt, downloadBps: Number(down) * 1000 / dt }
}
```

这里 `Bps` 为字节每秒。UI 明确区分 MB/s 与 Mbps。两网关按同一时间区间内的字节差求和后除实际时长，避免将错位的瞬时值相加。通过已验证的空快照可以显示零，尚无基线显示“计算中”。速率以最近 5–15 秒有效字节与有效时长平滑，峰值附采样粒度。历史桶的平均速率不能标为秒级峰值。

**存储和调用。** 每后端仅保留上一完整快照、近期滑窗队列和设备级循环桶。5 分钟增长榜比较相邻两个 5 分钟，保留至少 10 分钟，按设备每 10 秒汇总，超过预算标为部分。每个快照只遍历一次，单请求按预计算结果读取，不按浏览器数量重复轮询路由器。`RealtimeStore.clearBackend`、停止、切换和销毁都清理状态，普通 30 秒落盘不能清掉速率基线。

### 2.3 双网关对比、实时榜与请求节奏

| 接口及归属 | 请求与响应重点 | 刷新策略 |
|---|---|---|
| 新增 `GET /api/observability/live` | `backendId` → `sampledAt, rateWindowMs, uploadBps, downloadBps, activeConnections, activeDevices, peak, coverage, capabilities` | 每台每 2 秒一次，复用缓存 |
| 新增 `GET /api/observability/devices` | `backendId, sort, limit` → `device, rates, active, bytes5m, growth5m, leadingHost, outbound, attribution, lastSeen` | 可见时 3 秒，默认前 5、上限 50 |
| 复用 `/api/stats/glance`、`/api/stats/trend/aggregated`、`/api/stats/comparison` | 总量、上下行、同期和增量榜 | 当前窗口随有效桶推进，历史按需 |
| 新增 `GET /api/stats/egress-breakdown` | `backendId, start, end, source` → 同一来源的直连、代理、其他、未识别和阻断次数 | 30 秒或切换区间 |
| 新增 `GET /api/stats/peak-attribution` | `backendId, start, end, direction, baselineStart?, baselineEnd?, limit` → `effective, totals, leaders, byPath, residual, coverage` | 仅在用户点选后 |
| 新增 `GET /api/observability/quotas` | `backendId, asOf, timeZone` → 各订阅、日样本、来源、新鲜度、预测依据 | 5 分钟或快照版本变化 |

- 新增 `W/hooks/api/use-observations.ts`，以 `useQueries` 各查一个 `backendId`，失败时只重试失败项。跨后端共享套餐由已确认的关联及主快照序列合并，服务端事件使用同一算法。查询键包含所有筛选和排序参数。切换网关取消旧请求，禁用跨身份占位。自动刷新关闭、后台标签页或不可见卡片不发定时请求。
- 首版实时摘要先走 HTTP，保留已有趋势 WS。若实测有必要再扩展 `websocket.server.ts`、`W/lib/websocket.ts` 的可选订阅。沿用每后端节流和客户端背压，HTTP/WS 同一字段只允许一个高频来源。断线恢复后按 `backendId + sampleSeq` 去旧样本。
- 排行可切换下载、上传、活跃连接、近 5 分钟增长。每网关先取相同指标的前 K，设备键隔离时可归并取全局前 K。若合并设备身份或按相同服务聚合，必须先合并全量候选再排名。没有上一窗口或配置改变时不报增长百分比。
- 今日设备用量复用 `/api/stats/devices` 与 `device_profiles`。维护有保留期的 `device_presence` 首见记录，升级前历史不足时用“本次观测首次出现”。IP 变化不能推断为新硬件。套餐和健康异常进入关注条，第三阶段改用持久事件。

### 2.4 点击峰值进入一条可核验的路径

复用 [设备访问明细](../../apps/web/components/features/devices/device-traffic-details.tsx)、[设备查询](../../apps/collector/src/database/repositories/device.repository.ts)、`getDeviceTrafficDetailsWithRouting` 和 [设备对比组件](../../apps/web/components/features/stats/comparison-content.tsx)。新增 `W/components/overview/peak-detail.tsx`、`W/lib/investigation.ts` 和 `C/modules/stats/peak-attribution.ts`。

1. 用户选择 20:35–20:40 上传柱。冻结区间、方向、已选网关和基线，滚动刷新不移动选中范围。实时未落盘尾部标“仍在采集”，不能拿部分落盘量解释整根柱子。
2. 同一查询计划按 `source_ip, domain, ip, rule, matched_rule, rule_payload, chain` 聚合，分别计算总量占比与同期增量。先求总数，再取 Top K。保留“其他”和“未识别”，负增量也参与净增量对账。
3. 设备详情展示原始命中规则、顶层策略组、采样时真实叶节点、机场和可信度。只用同时间证据映射，只有策略组就停在组。禁止把不同排行榜串联成一条路径，也不能用当前选中节点解释昨天流量。
4. 错误摘要沿用 `/api/stats/logs` 同期筛选，失败单独显示。跳转到设备、路由或日志页时，`tab-routing.ts` 负责页面和子页，`use-dashboard.ts` 持有排查上下文。URL 仅携带非敏感时间和视图，明细筛选放当前会话，后退恢复原选择。主动清除筛选后恢复实时刷新。

**样例验收。** 同一时段总上传 1,640 MB，昨日 180 MB，净增 1,460 MB。NAS 当前 1,440 MB，占当期 87.8%。未提供 NAS 昨日用量时不得说它贡献了 1,440 MB 增量。两网关一台缺数据时，比例明确标注“仅有效网关”。

### 2.5 套餐预测与网关贡献

新增 `S/quota-forecast.ts`、`C/modules/observability/quota.service.ts`。按来源适配 `honk_provider_snapshots` 和 `airport_usage_snapshots`。复用 [机场日趋势](../../apps/web/lib/airport-usage.ts) 的断点规则并迁移为共享纯函数。保留原历史图和明细。过去时段按 `observedAt <= asOf` 查，不能误用 `getLatestProviderSnapshots` 返回的今天额度。

- 本地日界按订阅时区切分，使用最新有效真实样本。用量缺失、额度或到期变化、回退、间隔大于 3 小时、主来源冲突时断开。当日未结束只展示截至当前的用量，不作为完整日均样本。
- 最近 7 天至少 3 个有效完整日、30 天至少 14 个，分别返回日均及有效日数。默认 7 天预测，不足则注明无法预测。新周期单独计算，禁止跨重置拼接。标明快照观测时间与可获得的订阅更新时间，长时间不更新只报“可能滞后”。
- 剩余额度使用 `max(总量 - 已用, 0)`，总量未知、无限或方向计数缺失不给伪余额。重置周期来自明确元数据或用户配置，保存时区、每月重置日与月末处理。只有到期日时仅显示到期，不声称届时重置。
- 今日、昨日消耗按相邻有效日末差值计算。各路由器与策略组贡献来自已确定归属的本地出站，显示覆盖范围和未归属量。不会把账单差额强制摊给设备。订阅节点数、可用数和延迟仅取确有检测证据的节点，附检测时间。

```ts
function quotaPlan(remaining: number, daily: number | null, daysToReset: number | null) {
  const daysLeft = remaining === 0 ? 0 : daily !== null && daily > 0 ? remaining / daily : null
  const days = daysToReset !== null && daysToReset > 0 ? daysToReset : null
  return {
    daysLeft,
    dailyBudget: days === null ? null : remaining / days,
    risk: days === null || daysLeft === null ? 'unknown' : daysLeft < days ? 'early' : 'within'
  }
}
```

函数接收已校验的非负、同单位数值和有效快照。相同例子中剩余 86 GB，日均 9.8 GB，距重置 12 天。可用约 8.78 天，预算约 7.17 GB/天，预计提前 3.22 天。先用未舍入值判定，最后格式化显示。日均为零不给无限日期，余额为零独立显示“已用尽”。

### 2.6 保留旧入口并完成多屏验收

新旧首页按开关二选一挂载，保留 `?tab=devices&view=details`、诊断子页、旧导航映射和后退行为。复用 `W/components/ui`、`useThemePalette`、`next-intl`，双语键在 `W/messages/zh.json` 与 `en.json` 同时维护。每块都覆盖加载、空、错误重试及部分可用。320/390 px 首屏优先状态和异常，768/1024 px 双列，1366/1920 px 允许更宽趋势区。长订阅名、IPv6 和大数值应能完整查看。测试亮暗主题、大字号、触控、键盘与减少动画模式。

<a id="phase3"></a>
## 第三阶段 · 网络质量与异常时间线

**交付条件**为用户能区别控制接口故障、采集中断、目标服务异常和单一路径异常，并沿时间线查看证据。基础版由 collector 在明确配置的路径执行。第四阶段增加路由器本地执行能力。

### 3.1 先确认“从哪里测、经过哪里、测到什么”

| 检测位置 | 允许显示的结论 | 依赖 |
|---|---|---|
| Collector 本机默认出口 | 采集器到目标的参考结果 | 单独标为参考路径，不复制成每台路由的质量 |
| Collector 经指定代理入口 | 指定入口到目标的 HTTP/TLS 结果 | 用户明确配置入口、预检通过，保留路径 ID |
| 路由器本地探针 | 该探针进程经已验证路径的结果 | 第四阶段。路由器自身流量也可能绕过 LAN 转发策略 |
| 网关节点测试 | 指定节点到测试地址的结果 | 使用内核本身已有能力，新鲜度单独计算 |
| 被动连接与日志 | 有回传、疑似超时、DNS 错误、拒绝等观测 | 能力不足只显示已观测事实，不能当作业务成功率 |

新增 `S/quality.ts` 和 `C/modules/quality/{quality.controller,quality.service,probe-scheduler,probe-runner}.ts`。先支持已配置的 HTTP(S) 路径和 DNS 检测。真实路径需有匹配的网关观测或探针绑定证据，返回 `pathId, vantage, routeEvidence, nodeId?, observedAt`。没有可验证出口的 Honk 实例照常显示被动数据与“尚未验证路径”。不使用控制器 API 端口充当代理口，不通过切换用户当前节点来模拟逐节点测试。

### 3.2 服务检查与调度

- 目标可选 ChatGPT、Claude、Gemini、GitHub、YouTube、Telegram、国内参考服务和自定义服务。服务标签与具体检测目标分离，管理员明确选择目标、路径、预期状态与频率。默认关闭主动检查，启用后建议每目标每路径 60 秒，超时 5 秒，每网关并发 2，全局并发 6，同目标不重叠，错峰执行。连续失败退避，记录被跳过的轮次。
- 每次检测记录计划时刻、实际时刻、执行位置、路径、目标版本、结果、分段耗时和有限的错误码。直连 DNS、TCP、TLS、首字节、总时长能测哪个记录哪个，代理远端解析、连接复用或无独立分段时返回 `null`。HTTP 401/403 等可证明对端应答，按预期策略标记“需要授权 / 受限”，不直接当成网络断开或业务成功。
- HTTP 请求仅使用已审核的目标配置，设置超时、响应体上限、有限重定向及逐跳校验。隔离代理和目标凭据，不转发管理会话，不记录响应体和带参数 URL。管理操作需认证，并在展示模式禁用。内网目标需明确配置允许范围。自定义探测不提供任意方法、请求头或命令执行能力。
- `app.ts` 通过 Fastify 插件注入服务，`autoListen` 决定是否启动后台任务。后端暂停、配置版本改变、清空、关闭时终止在途检测并丢弃过时代次。历史 GET 不触发外部请求。重复或迟到报告按检测 ID 幂等处理。

### 3.3 质量指标及 API

```ts
type ProbeResult = 'ok' | 'dns_error' | 'connect_error' | 'tls_error' | 'timeout'
  | 'unexpected_http' | 'restricted' | 'skipped' | 'unknown'
interface ProbeObservation {
  backendId: number
  pathId: string
  targetId: string
  runId: string
  scheduledAt: string
  observedAt: string
  result: ProbeResult
  statusCode: number | null
  dnsMs: number | null
  tcpMs: number | null
  tlsMs: number | null
  ttfbMs: number | null
  totalMs: number | null
  evidence: 'verified' | 'configured' | 'unverified'
}
```

- `GET /api/quality/summary?backendId&start&end` 返回按路径和目标分组的成功数、有效检测数、覆盖率、最近成功、最近失败、P50、P95、状态与配置版本。`GET /api/quality/series` 另传 `pathId,targetId,bucketSeconds`。支持 24 小时、7 天、30 天窗口，历史不足显示实际样本期。
- `GET/PUT /api/quality/targets` 管理目标，`POST /api/quality/check` 仅接受已授权的目标与路径 ID，返回 `202 + runId`，与后台任务共用并发及冷却限制。若读数来自采集器参考路径，展示一次并标记，不重复计算成各站点。
- 可用率按预期通过次数除以明确可判定的有效次数。跳过、未知不进分母，受限单列，展示有效样本数与计划覆盖率。没有有效样本返回未知。延迟分位数由同一指标的原始样本或合并直方图得出，不能对小时 P95 取平均。
- RTT、网络丢包和抖动要求独立可用的探测方式，建议第四阶段由能执行的本地探针按目标出具 `sent, received, rttSamples`。显示丢包比例和相邻有效 RTT 的平均绝对差，给出样本数。无此能力时显示“不支持”。HTTP 超时率单列，不能改名为丢包率。

### 3.4 异常判定和恢复

新增 `C/modules/observability/{event-engine,event-rules}.ts`。纯函数接受上一个状态、当前观测、规则配置、时钟，输出状态与待保存的变化。每个事件按 `backendId + ruleId + subjectKey + pathId` 标识。统计按目标配置版本隔离。以下阈值是首版建议值，应可按网关、服务调整。

| 触发对象 | 默认候选与确认 | 恢复与防误报 |
|---|---|---|
| 采集中断 | 连续 3 个预期间隔未收到成功快照，最短 15 秒 | 2 次有效快照恢复。暂停不告警，Agent 按心跳时限 |
| 服务不可达 | 同路径连续 3 次明确检测失败 | 连续 2 次成功。采集缺失或未验证路径只提示证据不足 |
| 延迟异常 | 近 15 分钟有效样本至少 10 次，P95 超过同路径基线 2 倍且超过自定义下限，连续 2 窗 | 连续 2 窗回落至阈值的 80% 以下。基线不足只显示测量值 |
| 上传突增 | 5 分钟量超过过去 7 天同期中位数 3 倍且增加至少 500 MB，至少 4 个可比日 | 下一完整窗口回落则结束。备份设备可配置静默期 |
| 套餐风险 | 预计耗尽早于重置至少 1 天，连续 2 次独立有效订阅更新 | 重置或恢复预算后关闭。过期快照暂停判定，按共享账户去重 |
| 路由偏离 | 用户设定期望出口，连续两个窗口观测到相反路径 | 仅真实链路证据触发，单纯策略名命中不触发 |

状态流转 `normal → pending → open → recovering → resolved`。证据缺失暂停连续计数，已打开事件标记“不确定”，不能自动判恢复。首次确认、严重程度变化和恢复时写事件变化记录，重复样本只更新计数。默认同类提醒冷却 15 分钟。确认已读与故障恢复分别存储。初版只做站内提示，外部消息与自动切换节点不在默认行为内。

### 3.5 事件与已有日志联动

- 新增 `C/modules/observability/events.controller.ts`，`GET /api/observability/events?backendId&start&end&severity&cursor` 按时间、事件 ID 稳定分页，包含跨窗口仍在持续的事件。`POST /api/observability/events/:id/ack` 只更新确认信息，验证事件与后端归属。
- 读取已有 `gateway_logs` 作为证据，保存日志 ID、时段、设备或组的引用，避免复制原始文本。规则/节点变化由可比的两次有效选择快照产生，保存前后值与观测区间。两次观测间的精确切换时刻未知时，写“首次观测到变化”。
- 趋势图按时间叠加错误、切换、断采、恢复标志。点事件打开同一时间窗，关联设备和错误。若一个网关错误、多条服务检查同时失败，聚合为同网关事件组，仍可展开原始证据。时间接近只表示相关，不自动宣称根因。
- 新增 `W/components/features/gateway/{quality-view,event-timeline}.tsx`。在 `W/lib/types/dashboard.ts`、`tab-routing.ts`、`nav-catalog.ts`、`components/layout/section-nav.tsx` 及 `gateway-status-view.tsx` 注册 `gateway/quality` 与 `gateway/events`。保留旧 `network`、`health` 和 `diagnostics` 链接行为。按实际子页标明“全部网关 / 已选网关 / 单一网关”。

### 3.6 验收

用可控本地服务和模拟时钟回放正常、超时、解析失败、受限、快慢交替、维护期、暂停、配置修改和重启。模拟 3 次失败、1 次未知、2 次成功，应只有 1 条故障及 1 次恢复。对比同一目标两条不同路径，一条故障不能污染另一条。用 20 个目标持续回放验证限流、超时、关闭和存储上限。现场验证时先确认具体出站路径，保留无法核实项。

<a id="phase4"></a>
## 第四阶段 · WAN、路由器资源、服务用量与长期分析

**交付条件**为两台路由器可各自报告真实接口统计，直接连接的 Honk 继续承担原来的连接采集。用户可以对照 WAN、连接、出站与套餐，追踪长期趋势，同时看到哪些差异仍无法解释。

### 4.1 先验证采集位置，避免建立第二套连接采集

[Go 参数解析](../../apps/agent/internal/config/config.go) 当前只接受 Clash/Surge，必须提供 gateway URL。[Runner.Run](../../apps/agent/internal/agent/runner.go) 默认启动连接、上报、心跳、配置和策略同步循环。[Collector 的 agent 鉴权](../../apps/collector/src/modules/app/app.ts) 只接受 `agent://` 后端。直接把 Honk 改成 Agent 后端会丢掉原来的直连诊断入口。

建议沿用同一个 Go 二进制，新增 `--mode telemetry-only`。该模式部署在路由器本机，仅运行系统采样、可选质量检测和专用上报循环。直连 Honk 的 URL、令牌、连接来源和只读控制边界都保持原样。现有 Agent 模式可用 `--system-metrics` 挂载同一采样器，禁止同一接口被两个实例同时上报。

| 文件 | 代码改动 |
|---|---|
| `G/internal/config/config.go`、`G/main.go` | 新增模式、接口白名单、采样间隔、遥测授权配置。仅遥测模式不要求网关地址，启动前检查接口和绑定 |
| `G/internal/telemetry/{sampler,linux,unsupported,reporter}.go`（新增） | 采集读数、能力发现、分配序号、有限重试。Linux 与其他平台分开构建，缺失值返回空 |
| `G/internal/agent/runner.go` | 分离启动路径和退出等待，保留原流量队列、单飞重试、幂等 ID、丢弃统计和退出排空。遥测拥塞不阻塞流量上报 |
| `G/nekoagent`、`G/install.sh`、`docs/agent` | 增加独立运行配置、原子升级与回滚提示，保留 BusyBox、procd 和 systemd 现有方式 |
| `C/modules/telemetry/{telemetry.controller,telemetry.service}.ts`（新增） | 遥测专用认证、绑定、顺序校验和入库，禁止走 `/api/agent/report` 向直连后端写连接 |

### 4.2 协议、授权和升级顺序

当前 `AgentProtocolVersion=1`。若实施时版本未变，Go 端和 `app.ts` 最低协议版本同一提交升至 2，TS 与 Go 结构同步变更，缺版本的旧客户端按旧版处理，过低返回 `426 AGENT_PROTOCOL_TOO_OLD`。核查 `MIN_AGENT_PROTOCOL_VERSION`、镜像、示例配置与已有 Agent 测试夹具，防止旧环境配置意外降级。若基线已变化，按当时下一版本执行。

新增 `POST /api/telemetry/report`。管理端授权绑定一个后端、一个探针、一个用途和允许的接口。凭据专用于遥测，可独立吊销，既不复用 Honk 密钥，也不授予管理权限。在 `app.ts` 只为这个精确路径和方法接入专用验证，普通后端权限与原 `isAgentBackendAuthorized` 均保持不变。绑定成功时发放配置代次，清空或解绑后旧代次无法回写。拒绝越权网关、未注册接口、超时或超限负载。

```json
{
  "protocolVersion": 2,
  "backendId": 7,
  "agentId": "router-a-observer",
  "bindingRevision": 3,
  "requestId": "example-batch-42",
  "bootId": "example-boot",
  "sessionId": "example-session",
  "samples": [{
    "seq": 42,
    "observedAt": "2027-01-01T12:35:00Z",
    "monotonicMs": 831000,
    "interfaces": [{"name": "wan0", "ifIndex": 6, "rxBytes": "12300000000", "txBytes": "3050000000"}],
    "cpuBusyPct": 17.2,
    "memoryAvailableBytes": "536870912",
    "memoryTotalBytes": "1073741824",
    "temperatureC": null,
    "conntrackUsed": 832,
    "conntrackLimit": 65536
  }]
}
```

**升级顺序。** 先在隔离环境证明新版 Agent 的原流量模式能与旧 collector 共存。通过后先升级原 Agent，保持新增功能关闭，确认全体满足协议，再切 collector，最后逐台启用遥测。若不兼容则安排成对切换和回退，不能直接让在用探针遭遇 426。回退前停遥测，先回到兼容 collector，再处理探针。协议升级独立成一个可回退变更。

### 4.3 WAN 和路由器资源指标

- 实施前在每台获授权设备分别核实实际 WAN、PPPoE、VLAN、多 WAN、桥、VPN 和容器网络关系。显式选一个统计层级，用接口名称、接口索引、设备与启动代次确认身份。不得同时叠加 PPPoE、底层网卡和桥接口。探针在非路由器主机执行时标为该主机数据。
- Linux 适配器优先读取所选接口的 `/sys/class/net/<if>/statistics/{rx_bytes,tx_bytes}`，必要时适配 `/proc/net/dev`。CPU 采用 `/proc/stat` 相邻样本的非空闲占比，内存采用 `/proc/meminfo` 的总量与可用量，温度按已识别传感器和单位读取。可选采集连接跟踪使用/上限、运行时长、接口错误和丢弃。未知驱动、权限不足或缺传感器时单字段标注不可用。
- 建议每 5 秒采样、15 秒合并发送，重试沿用同一 `requestId`，队列有界并上报丢弃。服务端按 `backendId + agentId + bindingRevision + sessionId + seq` 去重，校验单调时间与启动身份。迟到包不覆盖新状态。先写样本、去重水位和新基线，再确认接收。跨重启后首个样本仅建立基线。
- WAN 侧通常 RX 记下载、TX 记上传。按现场接口方向验证后启用。按同一启动和接口的相邻累计值计算差，使用单调时钟算速率。回退、接口替换、长时间空窗和异常时钟漂移时记录缺口，禁止把隔夜差值分摊成连续流量。跨分钟的短样本按结束时刻入桶并标明采样粒度。
- 方向利用率为 `实际 B/s × 8 ÷ 已配置该方向 bit/s`。缺失上下行签约带宽时只显示速率。超过 100% 保留原值并提示核对配置。CPU、内存和温度显示当前、时间加权平均、峰值和采样覆盖，不把仪表值累加。
- `GET /api/telemetry/latest` 与 `GET /api/telemetry/series` 按后端、接口及范围返回。WAN 和资源读数走专用遥测仓库，永不加到 `traffic_detail`、设备、策略组或机场消耗。新增 `W/components/features/gateway/system-overview.tsx`，首页仅显示必要的容量与异常。

### 4.4 路由器本地质量检测

`G/internal/telemetry/quality.go` 仅接受本机已启用的检测类型和已授权目标，复用第三阶段结果结构。探针上报检测 ID 与路径证据，collector 按同一 `runId` 去重。首次引入协议 2 时一并定义可选 `probes`，后续若再改变报文则继续按协议规则升级。没有相应系统能力时跳过 ICMP，只保留实际可测的 HTTP/DNS。有限次数和间隔由本地配置限制，不能通过上报通道远程执行命令。

### 4.5 从域名分析扩展到应用和服务用量

[service-filter.ts](../../apps/collector/src/modules/diagnostics/service-filter.ts) 已有服务字典及连接搜索逻辑，搜索可以多命中，计量必须互斥。抽取 `S/service-catalog.ts` 的通用定义，新增 `C/modules/stats/service-classifier.ts` 和 `service-usage.service.ts`，保留旧搜索行为。

1. 规范化主机名，去末尾点、统一大小写和国际化域名表示。先匹配管理员精确规则，再按最长域名后缀和排除列表匹配。相同优先级冲突保留多义，不按字符串子串匹配。共享 CDN、仅 IP、只有政策名称时进入未识别或推测分组。
2. 一条观测只分配一个主服务，一个服务属于一个主类。AI、影音、云备份、开发下载、通信、游戏等可用额外标签筛选，标签不能相加。保留 `classificationVersion, confidence, reason`。自定义规则修改后查询键带版本，旧历史选择“按当前规则重算”时显示版本。
3. 首版用现有事实表先按后端、时段、域名聚合，再分批分类。设备、策略组和节点细分在点击服务后延迟加载。先分类再取 Top K，严禁用前 10 个域名估算全量。使用有界分页和只读工作线程，缓存封闭时段，超出同步预算的查询返回构建中状态，完成前不展示伪全量。
4. `GET /api/stats/services` 和 `GET /api/stats/services/details` 返回总量、未识别、各服务与分类、设备贡献和路由证据。`W/components/features/flow/service-usage.tsx` 注册到现有流量分析分组，联动设备和时间。历史无稳定机场证据时不展示确定机场。
5. 优先用查询时聚合，避免扩大最热的流量写入。若基准表明确需预聚合，再在 `batchUpdateTrafficStats` 的同一外层事务内增加服务维度，并同步 CH writer/reader、迁移、留存和清理。不要开启第二个连接计费定时器。

### 4.6 长期趋势和差异解释

新增 `GET /api/observability/reconciliation` 与 `W/components/overview/source-comparison.tsx`。提供 7/30/90 天和自然月窗口，先以实际保留期裁切。按同一网络边界、时间、方向和重叠覆盖返回四列及各自覆盖状态。只在口径可比时展示带正负号的差值。WAN 与已观测连接的差额可能涉及未捕获流量、封装开销等。共享套餐与单网关的本地用量没有直接一一对应关系。

新增可选 `daily_observations` 只保存按来源和网关归纳的封闭日结果，默认建议保留 180 天且服从用户更短的留存策略。来源分别统计，不能从“已知今日”倒推历史。按 UTC 日统计时明确显示 UTC，按站点本地日出报表时保留 `timeZone, startUtc, endUtc`，避免夏令时日期长度错误。迟到样本触发对应日重算和版本替换，缺失原始证据时标为部分。只在现有保留期完整覆盖、聚合口径一致时回填。服务、设备和原始日志的明细保留期单列说明。

**验收。** Linux 固定文件样例覆盖无传感器、双 WAN、PPPoE 重建、计数回退、超大计数、包重发、乱序和重启。已知上载测试以同一接口两次原始计数为基准核对增量，独立核对是否增加了连接计费。服务测试包括子域名、相似字符串、共享 CDN、国际化域名、IP、规则版本与冲突。任意同口径窗口均需满足 `所有互斥服务 + 未识别 = 可分类连接总量`。

<a id="persistence"></a>
## 附录 A · 落库、API 和兼容设计

### A.1 表与清理策略

优先复用现有事实表。新增表均为提案，在所属阶段引入，按需建立。可回放的运行证据与配置分开保存。所有后端级表第一维为 `backend_id`。明确区分“清空统计”和“删除后端”。

| 阶段 | SQLite 表与关键字段 | 主键或唯一约束 | 清理和职责 |
|---|---|---|---|
| 一 | `observation_scopes`，network_id、parent_backend_id、role、effective_to、revision | backend_id + effective_from | 清统计保留现行配置。删除后端时解除引用，依赖边界改为待确认 |
| 一 | `quota_bindings`，provider_kind、local_id、account_id、primary_source、cycle_json、effective_to | backend_id + provider_kind + local_id + effective_from | 事务校验有效区间不重叠，保留用户设置，删除最后一个绑定后清账户配置 |
| 一 | `provider_evidence`，主体类型、ID、有效区间、provider_id、归属状态 | 后端 + 主体 + 起始时刻 | 与 Honk 小时历史同步，保留跨过清理边界的有效记录，日志中不存订阅地址 |
| 二 | `device_presence`，source_ip、first_seen、last_seen | backend_id + source_ip | 按小时历史保留期清理，手工设备备注仍由 device_profiles 管理 |
| 三 | `quality_targets`，路径、目标、期望、周期、revision、enabled | backend_id + path_id + target_id | 配置，不落原始响应，删除后端时清理 |
| 三 | `quality_samples`，检测 ID、时间、分段耗时、结果、样本证据 | backend_id + run_id | 细粒度按配置清理，建议 7 天。计算长期分位数前归入可合并直方图 |
| 三 | `quality_hourly`，小时、路径、目标、版本、计划数、有效数、成功数、延迟分布 | 后端 + 路径 + 目标 + 小时 + 版本 | 建议 30 天。对原始样本覆盖的小时整体替换，防止重试重复累加 |
| 三 | `observability_events`、`event_transitions`，主体、状态、确认、时间、证据引用 | 后端 + 事件 ID，变化另加序号 | 关闭事件建议 30 天，进行中事件不按开始日删除，引用过期要给提示 |
| 四 | `telemetry_bindings`，探针、授权验证信息、配置代次、接口白名单 | backend_id + agent_id | 删除或解绑吊销凭据，清空数据时更新代次，不保留旧计数基线 |
| 四 | `telemetry_state`，接口、启动/会话 ID、seq、累计值、单调时钟 | 后端 + 探针 + 接口 | 最后一条基线随清空、切换、解绑作废。另持有探针级已确认序号，拒绝旧会话 |
| 四 | `telemetry_minutes`，接口方向增量、样本时长、峰值、缺口，主机资源独立 scope | 后端 + 探针 + scope + 分钟 | 跟随分钟保留期。系统读数用单独主机 scope，不能对每个 WAN 重复累计 |
| 四 | `service_rules`，匹配对象、主类、服务、优先级、版本 | 后端 + 规则 ID + 版本 | 清统计保留配置，失效规则版本按历史可重算需求保留 |
| 四 | `daily_observations`，来源、边界、时区、结束时刻、上下行、覆盖、版本 | 后端 + 来源 + 边界 + 时区 + 起始时刻 | 长期趋势可选，清空和删除同步处理 |

代表性 DDL 如下。实际实现集中到 `C/database/schema.ts`，仓库类不得自行建表。时间戳示例用 UTC 毫秒，分钟和小时键沿用现有格式。

```sql
CREATE TABLE IF NOT EXISTS provider_evidence (
  backend_id INTEGER NOT NULL,
  subject_kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  valid_from_ms INTEGER NOT NULL,
  valid_to_ms INTEGER,
  provider_id TEXT,
  attribution TEXT NOT NULL,
  PRIMARY KEY (backend_id, subject_kind, subject_id, valid_from_ms),
  CHECK (valid_to_ms IS NULL OR valid_to_ms > valid_from_ms)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_evidence_open
  ON provider_evidence(backend_id, subject_kind, subject_id)
  WHERE valid_to_ms IS NULL;

CREATE TABLE IF NOT EXISTS quality_samples (
  backend_id INTEGER NOT NULL,
  run_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  path_id TEXT NOT NULL,
  config_revision INTEGER NOT NULL,
  scheduled_at_ms INTEGER NOT NULL,
  observed_at_ms INTEGER NOT NULL,
  result TEXT NOT NULL,
  evidence TEXT NOT NULL,
  http_status INTEGER,
  dns_ms REAL, tcp_ms REAL, tls_ms REAL, ttfb_ms REAL, total_ms REAL,
  PRIMARY KEY (backend_id, run_id)
);
CREATE INDEX IF NOT EXISTS idx_quality_samples_range
  ON quality_samples(backend_id, path_id, target_id, scheduled_at_ms);
CREATE INDEX IF NOT EXISTS idx_quality_samples_cleanup
  ON quality_samples(scheduled_at_ms);
```

入库前以 `[valid_from_ms,valid_to_ms)` 做重叠校验。映射改变时先关闭上一个区间再插入新记录，放进同一事务。没有成功采样的间隔不得延长“确定归属”。质量检测重试使用同一个 `run_id`，写入冲突后不能重复推进事件状态。

### A.2 每次新增表的代码检查单

1. `C/database/schema.ts` 同时补 `SCHEMA`、`INDEXES` 和 `getAllSchemaStatements()`。`C/modules/db/db.ts` 的 `init()` 当前先执行 schema 后执行部分迁移。依赖新列的索引必须安排在旧库补列之后。对照 `database/matched-rule-migration.ts` 处理需要重建主键的情况。新库、旧库、连续启动两次都要通过。
2. 新仓库在 `C/database/repositories/index.ts` 导出，`StatsDatabase.repos` 注入。`backend.repository.ts#deleteBackendData` 的清空与删除分支、`config.repository.ts` 的单后端/全库/按日期清理、`modules/cleanup/cleanup.service.ts` 的周期清理和 `modules/config/config.controller.ts` 的存储统计同步更新。不要依赖外键自动级联。
3. 连接流量维持 `BatchBuffer → batchUpdateTrafficStats` 唯一写入路径。保持整个 flush 的外层事务与 `detailOk/aggOk` 分组清理规则。订阅、选择历史、探测、WAN 属于独立观测，禁止回灌到原流量事实。设备首见如从流量派生，由同一批次事务维护，CH-only 下通过观测层独立维护无字节的设备元数据。
4. 连接历史查询统一在 `stats.service.ts` 提供 `*WithRouting`。完善 `C/modules/clickhouse/clickhouse.config.ts` 的 DDL、`clickhouse.writer.ts`、`clickhouse.reader.ts` 和 `C/scripts/verify-sqlite-clickhouse.ts`。策略组、峰值和服务分类能用现有明细则不加 CH 明细副本。读取 buffer 时不要再与同一底表相加。
5. 订阅、关联配置、控制状态和事件照现有网关元数据模式以 SQLite 为准，CH-only 仍保留。新增可按时段查询的质量、系统和日统计提供同形 CH 投影。SQLite 本地事务写观测与待同步的主键/版本，CH 用确定性键和版本替换，查询显式取每键最新有效版本再汇总。相同事件不按投递次数求和。同步可重试、有界、暴露积压与最晚同步时间。
6. CH 查询按 `STATS_QUERY_SOURCE`、`CH_ONLY_MODE`、`CH_STRICT_STATS` 和实际写入情况决定。空结果与读取失败有独立返回值，严格模式失败直接报错，不能展示假零。新增表纳入迁移、TTL、清空、后端删除和延迟清理。清空时同步撤销待提交队列和旧代次，完成前旧数据不可重现。用失联、部分写成功、重试、晚到和两次删除进行故障注入。

### A.3 接口与前端集成

各阶段按功能增量注册，无需先建立一个依赖所有模块的大接口。Fastify 控制器只处理参数、身份、权限、时间约束和错误映射。服务负责聚合、来源选择与缓存，仓库负责有界查询。接口返回 `backendId`、观测时刻与有效范围，超出已知能力显示明确原因。

| 注册位置 | 负责的端点 | 接入方式 |
|---|---|---|
| 现有 `diagnostics.controller.ts` | `connection-page`、Honk 历史与出站 | 保留单后端校验和只读限制 |
| 现有 `stats.controller.ts` | `policy-series, egress-breakdown, peak-attribution, services, services/details` | 同一请求参数校验、时间适配和 CH 路由 |
| 新增 `observability/observability.controller.ts` 与 `events.controller.ts` | `scope, live, devices, quotas, events, reconciliation` | 都注册到 `/api/observability`，只读取有权访问的后端 |
| 新增 `quality/quality.controller.ts` | `summary, series, targets, check` | 注册到 `/api/quality`，分开管理操作和只读查询 |
| 新增 `telemetry/telemetry.controller.ts` | `bindings, report, latest, series` | 注册到 `/api/telemetry`，上报与管理凭据分离 |

对应文件均在 `C/modules` 下。通过 `C/modules/app/app.ts` 注册并注入服务，`onClose` 释放定时器、队列与连接。新增的每个 controller 同时加入 [API 路由检查脚本](../../scripts/check-api-routes.mjs) 的源文件和前缀清单。`W/lib/api.ts` 只导入共享响应类型。新增查询键集中到 `W/lib/stats-query-keys.ts`。

**查询示例。** 用户选中北京时间 20:35–20:40。前端先将两个边界转换为 UTC，逐网关查询，服务端对相同维度先聚合再排序。

```http
GET /api/stats/peak-attribution?backendId=7&start=2027-01-01T12:35:00Z&end=2027-01-01T12:40:00Z&direction=upload&limit=5
```

```json
{
  "backendId": 7,
  "requested": {"start": "2027-01-01T12:35:00Z", "end": "2027-01-01T12:40:00Z"},
  "effective": {"start": "2027-01-01T12:35:00Z", "end": "2027-01-01T12:40:00Z"},
  "bucketSeconds": 300,
  "persistedThrough": "2027-01-01T12:40:00Z",
  "coverage": [{
    "backendId": 7, "source": "connection", "state": "partial",
    "observedAt": "2027-01-01T12:39:59Z", "lastSuccessAt": "2027-01-01T12:39:59Z",
    "unit": null, "observed": null, "expected": null, "reasons": ["leaf_unresolved"]
  }],
  "data": {
    "totals": {"upload": 1640000000},
    "leaders": [{"sourceIP": "192.0.2.10", "upload": 1440000000, "growth": null}],
    "byPath": [{"sourceIP": "192.0.2.10", "domain": "backup.example", "group": "云备份",
                "leaf": null, "provider": null, "attribution": "unknown", "upload": 1440000000}],
    "residual": {"upload": 200000000}
  }
}
```

`leaders` 和 `byPath` 是同一批字节的两个观察角度。上例按十进制 MB 演算，实际 UI 复用仓库的格式化方法。可加总的是 `leaders + residual`。`persistedThrough` 必须来自写入成功水位，缺少证据传空。水位仅说明已提交到何时，不证明中间无缺口。

**错误约定。** 400 参数或窗口无效，401 未登录，403 无权操作，404 后端不存在，409 快照过期、配置冲突或当前模式不支持，426 探针协议过旧，429 手工检测过频，503 依赖暂不可用。返回 `{error,code,retryable}`，不回传敏感原始错误。对部分可用的查询用 200 加 `coverage`，其余后端独立呈现。保留 Cookie 与 Bearer 兼容，展示模式不开放管理、套餐、连接明细、原始日志和主动探测，允许的历史摘要最多 24 小时，HTTP 与 WS 统一。

<a id="verification"></a>
## 附录 B · 验证、性能预算与交付

### B.1 实施时的测试顺序

| 层次 | 复用或新增的测试入口 | 必须通过的断言 |
|---|---|---|
| 计量与采样 | `C/modules/diagnostics/{honk-usage,recent-connections,diagnostics.controller}.test.ts`，新增 `W/lib/honk-flow.test.ts` | 单行三列相等、相邻窗口无重复、多源不叠加、135 条、重置、暂停和迟到 |
| 存储与路由 | `C/__tests__/helpers.ts`、`modules/stats/stats.service.test.ts`、`modules/clickhouse/clickhouse.reader.test.ts` | 在临时 SQLite 和隔离 CH 使用同一批输入，逐桶核对总量、链路、未知项和边界。验证精简写、部分失败、严格查询及旧库升级 |
| 交互与时序 | `W/lib/{comparison,airport-usage,tab-routing,nav-catalog}.test.ts`、新增概览组件测试 | 取消旧请求、后退、固定历史、两台一台失败、跨时区、预测断点、不可用和零值区分 |
| 探测与事件 | 新增 `C/modules/quality/probe-scheduler.test.ts`、`modules/observability/event-engine.test.ts` | 假时钟、不可达、受限、采集缺失、一次确认、一次恢复、重启去重、鉴权与展示模式 |
| 探针与资源 | `G/internal/agent/runner_test.go`、新增 `G/internal/telemetry/sampler_test.go` 与 collector 集成测试 | 协议、设备代次、重放、乱序、接口更名、多个 WAN、清空时在途上报、队列溢出和退出 |
| 页面及整机 | 现有数据夹具、脱敏回放、获授权的真实网关 | 中英、主题、手机、平板、笔记本、宽屏、错误重试。网关、探针、面板同时记录观测时间 |

新增测试应在对应工作包内交付。真实设备核验前确认后端类型、拓扑角色、订阅绑定和实际可用的接口名。先做只读对照，再按授权范围执行部署、故障演练和长期观测。不中断在用网关来制造测试样本。未完成的现场项目单独列出，不能以回放代替。

**命令清单。** 下面用于后续实施。在仓库根目录按修改范围执行，先检查失败用例，再跑完整测试并核对实际文件和用例数。

```powershell
pnpm --filter @neko-master/shared build
pnpm --filter @neko-master/collector exec vitest run src/modules/diagnostics/recent-connections.test.ts src/modules/diagnostics/honk-usage.test.ts
pnpm --filter @neko-master/collector exec tsc --noEmit
pnpm --filter @neko-master/collector lint
pnpm --filter @neko-master/collector test
pnpm --filter @neko-master/web exec tsc --noEmit
pnpm --filter @neko-master/web lint
pnpm --filter @neko-master/web test
pnpm check:api-routes
pnpm --filter @neko-master/web build
pnpm lint
pnpm build
```

第四阶段还要在 `apps/agent` 执行 `go vet ./...`、`go build ./...`、`go test ./...`，在具备 POSIX shell 的环境执行 `sh -n nekoagent` 和 `sh -n install.sh`。运行与现场 CPU 架构匹配的交叉编译和安装脚本回归。浏览器与设备测试不由单元测试替代。

### B.2 性能与容量验证

以下均为拟定目标，需在同一机器、相同历史库和输入速率下记录当前值，再确认可接受预算。区分冷缓存、热缓存、单后端、双后端以及 1/5 个浏览器客户端。至少回放 15 分钟稳态，加一次最高容量和一次断线恢复。

| 检查项 | 初始目标 | 超出时优先处理 |
|---|---|---|
| 双网关实时摘要 | 每台 1,000 条活跃样例，内网 API 热读 P95 ≤ 200 ms，首屏状态 2 秒内可见 | 使用每快照摘要、结果复用，查是否各卡片重复请求 |
| 5 分钟峰值归因 | 24 小时库中选取 5 分钟，热读 P95 ≤ 500 ms，完整查询按实际行数记录 | 检查 `EXPLAIN QUERY PLAN` 和时间索引，压缩扫描范围与结果 |
| 30 天分析 | 热读 P95 ≤ 2 秒或提供可取消的后台任务，让实时采集继续 | 读小时表、分片、封闭时段缓存，避免同步全表扫描 |
| 采集稳定性 | 同输入下流量闭合桶严格一致、无重复写、无新增丢批，WS 仍按后端独立送达 | 降低非实时刷新频率、隔离重查询，不能降低计量质量 |
| 资源和存储 | 记录 CPU、RSS、事件循环延迟、写入耗时、数据库与 WAL 增量、探针队列和丢弃数 | 对比基线，任一核心路径 P95 恶化超过 10% 先定位并复测 |

容量样例按 2 个路径、每条 10 个目标、每分钟检测 1 次计算，每天 28,800 条，7 天 201,600 条原始检测。两台设备各 1 个 WAN 加 1 个主机 scope，每天有 5,760 条分钟汇总。以实测表和索引大小估算磁盘预算。清理、后台同步和备份时也要观察 UI 等待时间。

### B.3 发布与回退预案

1. 每个编号工作包以可验证的小变更交付。建议开关 `overviewV2`、`qualityProbes`、`events`、`telemetry` 和 `serviceUsage` 各自可停。数据纠错默认随修复生效，不允许开关重新启用重复计量。
2. 数据库变更先用备份副本验证两次启动、旧数据可读、保留清理和回退，再准备在线备份、完整性检查与旧版本产物。以新增表和可空字段优先。失败时停新写入并切回兼容读路径，保留新表供检查。恢复备份前评估新写入的损失，禁止直接覆盖正在使用的库。
3. 每阶段先在隔离环境回放，再在获授权的单网关验证，最后双网关并行核对。站点级数据不可见时保留其他模块。第三、四阶段单独开启探测或遥测，建议观察 24 小时稳定性和 7 天趋势。没有真实跨度时标注“已回放，待长期验证”。
4. 若出现跨网关串数、同口径不守恒、暂停后仍采集、原 Agent 报告失败或错误重置，暂停该阶段扩展并回退受影响组件。版本控制使用 jj，推送前执行 collector 类型检查与 web 生产构建。上线、发布、改动现网配置单独按授权执行。

### B.4 首批实施清单

- [ ] 固定当前分支和接口样例，补齐 1 GiB、135 条、部分离线、串联网关、同名订阅、非整点范围六组回归输入。
- [ ] 完成 1.1 的统一计量和 SVG 测试，复查单网关、合并页、诊断表格和首页机场卡片。
- [ ] 完成 1.2 的匹配总数、全量聚合和分页，验证上游截断不会触发假断线。
- [ ] 完成 1.3 的健康与生命周期保护，验证暂停、恢复、清空、改配置、重启。
- [ ] 完成 1.4 的跨库时间序列，保存 SQLite 与 ClickHouse 同输入差异报告。
- [ ] 完成 1.5–1.6 的配置、迁移与回放，固化基准后再切换新首页。

**阶段交付记录**应列出改动范围、可复现用例、已运行命令、性能前后值、未验证项、数据迁移、回退点和现场状态。所有阶段完成的判断以用户操作和数据断言为准。
