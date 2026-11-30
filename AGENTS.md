# Agent Entry Point (manabi-map)

このリポジトリの運用ガイダンスは `CLAUDE.md` を正本とする。

- プロジェクト概要・ルール: `./CLAUDE.md`
- ユーザー向けドキュメント: `./README.md`
- ローカル/プライベート追記（存在する場合・コミットしない）: `./CLAUDE.local.md` / `./AGENTS.local.md` / `./docs/local/`

個人/グローバル AI ルールは意図的にこのリポジトリの外に置く。各 AI ツールの
グローバル設定を使うこと。本ファイルは fresh public clone でも有効に保つ。

作者環境では以下の専用 skill が用意されている（詳細は `CLAUDE.md` と `docs/reference_manabi-map-operating-rules.md` の索引）:

- `manabi-map-deploy` — 本番の各入口の Cloudflare Workers の配備（version upload → 検収 → 同じ version を 100% → 公開 URL の検収 → 戻し方の固定）と、配備を伴わない公開 main の更新。手元からオーナーの承認ごとに行う
- `manabi-map-add-prefecture` — 新県データ投入

Supabase は削除済みで、DB の backup・migration の工程は無い。旧ログインと Supabase を再開しない。

skill が使えない環境では `CLAUDE.md` の索引から `docs/reference_manabi-map-operating-rules.md` と対象コードを辿る。

## Non-negotiables (full detail in CLAUDE.md)

- 運営者のサーバーに利用者の個人の情報を置かない。記録は利用者の端末にだけ保存し、アカウントとログインを持たない（詳細は `docs/reference_manabi-map-operating-rules.md`）
- 公開 fixture（テストデータ・サンプル設定・例示プロンプト）は実値ではなく **最初から合成データで書く**。動作確認の実値を fixture に化石化しない
- 公開ファイル（README/CLAUDE.md/AGENTS.md/src/**）の新規作成・大改訂時は、**コミット前に外部 KB の表示名列で grep し、ヒットがあればマスク or 一般化する**。手で実行する場合: `npx doxguard scan --staged --block --strict`。pre-commit hook（layer 2）が自動で走るが、書く瞬間の自問が一次防御
- 本リポジトリへのコミット・ビルド・公開はユーザー指示があるまで実行しない（house 標準）

ガイダンス間で矛盾が出たら `CLAUDE.md` を優先する。

<!-- many-ai-cli の承認マーカーブロックはここに自動注入される。本ファイルでは持たない。 -->

## AI 作業共通ルール

- ビルド・コミット禁止、secrets-scan 責務、plan/bugfix/pending md の作成ルール等の AI 作業共通ルールは、各利用者のグローバル AI 設定に従う（作者環境の例: `~/.claude/CLAUDE.md` および `~/.claude/guides/`）
