export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EMBEDDING_DIMENSIONS = 1024;

export type Embedder = (texts: string[]) => Promise<number[][]>;

export type EmbeddingEnv = {
  AI?: { run(model: string, input: { text: string[] }): Promise<unknown> };
  USE_TEST_EMBEDDER?: string;
};

export function validateEmbedding(value: unknown): number[] {
  if (!Array.isArray(value) || value.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(`Expected embedding with ${EMBEDDING_DIMENSIONS} dimensions`);
  }
  let normSq = 0;
  for (let i = 0; i < value.length; i++) {
    const num = value[i];
    if (typeof num !== "number" || !Number.isFinite(num)) {
      throw new Error("Embedding contains a non-finite value");
    }
    normSq += num * num;
  }
  if (normSq === 0) throw new Error("Embedding vector must not be all zeros");
  return value;
}

export function toPgVector(embedding: number[]): string {
  const valid = validateEmbedding(embedding);
  return `[${valid.join(",")}]`;
}

function hashToken(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "to", "of", "in", "on", "for",
  "with", "at", "by", "from", "as", "and", "or", "if", "can", "i", "we", "our", "my",
  "do", "does", "what", "how", "when", "where", "which", "any", "it", "this", "that",
  "there", "about", "me", "you", "your", "their", "they", "have", "has", "give", "get",
]);

/**
 * Deterministic offline embedder for unit tests and CI only.
 * Uses normalized signed feature hashing over tokens and character trigrams.
 * Never mix vectors from this test embedder with real @cf/baai/bge-m3 vectors.
 */
export function deterministicTestEmbed(texts: string[]): number[][] {
  return texts.map((text) => {
    const vec = new Float64Array(EMBEDDING_DIMENSIONS);
    const cleaned = text.toLowerCase().replace(/[^a-z0-9%$]+/g, " ").trim();
    const rawTokens = cleaned ? cleaned.split(/\s+/) : [];
    const tokens = rawTokens.filter((t) => t.length > 1 && !STOP_WORDS.has(t));
    const features: Array<[string, number]> = [];
    for (const tok of tokens.length ? tokens : ["__empty__"]) {
      features.push([`w:${tok}`, 2.0]);
      if (tok.length >= 4) {
        const stem = tok.slice(0, Math.min(tok.length, 5));
        features.push([`s:${stem}`, 1.2]);
      }
      if (tok.length >= 3) {
        for (let i = 0; i <= tok.length - 3; i++) {
          features.push([`g:${tok.slice(i, i + 3)}`, 0.35]);
        }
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

export async function embedTexts(env: EmbeddingEnv, texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  if (env.USE_TEST_EMBEDDER === "true") {
    return deterministicTestEmbed(texts).map(validateEmbedding);
  }
  if (!env.AI) throw new Error("Workers AI binding (AI) is not configured");
  const raw = await env.AI.run(EMBEDDING_MODEL, { text: texts }) as { data?: unknown };
  if (!raw || !Array.isArray(raw.data) || raw.data.length !== texts.length) {
    throw new Error(`Unexpected embedding response from ${EMBEDDING_MODEL}`);
  }
  return raw.data.map(validateEmbedding);
}

export function createEmbedder(env: EmbeddingEnv): Embedder {
  return (texts: string[]) => embedTexts(env, texts);
}
