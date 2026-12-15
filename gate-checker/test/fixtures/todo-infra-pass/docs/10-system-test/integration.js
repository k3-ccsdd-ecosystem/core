// 試験のフィクスチャ: gate-checker はスクリプトがあることだけを確かめる
import { check } from "k6";
import http from "k6/http";

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    "checks{tst:TST-1}": ["rate==1"],
    "checks{tst:TST-2}": ["rate==1"],
    "checks{tst:TST-3}": ["rate==1"],
  },
};

export default function () {
  const res = http.get(__ENV.FE_URL, { tags: { tst: "TST-1" } });
  check(res, { "FE が HTML を返す": (r) => r.status === 200 }, { tst: "TST-1" });
}
