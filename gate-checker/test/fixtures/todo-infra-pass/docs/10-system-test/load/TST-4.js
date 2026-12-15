// 試験のフィクスチャ: gate-checker はスクリプトがあることだけを確かめる
import { check } from "k6";
import http from "k6/http";

export const options = {
  scenarios: {
    list: {
      executor: "constant-arrival-rate",
      rate: 5,
      timeUnit: "1s",
      // totalDuration（duration と gracefulStop の和）を時間の上限 1 分以下にする
      duration: "50s",
      gracefulStop: "10s",
      preAllocatedVUs: 5,
      maxVUs: 5,
    },
  },
  thresholds: {
    "checks{tst:TST-4}": ["rate==1"],
    http_reqs: [{ threshold: "count<=600", abortOnFail: true }],
  },
};

export default function () {
  const res = http.get(`${__ENV.BE_URL}/todos`, { tags: { tst: "TST-4" } });
  check(res, { "一覧が 200": (r) => r.status === 200 }, { tst: "TST-4" });
}
