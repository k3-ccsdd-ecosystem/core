// 完了条件（rules/*.json）と判定結果（gates/gate-<n>.result.json）の型。

export type Severity = "error" | "warning";

/** ID の種類。kinds のキー（例: "US", "US-AC"）で参照する。 */
export interface IdKind {
  title: string;
  /** ID 全体に一致する正規表現 */
  pattern: string;
}

/** rules/ids.json */
export interface IdConfig {
  /** 検出対象の接頭辞。本文中の「<接頭辞>-<数字>…」を ID 候補として拾う */
  prefixes: string[];
  kinds: Record<string, IdKind>;
}

/** 別ファイルの「- キー: 値」が equals のときだけ必須にする */
export interface WhenField {
  file: string;
  key: string;
  equals: string;
}

export interface TableRule {
  /** 表を探す節（見出しの文字列） */
  section: string;
  /** section の直下の各節（例: シーケンスの各 SEQ の節）に、それぞれ表があること */
  perSubsection?: boolean;
  /** 必須の列（見出し行のセル） */
  columns: string[];
  /** 空欄を許さない列 */
  nonEmpty?: string[];
  minRows?: number;
  /** column の値として values のすべてが現れること */
  coverage?: { column: string; values: string[] };
  /** 列ごとに許す値 */
  allowedValues?: Record<string, string[]>;
  /** 列ごとに、値に含まれるべき ID の種類（どれか 1 つ以上） */
  kinds?: Record<string, string[]>;
  /** 列ごとに、kinds の ID の代わりに書いてよい値（セル全体が一致すること。例: 「core の既定」） */
  kindsOrValues?: Record<string, string[]>;
  /** 列ごとに、kinds の ID の代わりに、値に含まれていればよい形（正規表現。例: 「人の指示（#<番号>）」） */
  kindsOrPatterns?: Record<string, string[]>;
  /** 列ごとに、値が合うべき形（正規表現。どれか 1 つに合えばよい。例: 修正点の「Issue」の `#<番号>` か Issue の URL） */
  patterns?: Record<string, string[]>;
  /** 表を置かず、節の本文をこれらの語のどれかで始めてもよい（例: 「該当なし」） */
  none?: string[];
  /** none の語で始めた節の本文に、これらの種類の ID が 1 つ以上あること（例: 連携先の「なし（理由）」の理由の CST） */
  noneKinds?: string[];
  /** none と同じく表を置かない節の本文の始まりの語。--subitem では受け付け、判定では不合格にする（例: 「未決定」） */
  pending?: string[];
  /** 列ごとに、値が EARS の型（docs/reference/process/gates.md の「EARS の型」）に合うこと */
  ears?: string[];
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
  /** 列 key.column の値が key.equals の行で、列 column の値を検査する（行の欠けは coverage が報告する） */
  rowValues?: RowValueRule[];
  /** 列 key.column の値が key.equals の行ごとに、列 columns の値を添えて警告を出す（例: 見送った修正点。L247） */
  warnRows?: WarnRowRule[];
  /** 行の数を、別ファイルの表のセルの数値とそろえる */
  rowsFrom?: CellRef;
  /** 値（前後の ` を外したもの）がルートからの相対パスで、存在すること */
  paths?: string[];
  /** 列 column の値として、別ファイルの表の列の値（前後の ` を外したもの）のすべてが現れること（例: 稼働記録の疎通に、疎通の確認の全行） */
  valuesFrom?: { column: string; from: ColumnRef };
  /** 列の値で同じ文書の別の表の行を引く（例: 負荷試験結果の実行の URL を、実行の履歴の行に） */
  lookup?: LookupRule;
  /**
   * 列 column の値（`<parent>/<名前>/`）と、リポジトリの parent の直下のディレクトリ（. で始まるものを除く）をそろえる。
   * 値のディレクトリがあること（table.dir.missing）と、各ディレクトリが値にあること（table.dir.unlisted）
   */
  dirs?: {
    column: string;
    parent: string;
    /** 各ディレクトリが値にあるかの検査（table.dir.unlisted）で、別ファイルの表の列の値も一覧とみなす（例: SLI 定義とアラート一覧の「モジュール」） */
    alsoListedIn?: ColumnRef[];
    /** false なら、各ディレクトリが値にあるかの検査をしない（値のディレクトリがあることだけを見る）。既定は true */
    unlisted?: boolean;
  };
  /** 列 columns の値（前後の ` を外したもの）が、同じ文書の節 section のコードブロックの中にあること（例: データフロー図の要素の名前） */
  inBlock?: { columns: string[]; section: string };
  /** 列 column の値（前後の ` を外したもの）が、from のどれかの表の列の値にあること（例: 送り手が「要素」にある） */
  memberOf?: MemberOfRule[];
  /** 列 columns の値の組が、表の中で重ならないこと（例: 同じ脅威の中の案の番号） */
  uniqueRows?: string[];
  /** 別の表の行ごとに、決まった値の組の行があること（例: 要素の種類ごとに検討する STRIDE の種類） */
  expectedRows?: ExpectedRowsRule;
  /** 列 column の ID ごとに、別の表でその ID の行を引き、列の値がこの行と同じこと（例: 検討の結果の THR の対象と種類） */
  refRows?: RefRowsRule[];
}

/** 別の表の列（file を省くと同じ文書） */
export interface TableColumnRef {
  file?: string;
  section: string;
  column: string;
}

/** 列 column の値が、from の表の列の値のどれかにあること（table.cell.unknown） */
export interface MemberOfRule {
  column: string;
  from: TableColumnRef[];
}

/**
 * 表の列 columns[0] と columns[1] の値の組として、from の表の各行の列 column の値と、その行の列 by の値ごとの
 * values[<by の値>]（by が無ければ values["*"]）の各値の組がそろうこと（table.row.missing）
 */
export interface ExpectedRowsRule {
  columns: [string, string];
  from: { section: string; column: string; by?: string; values: Record<string, string[]> }[];
}

/**
 * 列 column にある idKind の ID ごとに、別の表（file を省くと同じ文書）の列 key がその ID の行を引き、
 * same の各列（この表の列 → 引いた行の列）の値が同じこと（table.cell.mismatch）。引けない ID は飛ばす
 */
export interface RefRowsRule {
  column: string;
  idKind: string;
  file?: string;
  section: string;
  key: string;
  same: Record<string, string>;
}

/**
 * 列 column の値（前後の ` を外したもの。skip の値の行を除く）が、同じ文書の節 section の表の列 key にあること（table.lookup.missing）。
 * inputs があれば、引いた行の列（キー）の値が、入力記録の「入力」（値）の行のコミットと同じこと（table.cell.input）
 */
export interface LookupRule {
  column: string;
  section: string;
  key: string;
  /** 引かない値（例: 実行が無い行の「—」） */
  skip?: string[];
  /** 引いた行の列 → 入力記録の「入力」（例: { "fe": "6-4 E2E 結果" }） */
  inputs?: Record<string, string>;
  /**
   * 引いた行の列 column の日時（YYYY-MM-DD HH:MM）が、同じ文書の節 section の表の列 of の日時のどれよりも後であること
   * （table.cell.order。例: 再試験の実行が対策の適用の後）
   */
  after?: { column: string; section: string; of: string };
}

/**
 * 成果物と一緒に要るファイル（ルートからの相対パス）。column があれば、path の {id} を、節 section の表の列 column の
 * 各値（前後の ` を外したもの）に置き換えたパスのそれぞれ（例: 負荷試験のシナリオごとのスクリプト）
 */
export interface CompanionRule {
  path: string;
  section?: string;
  column?: string;
}

/** 節 section の直下に、見出しが pattern（正規表現）に合う節が 1 つ以上あること（例: Runbook の「初動: ALT-<n>」） */
export interface HeadingRule {
  section: string;
  pattern: string;
}

/** 別ファイルの表の列: file の節 section の表の列 column */
export interface ColumnRef {
  file: string;
  section: string;
  column: string;
}

/** 表の 1 行の値の検査 */
export interface RowValueRule {
  /** 対象の行: 列 column の値が equals の行 */
  key: { column: string; equals: string };
  /** 検査する列 */
  column: string;
  oneOf?: string[];
  /** 値をこれらの語のどれかで始めてはいけない（例: 「指定なし」） */
  notStartsWith?: string[];
  /** 値が合うべき形（正規表現） */
  pattern?: string;
  /**
   * 値から、この正規表現の最初の捕捉グループ（前後の ` を外したもの）を取り出し、inColumn・dir・history・sameAs・input・exempt の
   * 値にする。合わなければ table.cell.invalid（例: SLI の「計測方法」の `宛先: <確認>`。L406）
   */
  extract?: string;
  /** 値（前後の ` を外したもの）が、入力記録の「入力」が input の行のコミットと同じこと */
  input?: string;
  /** 値（前後の ` を外したもの）が、別ファイルの表のセルの値と同じこと（セルが無ければ、元の文書の検査が報告する） */
  sameAs?: CellRef;
  /** 値（前後の ` を外したもの）が、表の列（file を省くと同じ文書）の値のどれかであること（例: 環境が 8-2 の「環境」にある） */
  inColumn?: TableColumnRef;
  /** 値（前後の ` を外したもの）で {value} を置き換えたパスのディレクトリがあること（例: envs/{value}/） */
  dir?: string;
  /**
   * 値が、入力記録 file の「更新履歴」で「入力」に input（例: "6-3"）を含む最後の行の旧コミットと同じこと。
   * 旧コミットが 40 桁でなければ（初回の「—」、増えた入力の「追加」）「—（初回）」と同じこと
   */
  history?: { file: string; input: string };
  /** inColumn・dir・history・sameAs を確かめない値（例: 「未決定」） */
  exempt?: string[];
  /** oneOf・pattern に合わないときの重大度（既定 error。warning は table.cell.warning で、合否を変えない） */
  severity?: Severity;
}

/** 表の行ごとの警告 */
export interface WarnRowRule {
  /** 対象の行: 列 column の値が equals の行 */
  key: { column: string; equals: string };
  /** 警告に添える列 */
  columns: string[];
  /** 警告の見出し（例: 「見送った修正点」） */
  message: string;
}

/** 別ファイルの表のセル: file の節 section の表で、列 key.column の値が key.equals の行の、列 column の値 */
export interface CellRef {
  file: string;
  section: string;
  key: { column: string; equals: string };
  column: string;
}

export interface FieldRule {
  /** 「- キー: 値」のキー */
  key: string;
  oneOf?: string[];
  /** 値に一致する正規表現 */
  pattern?: string;
  /** 値が、同じ文書の節 section の表の列 column の値のどれかであること */
  inColumn?: { section: string; column: string };
  /** 値（前後の ` を外したもの）が、入力記録の「入力」が input の行のコミットと同じこと */
  input?: string;
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
}

/**
 * 生成物の先頭の `生成元: <リポジトリ> <コミット> <パス>` の行が、入力記録の「入力」が input の行の
 * リポジトリ、コミット、パスと同じこと（例: API の型の生成元。L313）
 */
export interface GeneratedRule {
  id: string;
  title: string;
  /** 生成物を作る小項目（例: "6-3"） */
  subitem: string;
  /** 生成物のルートからの相対パス */
  path: string;
  /** 入力記録の「入力」（例: "4-5 openapi.yaml"） */
  input: string;
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
}

/** 節に要るコードブロック */
export interface BlockRule {
  /** 対象の節（見出しの文字列） */
  section: string;
  /** section の直下の各節に、それぞれ要る */
  perSubsection?: boolean;
  /** コードブロックの言語（例: "mermaid"） */
  language: string;
  /** コードブロックの最初の語（例: "sequenceDiagram"） */
  firstWord?: string;
}

export interface ArtifactRule {
  id: string;
  title: string;
  /** 対応する小項目（例: "1-3"） */
  subitem: string;
  /** 対象リポジトリのルートからの相対パス（files と排他） */
  path?: string;
  /** ID ごとに分けた成果物の glob（例: "docs/03-ui/screens/*.md"）。ファイル名（拡張子を除く）の ID が定義されていること */
  files?: string;
  /** core の templates/ からの相対パス */
  template?: string;
  /** 既定は true */
  required?: boolean;
  requiredWhen?: WhenField;
  sections?: string[];
  tables?: TableRule[];
  fields?: FieldRule[];
  blocks?: BlockRule[];
  headings?: HeadingRule[];
  /** 成果物と一緒に要るファイル（例: 試験のスクリプト）。無ければ file.companion.missing */
  companions?: CompanionRule[];
  /** この節に書いたパスが存在すること（参照元の節） */
  sourceSection?: string;
  /**
   * 節 section の本文が none の語のどれかで始まる（表を置かない）とき、sections の各節の本文もそれらの語で始まること
   * （table.none.required）。そのとき sections の節の表の規則は行わない（例: 再試験結果の「対策の適用」が「なし（理由）」。L412）
   */
  noneTogether?: { section: string; none: string[]; sections: string[] };
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
  /**
   * 判定の後に作る成果物（例: 12-3 リリース記録。L377）。ファイルが無ければ検査せず（required は false とみなす）、
   * 判定記録の「対象」のコミットとの差（record.target.changed）と、PR ごとの判定の後の成果物の変更の検査
   * （pr.rejudge.required）に数えない。path で 1 つのファイルを指す
   */
  afterGate?: boolean;
}

/** ID の定義場所。files に一致するファイルの定義位置にある ID を定義とみなす */
export interface DefinitionRule {
  kind: string;
  files: string[];
  /** "inputs" なら、files を入力記録の固定先の中で探す */
  from?: "inputs";
}

/** 段階が使う入力記録（docs/reference/process/gates.md の「入力記録」） */
export interface InputsRule {
  /** 入力記録のパス（例: docs/03-ui/inputs.md） */
  path: string;
  /** 入力記録を作る小項目（例: "3-2"） */
  subitem: string;
  /** 必須の入力（「入力」の値。例: "2-2 ストーリー群"） */
  required: string[];
  /** core の templates/ からの相対パス */
  template?: string;
}

/** 名前付きの ID の集合（例: MVP の範囲） */
export interface ScopeRule {
  /** 集める ID の種類 */
  kind: string;
  /** 表から集める: 表のある文書。from が "inputs" なら入力記録の固定先の中で探す */
  file?: string;
  from?: "inputs";
  section?: string;
  /** 集める ID を書いた列 */
  column?: string;
  /** 行の値による絞り込み: 列 column の値が equals の行だけ（startsWith なら、その語で始まる行だけ。例: 「段階 12（」） */
  where?: { column: string; equals?: string; startsWith?: string };
  /** 行の参照による絞り込み: 列 column に、集合 scope の ID がある行だけ */
  referencing?: { column: string; scope: string };
  /** 子の ID: 集合 childrenOf の各 ID の子（「<親の ID>-」で始まる、定義された ID） */
  childrenOf?: string;
  /**
   * 節に列のそろった表が無ければ（表を置かない節。例: 「該当なし」「なし（理由）」）、空の集合にする。
   * 文書か節が無いときは、今までどおり集合を決められない
   */
  emptyWithoutTable?: boolean;
}

export interface CoverageRule {
  id: string;
  title: string;
  /** 対象の ID の種類 */
  each: string;
  /** each の ID を、scopes の集合に絞る */
  scope?: string;
  /** 定義された各 ID が、これらのファイルのどこかで参照されていること */
  referencedIn?: string[];
  /** referencedIn の参照を、この節（Markdown の見出し）の中に限る */
  inSection?: string;
  /** referencedIn の参照を、この列（Markdown の表の見出し。配列ならどれか）のセルの中に限る */
  inColumn?: string | string[];
  /** referencedIn の参照を、コードブロックの中に限る */
  inBlock?: boolean;
  /**
   * referencedIn の参照を、この正規表現に合う見出しの行に限る。最初の捕捉グループがその ID であること
   * （例: Runbook の「### 初動: ALT-<n> <アラート>」）
   */
  inHeading?: string;
  /** referencedIn の参照を、表の列 column の値（前後の ` を外したもの）が equals の行に限る（例: 結果が合格の行） */
  inRow?: { column: string; equals: string };
  /**
   * 逆向きの検査: referencedIn（inSection・inColumn・inBlock で絞る）にある each の参照のそれぞれが、
   * file の節 section で定義されていること（例: 構成図のリソースが一覧にある）
   */
  definedIn?: { file: string; section: string };
  /** 定義された各 ID の定義範囲（表の行、見出しの節、Feature）に、これらの種類の ID があること */
  contextReferences?: string[];
  /** 各 ID に、この glob に一致し、名前（拡張子を除く）がその ID のファイルがあること */
  files?: string;
  severity?: Severity;
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
  /**
   * 小項目 subitem の機械チェック（--subitem）でも行う。使う成果物が、その小項目の成果物と判定済みの前の段階の成果物だけの
   * 検査に限る（gates.md の「小項目の機械チェック」の例外。L414）
   */
  subitem?: string;
  /** file の節 section の本文が none の語のどれかで始まるとき、この検査を行わない（skip。例: 再試験をしないときの全シナリオに再試験。L412） */
  skipWhenNone?: { file: string; section: string; none: string[] };
}

/** 表の各行で、keyColumn の ID の定義範囲に valueColumn の ID（valueKind）が書かれていること */
export interface ConsistencyRule {
  id: string;
  title: string;
  /** 対応する小項目（--subitem で絞るときに使う） */
  subitem: string;
  /** 表のある文書 */
  file: string;
  /** 表を探す節 */
  section: string;
  keyColumn: string;
  valueColumn: string;
  valueKind: string;
  severity?: Severity;
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
}

export interface GherkinRule {
  id: string;
  title: string;
  subitem: string;
  /** glob */
  files: string;
  template?: string;
  minFiles?: number;
  /** Feature のタグで定義する ID の種類 */
  featureIdKind: string;
  /** Scenario のタグで定義する ID の種類 */
  scenarioIdKind: string;
  /** ファイル名（拡張子を除く）が Feature の ID と一致すること */
  fileNameMatchesId?: boolean;
  minScenarios?: number;
  /** 各 Scenario に必要なステップの種類（Context / Action / Outcome） */
  requireStepTypes?: string[];
}

/** JSON の成果物（例: モックデータ） */
export interface JsonRule {
  id: string;
  title: string;
  subitem: string;
  /** glob */
  files: string;
  template?: string;
  /** 既定は 1 */
  minFiles?: number;
  /** 値をファイル名（拡張子を除く）と一致させるキー */
  nameKey?: string;
  /** 値（文字列か文字列の配列）のパスが存在することを検査するキー */
  pathKeys?: string[];
  /** オブジェクトのキーの集合を、表の列の値の集合とそろえる。file の {id} はファイル名（拡張子を除く） */
  keysMatch?: { key: string; file: string; section: string; column: string }[];
  /**
   * オブジェクトの各値（例: 状態ごとの表示データ）のキーの集合を、表の列の値とそろえる。
   * 列の値 `<名前>[].<項目>` は、値のキー `<名前>` が配列で、各要素のキーの集合が `<名前>` の項目の集合と同じこと
   */
  valuesMatch?: { key: string; file: string; section: string; column: string }[];
}

/** デザイントークンの必須の名前（トークンのパス。例: "color.background"）と型 */
export interface TokenName {
  name: string;
  type: string;
}

/** 配色の組: 前景と背景のトークンのパスと、コントラスト比の基準 */
export interface ContrastPair {
  foreground: string;
  background: string;
  /** 比の基準（例: 4.5 は 4.5:1）。基準以上で合格 */
  min: number;
}

/**
 * デザイントークン（Design Tokens Community Group の Format Module 2025.10 の JSON）。
 * 検査するファイル: files（必須）と、listedIn の表の列に書いたパスのファイル。
 * dark の条件が成り立てば、それぞれにダークモードのファイル（.dtcg.json を dark.suffix にしたもの）が要る
 */
export interface TokensRule {
  id: string;
  title: string;
  subitem: string;
  /** 必須のファイル（ルートからの相対パス） */
  files: string[];
  /** core の templates/ からの相対パス */
  template?: string;
  /** ダークモードのファイルのテンプレート */
  darkTemplate?: string;
  /** この表の列に書いたパスのファイルも検査する（例: デザイン方針の「案」の「トークン」） */
  listedIn?: { file: string; section: string; column: string };
  required: TokenName[];
  contrast?: ContrastPair[];
  dark?: {
    /** ダークモードのファイルの名前の末尾（例: ".dark.dtcg.json"）。元のファイルの ".dtcg.json" を置き換える */
    suffix: string;
    /** このセルの値が equals のときだけ要る */
    when: CellRef & { equals: string };
    /** ダークモードのファイルの必須の名前（型は required と同じ） */
    required: string[];
  };
}

/** OpenAPI の YAML。操作の x-ccsdd-id を定義、x-ccsdd-refs を参照として読む */
export interface OpenApiRule {
  id: string;
  title: string;
  subitem: string;
  path: string;
  template?: string;
  /** x-ccsdd-id の ID の種類（各操作にちょうど 1 つ） */
  idKind: string;
  /** x-ccsdd-refs に 1 つ以上要る ID の種類 */
  refKinds: string[];
  /** 全操作の responses に要るステータス（例: "500"） */
  requiredResponses?: string[];
}

export interface RecordRule extends ArtifactRule {
  path: string;
  /** 判定の値を持つフィールドのキー */
  decisionKey: string;
  /** 機械チェックの合格を前提とする判定の値 */
  decisionsRequiringPass: string[];
  /**
   * 段階を行わない判定の値（計画パスで省略にした段階。L469）。判定記録の判定がこのどれかなら、判定の検査は
   * 判定記録の記入欄・題・fields だけを検査し、段階の成果物・入力記録・ID と前の段階を検査しない
   */
  decisionsOmitted: string[];
  /** 「引き渡し物」に要るパス（段階の文書の「判定と引き渡し物」の表。docs/reference/process/gates.md の「判定記録」） */
  handoff: string[];
}

/**
 * 同じリポジトリの前の段階の検査（判定でだけ行う。例: 段階 9 の「前の段階」。L340）。
 * record: 判定記録 gates/gate-<stage>.md の判定が decisions のどれか。
 * passing: 各段階の完了条件の検査（判定記録を含む）に不合格が無い（再判定が要る段階が無い）
 */
export interface PreviousRule {
  record?: { stage: number; decisions: string[] };
  passing?: number[];
  /**
   * 他リポジトリの段階の判定記録（例: 段階 12 の段階 1〜6。L376）: 入力記録 file の「入力」が rows[].input の行の
   * 固定先のコミットに、rows[].stages の各段階の gates/gate-<n>.md があり、判定が decisions のどれか
   */
  pinned?: { file: string; rows: { input: string; stages: number[] }[]; decisions: string[] };
}

/**
 * 手順とデプロイの workflow の整合（段階 12 のリリース計画。L375）。file の節 section の表の行を、列 operation の値で
 * 起動（dispatch）・承認（approve）・疎通（smoke）に分け、workflow の YAML と照らす。workflow のパスは workflowFrom の列の
 * 値の中の `….yml` / `….yaml`（例: 8-7 のデプロイ手順の「workflow」）
 */
export interface WorkflowRule {
  id: string;
  title: string;
  subitem: string;
  file: string;
  section: string;
  columns: { operation: string; workflow: string; inputs: string; job: string };
  operations: { dispatch: string; approve: string; smoke: string };
  workflowFrom: ColumnRef;
  /** 起動の行の入力のうち、値を範囲の環境とそろえる入力の名前と、範囲の環境のセル（値が exempt なら比べない） */
  environment?: { input: string; cell: CellRef; exempt?: string[] };
}

/**
 * 判定の後の実施の記録（段階 12 のリリース記録。L377、L378）。file が無ければ検査しない。file の節 section の
 * 「項目」「値」の表の commit の行のコミットが HEAD の履歴にあり、そのコミットの record の判定が decisions のどれかで、
 * same の各行（この表の項目 → そのコミットのセル）が同じこと。runUrl の行の URL が、origin が GitHub なら
 * そのリポジトリの実行の URL であること
 */
export interface ReleaseRule {
  id: string;
  title: string;
  subitem: string;
  file: string;
  section: string;
  commit: string;
  runUrl?: string;
  record: { path: string; decisions: string[] };
  /** この表の項目 → 実施のコミットの文書のセル（例: 「環境」→ そのコミットの計画の範囲の「環境」） */
  same: { item: string; cell: CellRef }[];
  /** この表の項目 → 実施のコミットの入力記録 file の「入力」の行のコミット */
  inputs?: { item: string; file: string; input: string }[];
}

/**
 * 対策の案の選択と置き場（段階 11）。案の表の行を「脅威」と「案」で引き、判断が chosen の行の案の置き場を決める
 */
export interface CountermeasureRule {
  /** 案の表（例: 対策一覧の「対策」） */
  options: { file: string; section: string; threat: string; option: string; place: string };
  /**
   * 案の指摘の検査（小項目 subitem。L410）: 案の表の列 column の値が、脅威が scan の表の列（脅威）にあれば found のどれか、
   * 無ければ other であること（countermeasure.finding）。列が無い古い成果物と、scan の文書・節が無いときは検査しない。
   * found・other のどれでもない値は、表の allowedValues が報告する
   */
  finding?: {
    subitem: string;
    column: string;
    scan: { file: string; section: string; column: string };
    found: string[];
    other: string;
  };
  /** 判断の表（例: 判断記録の「判断」）と、案を選ぶ判断の値 */
  decisions: {
    file: string;
    section: string;
    threat: string;
    decision: string;
    option: string;
    chosen: string;
  };
  /**
   * 判断の検査（小項目 subitem）: 判断が chosen の行の案が、案の表の同じ脅威にあり（choice.missing）、
   * その置き場が unselectable でない（choice.unselectable）。finding があれば、その案の指摘が unselectableFindings でない
   * （choice.finding。L410）
   */
  choice: { subitem: string; unselectable: string[]; unselectableFindings?: string[] };
  /**
   * 記録の検査（小項目 subitem）: 表の判断が chosen で、選んだ案の置き場が exempt でない行の、
   * links の列（列名 → 正規表現）の値が合う（choice.link）
   */
  report?: {
    subitem: string;
    file: string;
    section: string;
    threat: string;
    decision: string;
    links: Record<string, string>;
    exempt: string[];
  };
  /**
   * 置き場のディレクトリの検査（判定でだけ。小項目 subitem）。選んだ案の置き場と places の値のうち、
   * dirs のどれかの直下（<親>/<名前>/）がリポジトリにあり（module.missing）、unlisted の直下の各ディレクトリが
   * そのどれかである（module.unlisted）。resource があれば、resource.in の値のファイルかディレクトリ（の .tf）に
   * resource.type のリソースがある（module.resource）
   */
  modules?: {
    subitem: string;
    dirs: string[];
    unlisted: string;
    places: ColumnRef[];
    resource?: { in: ColumnRef; type: string };
  };
}

/**
 * 脆弱性スキャンの除外のファイル（Trivy の .trivyignore.yaml）。各指摘の statement が idKind の ID で始まり、
 * 判断の表のその ID の行の値が allowed のどれかで、expired_at が expiry のセルと同じこと。ファイルが無ければ検査しない
 */
export interface IgnoreFileRule {
  id: string;
  title: string;
  subitem: string;
  path: string;
  idKind: string;
  decision: { file: string; section: string; key: string; column: string; allowed: string[] };
  expiry: CellRef;
}

/** rules/stage-<n>.json */
export interface StageRules {
  stage: number;
  gate: string;
  title: string;
  /** ID を検出するファイルの glob */
  scan: string[];
  inputs?: InputsRule[];
  scopes?: Record<string, ScopeRule>;
  artifacts: ArtifactRule[];
  json?: JsonRule[];
  tokens?: TokensRule[];
  openapi?: OpenApiRule[];
  generated?: GeneratedRule[];
  definitions: DefinitionRule[];
  coverage?: CoverageRule[];
  consistency?: ConsistencyRule[];
  gherkin?: GherkinRule[];
  previous?: PreviousRule;
  countermeasures?: CountermeasureRule;
  ignoreFile?: IgnoreFileRule;
  workflow?: WorkflowRule;
  release?: ReleaseRule;
  record: RecordRule;
}

export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
}

export type CheckStatus = "pass" | "fail" | "skip";

export interface CheckResult {
  id: string;
  title: string;
  /** 成果物・判定記録の検査が対応する小項目（ID の検査には無い） */
  subitem?: string;
  target?: string;
  status: CheckStatus;
  reason?: string;
  findings: Finding[];
}

export interface GateResult {
  schemaVersion: 1;
  tool: { name: string; version: string };
  stage: number;
  gate: string;
  title: string;
  /** pr-body は --pr-body の結果（標準出力にだけ出し、ファイルに書かない） */
  mode: "artifacts" | "record" | "pr-body";
  checkedAt: string;
  commit: string | null;
  dirty: boolean | null;
  rules: string;
  /** --subitem で検査を絞った小項目 */
  subitem?: string;
  /**
   * 合否。record では、判定が decisionsRequiringPass でなければ判定記録の検査だけで決める
   * （decisionsOmitted なら、成果物を検査せずに判定記録の検査だけで決める）
   */
  passed: boolean;
  /** 判定記録を除く検査の合否 */
  artifactsPassed: boolean;
  /** 判定記録の判定の値（record で読めたときだけ） */
  decision: string | null;
  summary: { checks: number; failed: number; skipped: number; errors: number; warnings: number };
  checks: CheckResult[];
  ids: Record<string, string[]>;
}

/** 完了条件の読み込み・引数の誤り。終了コード 2 で返す */
export class ConfigError extends Error {
  override name = "ConfigError";
}
