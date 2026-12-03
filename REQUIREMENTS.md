# IT系学習ブログ 要件定義書

## 1. プロジェクト概要

### 1.1 目的
PDF 資料（PowerPoint / Google Slides / Keynote 等は PDF 書き出し後に利用）を 1 ページ単位で閲覧しながら、各ページの内容に対応した解説記事を Markdown 形式で記述・公開できる IT 系学習ブログを構築する。  
ホスティングからデータ保存・ファイルアップロードまでを Cloudflare エコシステム（Workers / R2 / D1）上で完結させ、低コスト・高速・セキュアな運用を目指す。

> **注記（インフラ名称について）**  
> ご要望の「R1D1」について、Cloudflare のオブジェクトストレージサービスは **Cloudflare R2**、サーバーレスデータベースは **Cloudflare D1** が正式名称であるため、本書では **Cloudflare Workers + R2 + D1** の構成として定義する。

---

## 2. システムアーキテクチャ

```mermaid
flowchart TB
    User["一般閲覧者 / 管理者ブラウザ<br/>(React SPA + PDF.js)"]

    subgraph Cloudflare["Cloudflare Edge"]
        Workers["Cloudflare Workers (Hono)<br/>(Workers Assets / HTMLRewriter OGP / API / 認証・認可 / R2プロキシ)"]
        D1[("Cloudflare D1<br/>(SQLite + FTS5 trigram: 記事・ページ別MD・アセット・設定・認証)")]
        R2[("Cloudflare R2 (Private)<br/>(PDF本体・WebPサムネイル・記事内添付画像)")]
    end

    User -->|"HTTPS (閲覧 / 管理操作 / ストリームアップロード)"| Workers
    Workers -->|"SQLクエリ (プリペアドステートメント)"| D1
    Workers -->|"認可済み PUT / GET (HTTP Range対応)"| R2
```

### 2.1 インフラ構成・Cloudflare 制約への配慮
| サービス | 用途 | 設計上のポイント |
| --- | --- | --- |
| **Cloudflare Workers (Hono)** | React SPA 配信（Workers Assets）、`HTMLRewriter` による動的 OGP 書き換え、バックエンド API、認証・認可ミドルウェア、R2 ファイル配信プロキシ | ・メモリ上限（128MB）を考慮し、PDF 本体は `multipart/form-data`（全体メモリ展開）を避けて `Content-Type: application/pdf` の生ストリームで送信し、先頭 5 バイト（`%PDF-`）のみ検証しつつ R2 へ `put` する。<br/>・CPU / メモリ制約回避のため、**PDF の総ページ数取得および 1 ページ目の WebP サムネイル生成は管理画面ブラウザ側（`PDF.js`）で実行**し、サムネイルは別リクエスト（`POST /api/admin/assets`）で登録する。 |
| **Cloudflare R2** | PDF 本体、1 ページ目サムネイル（WebP）、記事内添付画像の保管 | **バケットは非公開（Private）**とし、Workers の認可プロキシ（`GET /api/posts/:slug/file`・`GET /api/assets/:id`）経由で記事の公開状態または管理者認証を検証してから配信する（下書き PDF・添付画像の URL 直打ち漏洩を防止）。 |
| **Cloudflare D1** | 記事メタデータ、ページ単位の Markdown 本文、添付アセット管理、タグ、管理者アカウント・ハッシュ化セッション、ログイン試行履歴、サイト設定 | ・日本語全文検索に対応するため、FTS5 は **`trigram` トークナイザ**を採用し、2 文字以下の短いクエリは `LIKE` 検索へフォールバックする。<br/>・運用バックアップとして D1 Time Travel および定期エクスポートを活用。 |

---

## 3. 画面一覧・ルーティング設計

### 3.1 公開ルート（一般閲覧者・ログイン不要）
| パス | 画面名 | 概要 |
| --- | --- | --- |
| `/` | トップ / 記事一覧 | 公開済み記事の一覧、タグ絞り込み、キーワード検索（コマンドパレット対応） |
| `/posts/:slug` | 記事詳細（ビューア＋解説） | PDF 1 ページ表示とページ連動 Markdown 解説の閲覧。URL クエリ `?page=N` と現在ページを双方向同期。Hono + `HTMLRewriter` で記事ごとの OGP を動的出力 |

### 3.2 管理者ルート（管理者ログイン必須）
| パス | 画面名 | 概要 |
| --- | --- | --- |
| `/admin/login` | 管理者ログイン | 管理者専用の認証画面（一般ユーザー向け登録導線は設けない） |
| `/admin/posts` | 記事管理ダッシュボード | 公開・下書き記事の一覧、新規作成、ステータス切替、削除 |
| `/admin/posts/:id/edit` | 記事・ページ別エディタ | PDF アップロード／差し替え、ページ別 Markdown スプリット編集、プレビュー |
| `/admin/settings` | 管理者設定 | サイト基本設定、パスワード・セッション管理、システム状態・R2 容量目安の確認 |

> **未認証アクセス時の挙動**  
> 未ログイン状態で `/admin/settings` や `/admin/posts*` にアクセスした場合は、Workers 側で認可チェックを行い `/admin/login` へリダイレクト（または存在秘匿を優先する場合は `404 Not Found` を返却）する。UI 上のナビゲーションリンクもログイン済み管理者にのみ表示する。

---

## 4. 機能要件

### 4.1 閲覧機能（一般ユーザー・ログイン不要）
1. **記事一覧・検索・ナビゲーション**
   - 公開済み記事の一覧表示（サムネイル、タイトル、概要、タグ、総ページ数、公開日・更新日）
   - タグおよびキーワードによる絞り込み検索（記事タイトル・概要に加え、D1 FTS5 `trigram` ＋ 2 文字以下 `LIKE` フォールバックにより日本語のページ別 Markdown 本文も全文検索可能）
2. **PDF ビューア（1 ページ切り替え）**
   - `PDF.js` を用いて PDF 資料を 1 ページ単位で高精細に表示・切り替え可能
   - ナビゲーション操作：「前へ」「次へ」ボタン、ページ番号の直接入力、サムネイル／ページ一覧ジャンプ、拡大・縮小、フルスクリーン表示
   - **URL 同期と途中再開**: 表示中のページ番号を `?page=N` に同期し、特定ページの直接共有・ブックマークを可能にする。また `localStorage` に記事ごとの最終閲覧ページを保存し、途中から学習を再開できる
   - **解説ありページのインジケータ**: ページ一覧やプログレスバー上で、Markdown 解説が記述されているページをドット等で可視化する
   - **キーボードショートカット**: `←` / `→`（ページ送り）、`F`（フルスクリーン）、`Cmd/Ctrl + K`（コマンドパレット検索）
3. **ページ連動 Markdown 解説エリア**
   - 表示中のページ（例：`PAGE 03 / 24`）に対応する Markdown 本文を自動で切り替え表示
   - **解説未記入ページの挙動**: 該当ページの Markdown が空の場合は、控えめなプレースホルダー（「このページの解説メモはありません」）を表示、または解説エリアを自動で折りたたみスライド領域を広く確保できるトグルを提供
   - IT 系学習向け Markdown 拡張：
     - コードブロックのシンタックスハイライト＋ワンクリックコピーボタン
     - テーブル、タスクリスト、引用、コールアウト（NOTE / TIP / WARNING 等）
     - Mermaid 図表・インライン数式（KaTeX）※段階導入可
   - レイアウト切り替え（PC では左右 2 ペイン／上下表示、モバイルでは縦積み表示）
4. **SPA における SEO / OGP 動的出力**
   - React (Vite) + Workers Assets の SPA 構成において、`/posts/:slug` へのリクエスト時は Hono 側で `ASSETS.fetch` した `index.html` を **`HTMLRewriter`** で書き換え、記事ごとの `<title>`、`meta description`、`og:title`、`og:description`、`og:image` を動的に出力する

### 4.2 コンテンツ管理機能（管理者専用）
1. **PDF アップロード・差し替え（R2 連携）**
   - 管理画面から PDF ファイルを `Content-Type: application/pdf` の生ストリームでアップロードし、先頭 5 バイト（`%PDF-`）のみ検証しつつ R2（Private バケット）へ直接ストリーム保存する（ファイルサイズ上限目安：50MB、`multipart/form-data` によるメモリ展開を回避）
   - **ブラウザ側メタデータ抽出**: アップロード前にブラウザ側の `PDF.js` で `total_pages` の取得および 1 ページ目の WebP サムネイル生成を行い、`total_pages`・元ファイル名は PDF 送信時のヘッダ／クエリで渡し、WebP サムネイルは別リクエスト（`POST /api/admin/assets`、`kind: "thumbnail"`）で登録する（Workers の CPU / メモリ制約を回避）
   - 記事内 Markdown から参照する補助画像のアップロード機能（`post_assets` テーブルへ `post_id` と紐付けて `kind: "image"` で登録し、Markdown 内からは `/api/assets/:id` で参照）
   - **PDF 差し替え時のページ数ズレ対策**: 公開後に修正版 PDF へ差し替えた際、新旧で総ページ数が異なっても既存の `post_pages` を自動削除せず保持し、総ページ数を超過した既存ページ解説は「退避（範囲外）ページ」として警告表示・閲覧可能にする。また、編集画面でページ解説を前後のページ番号へ移動・統合・個別削除できる操作を提供する
2. **ページ別 Markdown エディタ**
   - 左側に PDF ページプレビュー、右側に Markdown エディタ／プレビューを並べたスプリットビュー UI
   - ページを切り替えながら連続的に各ページの解説を執筆可能（解説済みページの一覧表示付き）
   - 下書き保存／自動保存ドラフト機能、公開・非公開ステータス切替
3. **記事 CRUD・孤立ファイル整理**
   - 記事の新規作成、編集、公開／下書き切替、削除
   - 記事削除・PDF 差し替え・添付画像削除時には、`posts` および `post_assets` を参照して不要となった R2 オブジェクト（PDF 本体・旧サムネイル・記事内添付画像）を確実に連動削除する

### 4.3 認証・認可・設定機能（管理者専用）
1. **管理者専用ログインと初期アカウント作成**
   - 管理者のみログイン可能（一般ユーザー向けのアカウント登録機能は設けない）
   - 初回管理者アカウントは、デプロイ時の専用 CLI シードスクリプトまたは Workers シークレットを用いた初期化フローで作成する
2. **厳格なアクセス制御（UI + サーバー二層防御）**
   - **UI 制御**: 設定ページへのリンク、編集ボタン、アップロード UI は認証済み管理者にのみ表示
   - **サーバー側認可（必須）**: `/admin/*` ルート、管理系・書き込み系 API、非公開（下書き）記事の PDF・サムネイル・添付画像配信すべてに対し、Workers ミドルウェアでセッション検証を実施し、未認証リクエストは `401 Unauthorized` / `403 Forbidden`（またはリダイレクト）で遮断
3. **設定ページ（管理者のみ表示・アクセス可）**
   - サイト基本情報の設定（ブログタイトル、サブタイトル、プロフィール、SNS リンク、デフォルトレイアウト等）
   - 管理者セキュリティ設定（パスワード変更、アクティブセッション一覧の確認・個別失効・全ログアウト）
     - **パスワード変更時**: 現在のセッションを除く他の全セッションを自動的に失効させる
   - システムステータス確認（公開／下書き記事数、登録ページ解説数、R2 概算使用容量）

---

## 5. API エンドポイント設計案（Cloudflare Workers / Hono）

### 5.1 公開 API
| メソッド | エンドポイント | 概要 |
| --- | --- | --- |
| `GET` | `/api/posts` | 公開済み記事一覧取得（`q`, `tag`, `page`, `limit` クエリ対応） |
| `GET` | `/api/posts/:slug` | 公開済み記事の詳細・総ページ数・サムネイルアセット ID・解説ありページ番号一覧を取得 |
| `GET` | `/api/posts/:slug/pages/:pageNumber` | 指定ページの Markdown 本文を取得 |
| `GET` | `/api/posts/:slug/file` | PDF 本体配信プロキシ（公開状態または管理者セッションを検証し、`Range` リクエスト・`ETag` に対応） |
| `GET` | `/api/assets/:id` | 添付画像・サムネイル配信プロキシ（`post_assets` から紐付く記事の公開状態または管理者セッションを検証して配信。パストラバーサルを構造的に防止） |
| `GET` | `/api/settings/public` | サイトタイトル・プロフィールなど公開用設定の取得 |

### 5.2 管理者 API（すべて認証ミドルウェア必須）
| メソッド | エンドポイント | 概要 |
| --- | --- | --- |
| `POST` | `/api/admin/auth/login` | ログイン（セッション Cookie 発行・D1 `login_attempts` によるレート制限対象） |
| `POST` | `/api/admin/auth/logout` | ログアウト（D1 セッション削除・Cookie 無効化） |
| `GET` | `/api/admin/auth/me` | ログイン状態および管理者情報の確認 |
| `GET` | `/api/admin/posts` | 全記事一覧取得（下書き含む） |
| `GET` | `/api/admin/posts/:id` | 編集画面用：下書き含む記事詳細、全ページ解説、紐付く添付アセット一覧を取得 |
| `POST` | `/api/admin/posts` | 記事新規作成 |
| `PATCH` | `/api/admin/posts/:id` | 記事メタデータ・公開ステータス更新 |
| `DELETE` | `/api/admin/posts/:id` | 記事削除（D1 レコードおよび関連 R2 オブジェクト：PDF・サムネイル・添付画像を一括削除） |
| `GET` | `/api/admin/posts/:id/file` | 編集画面用：ID 指定での PDF 本体配信プロキシ（`slug` 変更中や下書き状態でもプレビューが切れないよう ID ベースで提供、`Range` 対応） |
| `PUT` | `/api/admin/posts/:id/file` | PDF 本体の生ストリームアップロード／差し替え（`Content-Type: application/pdf`、ヘッダ／クエリで `total_pages`・元ファイル名を受信） |
| `PUT` | `/api/admin/posts/:id/pages/:pageNumber` | ページ別 Markdown の作成・更新 |
| `DELETE` | `/api/admin/posts/:id/pages/:pageNumber` | 指定ページ解説の削除（PDF 差し替え後の退避・不要ページの整理用） |
| `POST` | `/api/admin/posts/:id/pages/reorder` | PDF 差し替え後のページ解説番号の移動・統合 |
| `POST` | `/api/admin/assets` | WebP サムネイル（`kind: "thumbnail"`）および Markdown 内補助画像（`kind: "image"`）の R2 アップロード（`post_id` と紐付けて `post_assets` に登録） |
| `DELETE` | `/api/admin/assets/:id` | 不要な添付画像の削除（D1 レコードおよび R2 オブジェクト削除） |
| `GET` / `PUT` | `/api/admin/settings` | サイト設定の取得・更新 |
| `POST` | `/api/admin/security/password` | 管理者パスワード変更（現在のセッション以外の全セッションを自動失効） |
| `GET` / `DELETE` | `/api/admin/security/sessions` | アクティブセッション一覧取得・個別／全失効 |

---

## 6. デザイン要件（UI / UX）

### 6.1 デザインコンセプト
**「GitHub のように機械的で近未来的な IT デザイン」**

- **カラーシステム（ダークモード基調）**
  - ベース背景：深いオブシディアン／スレート系（`#0D1117`、`#161B22`）
  - ボーダー・区切り線：シャープで繊細な 1px ライン（`#30363D`）
  - テキスト：高コントラストなオフホワイト（`#E6EDF3`）とミュートグレー（`#8B949E`）
  - アクセントカラー：近未来感のあるシアン／エレクトリックブルー（`#58A6FF`、`#39D353`、`#00E5FF`）をフォーカス・アクティブ状態・インジケータに限定使用
- **タイポグラフィ**
  - 本文：可読性の高いサンセリフ（`Inter` / `Noto Sans JP` 等）
  - コード・ページ番号・メタ情報・コマンド UI：モノスペースフォント（`JetBrains Mono` / `Fira Code` 等）を積極活用
- **ビジュアルディテール**
  - 過度に丸みのないシャープな角丸（`4px`〜`6px`）
  - 端末・IDE・ダッシュボードを想起させるグリッド構造、微細なグリッド背景、ステータスバッジ（例：`STATUS: PUBLISHED`、`PAGE 03 / 15`、`MD: READY`）
  - 学習コンテンツの視認性を最優先とし、装飾が文章やスライドの閲覧を妨げない設計

---

## 7. データモデル設計（Cloudflare D1）

```mermaid
erDiagram
    users ||--o{ sessions : has
    posts ||--o{ post_pages : contains
    posts ||--o{ post_assets : owns
    posts ||--o{ post_tags : tagged
    tags ||--o{ post_tags : tagged

    users {
        text id PK
        text username UK
        text password_hash
        text created_at
        text updated_at
    }

    sessions {
        text id PK
        text user_id FK
        text token_hash UK
        text user_agent
        text expires_at
        text created_at
    }

    login_attempts {
        text id PK
        text ip_hash
        text username
        integer failed_count
        text locked_until
        text updated_at
    }

    posts {
        text id PK
        text slug UK
        text title
        text description
        text pdf_r2_key
        text original_filename
        integer file_size_bytes
        integer total_pages
        text status
        text published_at
        text created_at
        text updated_at
    }

    post_pages {
        text id PK
        text post_id FK
        integer page_number
        text markdown_content
        text updated_at
    }

    post_assets {
        text id PK
        text post_id FK
        text kind
        text r2_key UK
        text mime_type
        integer size_bytes
        text created_at
    }

    tags {
        text id PK
        text name UK
    }

    post_tags {
        text post_id FK
        text tag_id FK
    }

    site_settings {
        text key PK
        text value
        text updated_at
    }
```

### 7.1 制約・インデックス・運用方針
- `sessions`: Cookie にはランダム生成した生トークンを格納し、D1 には **`token_hash`（SHA-256 ハッシュ）** のみを保存（D1 漏洩時のセッション乗っ取りを防止）。`expires_at` にインデックスを付与し、期限切れセッションを定期削除
- `login_attempts`: `(ip_hash, username)` に一意インデックスを付与し、ログイン失敗回数とロックアウト期限（`locked_until`）を管理
- `post_pages`: `UNIQUE(post_id, page_number)` 制約および `(post_id, page_number)` インデックスを付与
- `post_assets`: `(post_id, kind)` に複合インデックスを付与。`kind` は `'thumbnail'`（1 記事につき最新 1 件）または `'image'` とし、`posts` との循環参照を避けるため `posts` 側に `thumbnail_asset_id` を持たず本テーブルで一元管理する。記事削除時の R2 連動削除（`ON DELETE CASCADE` と連動）および公開状態に応じたアクセス制御に利用
- `posts`: `status` + `published_at` に複合インデックスを付与（一覧取得高速化）
- **日本語全文検索**: `posts` および `post_pages` を対象に `tokenize='trigram'` 指定の FTS5 仮想テーブルを構築（3 文字以上の日本語部分一致を高速検索）。2 文字以下のクエリは `LIKE` 検索へフォールバック

---

## 8. 非機能要件・セキュリティ・運用

- **認証・セッションセキュリティ**
  - パスワードはソルト付きハッシュ（PBKDF2 / Web Crypto API）で D1 に保存
  - セッションは `HttpOnly`・`Secure`・`SameSite=Lax`（または `Strict`）属性付き Cookie で管理し、DB 側にはトークンの SHA-256 ハッシュのみを保存
  - パスワード変更時は現在のセッション以外の全セッションを自動失効
  - ログイン API へのブルートフォース対策として、D1 の `login_attempts` テーブルによる試行回数制限・一時ロックアウトを実装（将来的にトラフィック増加時は Workers Rate Limiting Binding へ移行可能）
  - 状態変更 API への CSRF 対策（`Origin` / `Referer` 検証または CSRF トークン）
- **XSS / インジェクション / ファイル検証**
  - Markdown レンダリング時の HTML サニタイズ実施
  - D1 クエリはすべてプリペアドステートメントを使用
  - PDF・画像アップロード時のファイルサイズ上限・拡張子・MIME タイプ／マジックバイト検証（PDF は `%PDF-`、画像は PNG / JPEG / WebP / GIF ヘッダを検証）
- **パフォーマンス・可用性**
  - PDF 配信時の HTTP Range Requests 対応（ページ単位の部分読み込みによる高速表示）
  - 公開記事および公開 PDF・公開アセットへの適切な `Cache-Control` / `ETag` ヘッダー付与（下書きは `Cache-Control: no-store`）
- **バックアップ・コスト運用**
  - D1 Time Travel によるポイントインタイムリカバリおよび定期 SQL エクスポート
  - 個人〜小規模学習ブログであれば Cloudflare Workers / D1 / R2 の無料枠〜最小従量課金で運用可能な設計を維持

---

## 9. 受け入れ基準（Acceptance Criteria）

実装完了時に以下をすべて満たすこと：

- [ ] 未認証ユーザーが `/admin/settings`・`/admin/posts*`・管理系 API・下書き記事の PDF／サムネイル／添付画像へアクセスした場合、すべて確実に拒否（リダイレクトまたは `401` / `403` / `404`）される
- [ ] 一般閲覧者の画面上に、設定ページへのリンクや編集・削除・アップロード UI が一切表示されない
- [ ] 管理者が PDF をアップロードするとブラウザ側で総ページ数とサムネイルが抽出され、複数ページそれぞれに異なる Markdown（コードブロック・添付画像含む）を保存・公開できる
- [ ] 閲覧画面で 1 ページずつ切り替えると、該当ページの PDF と対応する Markdown 解説が同期して切り替わり、URL の `?page=N` も連動する
- [ ] PDF を別ページ数のファイルへ差し替えても、既存ページの Markdown が意図せず消失せず、番号移動・統合・個別削除が可能である
- [ ] 記事削除時に、関連する R2 オブジェクト（PDF・サムネイル・添付画像）が漏れなく削除される
- [ ] `/posts/:slug` へのアクセス時に記事固有の `<title>`・`og:*` タグが動的に出力される
- [ ] GitHub 風のダークモード・モノスペース基調のデザインが PC・モバイル双方で崩れずに表示される

---

## 10. 技術選定・運用方針（確定）

| 項目 | 決定事項 | 選定理由 |
| --- | --- | --- |
| **プレゼン形式の扱い** | **PDF 書き出し後のアップロードに統一** | `PDF.js` によりブラウザ上で 1 ページずつ高精細かつ確実に描画でき、変換パイプライン不要でシンプルに運用できるため。 |
| **フレームワーク** | **Hono + React (Vite)** | Cloudflare Workers（`@cloudflare/vite-plugin` / Workers Assets）との親和性が高く、軽量かつ高速にフルスタック開発できるため。 |
| **管理者認証方式** | **アプリ独自ログイン画面 + D1 セッション管理** | ブログ本体の GitHub 風近未来 UI と統一感のあるログイン画面を提供でき、セッション一覧管理・個別失効も柔軟に実装できるため。 |
| **インフラ操作・デプロイ** | **MCP は `Minimal` 維持 + `wrangler` / `cf` CLI** | 最小権限の原則を厳守し、MCP はドキュメント・API 仕様調査に限定。D1 / R2 の作成・マイグレーション・デプロイはローカル CLI で実行する。 |

---

## 11. 開発フェーズ案

| フェーズ | 内容 |
| --- | --- |
| **Phase 1: 基盤構築** | Hono + React (Vite) + Workers / D1 / R2 プロジェクト初期化、D1 スキーマ（`post_assets` / `login_attempts` / FTS5 `trigram` 含む）適用、初期管理者作成、SHA-256 セッション認証・認可・CSRF ミドルウェア実装 |
| **Phase 2: コア機能** | ブラウザ側 `PDF.js` メタデータ＆WebP サムネイル抽出、R2 Private ストリームアップロード＆Range 配信プロキシ、PDF 1 ページ切り替えビューア（`?page=N` 同期）、ページ別 Markdown エディタ＆閲覧画面 |
| **Phase 3: 管理・運用機能** | 管理者専用設定ページ（パスワード変更時の他セッション失効含む）、PDF 差し替え時のページ移動・削除 UI、記事一覧・タグ・日本語全文検索、添付画像管理＆孤立ファイル整理 |
| **Phase 4: デザイン仕上げ・公開** | GitHub 風近未来 UI のブラッシュアップ、ショートカット・コマンドパレット・`HTMLRewriter` 動的 OGP 実装、受け入れテスト＆本番デプロイ |
