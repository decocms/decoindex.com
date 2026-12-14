import { expect, mock, test } from "bun:test";

const kv = new Map<string, string>();
mock.module("cloudflare:workers", () => ({
  env: {
    SHARES: {
      get: async (k: string) => kv.get(k) ?? null,
      put: async (k: string, v: string) => void kv.set(k, v),
      list: async ({ prefix }: { prefix: string }) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
    },
    INDEX: { fetch: async () => new Response(null, { status: 404 }) }, // no store has anything new
  },
  waitUntil: () => {},
}));
const { refreshAllShowcases } = await import("./showcase.server");

const tile = (id: string) => ({ id, title: id, images: [`https://cdn.test/${id}.jpg`] });

test("one empty slot doesn't freeze the page, and deleted photos are not carried over", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string) => new Response(null, { status: String(u).includes("gone") ? 404 : 200 })) as unknown as typeof fetch;
  try {
    const day = Math.floor(Date.now() / 86_400_000);
    const spec = { dept: "feminino", cards: [{ type: "biquini" }, { type: "saia" }], ideas: [{ type: "camiseta", terms: "lisa" }] };
    kv.set("showcase-spec:h", JSON.stringify(spec));
    kv.set(`showcase-item:v1:feminino:biquini::3:${day}`, JSON.stringify([tile("new-biquini")]));
    const prev = { cards: [[tile("gone-biquini")], [tile("gone-saia"), tile("old-saia")]], ideas: [tile("old-camiseta")] };
    kv.set("showcase:v17:h", JSON.stringify({ data: prev, builtAt: 0, complete: true }));

    await refreshAllShowcases();

    const { data } = JSON.parse(kv.get("showcase:v17:h")!);
    expect(data.cards.map((c: { id: string }[]) => c.map((t) => t.id))).toEqual([["new-biquini"], ["old-saia"]]);
    expect(data.ideas[0].id).toBe("old-camiseta");
  } finally {
    globalThis.fetch = real;
  }
});
