// 判定記録の状態（--record-state。L220）: origin/main と HEAD の gates/gate-<n>.md を比べ、1 語で返す。
// 取得（git fetch）はしない。判定の skill が先に git fetch --prune origin を行う。

import { git, gitTop, hasCommit } from "./git.js";
import { ConfigError } from "./types.js";

/** none: どちらにも無い、merged: origin/main にあり HEAD と同じ、changed: HEAD にあり origin/main に無いか違う、removed: origin/main にあり HEAD に無い */
export type RecordState = "none" | "merged" | "changed" | "removed";

export const MAIN_REF = "origin/main";

/** rev の path のファイルの blob（無ければ null） */
function blobOf(top: string, rev: string, path: string): string | null {
  return git(top, ["rev-parse", "--verify", "--quiet", `${rev}:${path}`]);
}

export function recordState(root: string, stage: number): RecordState {
  const top = gitTop(root);
  if (top === null) throw new ConfigError(`git のリポジトリではありません: ${root}`);
  if (!hasCommit(top, "HEAD")) throw new ConfigError("HEAD のコミットがありません");
  if (!hasCommit(top, MAIN_REF)) {
    throw new ConfigError(`${MAIN_REF} がありません（先に git fetch --prune origin を行う）`);
  }
  const prefix = git(root, ["rev-parse", "--show-prefix"]) ?? "";
  const path = `${prefix}gates/gate-${stage}.md`;
  const main = blobOf(top, MAIN_REF, path);
  const head = blobOf(top, "HEAD", path);
  if (main === null) return head === null ? "none" : "changed";
  if (head === null) return "removed";
  return head === main ? "merged" : "changed";
}
