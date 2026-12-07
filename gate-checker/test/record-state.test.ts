// 判定記録の状態（--record-state。L220）を、一時の git リポジトリで確かめる。
// origin/main は git update-ref で置く（取得はしない）。

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../src/cli.ts";
import { runGit } from "../src/git.ts";
import { recordState } from "../src/record-state.ts";
import { cleanup, tempDir, write } from "./helpers.ts";

afterEach(cleanup);

function sh(root: string, args: string[]): string {
  const r = runGit(root, ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);
  if (!r.ok) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.toString("utf8").trim();
}

function commitAll(root: string, message: string): void {
  sh(root, ["add", "-A"]);
  sh(root, ["commit", "-q", "--allow-empty", "-m", message]);
}

/** main に判定記録の有無を決めてコミットし、そのコミットを origin/main にして、作業ブランチ stage-2 に移る */
function repo(onMain: boolean): string {
  const root = tempDir();
  sh(root, ["init", "-q", "-b", "main"]);
  sh(root, ["config", "core.autocrlf", "false"]);
  write(root, "README.md", "product\n");
  if (onMain) write(root, "gates/gate-2.md", "# GATE-2: UX 承認\n");
  commitAll(root, "main");
  sh(root, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  sh(root, ["switch", "-q", "-c", "stage-2"]);
  return root;
}

function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("recordState", () => {
  it("none: どちらにも無い", () => {
    const root = repo(false);
    commitAll(root, "docs");
    expect(recordState(root, 2)).toBe("none");
  });

  it("merged: origin/main にあり、作業ブランチで変えていない（ほかのファイルの変更は見ない）", () => {
    const root = repo(true);
    write(root, "docs/02-ux/personas.md", "# ペルソナ\n");
    commitAll(root, "docs");
    expect(recordState(root, 2)).toBe("merged");
  });

  it("changed: 作業ブランチで作った", () => {
    const root = repo(false);
    write(root, "gates/gate-2.md", "# GATE-2: UX 承認\n");
    commitAll(root, "gate");
    expect(recordState(root, 2)).toBe("changed");
  });

  it("changed: 作業ブランチで変えた", () => {
    const root = repo(true);
    write(root, "gates/gate-2.md", "# GATE-2: UX 承認\n\n- 判定: Go\n");
    commitAll(root, "gate");
    expect(recordState(root, 2)).toBe("changed");
  });

  it("removed: origin/main にあり、作業ブランチで消した", () => {
    const root = repo(true);
    sh(root, ["rm", "-q", "gates/gate-2.md"]);
    commitAll(root, "rm");
    expect(recordState(root, 2)).toBe("removed");
  });

  it("コミットしていない変更は見ない（HEAD と比べる）", () => {
    const root = repo(true);
    write(root, "gates/gate-2.md", "# GATE-2: 書きかけ\n");
    expect(recordState(root, 2)).toBe("merged");
  });

  it("ほかの段階の判定記録は見ない", () => {
    const root = repo(true);
    expect(recordState(root, 3)).toBe("none");
  });

  it("--root がサブディレクトリでも、リポジトリのルートの判定記録を見ない（--root の下の gates/）", () => {
    const root = repo(true);
    mkdirSync(join(root, "sub"));
    write(root, "sub/gates/gate-2.md", "# GATE-2\n");
    commitAll(root, "sub");
    expect(recordState(join(root, "sub"), 2)).toBe("changed");
  });
});

describe("main --record-state", () => {
  it("状態の語を 1 行で出し、終了コード 0", () => {
    const root = repo(true);
    write(root, "gates/gate-2.md", "# GATE-2: やり直し\n");
    commitAll(root, "gate");
    expect(run(["--stage", "2", "--root", root, "--record-state"])).toEqual({
      code: 0,
      out: "changed",
      err: "",
    });
  });

  it("origin/main が無ければ 2", () => {
    const root = repo(true);
    sh(root, ["update-ref", "-d", "refs/remotes/origin/main"]);
    const r = run(["--stage", "2", "--root", root, "--record-state"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("origin/main がありません");
  });

  it("git のリポジトリでなければ 2", () => {
    const r = run(["--stage", "2", "--root", tempDir(), "--record-state"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("git のリポジトリではありません");
  });

  it("--stage が無ければ 2", () => {
    expect(run(["--record-state", "--root", repo(true)]).code).toBe(2);
  });

  it.each([["--record"], ["--no-write"], ["--json"], ["--subitem", "2-1"]])(
    "%s と併せると 2",
    (...extra) => {
      const r = run(["--stage", "2", "--root", repo(true), "--record-state", ...extra]);
      expect(r.code).toBe(2);
      expect(r.err).toContain("--record-state は --stage と --root とだけ使います");
    },
  );

  it("--pr-check と併せると 2", () => {
    const r = run(["--pr-check", "--base", "HEAD", "--root", repo(true), "--record-state"]);
    expect(r.code).toBe(2);
  });
});
