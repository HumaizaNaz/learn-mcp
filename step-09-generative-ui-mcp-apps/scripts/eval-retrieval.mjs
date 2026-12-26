import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const EMBEDDING_DIMENSIONS = 1024;
const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "to", "of", "in", "on", "for",
  "with", "at", "by", "from", "as", "and", "or", "if", "can", "i", "we", "our", "my",
  "do", "does", "what", "how", "when", "where", "which", "any", "it", "this", "that",
  "there", "about", "me", "you", "your", "their", "they", "have", "has", "give", "get",
]);

function hashToken(input, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function testEmbed(texts) {
  return texts.map((text) => {
    const vec = new Float64Array(EMBEDDING_DIMENSIONS);
    const cleaned = text.toLowerCase().replace(/[^a-z0-9%$]+/g, " ").trim();
    const rawTokens = cleaned ? cleaned.split(/\s+/) : [];
    const tokens = rawTokens.filter((t) => t.length > 1 && !STOP_WORDS.has(t));
    const features = [];
    for (const tok of tokens.length ? tokens : ["__empty__"]) {
      features.push([`w:${tok}`, 2.0]);
      if (tok.length >= 4) features.push([`s:${tok.slice(0, Math.min(tok.length, 5))}`, 1.2]);
      if (tok.length >= 3) {
        for (let i = 0; i <= tok.length - 3; i++) features.push([`g:${tok.slice(i, i + 3)}`, 0.35]);
      }
    }
    for (const [feat, weight] of features) {
      const idx = hashToken(feat, 0x811c9dc5) % EMBEDDING_DIMENSIONS;
      const sign = (hashToken(feat, 0x9e3779b1) & 1) === 0 ? 1 : -1;
      vec[idx] += sign * weight;
    }
    let normSq = 0;
    for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
    const norm = Math.sqrt(normSq) || 1;
    return Array.from(vec, (v) => v / norm);
  });
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

function splitRules(text) {
  return text.replace(/\r\n/g, "\n").split("\n")
    .map((line, idx) => ({ line: idx + 1, content: line.trim() }))
    .filter((r) => r.content.length > 0);
}

const args = process.argv.slice(2);
const thresholdArg = args.find((a) => a.startsWith("--threshold="));
const evalData = JSON.parse(await readFile(join(root, "evals", "retrieval.json"), "utf8"));
const useTest = process.env.USE_TEST_EMBEDDER === "true" || !args.includes("--real");
const threshold = thresholdArg ? Number(thresholdArg.split("=")[1]) : (useTest ? 0.25 : evalData.threshold);

const corpus = {
  shared: splitRules(await readFile(join(root, "evals", "policies", "company-a-sales-policy.txt"), "utf8"))
    .map((r) => ({ documentId: "sales-policy", ...r })),
  enterprise: splitRules(await readFile(join(root, "evals", "policies", "company-b-sales-policy.txt"), "utf8"))
    .map((r) => ({ documentId: "sales-policy", ...r })),
};

let vectors;
let qVectors;
if (useTest) {
  vectors = {
    shared: testEmbed(corpus.shared.map((r) => r.content)),
    enterprise: testEmbed(corpus.enterprise.map((r) => r.content)),
  };
  qVectors = testEmbed(evalData.cases.map((c) => c.question));
} else {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !token) throw new Error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for --real, or run with USE_TEST_EMBEDDER=true");
  const cfEmbed = async (texts) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-m3`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: texts }),
    });
    if (!res.ok) throw new Error(`Workers AI HTTP ${res.status}`);
    const body = await res.json();
    return body.result.data;
  };
  vectors = {
    shared: await cfEmbed(corpus.shared.map((r) => r.content)),
    enterprise: await cfEmbed(corpus.enterprise.map((r) => r.content)),
  };
  qVectors = await cfEmbed(evalData.cases.map((c) => c.question));
}

let answerable = 0;
let foundTop3 = 0;
let abstainTotal = 0;
let abstainOk = 0;
const rows = [];

for (let i = 0; i < evalData.cases.length; i++) {
  const c = evalData.cases[i];
  const docs = corpus[c.company];
  const docVecs = vectors[c.company];
  const ranked = docs.map((d, j) => ({ ...d, similarity: cosine(qVectors[i], docVecs[j]) }))
    .sort((a, b) => b.similarity - a.similarity);
  const top3 = ranked.slice(0, 3).filter((r) => r.similarity >= threshold);
  const best = ranked[0];
  if (c.expected === "abstain") {
    abstainTotal++;
    const ok = top3.length === 0;
    if (ok) abstainOk++;
    rows.push({ id: c.id, company: c.company, expected: "abstain", topSim: Number(best.similarity.toFixed(4)), pass: ok });
  } else {
    answerable++;
    const ok = top3.some((r) => r.documentId === c.expected.documentId && r.line === c.expected.line);
    if (ok) foundTop3++;
    rows.push({
      id: c.id,
      company: c.company,
      expected: `${c.expected.documentId}:L${c.expected.line}`,
      gotTop1: `${best.documentId}:L${best.line}`,
      topSim: Number(best.similarity.toFixed(4)),
      pass: ok,
    });
  }
}

console.log(JSON.stringify({
  mode: useTest ? "deterministic-test-embedder" : "@cf/baai/bge-m3",
  threshold,
  foundInTop3: `${foundTop3}/${answerable}`,
  abstentions: `${abstainOk}/${abstainTotal}`,
  cases: rows,
}, null, 2));

if (foundTop3 !== answerable || abstainOk !== abstainTotal) {
  console.error(`FAIL: Retrieval eval dropped (top3 ${foundTop3}/${answerable}, abstentions ${abstainOk}/${abstainTotal})`);
  process.exitCode = 1;
}
