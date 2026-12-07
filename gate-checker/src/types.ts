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
  /** 表を置かず、節の本文をこれらの語のどれかで始めてもよい（例: 「該当なし」） */
  none?: string[];
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
}

export interface FieldRule {
  /** 「- キー: 値」のキー */
  key: string;
  oneOf?: string[];
  /** 値に一致する正規表現 */
  pattern?: string;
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
  /** この節に書いたパスが存在すること（参照元の節） */
  sourceSection?: string;
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
}

/** ID の定義場所。files に一致するファイルの定義位置にある ID を定義とみなす */
export interface DefinitionRule {
  kind: string;
  files: string[];
  /** "inputs" なら、files を入力記録の固定先の中で探す */
  from?: "inputs";
}

/** 段階が使う入力記録（docs/gates.md の「入力記録」） */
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
  /** 行の値による絞り込み: 列 column の値が equals の行だけ */
  where?: { column: string; equals: string };
  /** 行の参照による絞り込み: 列 column に、集合 scope の ID がある行だけ */
  referencing?: { column: string; scope: string };
  /** 子の ID: 集合 childrenOf の各 ID の子（「<親の ID>-」で始まる、定義された ID） */
  childrenOf?: string;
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
  /** referencedIn の参照を、この列（Markdown の表の見出し）のセルの中に限る */
  inColumn?: string;
  /** 定義された各 ID の定義範囲（表の行、見出しの節、Feature）に、これらの種類の ID があること */
  contextReferences?: string[];
  /** 各 ID に、この glob に一致し、名前（拡張子を除く）がその ID のファイルがあること */
  files?: string;
  severity?: Severity;
  /** 判定でだけ行い、--subitem では行わない */
  gateOnly?: boolean;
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
  openapi?: OpenApiRule[];
  definitions: DefinitionRule[];
  coverage?: CoverageRule[];
  consistency?: ConsistencyRule[];
  gherkin?: GherkinRule[];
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
  /** 合否。record では、判定が decisionsRequiringPass でなければ判定記録の検査だけで決める */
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
