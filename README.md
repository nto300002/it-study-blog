# CYBER.DOCS // IT系学習ブログ

PDF資料を1ページ単位で切り替えながら、ページごとに Markdown 解説を記述・閲覧できる IT 系学習ブログです。  
Cloudflare Workers (Hono) + React (Vite) + Cloudflare D1 + Cloudflare R2 (Private) で構築されています。

## 主な機能
- **公開閲覧画面**: 記事一覧・タグ絞り込み・日本語全文検索（D1 FTS5 `trigram` + 2文字以下 `LIKE`）・`Cmd/Ctrl + K` コマンドパレット・PDF 1ページビューア（`?page=N` 同期 / `localStorage` 途中再開 / `←`・`→`・`F` キー操作 / 解説ありページインジケータ）・シンタックスハイライト＋コピーボタン付き Markdown 解説
- **管理者機能（ログイン必須）**:
  - **ホワイトリスト認証**（`wrangler.jsonc` の `ADMIN_WHITELIST` で許可アカウントをサーバー側で強制）
  - **TOTP MFA（2段階認証）**: Web Crypto API（RFC 6238）純実装＋ブラウザ内オフライン QR コード生成（Google Authenticator / 1Password 等対応）＋使い捨てリカバリーコード 8 本
  - サーバー側 Workers ガード（`/admin/*`）＋ API ミドルウェアによる二層認可
  - SHA-256 ハッシュ化セッション Cookie・PBKDF2 パスワードハッシュ・CSRF 検証・`login_attempts` レート制限
  - ブラウザ側 `PDF.js` による総ページ数＆WebP サムネイル抽出、R2 Private ストリームアップロード＆Range 配信
  - スプリットビューでのページ別 Markdown 編集・補助画像アップロード・PDF 差し替え時の退避ページ移動／統合／削除
  - 管理者設定ページ（サイト設定・R2 使用量目安・パスワード変更時の他セッション自動失効・アクティブセッション管理）

---

## ローカル開発の始め方

```bash
# 1. 依存関係インストール
npm install

# 2. ローカル D1 マイグレーション適用
npm run db:migrate:local

# 3. 初期管理者アカウントを作成（パスワードは8文字以上）
node scripts/seed-admin.mjs --username=admin --password=your-strong-password

# 4. 開発サーバー起動（Vite + Cloudflare Workers ローカルランタイム）
npm run dev
```

- 公開画面: `http://localhost:5173/`
- 管理者ログイン: `http://localhost:5173/admin/login`

---

## Cloudflare 本番環境へのデプロイ手順

```bash
# 1. Wrangler ログイン
npx wrangler login

# 2. 本番 D1 データベース作成（出力された database_id を wrangler.jsonc に反映）
npx wrangler d1 create tech-study-blog-db

# 3. 本番 R2 バケット作成（Private のまま運用）
npx wrangler r2 bucket create tech-study-blog-bucket

# 4. 本番 D1 マイグレーション適用
npm run db:migrate:remote

# 5. 本番 D1 に初期管理者アカウントを作成
node scripts/seed-admin.mjs --username=admin --password=your-strong-password --remote

# 6. ビルド & デプロイ
npm run deploy
```
