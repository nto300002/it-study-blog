# GitHub コンテンツ自動同期ガイド (`content/`)

`content/<slug>/` に画像（JPEG / PNG）や PDF を配置して `main` ブランチへ `git push` すると、GitHub Actions が自動で PDF 結合・R2 アップロード・D1 同期を行います。

---

## パターン 1：画像だけを GitHub に置き、Markdown はアプリ上から編集（おすすめ）

`pages/` フォルダを作らずに画像だけ置くと、**アプリの管理画面から書いた Markdown 解説は一切上書き・削除されません。**

```text
content/
  network-basics/
    01.jpg          # Page 1（1枚目の画像は自動でサムネイルにも登録）
    02.png          # Page 2
    03.jpg          # Page 3
```

- `meta.json` も省略可能です（初回はスラッグ名＝タイトル・ステータス `draft` で作成されます）。
- push 後、管理画面（`/admin/posts`）を開いて各ページの Markdown 解説を書き、公開ステータスへ切り替えてください。
- あとから `04.jpg` を追加して push しても、Page 1〜3 にアプリ上で書いた解説はそのまま残ります。

---

## パターン 2：タイトル・タグも GitHub で管理（`meta.json` あり）

```text
content/
  cloudflare-guide/
    meta.json
    slides.pdf      # PDF と JPEG/PNG の混在も名前順で自動結合
    02-diagram.png
```

`meta.json` の例（必要な項目だけ書けば OK です）：

```json
{
  "title": "Cloudflare Workers 実践ガイド",
  "description": "Workers + D1 + R2 の設計まとめ",
  "tags": ["Cloudflare", "Workers", "D1"],
  "status": "published"
}
```

---

## パターン 3：Markdown 解説も GitHub で管理（`pages/*.md`）

`pages/01.md`、`pages/02.md` のように置いたページ番号だけ GitHub の内容で同期されます（`.md` を置いていないページはアプリ上の解説がそのまま残ります）。

---

## GitHub Actions の初回セットアップ（必須・1回のみ）

GitHub リポジトリの **Settings → Secrets and variables → Actions → New repository secret** に以下 2 つを登録してください。

1. **`CLOUDFLARE_ACCOUNT_ID`**: `ce481c32d053826e2b71d411b3b6bcbf`
2. **`CLOUDFLARE_API_TOKEN`**: Cloudflare ダッシュボード（My Profile → API Tokens → Create Custom Token）で以下 2 権限を付与したトークン
   - `Account / D1 / Edit`
   - `Account / Workers R2 Storage / Edit`

### ローカルからの手動同期コマンド
```bash
# ローカル D1 / R2 でテスト同期
npm run sync:content

# 本番 D1 / R2 へローカルから直接同期（wrangler ログイン済みなら GitHub Actions なしでも実行可能）
npm run sync:content:remote
```
