// 単価の取得（scripts/aws-price.mjs。L359）。ネットワークに出ず、見本の索引と CSV を返す fetch で確かめる。

import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORE_ROOT } from "../../gate-checker/test/helpers.ts";

interface Row {
  sku: string;
  termType: string;
  description: string;
  unit: string;
  pricePerUnit: string;
  startingRange: string;
  endingRange: string;
  usageType: string;
}
interface Output {
  service: string;
  region: string;
  url: string;
  version: string | null;
  publicationDate: string | null;
  columns?: string[];
  rowsRead?: number;
  groups?: { conditions: string[]; matched: number; truncated: boolean; rows: Row[] }[];
}
type FetchImpl = (url: string, init?: RequestInit) => Promise<Response>;
interface AwsPrice {
  ORIGIN: string;
  MAX_ROWS: number;
  UsageError: new (message: string) => Error;
  parseArgs(argv: string[]): {
    service: string;
    region: string;
    groups: { column: string; op: string; value: string }[][];
  };
  parseCsvRecord(text: string): string[];
  records(chunks: AsyncIterable<string> | Iterable<string>): AsyncGenerator<string>;
  get(url: string, fetchImpl: FetchImpl): Promise<Response>;
  run(argv: string[], fetchImpl: FetchImpl): Promise<Output>;
}

const SCRIPT = join(CORE_ROOT, "scripts", "aws-price.mjs");
// 型の無い .mjs を読むため、パスを変数にして読み込む
const modulePath = "../aws-price.mjs";
const m = (await import(modulePath)) as AwsPrice;

const BASE = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws";
const CSV = [
  '"FormatVersion","v1.0"',
  '"Disclaimer","This pricing list is for informational purposes only."',
  '"Publication Date","2026-12-01T00:00:00Z"',
  '"Version","20261201000000"',
  '"OfferCode","AmazonEC2"',
  '"SKU","OfferTermCode","RateCode","TermType","PriceDescription","EffectiveDate","StartingRange","EndingRange","Unit","PricePerUnit","Currency","Instance Type","Operating System","usageType","operation"',
  '"AAA","JRTCKXETXF","AAA.JRTCKXETXF.6YS6EN2CT7","OnDemand","$0.0136 per On Demand Linux t3.micro Instance Hour","2026-12-01","0","Inf","Hrs","0.0136000000","USD","t3.micro","Linux","APN1-BoxUsage:t3.micro","RunInstances"',
  '"BBB","JRTCKXETXF","BBB.JRTCKXETXF.6YS6EN2CT7","OnDemand","$0.0272 per On Demand Linux t3.small Instance Hour","2026-12-01","0","Inf","Hrs","0.0272000000","USD","t3.small","Linux","APN1-BoxUsage:t3.small","RunInstances"',
  '"CCC","4NA7Y494T4","CCC.4NA7Y494T4.6YS6EN2CT7","Reserved","USD 0.0 per Linux t3.micro","2026-12-01","0","Inf","Hrs","0.0085000000","USD","t3.micro","Linux","APN1-BoxUsage:t3.micro","RunInstances"',
  // 説明に , と "" と改行を含む行
  '"DDD","JRTCKXETXF","DDD.JRTCKXETXF.6YS6EN2CT7","OnDemand","$0.096 per GB-month of ""gp3"", provisioned',
  'storage","2026-12-01","0","Inf","GB-Mo","0.0960000000","USD","","","APN1-EBS:VolumeUsage.gp3",""',
  '"EEE","JRTCKXETXF","EEE.JRTCKXETXF.6YS6EN2CT7","OnDemand","$0.114 per GB - first 10 TB","2026-12-01","0","10240","GB","0.1140000000","USD","","","APN1-DataTransfer-Out-Bytes",""',
  "",
].join("\r\n");

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

/** 見本の索引と CSV を返す fetch。呼ばれた URL を記録する */
function fakeFetch(overrides: Record<string, () => Response> = {}) {
  const calls: { url: string; redirect: string | undefined }[] = [];
  const impl: FetchImpl = async (url, init) => {
    calls.push({ url, redirect: init?.redirect });
    const override = overrides[url];
    if (override) return override();
    if (url === `${BASE}/index.json`) return json({ offers: { AmazonEC2: {}, AmazonS3: {} } });
    if (url === `${BASE}/AmazonEC2/current/region_index.json`) {
      return json({ regions: { "ap-northeast-1": {}, "us-east-1": {} } });
    }
    if (url === `${BASE}/AmazonEC2/current/ap-northeast-1/index.csv`) return new Response(CSV);
    return new Response("not found", { status: 404 });
  };
  return { impl, calls };
}

describe("引数", () => {
  it("--match で条件のまとまりを分け、最初の --match の前の条件も 1 つのまとまりにする", () => {
    expect(
      m.parseArgs(["AmazonEC2", "ap-northeast-1", "TermType=OnDemand", "--match", "usageType~gp3"]),
    ).toEqual({
      service: "AmazonEC2",
      region: "ap-northeast-1",
      groups: [
        [{ column: "TermType", op: "equals", value: "OnDemand" }],
        [{ column: "usageType", op: "contains", value: "gp3" }],
      ],
    });
  });

  it("列名に空白と / を含められ、値に = を含められる", () => {
    expect(m.parseArgs(["AmazonEC2", "ap-northeast-1", "Pre Installed S/W=a=b"]).groups).toEqual([
      [{ column: "Pre Installed S/W", op: "equals", value: "a=b" }],
    ]);
  });

  it.each([
    [["AmazonEC2"], /使い方/],
    [["AmazonEC2", "../x"], /リージョンコード/],
    [["Amazon EC2", "ap-northeast-1"], /サービスコード/],
    [["AmazonEC2", "ap-northeast-1", "TermType"], /条件「TermType」/],
    [["AmazonEC2", "ap-northeast-1", "=x"], /条件/],
    [["AmazonEC2", "ap-northeast-1", "--match"], /--match の後に条件/],
  ])("誤った引数は引数の誤り: %j", (argv, message) => {
    expect(() => m.parseArgs(argv)).toThrow(m.UsageError);
    expect(() => m.parseArgs(argv)).toThrow(message);
  });
});

describe("CSV の読み方", () => {
  it('欄の , と "" を扱い、末尾の空の欄を残す', () => {
    expect(m.parseCsvRecord('"a,b","c""d",e,')).toEqual(["a,b", 'c"d', "e", ""]);
    expect(m.parseCsvRecord("")).toEqual([""]);
  });

  it('レコードを塊の境目と "…" の中の改行をまたいで組み立て、行末の \\r を外す', async () => {
    const out: string[] = [];
    for await (const r of m.records(['"a","b\r\n', 'c"\r\n"d', '","e"\r\n"f"'])) out.push(r);
    expect(out).toEqual(['"a","b\r\nc"', '"d","e"', '"f"']);
  });
});

describe("取得と照合（見本の索引と CSV）", () => {
  it("索引でコードを確かめ、CSV の条件に合う行と、版と公開日を出す", async () => {
    const { impl, calls } = fakeFetch();
    const out = await m.run(
      [
        "AmazonEC2",
        "ap-northeast-1",
        "--match",
        "TermType=OnDemand",
        "Instance Type=t3.micro",
        "--match",
        "usageType=APN1-EBS:VolumeUsage.gp3",
        "--match",
        "usageType~DataTransfer-Out",
        "--match",
        "Instance Type=m5.large",
      ],
      impl,
    );
    expect(calls.map((c) => c.url)).toEqual([
      `${BASE}/index.json`,
      `${BASE}/AmazonEC2/current/region_index.json`,
      `${BASE}/AmazonEC2/current/ap-northeast-1/index.csv`,
    ]);
    expect(calls.every((c) => c.redirect === "manual")).toBe(true);
    expect(out).toMatchObject({
      service: "AmazonEC2",
      region: "ap-northeast-1",
      url: `${BASE}/AmazonEC2/current/ap-northeast-1/index.csv`,
      version: "20261201000000",
      publicationDate: "2026-12-01T00:00:00Z",
      rowsRead: 5,
    });
    const groups = out.groups ?? [];
    expect(groups.map((g) => [g.conditions, g.matched, g.rows.map((r) => r.sku)])).toEqual([
      [["TermType=OnDemand", "Instance Type=t3.micro"], 1, ["AAA"]],
      [["usageType=APN1-EBS:VolumeUsage.gp3"], 1, ["DDD"]],
      [["usageType~DataTransfer-Out"], 1, ["EEE"]],
      [["Instance Type=m5.large"], 0, []],
    ]);
    expect(groups[0]?.rows[0]).toEqual({
      sku: "AAA",
      termType: "OnDemand",
      description: "$0.0136 per On Demand Linux t3.micro Instance Hour",
      unit: "Hrs",
      pricePerUnit: "0.0136000000",
      currency: "USD",
      startingRange: "0",
      endingRange: "Inf",
      usageType: "APN1-BoxUsage:t3.micro",
      operation: "RunInstances",
    });
    expect(groups[1]?.rows[0]?.description).toBe(
      '$0.096 per GB-month of "gp3", provisioned\r\nstorage',
    );
    expect(groups[2]?.rows[0]).toMatchObject({ startingRange: "0", endingRange: "10240" });
  });

  it("条件が無ければ、列名の一覧だけを出す", async () => {
    const out = await m.run(["AmazonEC2", "ap-northeast-1"], fakeFetch().impl);
    expect(out.columns?.slice(0, 4)).toEqual(["SKU", "OfferTermCode", "RateCode", "TermType"]);
    expect(out.groups).toBeUndefined();
  });

  it("行の数は上限まで出し、合った数と切り詰めを出す", async () => {
    const many = [
      ...CSV.split("\r\n").slice(0, 6),
      ...Array.from(
        { length: m.MAX_ROWS + 3 },
        (_, i) =>
          `"S${i}","t","r","OnDemand","d","2026-12-01","0","Inf","Hrs","1","USD","t3.micro","Linux","u","o"`,
      ),
    ].join("\n");
    const { impl } = fakeFetch({
      [`${BASE}/AmazonEC2/current/ap-northeast-1/index.csv`]: () => new Response(many),
    });
    const out = await m.run(["AmazonEC2", "ap-northeast-1", "TermType=OnDemand"], impl);
    expect(out.groups?.[0]).toMatchObject({ matched: m.MAX_ROWS + 3, truncated: true });
    expect(out.groups?.[0]?.rows).toHaveLength(m.MAX_ROWS);
  });

  it.each([
    [
      ["AmazonEc2", "ap-northeast-1", "TermType=OnDemand"],
      /サービスコード AmazonEc2 が索引にありません（近いもの: AmazonEC2）/,
    ],
    [
      ["AmazonEC2", "aws-other", "TermType=OnDemand"],
      /リージョンコード aws-other が AmazonEC2 の索引にありません/,
    ],
    [["AmazonEC2", "ap-northeast-1", "Instance=t3.micro"], /CSV に無い列名: Instance（列名: SKU、/],
  ])("索引に無いコードと、CSV に無い列名は引数の誤り: %j", async (argv, message) => {
    const run = m.run(argv, fakeFetch().impl);
    await expect(run).rejects.toThrow(m.UsageError);
    await expect(m.run(argv, fakeFetch().impl)).rejects.toThrow(message);
  });
});

describe("宛先の固定", () => {
  const redirect = (location: string) => () =>
    new Response(null, { status: 302, headers: { location } });

  it("同じオリジンの中のリダイレクトには従う", async () => {
    const { impl, calls } = fakeFetch({
      [`${BASE}/index.json`]: redirect("/offers/v1.0/aws/moved/index.json"),
      [`${BASE}/moved/index.json`]: () => json({ offers: {} }),
    });
    const res = await m.get(`${BASE}/index.json`, impl);
    expect(await res.json()).toEqual({ offers: {} });
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/index.json`, `${BASE}/moved/index.json`]);
  });

  it.each([
    "https://example.com/offers/v1.0/aws/index.json",
    "http://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json",
    "https://pricing.us-east-1.amazonaws.com.example.com/x",
  ])("ほかのオリジンへのリダイレクトには従わない: %s", async (location) => {
    const { impl, calls } = fakeFetch({ [`${BASE}/index.json`]: redirect(location) });
    await expect(m.get(`${BASE}/index.json`, impl)).rejects.toThrow(/ではないため取得しません/);
    expect(calls).toHaveLength(1);
  });

  it("ほかのオリジンの URL は取得しない", async () => {
    const { impl, calls } = fakeFetch();
    await expect(m.get("https://example.com/", impl)).rejects.toThrow(/取得しません/);
    expect(calls).toHaveLength(0);
  });

  it("リダイレクトが続けば止まり、HTTP の誤りは取得の誤り", async () => {
    const { impl } = fakeFetch({ [`${BASE}/index.json`]: redirect(`${BASE}/index.json`) });
    await expect(m.get(`${BASE}/index.json`, impl)).rejects.toThrow(/リダイレクトが 3 回を超え/);
    await expect(m.get(`${BASE}/none.json`, fakeFetch().impl)).rejects.toThrow(/HTTP 404/);
  });

  it("宛先のオリジンは定数 1 つで、スクリプトの中のほかの URL は使い方の説明だけ", () => {
    expect(m.ORIGIN).toBe("https://pricing.us-east-1.amazonaws.com");
  });
});

describe("コマンドとして", () => {
  it("引数の誤りは終了コード 2 で、ネットワークに出ない", () => {
    const r = spawnSync(process.execPath, [SCRIPT, "AmazonEC2"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("aws-price: 使い方");
  });
});
