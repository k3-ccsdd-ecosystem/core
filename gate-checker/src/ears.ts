// 要件の文の EARS の型（docs/reference/process/gates.md の「EARS の型」）。
// 文を最初の読点で区切り、前の部分の終わり（とき、間、場合、は）で型を決め、残りを `<主語>は、<応答>こと。` と照らす。

export type EarsType = "常時" | "イベント" | "状態" | "異常";

/** 条件の部分の終わりの語と型 */
const CONDITIONS: [string, EarsType][] = [
  ["とき", "イベント"],
  ["間", "状態"],
  ["場合", "異常"],
];

const END = "こと。";

export type EarsResult = { ok: true; type: EarsType } | { ok: false; reason: string };

/** 値が EARS の 4 つの型のどれかに合うか。合わなければ理由を返す */
export function checkEars(value: string): EarsResult {
  const text = value.trim();
  const fail = (reason: string): EarsResult => ({ ok: false, reason });
  if (text === "") return fail("文がありません");
  if (!text.endsWith(END)) return fail("文が「こと。」で終わっていません");
  if (text.indexOf("。") !== text.length - 1)
    return fail("「。」が文の末尾の 1 つだけではありません");
  const comma = text.indexOf("、");
  if (comma < 0) return fail("読点（、）がありません");
  const head = text.slice(0, comma).trim();
  const rest = text.slice(comma + 1);
  if (head.endsWith("は")) {
    return subjectOk(head) ? response(rest, "常時") : fail("主語がありません");
  }
  const condition = CONDITIONS.find(([word]) => head.endsWith(word));
  if (!condition) {
    return fail(
      "最初の読点の前が「とき」「間」「場合」「は」のどれでも終わっていません（条件と主語には読点を入れない）",
    );
  }
  const [word, type] = condition;
  if (head.slice(0, -word.length).trim() === "")
    return fail(`「${word}」の前に${type}の条件がありません`);
  const next = rest.indexOf("、");
  const subject = next < 0 ? "" : rest.slice(0, next).trim();
  if (!subject.endsWith("は") || !subjectOk(subject)) {
    return fail("条件の後に「<主語>は、」がありません（主語には読点を入れない）");
  }
  return response(rest.slice(next + 1), type);
}

const subjectOk = (subject: string) => subject.slice(0, -1).trim() !== "";

function response(rest: string, type: EarsType): EarsResult {
  return rest.slice(0, -END.length).trim() === ""
    ? { ok: false, reason: "「こと。」の前に応答がありません" }
    : { ok: true, type };
}
