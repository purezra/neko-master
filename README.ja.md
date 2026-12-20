<p align="center">
  <img src="./apps/web/public/logo.png" width="200" alt="FlowLens Logo" style="margin-bottom: 16px;">
  <br>
  <b style="font-size: 32px;">观流 · FlowLens</b>
</p>

<p align="center">
  <b>ネットワークの流れを、ひと目で。</b><br>
  <span>リアルタイム監視 · トラフィック分析 · 接続トラブルシューティング · マルチゲートウェイ対応</span>
</p>

<p align="center">
  <a href="./README.md">English</a> | <a href="./README.zh.md">中文</a> | <b>日本語</b>
</p>

<p align="center">
  <a href="https://github.com/purezra/neko-master/stargazers"><img src="https://img.shields.io/github/stars/purezra/neko-master?style=flat-square&color=yellow" alt="Stars"></a>
  <a href="https://github.com/purezra/neko-master/blob/main/LICENSE"><img src="https://img.shields.io/github/license/purezra/neko-master?style=flat-square&color=green" alt="License"></a>
  <img src="https://img.shields.io/badge/Node.js-22-339933?style=flat-square&logo=node.js" alt="Node.js 22">
  <a href="https://github.com/purezra/neko-master/actions/workflows/docker-build.yml"><img src="https://img.shields.io/github/actions/workflow/status/purezra/neko-master/docker-build.yml?style=flat-square&label=Docker%20CI" alt="Docker CI"></a>
  <a href="./docs/architecture.en.md"><img src="https://img.shields.io/badge/docs-architecture-0ea5e9?style=flat-square" alt="Architecture Docs"></a>
</p>

> [!IMPORTANT]
> **免責事項**
>
> 本プロジェクトはローカルゲートウェイ環境向けの**トラフィック分析・可視化ツール**です。
>
> ネットワーク接続サービス、プロキシ購読、クロスネットワーク接続機能は一切提供しません。
> すべてのデータは利用者自身のネットワーク環境から収集されます。
>
> 本プロジェクトは MIT ライセンスで公開されています。本ソフトウェアの利用により発生したあらゆる結果について、責任を負いません。適用される法令を遵守してご利用ください。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/neko-master-overview-light.png" alt="FlowLens 画面プレビュー（ライト 1）" />
    </td>
    <td align="center" width="50%">
      <img src="./assets/neko-master-regions-light.png" alt="FlowLens 画面プレビュー（ライト 2）" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./assets/neko-master-rules-dark.png" alt="FlowLens 画面プレビュー（ダーク 1）" />
    </td>
    <td align="center" width="50%">
      <img src="./assets/neko-master-domains-dark.png" alt="FlowLens 画面プレビュー（ダーク 2）" />
    </td>
  </tr>
</table>

## FlowLens について

**FlowLens（観流）** は、ネットワークトラフィック、接続経路、プロキシの状態をひとつのビューにまとめます。

FlowLens は [purezra](https://github.com/purezra) がメンテナンスしており、[foru17](https://github.com/foru17) による [Neko Master](https://github.com/foru17/neko-master) をベースにしています。オリジナルプロジェクトへのクレジットは別途明記しています。

家庭内・エッジゲートウェイ向けの軽量なセルフホスト型分析パネルです：

- **ひとつのパネルで複数のプロキシコアに対応**：Clash / Mihomo（OpenClash、Nikki）、sing-box、Surge、daeuniverse 系の dae / Honk に直接接続できます。直接到達できないリモートゲートウェイには Go エージェントを使えます。
- **常時稼働する機器で動かせる**：NAS、ARM シングルボードコンピュータ（LubanCat、Raspberry Pi）、x86 ミニ PC で動作します。Docker イメージは `linux/amd64` と `linux/arm64` の両方に対応しています。
- **LAN を前提とした設計**：ルーターのコントローラー API をローカルネットワーク経由で取得し、既定ではすべてを SQLite に保存します。長期保存が必要な場合は任意で ClickHouse を有効にできます。

## ✨ ハイライト

- **プロキシコアの自動検出**：ルーターの IP アドレス（または完全な URL）を入力すると、一般的なコントローラーポート（`9527` は Honk / dae、`9090` / `9091` は Clash / Mihomo / OpenClash / Nikki / sing-box、`6171` は Surge）を自動でスキャンし、検出したコアとバージョンを表示します。認証情報や Doona の初期管理者設定が必要かどうかも案内します。
- **daeuniverse 系のネイティブ対応**：Doona の `/api/v1` API を通じて **dae** と **Honk** をバックエンドとして扱えます。読み取り専用の接続診断、Honk のアウトバウンドカウンター、購読（Airport）のクォータスナップショット、帰属とカバレッジを付けた「プロバイダー × ポリシーグループ」の使用量履歴に対応します。
- **マルチバックエンドのリアルタイム診断**：複数のルーターを選択すると、各ルーターのリアルタイム接続をまとめて表示し、ルーター / デバイス / ポリシーグループで絞り込み、デバイス別・ポリシーグループ別にグループ化できます。更新頻度は 0.5 秒 / 1 秒 / 2 秒から選べ、同じ購読を共有するルーターのクォータスナップショットも統合して表示します。
- **接続単位のトラブルシューティング**：最近の接続について、マッチしたルールと実際のポリシーチェーンを確認し、ノードのレイテンシーテスト、Selector ポリシーグループのノード切り替え、個別接続の切断ができます（書き込み操作は Clash 互換コアと sing-box のみ対応、dae / Honk は読み取り専用）。
- **Airport 使用量トレンド**：購読ごとの残量 / 使用量の推移を表示し、隣接する日付の区間をクリックすると、その期間に消費したドメインとデバイスの内訳を確認できます。
- **ゲートウェイエラーログ**：コレクター自身が mihomo の `/logs` ストリームを購読するため、ルーターの `/tmp/openclash.log` がローテーションで消えても履歴は残ります。JSON / Markdown レポートをワンクリックでエクスポートできます。
- **8 種類のカラーパレット**：ライト 4 種 + ダーク 4 種にシステム連動を加えた配色、7 項目のナビゲーション、PWA インストール、中国語 / 英語 UI。

## 📋 目次

- [FlowLens について](#flowlens-について)
- [ハイライト](#-ハイライト)
- [機能](#-機能)
- [対応ゲートウェイ](#対応ゲートウェイ)
- [インターフェース](#-インターフェース)
- [詳細ドキュメント](#-詳細ドキュメント)
- [クイックスタート](#-クイックスタート)
- [はじめての設定](#-はじめての設定)
- [エージェントによるデプロイ](#-エージェントによるデプロイ)
- [設定](#-設定)
- [リバースプロキシとトンネル](#-リバースプロキシとトンネル)
- [ClickHouse を有効にする](#-clickhouse-を有効にする)
- [認証とセキュリティ](#-認証とセキュリティ)
- [データと保持期間とバックアップ](#-データと保持期間とバックアップ)
- [ポート競合の解決](#-ポート競合の解決)
- [FAQ](#-faq)
- [アーキテクチャガイド](#-アーキテクチャガイド)
- [フィードバックと Issue](#-フィードバックと-issue)
- [プロジェクト構成](#-プロジェクト構成)
- [技術スタック](#-技術スタック)
- [コントリビュート](#-コントリビュート)
- [ライセンス](#-ライセンス)

## ✨ 機能

すべてのビューは上部のバックエンドセレクターと時間範囲を共有しているため、ビューを切り替えても表示範囲は変わりません。

| エリア | できること |
| --- | --- |
| 📊 **概要** | リアルタイムのアップロード / ダウンロード量と現在の速度、「トラフィック / 速度」を切り替えられる推移グラフ、ドメイン / プロキシ / 地域の Top ランキング。行をクリック（または Enter）すると日別履歴や詳細ビューを開けます |
| 🔍 **期間比較** | 今日と昨日、今週と先週、任意の期間とその直前の期間を並べて比較。Airport 使用量トレンドやデバイス / ドメイン比較ダイアログも利用できます |
| 🌐 **フロー** | ドメイン別（関連 IP 付き）、IP 別（ASN + 地理位置）、地域別のワールドマップ。3 つのビューは同じ集計範囲を保ちます |
| 📱 **デバイス** | デバイスごとの合計、編集可能な表示名とグループ、デバイス ⇄ ドメイン ⇄ ルールのドリルダウン、デバイス別の日別推移 |
| 🛣️ **ルーティング** | ルール側はトップレベルのポリシーグループで集計（マルチホップのチェーンは最後のホップに集約）、プロキシ側は `proxy.chain` 全体で集計。インタラクティブなルールチェーン DAG も利用可能 |
| ❤️ **ゲートウェイ** | 全バックエンド横断のヘルストレンド、接続診断（単一バックエンドまたは複数バックエンドの集約）、Honk のアウトバウンド統計、JSON / Markdown エクスポート対応のエラーログ |
| 🧩 **バックエンド管理** | Clash / Mihomo、sing-box、Surge、dae、Honk の直接接続バックエンドと Agent モード。コアの自動検出、実行時および登録済みバージョン情報、バックエンドごとのデータ分離 |
| 💾 **エクスポート** | あらゆる対象を JSON / CSV / XLSX でエクスポート。範囲選択、ページング、デバイス別シート、エクスポート履歴に対応 |
| 🗄️ **ストレージ** | 既定は SQLite。長期保存向けに ClickHouse を任意で有効化でき、デュアルライトと自動読み取りルーティングに対応 |
| 🔐 **アクセス制御** | トークン認証、固定 Cookie シークレット、バックエンドごとの分離、読み取り専用のショーケースモード |
| 🌙 **日常的な使い勝手** | PWA インストール、8 種類の配色（ライト 4 / ダーク 4）+ システム連動、中国語 / 英語 UI |

## 対応ゲートウェイ

| ゲートウェイ / コア | バックエンド種別 | 接続方式 | FlowLens で取得できるもの |
| --- | --- | --- | --- |
| Clash / Mihomo（OpenClash、Nikki） | `Clash / Mihomo` | WebSocket + REST（通常ポート `9090`） | リアルタイムトラフィック、ルール / プロキシ、購読スナップショット、ゲートウェイエラーログストリーム、ノード切り替え・レイテンシーテスト・接続切断を含む接続診断 |
| sing-box | `sing-box` | Clash 互換 API（通常ポート `9090`） | トラフィック、ルール / プロキシ、接続診断 |
| Surge v5+ | `Surge` | HTTP API ポーリング（通常ポート `6171`、`x-key` 認証、約 2 秒更新） | トラフィック、ルール、プロキシ、ゲートウェイエラーログ。直接の接続診断には非対応 |
| dae（Doona） | `dae / Doona` | daeuniverse ネイティブ `/api/v1`（通常ポート `9527`） | ユーザー空間 TCP トラフィック、接続、読み取り専用の接続診断 |
| Honk（Doona） | `Honk / Doona` | daeuniverse ネイティブ `/api/v1`（通常ポート `9527`） | ユーザー空間 TCP + UDP トラフィック、接続、読み取り専用の接続診断、Honk アウトバウンドカウンター、購読クォータスナップショット、プロバイダー × ポリシーグループの使用量履歴 |
| Agent（リモートゲートウェイ） | `Clash / Mihomo` または `Surge` | Go エージェントがゲートウェイの近くで動作し HTTP でパネルへ送信 | リモートまたは直接到達できないゲートウェイのトラフィック、ルール、プロキシ。ローカル接続診断と Honk 使用量には非対応 |

> **集計範囲の注意**：Honk の流量統計は収集されたユーザー空間 TCP / UDP 接続を対象とし、カーネルバイパスやサンプリング間隔内に終了した接続は含まれない場合があります。dae の流量統計はユーザー空間 TCP 接続を対象とし、UDP とカーネルバイパスの流量はデバイス・ドメイン・ノードの流量に含まれません。ゲートウェイエラーログストリームは現在 mihomo 互換コントローラーから取得しています。

## 🧭 インターフェース

サイドバーには 7 つのエントリーがあります：

| エントリー | サブビュー | 説明 |
| --- | --- | --- |
| **概要** | — | リアルタイムカード、推移グラフ、Top リスト |
| **期間比較** | 期間比較 · Airport 使用量 | ベースラインとの比較と購読の推移 |
| **フロー** | ドメイン · IP · 地域 | 地域ビューでは常にマップを表示 |
| **デバイス** | — | デバイス一覧、名前とグループ、ドリルダウン |
| **ルーティング** | ルール · プロキシ | ルールとプロキシは別々の集計軸で、合算はしません |
| **ゲートウェイ** | ヘルス · 接続診断 · エラーログ | ヘルスは全バックエンド横断。診断とエラーログは選択中のバックエンド対象で、複数選択時は診断が集約ビューに切り替わります |
| **エクスポート** | — | 他のビューのクエリ範囲を引き継ぎます |

## 📚 詳細ドキュメント

- [Airport 使用量トレンド](./docs/features/airport-usage.md) — サンプリング方式、帰属ルール、グラフが途切れる理由（中国語）
- [ゲートウェイエラーログ](./docs/features/gateway-logs.md) — ログ形式、集計、エクスポートレポート（中国語）
- [アーキテクチャ](./docs/architecture.en.md) — 収集、集計、ClickHouse、リアルタイム配信
- [ドキュメント目次](./docs/README.en.md) — このリポジトリのすべてのドキュメント

## 🚀 クイックスタート

### どこで動かすか

FlowLens は常時稼働するサービスで、LAN 経由でルーターのコントローラー API に到達できること、および永続化ストレージに書き込めることが必要です：

- **NAS**（Synology、QNAP、Unraid、fnOS）— 最適です。24 時間稼働、SQLite / ClickHouse 用の十分なディスク容量、バックアップのしやすさ、Docker 対応が揃っています。
- **ARM シングルボードコンピュータ**（LubanCat、Raspberry Pi）— 1〜3 台のルーターを SQLite で運用する用途に十分です。データディレクトリは SD カードや eMMC ではなく外付け USB SSD / HDD に置き、`stats.db` を定期的にバックアップしてください。
- **x86 ミニ PC / ソフトルーター** — フットプリントが小さく、他の家庭内サービスと同居できます。ルーター OS 自体には Go エージェントだけを置くのがおすすめです。
- **VPS / リモートサーバー** — 集中管理は可能ですが、パネルから LAN 内のコントローラーへ直接接続できないため Agent モードを使い、認証を有効にしてください。
- **おすすめしない**：フルパネルをルーター本体に載せること、またはスリープするマシンに置くこと。

### オプション 1：Docker Compose（推奨）

```bash
git clone https://github.com/purezra/neko-master.git
cd neko-master

# 1. ポートと COOKIE_SECRET を設定（openssl rand -hex 32 で生成できます）
cp .env.example .env

# 2. イメージをローカルでビルドして起動
docker compose up -d --build
```

<http://localhost:3000> を開いてください。

> この Fork はリポジトリ同梱の `Dockerfile` からローカルでイメージをビルドします（マルチステージ構成で `linux/amd64` / `linux/arm64` に対応）。上流プロジェクトが Docker Hub で配布しているビルド済みイメージは上流 Neko Master のものであり、この Fork の変更は含まれません。
>
> 同梱の `docker-compose.yml` は `3000/3001/3002` を公開し、ClickHouse は `clickhouse` プロファイル配下（既定では無効）に含まれています。

### オプション 2：Docker Run

```bash
git clone https://github.com/purezra/neko-master.git
cd neko-master
docker build -t neko-master:latest .

# 先に固定の cookie シークレットを生成（セッション維持のため）
export COOKIE_SECRET="$(openssl rand -hex 32)"

# 最小構成（3000 のみ公開）
docker run -d \
  --name neko-master \
  -p 3000:3000 \
  -v "$(pwd)/data:/app/data" \
  -e COOKIE_SECRET="$COOKIE_SECRET" \
  --restart unless-stopped \
  neko-master:latest

# リアルタイム WS あり（直接接続またはリバースプロキシ経由）
docker run -d \
  --name neko-master \
  -p 3000:3000 \
  -p 3002:3002 \
  -v "$(pwd)/data:/app/data" \
  -e COOKIE_SECRET="$COOKIE_SECRET" \
  --restart unless-stopped \
  neko-master:latest
```

<http://localhost:3000> を開いてください。

> フロントエンドは既定で同一オリジンの `/api` を使うため、通常 3001 を外部に公開する必要はありません。WS が通らない場合、リアルタイム更新は約 5 秒間隔の HTTP ポーリングに自動で切り替わります。

### オプション 3：ソースコードから起動

Node.js 22 と pnpm 9 が必要です。

```bash
# 1. リポジトリをクローン
git clone https://github.com/purezra/neko-master.git
cd neko-master

# 2. 依存関係をインストール
pnpm install

# 3. コレクターの環境変数を準備（ソースモードは apps/collector/.env を読み込みます）
cp apps/collector/.env.example apps/collector/.env

# 4. 開発サービスを起動
pnpm dev
```

<http://localhost:3000> を開いて設定してください。

ソースから本番運用する場合は、先にすべてビルドしてから個別にプロセスを起動します：

```bash
pnpm --filter @neko-master/shared build
pnpm --filter @neko-master/collector build
pnpm --filter @neko-master/web build

pnpm --filter @neko-master/collector start   # 3001 API + 3002 WS
pnpm --filter @neko-master/web start         # 3000 Web UI
```

> ソースモードではコレクターが `3001/3002`、Web が `3000` を既定でリッスンします。`API_PORT` を変更した場合は、Web の `/api` リライト先が正しくなるよう `API_URL` も設定してください（例：`API_URL=http://localhost:4001`）。`apps/collector/.env.local` は `apps/collector/.env` より優先されます。この Fork を更新した後は、ビルドとコレクター / Web の再起動を行ってください。

## 📖 はじめての設定

![First Use](./assets/neko-master-setup.png)

### ステップ 1 — ダッシュボードを開く

<http://localhost:3000> を開きます。初回アクセス時に **ゲートウェイ設定** ダイアログが表示されます。

### ステップ 2 — ゲートウェイを追加する

手動で入力するか、FlowLens に自動検出させることができます：

1. **バックエンドを追加** をクリックします。
2. **自動検出**：ルーターの IP アドレス（例: `192.168.1.1`）または完全なアドレスを入力し、自動検出を実行します。FlowLens は一般的なポートをスキャンして検出結果を一覧表示します：
   - `9527` — Honk / dae（Doona ネイティブ API）
   - `9090`、`9091` — Clash / Mihomo（OpenClash、Nikki）/ sing-box
   - `6171` — Surge
3. 検出されたコアを選択します。認証情報が必要と表示された場合はトークンを入力して再テストします。Doona の初期設定が必要と表示された場合は、先に Doona で管理者を初期化してください。
4. **手動入力** も同じ手順です：種別、ホスト、ポート、トークンを入力します。

| ゲートウェイ | 有効にする設定 | トークン形式 |
| --- | --- | --- |
| OpenClash / Nikki / Mihomo | 外部コントロールを有効化（既定ポート `9090`） | コントローラーの `secret`（未設定なら空欄） |
| sing-box | Clash 互換 API（通常 `9090`） | API シークレットが設定されていれば入力 |
| Surge v5+ | `http-api`（例：`0.0.0.0:6171`）、必要に応じて `http-api-web-dashboard` | HTTP API パスワード（`x-key`） |
| dae / Honk（Doona） | Doona の dae / Honk API、ポート `9527`。先に Doona で管理者を初期化 | Doona の `ユーザー名:パスワード`、または Honk / dae API トークン |

> バックエンド一覧には **バージョン情報** も表示されます：ゲートウェイ API が返す実行時バージョン（Honk / dae は `/api/v1/version`、Clash / Mihomo / sing-box は `/version`）と、`BACKEND_RECORDED_VERSIONS` で登録した、コントローラー API では取得できないコンポーネントのバージョン（OpenWrt 上の Nikki、OpenClash パッケージなど）です。

### Surge HTTP API の設定例

Surge の設定で HTTP リモート API を有効にします：

```ini
[General]
http-api = 0.0.0.0:6171
http-api-tls = false
http-api-web-dashboard = true
```

その後、FlowLens で **Surge** バックエンドを追加し、ルーターの IP、API ポート、パスワードを入力します。

> Surge は WebSocket ストリームではなく HTTP ポーリング（約 2 秒更新）を使用し、直接の接続診断には対応していません。

## 🤖 エージェントによるデプロイ

1 台の FlowLens で複数のリモート機器（OpenWrt、Linux、macOS）のゲートウェイデータを集中管理したい場合、またはゲートウェイのコントローラーをパネルから直接接続できない場合は **Agent モード** を使用します。エージェントはゲートウェイの近くで動作し、データを取得してパネルへ送信します。パネルがゲートウェイへ直接接続することはありません。

対応するエージェントのゲートウェイ種別：**Clash / Mihomo**（WebSocket リアルタイム）と **Surge v5+**（HTTP ポーリング）。

### クイックインストール（パネルが生成するコマンド）

1. ダッシュボードで **設定 → バックエンド** を開き、バックエンドを追加して **Agent** モードを選択し、ゲートウェイ種別を選びます。
2. **エージェントスクリプトを表示** をクリックし、生成されたワンラインのインストールコマンドをコピーして対象ホストで実行します：

```bash
# Clash / Mihomo ゲートウェイの例
curl -fsSL https://raw.githubusercontent.com/foru17/neko-master/main/apps/agent/install.sh \
  | env NEKO_SERVER='http://your-panel:3000' \
        NEKO_BACKEND_ID='1' \
        NEKO_BACKEND_TOKEN='ag_xxx' \
        NEKO_GATEWAY_TYPE='clash' \
        NEKO_GATEWAY_URL='http://127.0.0.1:9090' \
        sh

# Surge ゲートウェイの例
curl -fsSL https://raw.githubusercontent.com/foru17/neko-master/main/apps/agent/install.sh \
  | env NEKO_SERVER='http://your-panel:3000' \
        NEKO_BACKEND_ID='2' \
        NEKO_BACKEND_TOKEN='ag_yyy' \
        NEKO_GATEWAY_TYPE='surge' \
        NEKO_GATEWAY_URL='http://127.0.0.1:6171' \
        sh
```

インストール後は `nekoagent` でインスタンスを管理できます：

```bash
nekoagent list               # すべてのインスタンスを表示
nekoagent status <instance>  # 実行状態を確認
nekoagent logs <instance>    # ログをリアルタイム表示
nekoagent restart <instance> # 再起動
nekoagent upgrade            # 全体アップグレード（CLI + バイナリ）
```

> インストールスクリプトは既存のインストールを自動検出します。`neko-agent` が既に存在する場合は、再ダウンロードせず新しいインスタンスだけを追加します。同じホストで複数インスタンスを実行でき（`NEKO_INSTANCE_NAME` を変える）、それぞれ別のゲートウェイを指向できます。エージェントのバイナリは上流プロジェクトの `agent-v*` GitHub Release から配布されます。

### エージェントのドキュメント

- [概要](./docs/agent/overview.en.md)：アーキテクチャ、Direct と Agent の比較、セキュリティモデル
- [クイックスタート](./docs/agent/quick-start.en.md)：UI 設定からエージェント稼働までの流れ
- [インストールガイド](./docs/agent/install.en.md)：インストール方法、systemd / launchd / OpenWrt の自動起動
- [設定](./docs/agent/config.en.md)：フラグと環境変数のリファレンス
- [リリースフロー](./docs/agent/release.en.md)：バージョニングと互換性ポリシー
- [トラブルシューティング](./docs/agent/troubleshooting.en.md)：よくあるエラーと対処方法

## ⚙️ 設定

### ポート

| ポート | 用途 | 外部公開 | 説明 |
| :--: | :---: | :---: | --- |
| 3000 | Web UI | ✅ | フロントエンドの入口 |
| 3001 | API | 任意 | フロントエンドは既定で同一オリジンの `/api` を使うため、通常外部公開は不要です（同梱 Compose ではマッピング済み） |
| 3002 | WebSocket | 任意 | リアルタイム配信エンドポイント。リバースプロキシ / トンネルの転送用がおすすめです（同梱 Compose ではマッピング済み） |

### 環境変数

デプロイ関連の変数：

| 変数 | 既定値 | 用途 | 設定する場面 |
| :-- | :-- | :-- | :-- |
| `WEB_PORT` | `3000` | Web のリッスンポート（コンテナ内） | 通常は変更不要 |
| `API_PORT` | `3001` | API のリッスンポート（コンテナ内） | 通常は変更不要 |
| `COLLECTOR_WS_PORT` | `3002` | WS のリッスンポート（コンテナ内） | 通常は変更不要 |
| `DB_PATH` | `/app/data/stats.db` | SQLite データパス | データパスを変更する場合 |
| `WEB_EXTERNAL_PORT` | `3000` | `docker-compose.yml` の Web 外部ポートマッピング | 外部 Web ポートを変更する場合 |
| `API_EXTERNAL_PORT` | `3001` | `docker-compose.yml` の API 外部ポートマッピング | 外部から API へ直接接続する場合 |
| `WS_EXTERNAL_PORT` | `3002` | `docker-compose.yml` の WS 外部ポートマッピング。WS 直結ポートの推定にも使用 | プロキシなしで WS に直結し、外部ポートが 3002 以外の場合 |
| `NEXT_PUBLIC_API_URL` | 空 | フロントエンドの API ベース URL を上書き（例：`https://api.example.com`） | API が同一オリジンの `/api` でない場合 |
| `NEXT_PUBLIC_WS_URL` | 空 | フロントエンドの WS URL を上書き（絶対 URL または `/custom_ws`） | カスタム WS パス / ドメイン |
| `NEXT_PUBLIC_WS_PORT` | `3002` | WS 直結のフォールバックポート（**ビルド時のみ有効。ビルド済みイメージの実行時には効きません**。代わりに `WS_EXTERNAL_PORT` を使用） | カスタムソースビルドのみ |
| `API_URL` | `http://localhost:3001` | Next.js の `/api` リライト先（主にソース / カスタムビルド用） | API のリッスン先を変更した場合 |
| `COOKIE_SECRET` | 自動生成 | Cookie 署名シークレット。固定しない場合、データディレクトリが永続化されていないと再起動後にセッションが無効になります | 本番環境では設定を強く推奨 |
| `CORS_ORIGIN` | 空 | 認証情報付きクロスオリジンリクエストを許可する Origin のカンマ区切りリスト。空の場合はすべてのクロスオリジンリクエストを拒否。同一オリジン構成では設定不要 | ダッシュボードとコレクターが異なるオリジンの場合 |
| `AGENT_HEARTBEAT_TIMEOUT_MS` | `90000` | エージェントのハートビート / レポートがこの時間（ミリ秒、最小 `15000`）途絶えるとオフライン扱い | 回線が遅くエージェントが頻繁にオンライン / オフラインを繰り返す場合 |
| `LOG_LEVEL` | `info` | コレクターのログレベル：`error`、`warn`、`info`、`debug`。`console.error` は常に出力 | ログ量を抑える、またはデバッグ出力を有効にする場合 |
| `BACKEND_TLS_INSECURE` | 空 | `1` にするとゲートウェイ API のみ TLS 証明書検証をスキップ（Surge `http-api-tls`、mihomo `external-controller-tls` の自己署名証明書向け） | ゲートウェイが自己署名 / IP 不一致の HTTPS 証明書を使用している場合 |
| `BACKEND_RECORDED_VERSIONS` | 空 | コントローラー API が返さないコンポーネントのバージョンを `type@api-root-url` 形式の JSON で登録（`.env.example` 参照） | Nikki、OpenClash などのインストール済みパッケージバージョンを記録する場合 |
| `GEOIP_LOOKUP_PROVIDER` | `online` | IP 位置情報の取得元（`online` / `local`） | 既定でローカル MMDB を使用する場合 |
| `GEOIP_ONLINE_API_URL` | `https://api.ipinfo.es/ipinfo` | オンライン IP 情報 API のエンドポイント（規定のレスポンス形式に互換であること） | 互換エンドポイントを自前で運用する場合 |
| `FORCE_ACCESS_CONTROL_OFF` | `false` | アクセス制御を強制無効化（緊急復旧用） | トークンを紛失したときの一時利用のみ |
| `SHOWCASE_SITE_MODE` | `false` | 読み取り専用のショーケースモード（機密性の高い書き込み操作を制限） | 公開デモサイトのみ |

高度なチューニング変数（任意）：

| 変数 | 既定値 | 説明 |
| :-- | :-- | :-- |
| `FLUSH_INTERVAL_MS` | `30000` | コレクターの書き込みバッファフラッシュ間隔 |
| `FLUSH_MAX_BUFFER_SIZE` | `5000` | バッファがこの件数に達したら早期フラッシュ |
| `REALTIME_MAX_MINUTES` | `180` | メモリ上のリアルタイムウィンドウサイズ（分） |
| `SURGE_POLICY_SYNC_INTERVAL_MS` | `600000` | Surge ポリシー同期間隔 |
| `GATEWAY_POLL_INTERVAL_MS` | `1000` | HTTP ポーリング型ゲートウェイ（Surge、Agent）のポーリング間隔 |
| `HONK_USAGE_POLL_MS` | `10000` | Honk 購読 / アウトバウンドカウンターのバックグラウンドサンプリング間隔 |
| `HONK_USAGE_MIN_INTERVAL_MS` | `1000` | Honk 使用量サンプリングの最小間隔 |
| `WS_HEARTBEAT_INTERVAL_MS` | `10000` | ゲートウェイ WS の ping / 活性確認間隔 |
| `WS_HEARTBEAT_TIMEOUT_MS` | `30000` | ゲートウェイ WS がこの時間無通信なら再接続 |
| `WS_MAX_RECONNECT_INTERVAL_MS` | `60000` | 指数バックオフ再接続の最大間隔 |
| `DB_RANGE_QUERY_CACHE_TTL_MS` | `8000` | 範囲クエリキャッシュの TTL |
| `DB_HISTORICAL_QUERY_CACHE_TTL_MS` | `300000` | 履歴クエリキャッシュの TTL |
| `DB_RANGE_QUERY_CACHE_MAX_ENTRIES` | `1024` | 範囲クエリキャッシュの最大エントリー数 |
| `DB_RANGE_QUERY_CACHE_DISABLED` | 空 | `1` で範囲クエリキャッシュを無効化 |
| `DEBUG_SURGE` | `false` | Surge コレクターのデバッグログを有効化（`true`） |

### API と WS の解決順序

1. API クライアントのベース：`runtime-config.API_URL` → `NEXT_PUBLIC_API_URL` → 同一オリジンの `/api`
2. `/api` のサーバー側リライト先：`API_URL`（既定は `http://localhost:3001`、Next.js の rewrites で適用）
3. WS URL：`runtime-config.WS_URL` → `NEXT_PUBLIC_WS_URL` → 自動候補（`runtime-config.WS_PORT` が設定されている場合は直結ポートを優先、それ以外は `/_cm_ws` を先に試行）
4. WS ポート：`runtime-config.WS_PORT`（`WS_EXTERNAL_PORT` 由来）→ `NEXT_PUBLIC_WS_PORT` → `3002`
5. 通常のデプロイでは、カスタム WS パス / ドメインを使わない限り `NEXT_PUBLIC_WS_URL` の設定は不要です

### 本番環境の推奨設定

```env
NODE_ENV=production
DB_PATH=/app/data/stats.db
COOKIE_SECRET=<32 バイト以上のランダム文字列>

# 任意：既定でローカル MMDB を使用
# GEOIP_LOOKUP_PROVIDER=local

# 通常運用では false のまま
# FORCE_ACCESS_CONTROL_OFF=false
```

`COOKIE_SECRET` は `openssl rand -hex 32` で生成できます。さらに：

1. 永続ストレージをマウントします（`./data:/app/data`）。
2. ローカル MMDB を使用する場合は `./geoip:/app/data/geoip:ro` をマウントし、**設定 → 環境設定 → IP 検索ソース** でソースを切り替えます。必要なファイル：`GeoLite2-City.mmdb`（必須）、`GeoLite2-ASN.mmdb`（必須）、`GeoLite2-Country.mmdb`（任意）。推奨配布元：<https://github.com/P3TERX/GeoLite.mmdb>。
3. 既定以外の外部ポートで WS に直結する場合は `WS_EXTERNAL_PORT` を設定します。

## 🌐 リバースプロキシとトンネル

推奨構成：Web と WS を同じドメインに置き、パスで振り分けます：`/` → `3000`、`/_cm_ws` → `3002`。

### Nginx の標準例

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

### Cloudflare Tunnel の標準例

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

Zero Trust ダッシュボード（トークンモード）でルートを管理する場合も同じ 2 つのルートを設定し、`/_cm_ws*` を `/*` より上に置いてください。

> 注意点：WS のパスに `ws`（先頭スラッシュなし）を使わないでください。`/_next/static/...` に誤ってマッチし `426 Upgrade Required` を引き起こすことがあります。WS のルートは必ずキャッチオールの `/*` より上に置きます。`3000` のみのマッピングでも動作しますが、リアルタイム更新は約 5 秒間隔の HTTP ポーリングに変わります。`beacon.min.js` の失敗はアプリの API / WS データフローとは無関係です。多くの構成では `/api` の追加リバースプロキシ設定は不要で、アプリ内部で `3001` へ転送されます。

## 🗄️ ClickHouse を有効にする

SQLite は FlowLens の既定ストレージエンジンで、ほとんどの用途に十分です。次のような場合は ClickHouse の有効化を検討してください：

- データ量が非常に大きい（数十万件規模のドメイン / IP エントリー）
- 長期間（7 日以上）の範囲で高速な集計クエリが必要
- 履歴統計と設定 / メタデータの保存先を分離したい

> ClickHouse は完全に任意です。有効化してもしなくても、設定とメタデータは SQLite に保存されます。

### 仕組み

ClickHouse を有効にすると、システムは **デュアルライトモード** になります：

```
BatchBuffer.flush()
    │
    ├──→ SQLite（設定 / メタデータ。常に書き込み）
    └──→ ClickHouse（統計トラフィックデータ。デュアルライト）
           └── Buffer テーブル → SummingMergeTree で非同期マージ
```

読み取り元は `STATS_QUERY_SOURCE` で制御します（既定：`sqlite`）。連続書き込み失敗が `CH_UNHEALTHY_THRESHOLD` 回に達すると、システムは ClickHouse を不健全とマークして SQLite 書き込みへ自動で戻します（`CH_ONLY_MODE=1` の場合も同様）。復旧後は再び健全とマークされます。

### Docker Compose で ClickHouse を有効にする

同梱の `docker-compose.yml` には `profiles: [clickhouse]` 配下に ClickHouse サービスが含まれています：

```bash
# 1. ClickHouse と FlowLens を同時に起動
docker compose --profile clickhouse up -d

# 2. .env に以下を追加して再起動：
# CH_ENABLED=1
# CH_WRITE_ENABLED=1
# STATS_QUERY_SOURCE=auto   # sqlite（既定）/ auto（スマートルーティング）/ clickhouse（強制）
```

ClickHouse のデータは `./data/clickhouse` に永続化され、メインのアプリデータディレクトリとは分かれています。既定の接続設定は同梱 Compose と一致しています：

```env
CH_HOST=clickhouse
CH_PORT=8123
CH_DATABASE=neko_master
CH_USER=neko
CH_PASSWORD=neko_master
```

### ClickHouse 環境変数

| 変数 | 既定値 | 説明 |
| :-- | :-- | :-- |
| `CH_ENABLED` | `0` | ClickHouse 接続を有効化（`1` で有効） |
| `CH_WRITE_ENABLED` | `0` | デュアルライトを有効化（`CH_ENABLED=1` が必要） |
| `CH_ONLY_MODE` | `0` | ClickHouse が健全なとき SQLite の統計書き込みをスキップ（CH 専用モード） |
| `CH_HOST` | `clickhouse` | ClickHouse ホストアドレス |
| `CH_PORT` | `8123` | ClickHouse HTTP ポート |
| `CH_DATABASE` | `neko_master` | データベース名 |
| `CH_USER` | `neko` | ユーザー名 |
| `CH_PASSWORD` | `neko_master` | パスワード |
| `CH_SECURE` | `0` | HTTPS 接続を使用 |
| `CH_REQUIRED` | `0` | ClickHouse が利用できない場合に起動を拒否 |
| `CH_AUTO_CREATE_TABLES` | `1` | 初回起動時にテーブルを自動作成 |
| `CH_WRITE_MAX_PENDING_BATCHES` | `200` | 保留書き込みバッチの上限 |
| `CH_UNHEALTHY_THRESHOLD` | `5` | この回数連続で失敗すると不健全とマーク（自動で SQLite にフォールバック） |
| `STATS_QUERY_SOURCE` | `sqlite` | 読み取り元：`sqlite` / `auto` / `clickhouse` |
| `CH_COMPARE_ENABLED` | `0` | SQLite ↔ ClickHouse の整合性チェックを有効化 |
| `CH_EXTERNAL_HTTP_PORT` | `8123` | ClickHouse HTTP 外部ポート（Compose マッピング） |
| `CH_EXTERNAL_NATIVE_PORT` | `9000` | ClickHouse Native 外部ポート（Compose マッピング） |

### 既存ユーザーの移行手順

SQLite のみで運用していた場合？SQLite ファイル（`./data/stats.db`）はそのまま保持されます。推奨手順：

1. **デュアルライトで様子見** — `CH_ENABLED=1`、`CH_WRITE_ENABLED=1`、`STATS_QUERY_SOURCE=sqlite` を設定し、`[ClickHouse Writer]` ログで書き込み成功を確認します。
2. **読み取り元を切り替え** — `STATS_QUERY_SOURCE=auto`（スマートルーティング）または `clickhouse`（強制）。
3. **履歴データを移行（任意）**

```bash
# 標準移行（CH を空にして再インポート、整合性チェック付き）
./scripts/ch-migrate-docker.sh

# 追記モード（CH の既存データを保持して増分インポート）
./scripts/ch-migrate-docker.sh --append

# 期間を指定
./scripts/ch-migrate-docker.sh --from 2026-02-01T00:00:00Z --to 2026-02-20T00:00:00Z
```

4. **CH 専用モード（任意）** — 安定したら `CH_ONLY_MODE=1` を設定します。この場合でも ClickHouse 障害時は自動で SQLite 書き込みへフォールバックします。

SQLite のみへ戻すには：

```env
CH_ENABLED=0
CH_WRITE_ENABLED=0
CH_ONLY_MODE=0
STATS_QUERY_SOURCE=sqlite
```

再起動すると完全に SQLite のみのモードへ戻ります。履歴データは保持されます。

## 🔐 認証とセキュリティ

FlowLens はダッシュボードのデータを保護するためのアクセス認証に対応しています。

1. 固定の `COOKIE_SECRET` を設定してください（設定しないと再起動後にセッションが無効になる場合があります）。
2. 通常運用では `FORCE_ACCESS_CONTROL_OFF=true` のままにしないでください。
3. `SHOWCASE_SITE_MODE=true` は公開デモ環境専用です（書き込み操作が制限されます）。

### 認証の有効化 / 無効化

1. ダッシュボードを開き、左下のサイドバーから **設定** をクリックします。
2. **セキュリティ** タブを開きます。
3. アクセス制御を有効 / 無効にし、トークンを設定します。

### トークンを忘れた場合（緊急リセット）

一時的に `FORCE_ACCESS_CONTROL_OFF=true` を設定します（Docker Compose では `docker-compose.yml` の `environment:` に追加、docker run では `-e FORCE_ACCESS_CONTROL_OFF=true` を指定）。再起動後、**設定 → セキュリティ** でトークンをリセットし、すぐにこの変数を削除して再度再起動してください。

## 💾 データと保持期間とバックアップ

- コンテナのデータは `/app/data` にあります。ホストへマウント（`./data:/app/data`）して `stats.db` と自動生成された cookie シークレットを永続化してください。
- 保持期間はダッシュボードの **設定 → 環境設定 → データ保持** で設定します（プリセットまたは統計テーブルごとの日数指定）。ゲートウェイエラーログの保持日数は別設定です（既定 7 日、1〜30 日）。
- **バックアップ**：

```bash
cp -r ./data ./data-backup-$(date +%Y%m%d)
```

- **復元**：

```bash
docker compose down
cp -r ./data-backup-YYYYMMDD/. ./data/
docker compose up -d
```

## 🔧 ポート競合の解決

「ポートが既に使用されています」と表示された場合：

### 解決策 1：`.env` ファイルを使う

`docker-compose.yml` と同じディレクトリに `.env` を作成 / 編集します：

```env
WEB_EXTERNAL_PORT=8080    # Web UI ポート
API_EXTERNAL_PORT=8081    # API ポート
WS_EXTERNAL_PORT=8082     # WS 外部ポート（WS に直結する場合のみ必要）
COOKIE_SECRET=your-long-random-secret
```

再起動します：

```bash
docker compose down
docker compose up -d
```

<http://localhost:8080> にアクセスします。

### 解決策 2：`docker-compose.yml` を直接変更する

```yaml
ports:
  - "8080:3000" # 外部 8080 → 内部 3000
  - "8082:3002" # 外部 8082 → 内部 3002（プロキシ / トンネルで WS を転送）
```

> リバースプロキシなしで WS に直結し、外部 WS ポートが `3002` 以外の場合は `WS_EXTERNAL_PORT=<external-ws-port>` を設定してください。

## ❓ FAQ

### Q：`3000:3000` だけを公開しても問題なく使えますか？

**A：** はい。コア機能は動作します。WS が通らない場合は約 5 秒間隔の HTTP ポーリングに自動で切り替わります。完全なリアルタイム体験には `/_cm_ws` を `3002` へ転送してください。

### Q：このパネルはどこで動かすのが一番いいですか？

**A：** ルーターと同じ LAN にある常時稼働マシンです。最も手軽なのは NAS（Docker）で、次に ARM シングルボード（LubanCat、Raspberry Pi）や x86 ミニ PC が適しています。フルパネルをルーター本体に載せるのは避け、必要ならルーター側には Go エージェントだけを置いてください。`stats.db` は SD カードや eMMC ではなく SSD / HDD に保存し、定期的にバックアップしましょう。数か月分の保持や多数のバックエンドが必要になったら NAS / x86 へ移行し、ClickHouse も検討してください。

### Q：ポートを変更したら競合した / アクセスできない

**A：** `.env` で `WEB_EXTERNAL_PORT`、`API_EXTERNAL_PORT`、`WS_EXTERNAL_PORT` を設定 / 更新し、`docker compose down && docker compose up -d` で再起動してください。

### Q：再起動後にログイン状態が消えるのはなぜ？

**A：** たいていは `COOKIE_SECRET` が固定されていないか、データディレクトリが永続化されていないためです。固定の `COOKIE_SECRET` を設定し、`./data:/app/data` をマウントしてください。

### Q：ローカル MMDB 検索に必要なファイルは？

**A：** `docker-compose.yml` と同じディレクトリに `./geoip` を作成し、`GeoLite2-City.mmdb`（必須）、`GeoLite2-ASN.mmdb`（必須）、`GeoLite2-Country.mmdb`（任意）を配置します。推奨配布元：<https://github.com/P3TERX/GeoLite.mmdb>。マウント `./geoip:/app/data/geoip:ro` はそのままにしてください。

### Q：自動検出で何も見つかりません。何を確認すべきですか？

**A：** パネルのホストからルーターに到達できること、プロキシコアのコントローラー API が有効になっていることを確認してください。自動検出は `9527`（Honk / dae）、`9090` / `9091`（Clash / Mihomo / sing-box）、`6171`（Surge）をスキャンします。コアが別のポートで待ち受けている場合は、ポート付きの完全なアドレスを入力してください。Honk / dae を使う場合、初期設定が必要と表示されたら先に Doona で管理者を初期化してください。

### Q：OpenClash / ゲートウェイに接続できない

**A：** ゲートウェイの外部コントロールが有効か、ホストとポートが正しいか、トークン / シークレットが一致しているか、コンテナからゲートウェイへ到達できるかを確認します。ゲートウェイが自己署名 HTTPS 証明書（Surge `http-api-tls`、mihomo `external-controller-tls`）を使用している場合は `BACKEND_TLS_INSECURE=1` を設定してください。

### Q：データのバックアップと復元は？

**A：** `./data` ディレクトリをバックアップしてください。詳しくは[データと保持期間とバックアップ](#-データと保持期間とバックアップ)を参照してください。

## 🏗️ アーキテクチャガイド

この順番で読むとシステム設計を素早く理解できます：

1. **システムアーキテクチャ**：エンドツーエンドのレイヤーとモジュールの責務 → [docs/architecture.en.md](./docs/architecture.en.md)
2. **データフロー**：Clash / Mihomo、sing-box、Surge、dae / Honk、Agent の収集パイプライン
3. **データモデルとストレージ**：SQLite スキーマ、ClickHouse Buffer テーブル、保持ポリシー
4. **リアルタイムチャネル**：`RealtimeStore` のマージ戦略と WS 配信
5. **ClickHouse モジュール**：デュアルライト構成、ヘルスフォールバック、読み取りルーティング

ドキュメント一覧：[docs/README.en.md](./docs/README.en.md)

## 🤝 フィードバックと Issue

本プロジェクトは GitHub Issue テンプレート（Bug / Feature / Support）を使用しています。報告時は最低限以下を含めてください：

1. デプロイ方法（Docker Compose / Docker Run / ソース）
2. バージョン情報（イメージタグまたはコミット）
3. 主要な環境変数（`COOKIE_SECRET=***` のようにマスク）
4. 再現手順と期待する動作 / 実際の動作
5. 主要なログ（`docker logs`、ブラウザコンソール、ネットワークエラー）

## 📁 プロジェクト構成

```
flowlens/
├── docker-compose.yml      # Docker Compose 設定（ローカルビルド）
├── Dockerfile              # Docker イメージのビルド
├── .env.example            # 環境変数テンプレート
├── setup.sh                # セットアップ補助スクリプト
├── docker-start.sh         # Docker コンテナ起動スクリプト
├── start.sh                # ソース開発起動スクリプト
├── docs/                   # ドキュメント（docs/README.en.md 参照）
│   ├── README.md           # ドキュメント目次（英語が既定）
│   ├── README.zh.md        # ドキュメント目次（中国語）
│   ├── architecture.md     # システムアーキテクチャ（中国語）
│   ├── architecture.en.md  # システムアーキテクチャ（英語）
│   ├── features/           # 機能詳細ドキュメント（Airport 使用量、ゲートウェイログ）
│   ├── fork-features.md    # この Fork の実装メモ
│   ├── release-checklist.md
│   ├── agent/              # エージェントのドキュメント（中英併記）
│   │   ├── overview.md / overview.en.md
│   │   ├── quick-start.md / quick-start.en.md
│   │   ├── install.md / install.en.md
│   │   ├── config.md / config.en.md
│   │   ├── release.md / release.en.md
│   │   └── troubleshooting.md / troubleshooting.en.md
│   ├── research/           # リサーチレポート
│   └── dev/                # 社内開発ドキュメント
├── assets/                 # スクリーンショットとアイコン
├── apps/
│   ├── collector/          # データ収集サービス（Node.js + WebSocket）
│   │   └── src/
│   │       ├── database/schema.ts          # テーブル DDL の唯一の情報源
│   │       ├── database/repositories/      # traffic-writer、rule、backend、honk-usage、gateway-log など
│   │       └── modules/                    # collector、realtime、stats、diagnostics、clickhouse、cleanup
│   ├── agent/              # エージェントデーモン（Go）
│   └── web/                # Next.js フロントエンド
│       ├── app/[locale]/dashboard/         # ダッシュボードのルート
│       ├── components/features/            # 概要、比較、フロー、デバイス、ルーティング、ゲートウェイ、エクスポート
│       ├── lib/                            # API クライアント、クエリキー、タブルーティング
│       └── messages/{zh,en}.json           # 国際化メッセージ
└── packages/
    └── shared/             # 共有型とユーティリティ
```

## 🛠️ 技術スタック

- **フロントエンド**：[Next.js 16](https://nextjs.org/) + [React 19](https://react.dev/) + [TypeScript](https://www.typescriptlang.org/)
- **スタイリング**：[Tailwind CSS v4](https://tailwindcss.com/) + [shadcn/ui](https://ui.shadcn.com/)
- **グラフ**：[Recharts](https://recharts.org/) と手書き SVG（Airport の推移、ルールチェーン DAG）
- **データ取得**：REST API 上の [React Query](https://tanstack.com/query) と、ダッシュボードの WebSocket によるリアルタイム配信
- **国際化**：[next-intl](https://next-intl-docs.vercel.app/)（中国語が既定、英語はミラー）
- **バックエンド**：[Node.js](https://nodejs.org/) + [Fastify](https://www.fastify.io/) + WebSocket
- **データベース**：[SQLite](https://www.sqlite.org/)（[better-sqlite3](https://github.com/WiseLibs/better-sqlite3)）+ [ClickHouse](https://clickhouse.com/)（任意）
- **エージェント**：[Go](https://go.dev/)（単一の静的バイナリ）
- **ビルド**：[pnpm](https://pnpm.io/) + [Turborepo](https://turbo.build/)

## 🤝 コントリビュート

コントリビュートは大歓迎です！

- 🐛 [バグを報告](https://github.com/purezra/neko-master/issues/new)
- 💡 [機能をリクエスト](https://github.com/purezra/neko-master/issues/new)
- 🔧 [コードを貢献](https://github.com/purezra/neko-master/pulls)

PR を開く前に [CONTRIBUTING.md](./CONTRIBUTING.md)（ワークフロー、チェック項目、i18n / ダークモード要件）をお読みください。

**AI コーディングツールで開発する場合**（Claude Code、Copilot、Cursor、Codex など）：[AGENTS.md](./AGENTS.md)（規約、重要な契約、プロジェクトマップ）と [`.claude/skills/`](./.claude/skills/) のタスク別ワークフローガイドを読み込ませてください。Claude Code は両方を自動的に読み込みます。

## 📄 ライセンス

[MIT](LICENSE) © [foru17](https://github.com/foru17)。この Fork は [purezra](https://github.com/purezra) がメンテナンスしています。

---

## ⭐ Star History

[![Star History Chart](https://api.star-history.com/svg?repos=purezra/neko-master&type=date&legend=top-left)](https://www.star-history.com/#purezra/neko-master&type=date&legend=top-left)

---

<p align="center">
  <sub><a href="https://github.com/foru17/neko-master">Neko Master</a>（<a href="https://github.com/foru17">@foru17</a>）をベースに、<a href="https://github.com/purezra">purezra</a> がメンテナンス</sub><br>
  <sub>このプロジェクトがお役に立てば、ぜひ ⭐ を付けていただけると嬉しいです</sub>
</p>
