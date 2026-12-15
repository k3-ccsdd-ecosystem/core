#!/usr/bin/env node
// AWS Price List の公開ファイル（認証の要らない一括のファイル）から、条件に合う単価の行を取り出す（L359）。
// 製品リポジトリには .ccsdd/scripts/aws-price.mjs として配る（infra だけ）。node の組み込みだけを使う。
//
// 使い方: node .ccsdd/scripts/aws-price.mjs <サービスコード> <リージョンコード> [<条件> …] [--match <条件> …] …
//   条件: <列名>=<値>（値が一致）か <列名>~<値>（値を含む）。列名は CSV の列名（例: TermType、Instance Type、usageType）
//   --match で条件のまとまりを区切る。1 回の起動で複数のまとまりを渡すと、大きなファイルを 1 回だけ読む
//   条件を渡さなければ、CSV の列名の一覧だけを出す（CSV の先頭だけを読む）
//   例: node .ccsdd/scripts/aws-price.mjs AmazonEC2 ap-northeast-1 \
//         --match "TermType=OnDemand" "Instance Type=t3.micro" "Operating System=Linux" "Tenancy=Shared" \
//                 "Pre Installed S/W=NA" "CapacityStatus=Used" \
//         --match "TermType=OnDemand" "usageType=APN1-EBS:VolumeUsage.gp3"
//
// 宛先は https://pricing.us-east-1.amazonaws.com に固定し、ほかのホストへのリダイレクトに従わない。サービスコードと
// リージョンコードは、索引（offers/v1.0/aws/index.json と <サービスコード>/current/region_index.json）で確かめる。
// CSV（<サービスコード>/current/<リージョンコード>/index.csv）は保存せずに 1 行ずつ読み、条件に合う行だけを出す。
// 出力: 標準出力に 1 つの JSON（ファイルの URL、版、公開日、まとまりごとの行）。1 か月の金額は計算しない
// 終了コード: 0 成功（合う行が無いまとまりも 0）、1 取得か形式の誤り、2 引数の誤り（索引に無いコード、CSV に無い列名を含む）

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** 取得先のオリジン（固定） */
export const ORIGIN = "https://pricing.us-east-1.amazonaws.com";
const OFFERS = "/offers/v1.0/aws";
/** まとまりごとに出す行の上限（合った行の数は matched に出す） */
export const MAX_ROWS = 50;
const MAX_REDIRECTS = 3;
/** サービスコードとリージョンコードの形（パスに入れるため、英数字とハイフンだけ） */
const CODE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;
/** 出す列（CSV の列名 → 出力のキー）。無い列は出さない */
const OUTPUT_COLUMNS = [
  ["SKU", "sku"],
  ["TermType", "termType"],
  ["PriceDescription", "description"],
  ["Unit", "unit"],
  ["PricePerUnit", "pricePerUnit"],
  ["Currency", "currency"],
  ["StartingRange", "startingRange"],
  ["EndingRange", "endingRange"],
  ["usageType", "usageType"],
  ["operation", "operation"],
];

/** 引数の誤り（終了コード 2） */
export class UsageError extends Error {
  name = "UsageError";
}

/** 索引の URL と CSV の URL */
export function urls(service, region) {
  for (const [name, code] of [
    ["サービスコード", service],
    ["リージョンコード", region],
  ]) {
    if (typeof code !== "string" || !CODE.test(code)) {
      throw new UsageError(`${name}「${code ?? ""}」は英数字とハイフンだけの形にします`);
    }
  }
  return {
    offers: `${ORIGIN}${OFFERS}/index.json`,
    regions: `${ORIGIN}${OFFERS}/${service}/current/region_index.json`,
    csv: `${ORIGIN}${OFFERS}/${service}/current/${region}/index.csv`,
  };
}

/** 1 つの条件（<列名>=<値> か <列名>~<値>） */
export function parseCondition(text) {
  const m = /^([^=~]+)([=~])(.*)$/s.exec(text);
  if (!m || m[1].trim() === "" || m[3] === "") {
    throw new UsageError(`条件「${text}」は <列名>=<値> か <列名>~<値> の形にします`);
  }
  return { column: m[1].trim(), op: m[2] === "=" ? "equals" : "contains", value: m[3] };
}

/** 引数 → サービスコード、リージョンコード、条件のまとまり */
export function parseArgs(argv) {
  const [service, region, ...rest] = argv;
  if (service === undefined || region === undefined) {
    throw new UsageError(
      "使い方: aws-price.mjs <サービスコード> <リージョンコード> [<列名>=<値> …] [--match <列名>=<値> …] …",
    );
  }
  urls(service, region);
  const groups = [];
  let current;
  for (const arg of rest) {
    if (arg === "--match") {
      current = [];
      groups.push(current);
      continue;
    }
    if (current === undefined) {
      current = [];
      groups.push(current);
    }
    current.push(parseCondition(arg));
  }
  if (groups.some((g) => g.length === 0)) throw new UsageError("--match の後に条件がありません");
  return { service, region, groups };
}

/** 固定のオリジンだけを取得する。リダイレクトは同じオリジンの中だけで、MAX_REDIRECTS 回まで従う */
export async function get(url, fetchImpl = fetch) {
  let target = new URL(url);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (target.origin !== ORIGIN) {
      throw new Error(`宛先 ${target.origin} は ${ORIGIN} ではないため取得しません`);
    }
    const res = await fetchImpl(target.href, {
      redirect: "manual",
      headers: { "user-agent": "ccsdd-aws-price" },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel();
      if (!location) throw new Error(`${target.href} がリダイレクトの先を返しません`);
      target = new URL(location, target);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`${target.href} の取得に失敗しました（HTTP ${res.status}）`);
    }
    return res;
  }
  throw new Error(`${url} のリダイレクトが ${MAX_REDIRECTS} 回を超えました`);
}

/** CSV の 1 レコード（改行を除いたもの）を欄に分ける。"…" の中の , と "" を扱う */
export function parseCsvRecord(text) {
  const fields = [];
  let i = 0;
  for (;;) {
    if (text.charCodeAt(i) === 34) {
      let value = "";
      let j = i + 1;
      for (;;) {
        const q = text.indexOf('"', j);
        if (q < 0) {
          value += text.slice(j);
          j = text.length;
          break;
        }
        value += text.slice(j, q);
        if (text.charCodeAt(q + 1) === 34) {
          value += '"';
          j = q + 2;
          continue;
        }
        j = q + 1;
        break;
      }
      fields.push(value);
      const comma = text.indexOf(",", j);
      if (comma < 0) return fields;
      i = comma + 1;
    } else {
      const comma = text.indexOf(",", i);
      if (comma < 0) {
        fields.push(text.slice(i));
        return fields;
      }
      fields.push(text.slice(i, comma));
      i = comma + 1;
    }
  }
}

const countQuotes = (s) => {
  let n = 0;
  for (let i = s.indexOf('"'); i >= 0; i = s.indexOf('"', i + 1)) n++;
  return n;
};

/** 文字列の塊の列 → CSV のレコード（生の文字列）。"…" の中の改行はレコードを分けない */
export async function* records(chunks) {
  const trim = (s) => (s.endsWith("\r") ? s.slice(0, -1) : s);
  /** 途中のレコード（"…" の中で改行したもの）。無ければ undefined */
  let pending;
  let open = false;
  let buffer = "";
  for await (const chunk of chunks) {
    buffer += chunk;
    let start = 0;
    for (let nl = buffer.indexOf("\n", start); nl >= 0; nl = buffer.indexOf("\n", start)) {
      const line = buffer.slice(start, nl);
      start = nl + 1;
      pending = pending === undefined ? line : `${pending}\n${line}`;
      if (countQuotes(line) % 2 === 1) open = !open;
      if (open) continue;
      yield trim(pending);
      pending = undefined;
    }
    buffer = buffer.slice(start);
  }
  if (pending !== undefined) yield trim(`${pending}\n${buffer}`);
  else if (buffer !== "") yield trim(buffer);
}

/**
 * CSV のレコードの列を読み、メタデータ（先頭の「<名前>,<値>」の行）と、条件のまとまりごとに合う行を返す。
 * groups が空なら、列名を読んだところで止める
 */
export async function scan(recordIter, groups) {
  const meta = {};
  let header;
  let resolved = [];
  const results = groups.map((conditions) => ({ conditions, matched: 0, rows: [] }));
  let rowsRead = 0;
  for await (const record of recordIter) {
    if (header === undefined) {
      const fields = parseCsvRecord(record);
      if (fields[0] === "SKU") {
        header = fields;
        if (groups.length === 0) break;
        const missing = [
          ...new Set(
            groups
              .flat()
              .map((c) => c.column)
              .filter((c) => !header.includes(c)),
          ),
        ];
        if (missing.length > 0) {
          throw new UsageError(
            `CSV に無い列名: ${missing.join("、")}（列名: ${header.join("、")}）`,
          );
        }
        resolved = groups.map((g) => g.map((c) => ({ ...c, index: header.indexOf(c.column) })));
        continue;
      }
      if (fields[0] !== undefined && fields[0] !== "") meta[fields[0]] = fields[1] ?? "";
      continue;
    }
    rowsRead++;
    let fields;
    for (let g = 0; g < resolved.length; g++) {
      const conditions = resolved[g];
      // 生の文字列に値が無い行は、欄に分けずに飛ばす（大きなファイルを速く読むため）
      if (!conditions.every((c) => c.value.includes('"') || record.includes(c.value))) continue;
      fields ??= parseCsvRecord(record);
      const ok = conditions.every((c) => {
        const v = fields[c.index] ?? "";
        return c.op === "equals" ? v === c.value : v.includes(c.value);
      });
      if (!ok) continue;
      const result = results[g];
      result.matched++;
      if (result.rows.length >= MAX_ROWS) continue;
      const row = {};
      for (const [column, key] of OUTPUT_COLUMNS) {
        const i = header.indexOf(column);
        if (i >= 0) row[key] = fields[i] ?? "";
      }
      result.rows.push(row);
    }
  }
  if (header === undefined) throw new Error("CSV に列名の行（SKU で始まる行）がありません");
  return { meta, columns: header, groups: results, rowsRead };
}

/** 取得と照合の全体。出力の JSON にするオブジェクトを返す */
export async function run(argv, fetchImpl = fetch) {
  const { service, region, groups } = parseArgs(argv);
  const u = urls(service, region);
  const offers = (await (await get(u.offers, fetchImpl)).json())?.offers ?? {};
  if (!Object.hasOwn(offers, service)) {
    const near = Object.keys(offers).filter((k) => k.toLowerCase().includes(service.toLowerCase()));
    throw new UsageError(
      `サービスコード ${service} が索引にありません${near.length > 0 ? `（近いもの: ${near.join("、")}）` : ""}`,
    );
  }
  const regions = (await (await get(u.regions, fetchImpl)).json())?.regions ?? {};
  if (!Object.hasOwn(regions, region)) {
    throw new UsageError(
      `リージョンコード ${region} が ${service} の索引にありません（索引のリージョンコード: ${Object.keys(regions).join("、")}）`,
    );
  }
  const started = Date.now();
  const res = await get(u.csv, fetchImpl);
  if (!res.body) throw new Error(`${u.csv} の本文がありません`);
  const text = res.body.pipeThrough(new TextDecoderStream());
  const conditions = groups.map((g) =>
    g.map((c) => ({ column: c.column, op: c.op, value: c.value })),
  );
  const { meta, columns, groups: found, rowsRead } = await scan(records(text), conditions);
  const out = {
    service,
    region,
    url: u.csv,
    version: meta.Version ?? null,
    publicationDate: meta["Publication Date"] ?? null,
  };
  if (groups.length === 0) return { ...out, columns };
  return {
    ...out,
    rowsRead,
    elapsedMs: Date.now() - started,
    groups: found.map((g) => ({
      conditions: g.conditions.map((c) => `${c.column}${c.op === "equals" ? "=" : "~"}${c.value}`),
      matched: g.matched,
      truncated: g.matched > g.rows.length,
      rows: g.rows,
    })),
  };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invoked) {
  try {
    const out = await run(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } catch (e) {
    process.stderr.write(`aws-price: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = e instanceof UsageError ? 2 : 1;
  }
}
