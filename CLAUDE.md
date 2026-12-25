<!-- このファイルは常時ロードする入口と正典索引。詳細本文はリンク先で管理する。 -->

# manabi-map 開発ガイド

作者環境で「次の作業」を確認するときは、存在する場合だけ [CLAUDE.local.md](CLAUDE.local.md) の共通看板への案内を読む。公開 clone の作業にこのローカル追記は必須ではない。

## プロジェクト概要

- Manabi Map は、親子で学校を探し、地図・お気に入り・家族メモを使う進路検討サービス。
- 本番の各入口（総合入口・高校版・学校入口）は Cloudflare Workers で動き、手元からオーナーの承認ごとに配る。ログインとサーバーの DB は持たず、記録は利用者の端末にだけ保存する。Supabase は削除済み（2026-10-29）で、旧ログインと一緒に再開しない。公開の説明は [`README.md`](README.md) を読む。
- `web/src`・`functions`・`web/supabase` は高校版の旧版の写し（README の注記のとおり）。そこにあるログイン・Supabase の作りを、今の作業の前提にしない（Supabase は削除済み）。ここの画面や文言を変えても、公開中の高校版には出ない。公開中の画面を変える依頼なら、着手前にオーナーへ確かめる。
- 最新版は `git tag --sort=-v:refname | head -1` と [`web/package.json`](web/package.json) を正本とする。CLAUDE.md に版番号や校数を固定値で書かない。
- コードは AGPL-3.0-or-later、公開データは CC BY-SA 4.0。全国版のデータ範囲と出典は [`DATA.md`](DATA.md) を読む。

## 製品境界・広告・データ

製品のやらないこと、教育系広告だけを許可する方針、個人情報・偏差値相当値・公開 API の境界は [`docs/reference_manabi-map-operating-rules.md`](docs/reference_manabi-map-operating-rules.md) を正本とする。

- 高校版は当面 Web と Android に注力し、iPhone は Web 版で提供する。iPhone 専用版の再検討条件は [提供プラットフォームと採算の判断](docs/reference_manabi-map-operating-rules.md#platform-policy)を読む。正式決定前のアプリ化拡大（Capacitor 等の導入を含む）、ランキングサイト化、商用偏差値の転載、自由口コミ大量収集、有料課金の本実装は提案しない。
- ブランドの差替え可能性は必須。URL・DB・API・Pages名は機能名を使い、表示名・ロゴ等と分離する。定点観測・切替方針も含む共通正本は [operating rules「ブランドと URL」](docs/reference_manabi-map-operating-rules.md#brand-portability)。
- 公開 fixture は合成データだけで作る。外部 KB の表示名・実値・秘密を公開ファイルへ残さない。
- 既存の表示・API のガードを緩める提案をしない。機械的な強制層は正本コードとテストを読む。

## 技術スタックと配置

| 層 | 正本 |
|---|---|
| React / TypeScript / Vite | `web/src/`、`web/package.json` |
| 旧版の Supabase のコード（削除済みの DB 用。今は使わない） | `web/supabase/` |
| Cloudflare Workers（総合入口・高校版・学校入口） | `workers/`、`web/scripts/workers-*.mjs` |
| scripts / secrets-scan | `scripts/`、`.githooks/` |
| 公開データ・ライセンス | `DATA.md`、`LICENSE`、`THIRD_PARTY_NOTICES.md` |

## 主要コマンド

```text
cd web && pnpm typecheck
cd web && pnpm lint
cd web && pnpm test
npx doxguard scan --staged --block --strict
```

依存インストール、build、環境変数の置き場所は [`web/package.json`](web/package.json) と [`CLAUDE.local.md`](CLAUDE.local.md) を読む。鍵の値を出力しない。

## SSR・hydration の不変条件

SSR、初期データ、storage 復元、静的出力の検査は [`docs/reference_manabi-map-operating-rules.md`](docs/reference_manabi-map-operating-rules.md) と `web/src/entry-server.tsx` / `web/src/contexts/` / `web/scripts/verify-static-output.mjs` を入口にする。

## ナビゲーションの不変条件

導線変更は `web/src/components/Sidebar.tsx` と `web/src/components/SiteFooter.tsx` の両面、表示データは `web/data/site-footer-links.json` / `web/data/dataset-claims.json`、検査は `web/scripts/verify-static-output.test.mjs` を確認する。

## 運用・リリース

- `main` は本番ではない。旧い学校アプリの Pages（manabi-map）は自動の配備を止めてあり、`main` へ入れても本番には出ない（2026-11-04 Cloudflare の画面で確認）。本番の各入口は Workers を手元から個別に配る（manabi-map-deploy skill）。main へはユーザーの明示承認を経てマージし、直接コミットしない。
- リリースの詳細は [`docs/reference_manabi-map-operating-rules.md`](docs/reference_manabi-map-operating-rules.md) と manabi-map-deploy skill を読む。
- 旧版の夜間バックアップ（`.github/workflows/nightly-backup.yml`）と Dashboard snapshot は、Supabase の削除で対象が無くなり、止めてある。DB の backup・migration・復元の工程は無い。
- AI はユーザー指示なしに commit、build、本番 deploy を実行しない。

## 外部サービス

- Cloudflare / GSC / GitHub Secrets の実効設定は repo 検索で推測しない。作者環境の `docs/local/reference_external-services.md` を先に Read する。学校データの大量投入は公開範囲を確認してから行う。
- `scripts/maintenance.mjs` は削除済みの Supabase を切り替える旧手順で、今は効かない。使わない。

## secrets-scan

- layer 1（手動）: `npx doxguard scan --staged --block --strict`
- layer 2（pre-commit）: `.githooks/pre-commit`（doxguard の opt-in ブロック）。導入は `scripts/install-hooks.ps1` / `.sh`
- layer 3（CI）: `.github/workflows/secrets-scan.yml`（doxguard 0.2.0 の strict を `scripts/secrets-scan.dual.mjs --native-only` 経由で実行）と gitleaks
- 監視語の設定は `CLAUDE.local.md`。公開 clone でも構造パターンは動かす。

## AI と project skill

- 個人・グローバル AI 規約、言語・確認スタイル・plan の作成規則は各 AI ツールの global settings に置く。
- 作者環境向けの repo skill は `.claude/skills/`。使える場合は deploy、県追加、field backfill、GSC、監査follow-upの手作業を skill 経由にする。
- 学科分類の正典は作者環境の `reference_mext-highschool-classification.md`。新県データ投入時に参照する。

## 関連ドキュメント

- ユーザー向け: [`README.md`](README.md)、[`DATA.md`](DATA.md)
- 製品・運用正本: [`docs/reference_manabi-map-operating-rules.md`](docs/reference_manabi-map-operating-rules.md)
- 進行中の plan / runbook: `docs/local/plan_*.md` / `docs/local/manual_*.md`
- 作者環境の外部サービス台帳: `docs/local/reference_external-services.md`
- 作者環境のブランド・命名の正本: `docs/local/reference_brand-and-naming.md`
- 過去記録: `docs/local/archive/<version>/`

## 文書変更時の検査

```text
node scripts/check-claude-md.mjs
```

行数・節長・正本リンクを検査する。予算を上げる前に詳細本文を正本側へ降格する。
