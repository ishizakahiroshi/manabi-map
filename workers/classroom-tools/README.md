# 教室の道具100本の再配備

2026-12-02 の Cloudflare Workers 版 `781f0884-f5f3-4093-bd49-8dbb4aa44d60` に対応するソースを、公開後に記録した。元の配備時には Git コミットを付けていない。この復元記録を追加したコミットの SHA は、リポジトリ直下で次のコマンドから取得できる。

```powershell
git log --diff-filter=A -1 --format=%H -- workers/classroom-tools/release-100/sha256.json
```

## 同じ配備候補を作る

対象コミットのクリーンなチェックアウトで、リポジトリ直下から実行する。出力先は新しいディレクトリを指定する。Python 3.9 以降と Wrangler 4.158.0 を使用する。以下の Wrangler コマンドはその版が PATH にある前提。

```powershell
python workers/classroom-tools/release-100/prepare.py artifacts/classroom-release
wrangler deploy --dry-run --config artifacts/classroom-release/workers/classroom-tools/wrangler.jsonc
```

スクリプトは公開時の250ファイル（静的配信243、HTTPヘッダー設定1、配備設定1、検査5）のSHA-256を照合し、公開ディレクトリに余分なファイルがあれば失敗する。配備候補に書き出すのは静的配信ファイル、ヘッダー設定、配備設定だけ。ビルドによる再生成は不要。期待値は [sha256.json](release-100/sha256.json)、候補IDと公開URLは [inventory.csv](release-100/inventory.csv) にある。

## ローカルで検収を再現する

Chrome と検査用の Python 環境を用意する。使用実績は Playwright 1.65.3、PyMuPDF 1.28.0、Pillow 12.3.0。配備候補の Worker を起動してから、別の端末で検査を実行する。

```powershell
wrangler dev --local --config artifacts/classroom-release/workers/classroom-tools/wrangler.jsonc --ip 127.0.0.1 --port 14998
```

```powershell
python -m pip install playwright==1.65.3 PyMuPDF==1.28.0 Pillow==12.3.0
python workers/classroom-tools/release-100/verify-e2e.py http://127.0.0.1:14998/ artifacts/classroom-acceptance
```

検収出力先も毎回新しいディレクトリを指定する。画面200件、各ツールのPDF、243ファイルのHTTP応答照合を確認し、出力先の acceptance.html を開く。production という証跡サブディレクトリ名は旧検査との互換用で、検査先は引数のURLで決まる。

## 配備するとき

配備前に対象アカウント・カスタムドメインと、現在配信中の版を確認して戻し先を控える。実配備は配信を変更する操作。上記で生成して検収した候補の設定を使用する。

```powershell
wrangler deployments list --config artifacts/classroom-release/workers/classroom-tools/wrangler.jsonc
wrangler deploy --config artifacts/classroom-release/workers/classroom-tools/wrangler.jsonc --message "Restore verified classroom tools release"
```

再配備すると新しい Version ID が発行される。新しい Version ID とソースのコミットSHAを一緒に記録し、公開URLを指定して verify-e2e.py を新しい証跡先で実行する。
