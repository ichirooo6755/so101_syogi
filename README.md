# A・B・C でつくる将棋・囲碁・チェスの対局システム

画面の盤で人と AI が対局できるアプリを **A** と呼びます。実物の盤を使うときは、**B** が人の着手を読み取り、**C** が AI の応手を SO-101 で実行します。将棋・囲碁・チェスに共通する開発方針です。

| ソフトウェア | 担当 | 単独で使う場合と実盤での役割 |
| --- | --- | --- |
| **A　対局アプリ** | GUI、盤面描画、競技別ルール、局面・手番・棋譜、AI、対局全体の進行 | 画面モードではマウスで指して AI と一局対戦。アーム対局モードでは B から人の着手候補を受け、同じルールで確定し、AI の応手を C に渡す。 |
| **B　盤面認識** | カメラ、盤種の識別、駒・石の種類と位置、前回の盤面との比較 | 認識モードでは盤種と各マス・交点の内容を出力。アーム対局モードでは着手候補を A に送り、C の動作後には盤と駒台などの観測結果を返す。 |
| **C　アーム制御** | 実物の駒・石を動かす計画と実行 | A の指示を把持・移動・配置・回収などの操作に分け、完了した操作と停止位置を A に返す。 |

**一手を確定するのは A です。** 画面モードでは合法な AI の応手を画面に反映します。アーム対局モードでは応手を予定として保持し、C の動作結果と B が再観測した盤面が予定に合ってから次の手番へ進みます。

将棋の画面対局では、盤上の着手、成り・不成、持ち駒打ちを確定し、AI の応手を棋譜に記録します。実盤の認識と SO-101 の動作は引き続き検証中です。囲碁とチェスにはルールライブラリとエンジンの起動手順があります。

[モード別の処理・A/B/C 間で渡す情報・実装順](shogi/docs/shogi-implementation-plan.md#abc-plan)

## 構成図をすぐ開く

**[タグ付き構成図を拡大](構成図/タグ付き構成図.svg)** · [ブラウザ用HTML](構成図/構成図.html) · [進捗一覧](構成図/構成図.md) · [呼び出しプロンプト](構成図/呼び出しプロンプト.md)

[![SO-101のタグ付き構成図。チェス・囲碁・将棋を段階ごとに横並びにし、箱を矢印で接続](構成図/タグ付き構成図.svg)](構成図/タグ付き構成図.svg)

ローカルで最新の進捗から図を生成して開く（Python標準ライブラリのみ。Macでは `python3`、Windowsでは `py -3` でも実行可）:

```sh
python "構成図/show.py" open
```

チャットからは「**so101_syogi のタグ付き構成図を表示してください。構成図/呼び出しプロンプト.md に従ってください。**」で呼び出す。
色は正本JSONの進捗状態から毎回生成する。進捗更新・同期・確認は [使い方](構成図/README.md) を参照。

アーム対局に用いる実機は SO-101（SO-ARM101 系の6軸アーム）です。

- 対象リポジトリ: https://github.com/ichirooo6755/so101_syogi
- 作業元（ローカル）: `~/Documents/ChatGPT/syogi` が将棋の本体、`~/Documents/ChatGPT/so101` が SO-101 本体まわり（カメラ／ロードセル台座・書道）。どちらも本リポジトリに入れました。`nnw`、`kobelco` は別プロジェクトなので入れていません（理由は [docs/repo-map.md](docs/repo-map.md)）。

## ゲームとエンジン

| ゲーム | エンジン | 接続 | 状態 |
| --- | --- | --- | --- |
| 将棋 | やねうら王（YaneuraOu） | USI | 呼出先を変更。実バイナリ・評価関数の導入と試験が必要 |
| 囲碁 | KataGo | GTP・JSON Analysis | 取得・単体起動用のスクリプトを収録 |
| チェス | Stockfish | UCI | 取得・単体起動用のスクリプトを収録 |

統合版のルール判定はTypeScriptで行い、囲碁は `@sabaki/go-board`、将棋は `tsshogi`、チェスは `chess.js` を使う。[配布物・バージョン・導入手順](rules/README.md)

## 現在地（2026-11-11 時点・引き継ぎ用）

| 項目 | 状態 |
| --- | --- |
| 将棋 GUI・対局ループ（Mac 上） | 実装あり。人の手を画像差分＋合法手で候補化し、やねうら王をUSIで呼び、応手を合法手と照合する |
| 盤の認識 | ArUco マーカー 4 枚で盤四隅を検出し正面化する試作あり。実盤・実照明での精度は未測定 |
| アーム動作計画 | シミュレーション（MuJoCo）で移動・取り・打ち・成りの計画と到達可否を評価済み。実機送信は停止中 |
| 実機（Follower） | USB 未接続の記録が最新。`shogi/app/robot_arm.py` はトルク有効化を拒否する。実機で駒をつかむ／取る／打つ／成るは未検証 |
| 上腕延長部品 | +50 / +58 / +75 / +100 / +125 mm の比較試作（STEP/STL・試算 JSON）。最終寸法は未決定、未印刷のものを含む |
| 手首カメラ | XIAO ESP32S3 Sense 用ファーム（`shogi/firmware/ShogiCamera/`）とマウント試作あり。実機撮影は未試験 |
| 囲碁・チェス | KataGoとStockfishの取得・単体起動手順あり。対局ループへの接続は計画段階 |

進捗の全体地図は [docs/progress.md](docs/progress.md)。
詳しい現状・次にやることは将棋側の正本 [shogi/README.md](shogi/README.md) と
[shogi/docs/shogi-implementation-plan.md](shogi/docs/shogi-implementation-plan.md)、
SO-101 本体側は [so101/README.md](so101/README.md) が優先です。
本 README と食い違う場合はそちらを正としてください。

## フォルダ構成（ファイルの位置関係）

```
.
├── README.md                  # このファイル（全体の引き継ぎ）
├── install_game_engine.py      # GitHubから対局エンジンを取得
├── docs/
│   ├── progress.md            # SO-101・将棋・囲碁・チェスの進捗一覧（全体の地図）
│   ├── organization-2026-11-10.md  # 2026-11-10 の整理の経緯・選別判断・検証結果
│   ├── repo-map.md            # 元フォルダとの対応・上げなかったものと理由
│   ├── large-artifacts.md     # 大容量で実ファイルを入れていないものの一覧
│   └── board-geometry.md      # 盤面のマス／交点の位置関係（将棋9×9・囲碁19路）
├── shogi/                     # 将棋本体（元 ~/Documents/ChatGPT/syogi）
│   ├── README.md              # 将棋の現状・起動・検証の正本
│   ├── app/                   # GUI・認識・動作計画・実機ゲート
│   ├── cad/                   # 上腕延長・カメラマウントの生成コードと上流 STEP
│   ├── docs/                  # 設計計画・Leader 教示・STEP 検査
│   ├── firmware/ShogiCamera/  # XIAO ESP32S3 Sense 手首カメラ
│   ├── simulation/            # MuJoCo 到達・接触・経路評価（runs/ は含めない）
│   ├── tests/                 # 単体テスト
│   ├── scripts/fetch_upstream.sh  # シミュレーション用の上流依存を取得
│   └── output/                # 延長部品 STEP/STL と試算 JSON、マウント試作
├── go/                        # 囲碁の設計とKataGoの単体起動
│   └── README.md
├── chess/                     # チェスの設計とStockfishの単体起動
│   └── README.md
├── rules/                     # 3競技のルールライブラリとオフライン配布物
└── so101/                     # SO-101 本体まわり（元 ~/Documents/ChatGPT/so101）
    ├── README.md              # 本体側の進捗の索引
    ├── output/                # 手首カメラ＋HX711台座 V1–V8、筆保持 V2–V8
    ├── scripts/               # 上記CADの生成・検査スクリプト
    ├── reference/             # 変更前スナップショットと資料
    ├── syodo/                 # 書道（別リポジトリ syodo と同内容の取り込み）
    └── soap_film/             # 薄膜シミュ（履歴として取り込み、代表出力のみ）
```

将棋・囲碁で共有する盤座標の考え方は [docs/board-geometry.md](docs/board-geometry.md) にまとめました。
将棋のマス中心の計算は `shogi/app/board_map.py` が正本です。

## 対局エンジンのセットアップ

このリポジトリには取得スクリプト、接続コード、テキスト設定を収録します。エンジン本体と学習済みモデルは初回セットアップ時に公開GitHub Releasesから取得し、対局用PCに展開します。取得する版とSHA-256は [`install_game_engine.py`](install_game_engine.py) に固定してあります。展開先と一時ファイルはGitの管理対象外です。

| ゲーム | GitHubの配布元 | セットアップ後の使い方 |
| --- | --- | --- |
| 将棋 | [やねうら王 V9.00](https://github.com/yaneurao/YaneuraOu/releases/tag/V9.00) と [Háo NNUE評価関数](https://github.com/nodchip/tanuki-/releases/tag/tanuki-.halfkp_256x2-32-32.2023-05-08) | [将棋GUIでUSI接続](shogi/README.md#起動と準備) |
| 囲碁 | [KataGo v1.17.1](https://github.com/lightvector/KataGo/releases/tag/v1.17.1) の本体とモデル | [GTP／JSON Analysisで単体起動](go/README.md#katago-の取得と起動) |
| チェス | [Stockfish 19](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) のNNUEを内蔵する実行ファイル | [UCIで単体起動](chess/README.md#stockfishの準備と起動) |

リポジトリのルートから、使うゲームのコマンドを実行します。Python 3.11以降と `tar` が必要です。macOSでは `python3`、Windowsでは `py` も使えます。対応する実行環境はWindows x64、Apple Silicon Mac、Intel Macです。やねうら王の展開には `.7z` 対応の `tar` が必要です。KataGoのmacOS版はソースからビルドするので、ネイティブ版のPython、C++コンパイラー、CMake、Eigen、zlibを用意してください。

```sh
python install_game_engine.py shogi
python install_game_engine.py go
python install_game_engine.py chess
```

囲碁とチェスはエンジン単体を起動できる構成です。SO-101の対局ループへの接続は今後の作業です。

## 将棋 GUI の起動

```sh
cd shogi
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python app/server.py      # または Mac で 将棋GUI.command を開く
```

シミュレーションは Python 3.12 の `.venv-sim` と `shogi/simulation/requirements.txt` が別途必要です。シミュレーション用の上流依存は `shogi/scripts/fetch_upstream.sh` で取得します。
検証: `shogi/README.md` の「検証と参考資料」を参照。

## GitHub に上げていないもの

- `kobelco/` — 明示的に対象外。別プロジェクト。
- `nnw/` — NW-E507 型 DAP の基板・ファーム。将棋・囲碁と無関係。
- 大容量の再生成できる中間ファイル（書道・将棋の学習 run、FEM の `.vtu/.msh`、薄膜の `state_*.npz`、`.f3d` 中間バックアップ、仮想環境、`vendor/`、`build/`、Wi-Fi 設定、実機較正値）は実ファイルを入れず、生成元と一覧で辿れるようにしています。一覧は [docs/large-artifacts.md](docs/large-artifacts.md)。
- SO-101 本体まわり（台座・書道・薄膜）は 2026-11-10 の追加整理で `so101/` に入れました。経緯は [docs/organization-2026-11-10.md](docs/organization-2026-11-10.md)。

## 課題管理（GitHub Issues）

作業は Issue で追います。引き継ぐ人はまず open Issue と本 README を見てください。

- [#1 実機対局の成立（関節制御・較正・単駒把持）](https://github.com/ichirooo6755/so101_syogi/issues/1)
- [#2 上腕の延長寸法の決定（+58/+75/+100/+125 の比較を実測で決める）](https://github.com/ichirooo6755/so101_syogi/issues/2)
- [#3 盤面の位置関係の実測（盤寸法・マス間隔・駒台スロット・裏返し台）](https://github.com/ichirooo6755/so101_syogi/issues/3)
- [#4 駒台の在庫管理（持ち駒の駒種・空き場所）](https://github.com/ichirooo6755/so101_syogi/issues/4)
- [#5 囲碁の着手（19 路盤の交点座標・石の把持・ルールエンジン選定）](https://github.com/ichirooo6755/so101_syogi/issues/5)

## 注意

- 実機が未準備な状態で成功を保証する記述を増やさないこと。「シミュレーションで浮いた＝実機でできる」ではありません。
- 鍵・Wi-Fi 情報・個人の接続情報をコミットしないこと。
- 大きな学習データ・動画・重みは本リポジトリに入れず、別管理にして参照だけ書くこと。

