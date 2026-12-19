# 実装と実機の進捗記録

2026-12-03に開発方針を **A（対局アプリ）・B（盤面認識）・C（アーム制御）** に整理しました。A 単独の画面対局、B の3競技の認識、C と連携した実盤対局の実装順と受入条件は[共通計画](../shogi/docs/shogi-implementation-plan.md#abc-plan)にあります。将棋の画面対局は次節に追記しました。実機などの項目は2026年11月の棚卸し記録です。

`~/Documents/ChatGPT/` にあった SO-101・将棋・囲碁まわりの進捗と、その後追加したチェスの計画をまとめた
**現状の正本**です。詳細は各 README を優先し、ここは全体の地図です。

| 領域 | 状態の一文 | 詳細の正本 |
| --- | --- | --- |
| 将棋 | 開発途中。Mac 上の対局ループとシミュレーションはあるが、実機対局は未成立 | [`shogi/README.md`](../shogi/README.md)、[`shogi/docs/shogi-implementation-plan.md`](../shogi/docs/shogi-implementation-plan.md) |
| 囲碁 | KataGoの取得と単体起動に対応。対局ループとの接続は計画段階 | [`go/README.md`](../go/README.md) |
| チェス | Stockfishの取得と単体起動に対応。対局ループとの接続は計画段階 | [`chess/README.md`](../chess/README.md) |
| SO-101 台座・CAD | 手首カメラ＋HX711 台座は V8（ねじ固定）まで試作。筆保持は V8 本体4点。実印刷・強度・通電は未検証 | [`so101/README.md`](../so101/README.md)、[`so101/output/README.md`](../so101/output/README.md) |
| SO-101 書道 | 実機で 1–4 文字を書く段階。正本は別リポジトリ [syodo](https://github.com/ichirooo6755/syodo)。本リポジトリの `so101/syodo/` は同内容の取り込み（学習 run・データセットは大容量のため未収録） | [`so101/syodo/README.md`](../so101/syodo/README.md)、[`so101/syodo/docs/hardware-open.md`](../so101/syodo/docs/hardware-open.md)、[`so101/syodo/docs/training-runs.md`](../so101/syodo/docs/training-runs.md) |
| 薄膜シミュ | 履歴として取り込み。コードと代表出力のみ（大きな状態ファイルは未収録） | [`so101/soap_film/README.md`](../so101/soap_film/README.md) |

## 2026-12-20 進捗確認

12月11日の進捗記録から今回の確認まで、`main` に追加コミットはなく、オープン中の PR は0件でした。将棋では、実際のやねうら王を使って画面から人が一手指し、合法な応手が盤面と棋譜に反映されることの確認が残っています。今回確認したのは GitHub 上の変更状況です。テスト結果は次節の12月11日の記録を参照してください。[確認時点のコミット](https://github.com/ichirooo6755/so101_syogi/commit/ed41b37e4c1876640f74e4ebeafc6c1828bb2be2)

## 2026-12-11 時点の統合状況

PR #6〜#10 をマージし、関連する9本の作業ブランチの変更がすべて `main` に入ったことを確認しました。[統合コミット `243b753`](https://github.com/ichirooo6755/so101_syogi/commit/243b7531d59d7da90a2110bf9433a0c3dffe44df)

| 競技 | `main` に入った機能 | 残る実装・検証 |
| --- | --- | --- |
| 将棋 | 画面で駒を選ぶと合法な移動先が表示されます。通常手、成り・不成、強制成り、持ち駒打ちを確定でき、人の手と AI の応手が棋譜に残ります。AI 接続にはやねうら王（USI）を使います。 | 試験用 AI で着手と応手を確認済み。やねうら王の実行ファイルを使った一往復と終局までの通し対局、SO-101 実機での連続対局は未検証です。 |
| 囲碁 | KataGo の取得・起動手順、GTP・JSON Analysis での単体起動用スクリプト、ルールライブラリ `@sabaki/go-board` を収録しました。 | 盤上の入力、合法手判定、AI の応手をつなぐ画面対局ループの実装が残っています。 |
| チェス | Stockfish の取得・起動手順、UCI での単体起動用スクリプト、ルールライブラリ `chess.js` を収録しました。 | 画面で指した手を検証し、Stockfish の応手を盤面と棋譜に反映する対局ループの実装が残っています。 |

統合時の Windows 検証では、将棋の Python テスト103件中93件が成功しました。画面対局の HTTP テスト19件とやねうら王の接続テスト9件はこの93件に含まれます。失敗6件・エラー4件は統合前と同じテストで、実エンジン、シミュレーション環境、Follower の較正ファイル、POSIX の `fcntl` に依存します。別途、Node の UI テスト2本と構成図テスト12件が成功し、3競技のルールライブラリをオフラインで導入して読み込めることも確認しました。[エンジンの導入手順](../README.md#対局エンジンのセットアップ)・[ルールライブラリの一覧](../rules/README.md)

## 将棋の進捗（要約）

2026-12-07 時点で、将棋の画面対局は合法な移動先の表示までを [PR #7](https://github.com/ichirooo6755/so101_syogi/pull/7)、通常手の確定と AI 応手の記録までを [PR #8](https://github.com/ichirooo6755/so101_syogi/pull/8) で実装した。独立レビューでは試験用 AI で `7g7f` → `3c3d` の棋譜と先手番への復帰を確認した。続いて `codex/shogi-screen-promotion` で盤上の任意成り・不成（`8h2b+` / `8h2b`）および先後の強制成り（`1b1a+` / `1h1i+`）の入力・確定を実装し、試験用 AI（`engine_move` スタブ）による HTTP 試験と Node UI 試験で確認した。実エンジン（Fairy-Stockfish）での一往復は Windows 検証環境（`make`・C++ コンパイラ・WSL・ビルド済み `stockfish` 不在）のため未検証で、持ち駒の打ちと終局までの通し対局は後続の作業とする。

- **できること**: GUI、「対局を始める」、ArUco 四隅で盤正面化の試作、画像差分＋合法手で人の手候補、Fairy-Stockfish の応手、MuJoCo での移動・取り・打ち・成り計画と到達評価。
- **できないこと／未検証**: 実機へのモーター送信（`shogi/app/robot_arm.py` が拒否）、実盤でのマーカー検出精度、実機での把持・取り・打ち・成り、駒台の本実装、上腕延長の最終寸法決定と印刷・組付け。
- **延長部品**: +50 / +58 / +75 / +100 / +125 mm の比較試作（STEP/STL・試算 JSON）が `shogi/output/upper_arm_extension/` にある。最終寸法は未決定。
- **手首カメラ**: XIAO ESP32S3 Sense 用ファームとマウント試作あり。実機撮影は未試験。
- **学習**: overnight 最良は未見 10/12（round 375）。GUI は IK が正本で、この学習結果は使わない。`simulation/runs/` の実ファイルは大容量のため未収録（[large-artifacts.md](large-artifacts.md)）。

## SO-101 本体まわりの進捗（要約）

- **カメラ＋HX711 台座**: V1（手首サドル）→ V8（ねじ固定スタック、2026-10-28）まで履歴あり。最新は `so101/output/print_camera_hx711_v8/`。実印刷・強度・通電は未検証。
- **筆保持本体**: V8 の本体・手首・キャリア・15 mm 筆カートリッジ 4 点を `so101/output/print_v8/` にまとめ。実物の印刷・荷重試験は未実施。部品表は `so101/組立部品表.md`。
- **生成元**: `so101/scripts/`（Fusion 用の build/check/export 群）。成果物だけ見て直さず、スクリプトから再生成する想定。
- **書道（syodo）**: `desk.ready=true` の記録あり。Follower／Leader で実機書字。学習採択モデルは `kaisho-yohitsu-sansetsu`（機械 C ゲート通過）。実機 12/8/4 cm 筆構成の採択評価は未実施。詳細は `so101/syodo/README.md` の「いま」節。

## 囲碁の進捗（要約）

- `go/README.md` にKataGoの単体起動と、交点座標・石の把持・碁笥・ルール管理の計画を記載。
- 盤座標の設計置き場は [`board-geometry.md`](board-geometry.md)。

## 対局エンジンとルールライブラリ

やねうら王、KataGo、Stockfishの実行ファイル・モデル・評価関数は、[共通インストーラー](../install_game_engine.py) がセットアップ時に上流のGitHubから取得します。配布元・ライセンス・起動手順は[ルートREADME](../README.md#対局エンジンのセットアップ)と各エンジンの配布元を参照してください。

ルールライブラリの選定は [`codex/game-rule-libraries`](https://github.com/ichirooo6755/so101_syogi/tree/codex/game-rule-libraries/rules) に記録しています。

## 大容量で実ファイルを入れていない進捗データ

進捗が無いのではなく、GitHub 上限のため実ファイルを入れず、生成元と要約で辿れるようにしたものです。一覧は [large-artifacts.md](large-artifacts.md)。

主なもの: 書道 `syodo/runs/`（約 3.4 GB）、将棋 `simulation/runs/`、FEM の `.vtu/.msh`、薄膜の `state_*.npz`、`.f3d` 中間バックアップ、データセット、仮想環境、`vendor/`。

## 課題（Issue）

- [#1 実機対局の成立](https://github.com/ichirooo6755/so101_syogi/issues/1)
- [#2 上腕延長の寸法決定](https://github.com/ichirooo6755/so101_syogi/issues/2)
- [#3 盤面位置関係の実測](https://github.com/ichirooo6755/so101_syogi/issues/3)
- [#4 駒台の在庫管理](https://github.com/ichirooo6755/so101_syogi/issues/4)
- [#5 囲碁の着手](https://github.com/ichirooo6755/so101_syogi/issues/5)

## 元フォルダとの関係

- 元: `~/Documents/ChatGPT/syogi` → 本リポ `shogi/`
- 元: `~/Documents/ChatGPT/so101` → 本リポ `so101/`（学習 run 等の超大容量は除く）
- 入れていない: `kobelco/`、`nnw/`（対応表は [repo-map.md](repo-map.md)）
- 整理の経緯: [organization-2026-11-10.md](organization-2026-11-10.md)

