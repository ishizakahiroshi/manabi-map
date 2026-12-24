# Manabi Map — Web フロントエンド

Vite + React + TypeScript + Tailwind CSS。

> `web/src` は高校版の旧版で、公開中の版とは違う（[README](../README.md) の注記）。旧版が使っていた Supabase は削除済みで、ログインとサーバーへの保存は動かない。

## セットアップ

```bash
cd web
pnpm install --frozen-lockfile
cp .env.example .env.local
```

`.env.local` の 2 つの値が空だと、画面が開かない。つなぐ先はもう無いので、形だけの値を入れる
（例: `VITE_SUPABASE_URL=http://localhost:1`、`VITE_SUPABASE_ANON_KEY=synthetic`）。
検査（`pnpm typecheck` / `pnpm lint` / `pnpm test`）だけなら、`.env.local` は要らない。

`.env.local` は gitignored。コミットしないこと。

### env をリポジトリ外に置く（任意）

`.env.local` をリポジトリ配下に一切置きたくない場合は、環境変数 `MANABI_MAP_ENV_DIR` に
`.env.local` を置いたディレクトリの絶対パスを設定する。`vite.config.ts` の `envDir`、
`scripts/gen-schools-json.mjs`、リポジトリ直下の `scripts/maintenance.mjs` が同じ変数を見る。

```bash
# 例（パスは各自の環境に合わせる）
export MANABI_MAP_ENV_DIR=/path/to/secrets/manabi-map
```

未設定なら従来どおり `web/` を探すため、この変数を使わない環境の挙動は変わらない。
Cloudflare Pages のビルドは `.env` ファイルではなく Pages の環境変数を使うので影響しない。

## 開発サーバー

```bash
pnpm dev
```

http://localhost:5173 が開く。スマホ表示確認は DevTools のデバイスモード（390px 基準）。

## 型チェック / Lint / ビルド

```bash
pnpm typecheck   # tsc --noEmit
pnpm lint        # oxlint
pnpm test        # vitest・静的出力・functions・Python・通学時間
```

`pnpm build` は、学校データの snapshot・manifest などの引数が無いと止まる。作り物のデータで組み立てる手順は、
[README の「合成データでのビルド」](../README.md#合成データでのビルド)にある。

## 構成

- `src/pages/` — 画面（トップ / 地図 / お気に入り / 認証コールバック / 法務）
- `src/components/` — サイドバー・ログインシート・学校詳細シート等
- `src/contexts/` — 認証状態・アプリ状態（自宅地点・トースト）
- `src/hooks/` — Supabase データ取得（学校・お気に入り・メモ・私の記録）
- `src/lib/` — Supabase client・ジオコーディング・表示規約（§7.7）
- `public/legal/` — 利用規約・プライバシーポリシー（Markdown）

## デプロイ

本番は Cloudflare Workers で動き、オーナーが手元から個別に配る。このフォルダを `main` に入れても、本番には出ない。
