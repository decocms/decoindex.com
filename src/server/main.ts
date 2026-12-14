import { WorkerEntrypoint } from "cloudflare:workers";
import { Hono, type Context } from "hono";
import type { Env } from "./env";
import { parsePath } from "./lib/url";
import { classifyClient, track } from "./lib/registry";
import { readDoc, docKey } from "./lib/store";
import { MARKDOWN_TYPE, classifySurface, readThrough } from "./lib/read";
import { BadReport, submitFeedback } from "./lib/feedback";
import { handleMcp } from "./mcp/server";
import { isBlockedCrawler, robotsTxt } from "./lib/robots";
import { blockRuleFor, sweepScrapers } from "./lib/scrapers";
import { SAMPLE, landingHtml } from "./render/landing";
import {
  benchmarkHtml,
  type BenchResults,
  type JourneyRun,
  type ModelResults,
} from "./render/benchmark";
import { GUIDES, guideHtml, guideMarkdown, guidesIndexHtml, guidesIndexMarkdown, sitemapXml } from "./render/guides";
// Imported as bytes via the "Data" rule in wrangler.jsonc.
import ogImage from "../../assets/og.png";
// The committed output of `npm run bench`. Static data — the page makes no
// upstream call, so the bounded-read invariant is untouched.
import benchResults from "../../bench/results/latest.json";
import benchJourneys from "../../bench/results/journeys.json";
import benchModels from "../../bench/results/models.json";
import benchErrand from "../../bench/results/models-errand.json";

type Ctx = { Bindings: Env };
const app = new Hono<Ctx>();

// Refused before any cache, KV or upstream work: the named crawlers, then the
// blocklist the hourly sweep maintains. /robots.txt stays readable so a blocked
// client can still learn why. Logged as `blocked`, not `read`, so the dashboard
// counts reads and this stays queryable.
app.use("*", async (c, next) => {
  const ua = c.req.header("user-agent");
  if (c.req.path === "/robots.txt") return next();
  // Our own shop, over the FirstParty entrypoint. The header cannot come from the
  // internet: the default fetch strips it, only FirstParty sets it. Without this
  // the sweep blocklisted the shop (531 reads/h is just shoppers) and every
  // shop search came back empty for hours.
  if (c.req.header(FIRST_PARTY) === "shop") return next();
  const rule = isBlockedCrawler(ua) ? "named" : await blockRuleFor(c.env, ua, c.req.raw.cf);
  if (rule === undefined) return next();
  track(c.env, c.executionCtx, {
    name: "blocked",
    ua,
    cf: c.req.raw.cf,
    meta: { rule, path: c.req.path.slice(0, 300) },
  });
  return c.text("Scraping and crawling are refused; see /robots.txt.\n", 403, {
    "x-robots-tag": "noindex",
  });
});

app.get("/healthz", (c) => c.text("ok"));

/**
 * The comparison on the landing page shows the real current document, read out
 * of our own KV — never fetched from the merchant, so the landing page stays
 * within invariant 1 and costs one KV read.
 */
/**
 * An agent asking for the root wants to know what this service is; a person
 * wants the page. Same URL, two audiences, so classify and send agents to the
 * machine index rather than making them parse marketing HTML.
 *
 * `no-store` is what makes this safe. The representation depends on the caller,
 * and no cache in front of us honours Vary reliably — Cloudflare's zone cache
 * ignores it outright. An uncacheable redirect is the only version that cannot
 * be replayed to the wrong audience.
 */
app.get("/", async (c, next) => {
  const cls = classifyClient(c.req.header("user-agent"), c.req.raw.cf);
  const wantsMachine = !["browser", "search-engine", "unknown"].includes(cls);
  if (wantsMachine && !c.req.query("html")) {
    track(c.env, c.executionCtx, {
      name: "read",
      surface: "root-redirect",
      ua: c.req.header("user-agent"),
      cf: c.req.raw.cf,
    });
    return c.redirect(`${c.env.PUBLIC_ORIGIN}/llms.txt`, 302);
  }
  return next();
});

app.get("/", async (c) => {
  const stored = await readDoc(c.env, docKey(SAMPLE.domain, SAMPLE.path, "")).catch(() => null);
  const body = landingHtml(c.env.PUBLIC_ORIGIN, stored?.status === 200 ? stored.body : null);
  // Warm the sample on the first ever request so the next visitor sees it.
  if (!stored) {
    c.executionCtx.waitUntil(
      fetch(`${new URL(c.req.url).origin}/${SAMPLE.domain}${SAMPLE.path}`).then(() => {}, () => {}),
    );
  }
  return c.html(body);
});

/**
 * The benchmark. Rendered from the committed `bench/results/latest.json`, so it
 * is a static page: no KV, no D1, no upstream call.
 */
app.get("/benchmark", (c) =>
  c.html(
    benchmarkHtml(
      c.env.PUBLIC_ORIGIN,
      benchResults as unknown as BenchResults,
      benchJourneys as unknown as JourneyRun[],
      benchModels as unknown as ModelResults,
      benchErrand as unknown as ModelResults,
    ),
  ),
);

/**
 * The guides: our own articles, and unlike everything under /{domain}/ meant to
 * be indexed. `guides` has no dot, so it can never be a merchant domain.
 *
 * One URL, two representations, because the URL an agent cites is the one a
 * person will open. `private` keeps shared caches from replaying one audience's
 * copy to the other; the `.md` twin is always Markdown, so it caches normally.
 * Only named agents and scripts get Markdown by default: link-preview and search
 * bots need the HTML, because that is where the OG tags and JSON-LD are.
 */
const GUIDE_READERS = ["openai", "anthropic", "perplexity", "google-ai", "script"];

function guidePage(c: Context<Ctx>, path: string, suffix: boolean, html: () => string, markdown: () => string) {
  const cls = classifyClient(c.req.header("user-agent"), c.req.raw.cf);
  const asked = suffix || /\btext\/markdown\b/i.test(c.req.header("accept") ?? "");
  const md = asked || (GUIDE_READERS.includes(cls) && !c.req.query("html"));
  track(c.env, c.executionCtx, {
    name: md ? "read" : "view",
    surface: "guide",
    ua: c.req.header("user-agent"),
    cf: c.req.raw.cf,
    meta: { path: c.req.path },
  });
  c.header("cache-control", suffix ? "public, max-age=300, s-maxage=60" : "private, max-age=300");
  if (!suffix) c.header("vary", "Accept, User-Agent");
  c.header("link", `<${c.env.PUBLIC_ORIGIN}${path}>; rel="canonical"`);
  return md ? c.body(markdown(), 200, { "content-type": MARKDOWN_TYPE }) : c.html(html());
}

app.get("/guides/", (c) => c.redirect("/guides", 308));
app.on("GET", ["/guides", "/guides.md"], (c) => {
  const o = c.env.PUBLIC_ORIGIN;
  return guidePage(c, "/guides", c.req.path.endsWith(".md"), () => guidesIndexHtml(o), () => guidesIndexMarkdown(o));
});

app.get("/guides/:slug", (c) => {
  const slug = c.req.param("slug");
  const g = GUIDES.find((x) => x.slug === slug.replace(/\.md$/, ""));
  if (!g) return c.notFound();
  const o = c.env.PUBLIC_ORIGIN;
  return guidePage(c, `/guides/${g.slug}`, slug.endsWith(".md"), () => guideHtml(o, g), () => guideMarkdown(o, g));
});

app.get("/sitemap.xml", (c) =>
  c.body(sitemapXml(c.env.PUBLIC_ORIGIN), 200, { "content-type": "application/xml; charset=utf-8" }),
);

/** Social preview. Immutable: regenerating it is a deploy, so cache it hard. */
app.get("/og.png", () =>
  new Response(ogImage, {
    headers: {
      "content-type": "image/png",
      "cache-control": "public, max-age=3600, s-maxage=604800, immutable",
    },
  }),
);

app.get("/robots.txt", (c) => c.text(robotsTxt(c.env.PUBLIC_ORIGIN)));

app.get("/llms.txt", (c) => {
  const o = c.env.PUBLIC_ORIGIN;
  return c.text(
    [
      "# decoindex",
      "",
      "> Storefronts an agent can read. Take any VTEX or Shopify storefront URL, put",
      "> `decoindex.com/` in front of the domain, and get normalized Markdown instead of",
      "> a megabyte of client-rendered HTML. Resolved on demand from the merchant's own",
      "> public API, so any URL works on the first request.",
      "",
      "## The whole convention",
      "",
      "```",
      "https://www.farmrio.com.br/moda-feminina",
      `${o}/farmrio.com.br/moda-feminina`,
      "```",
      "",
      `- \`${o}/{domain}\` — start here. The storefront overview: what the merchant`,
      "  says it is, its categories, its best sellers, and the terms its own shoppers",
      "  search for. One request, and you know whether this store is worth exploring.",
      "- Any storefront path works the same way. Product pages, category listings.",
      "- `?page=N` paginates. `?sort=price_asc` orders the whole catalog, not just the",
      "  page you were handed (also price_desc, name_asc, name_desc, discount, new).",
      `- \`${o}/{domain}/search?q={words}\` searches that storefront. \`/busca/{words}\``,
      "  works too — it is the search path the store itself uses.",
      "- Append `.json` to any of these for the same document, structured.",
      "",
      "## Storefronts that work today",
      "",
      "Some of the largest retailers in Brazil, roughly by traffic. Each was checked",
      "end to end when this list was written — overview, search, a price-ordered",
      "listing, and a product page with a price on it. Start at any of them.",
      "",
      `- ${o}/cea.com.br — C&A. Fashion, and the heaviest page we know of: 5.7 MB of HTML.`,
      `- ${o}/paguemenos.com.br — Pague Menos. Pharmacy.`,
      `- ${o}/americanas.com.br — Americanas. General retailer, 58 top-level categories.`,
      `- ${o}/farmrio.com.br — Farm Rio. Fashion; overview carries best sellers and top searches.`,
      `- ${o}/hering.com.br — Hering. Fashion, 117 categories.`,
      `- ${o}/drogariasaopaulo.com.br — Drogaria São Paulo. Pharmacy, 1,600 categories.`,
      `- ${o}/lojastorra.com.br — Lojas Torra. Fashion.`,
      `- ${o}/vivara.com.br — Vivara. Jewellery.`,
      `- ${o}/lebiscuit.com.br — Le Biscuit. Homeware.`,
      `- ${o}/fila.com.br — Fila. Footwear and sportswear.`,
      `- ${o}/osklen.com.br — Osklen. Rio lifestyle brand.`,
      `- ${o}/bagaggio.com.br — Bagaggio. Luggage.`,
      `- ${o}/technos.com.br — Technos. Watches.`,
      `- ${o}/allbirds.com — Allbirds. A Shopify store in the US: same convention, other platform.`,
      "",
      "The same URL shapes work on every one of them:",
      "",
      `- ${o}/americanas.com.br/search?q=playstation%205 — search a storefront`,
      `- ${o}/cea.com.br/moda-feminina?sort=price_asc — cheapest first, across the whole category`,
      `- ${o}/farmrio.com.br/busca/vestido — the store's own search path also works`,
      "",
      "Product pages are reached from any listing: every row carries a Details link.",
      "They are not listed here by hand, because a hardcoded SKU is a dead link the",
      "day it sells out.",
      "",
      "This list is checked, not guaranteed. A storefront can change or start refusing",
      "us at any time; if one of these is broken, the feedback endpoint below is the",
      "fastest way to tell us.",
      "",
      "## What a product page gives you",
      "",
      "Frontmatter with the canonical URL, platform, currency, observed price and",
      "availability. Then every variant with its own SKU, price, stock and a cart link",
      "that builds a cart on the merchant's own checkout — so a read can end in a",
      "purchase a person completes, not just a description.",
      "",
      "## What is not published",
      "",
      "Live stock for a chosen variant, the final price after cart promotions and",
      "coupons, delivery dates for an address, and anything priced for one shopper.",
      "Those belong to the merchant. Every document repeats this in its own body, so a",
      "page read in isolation still knows what it may promise.",
      "",
      "## Guides",
      "",
      ...GUIDES.map((g) => `- ${o}/guides/${g.slug} — ${g.description}`),
      "",
      "## Telling us something is wrong",
      "",
      "The only way we learn a document is bad:",
      "",
      "```",
      `curl -X POST ${o}/feedback -H 'content-type: application/json' \\`,
      `  -d '{"url":"<the decoindex URL>","kind":"wrong_data","message":"what you expected"}'`,
      "```",
      "",
      "No authentication. `kind`: wrong_data, missing, broken, unsupported, other.",
      "",
      "## Notes",
      "",
      "- Supported platforms: VTEX and Shopify.",
      "- The merchant's own site is always canonical; every response says so.",
      `- Cost of reading a storefront both ways: ${o}/benchmark`,
      `- Merchants: ${o}/opt-out`,
    ].join("\n"),
  );
});

app.get("/about", (c) =>
  c.text(
    [
      "decoindex — agent-readable mirrors of ecommerce storefronts.",
      "",
      "Swap any VTEX or Shopify storefront URL's origin for decoindex.com/<domain>/<path>",
      "and get normalized catalog facts as Markdown or JSON, with provenance and a stated",
      "freshness boundary. Catalog facts only: stock, final price and delivery must be",
      "verified with the merchant.",
      "",
      "We read the merchant's own public catalog API — the same endpoints their storefront",
      "uses. We do not scrape HTML, never rehost images, mark every mirrored page noindex,",
      "point rel=canonical at the merchant, and carry attribution on every outbound link.",
      "",
      "We identify ourselves in every request as:",
      "  decoindex/1.0 (+https://decoindex.com/about)",
      "",
      "Merchants: claim your domain or opt out at /opt-out.",
      "Built by deco (https://decocms.com).",
    ].join("\n"),
  ),
);

app.get("/opt-out", (c) =>
  c.text(
    [
      "To remove a domain from decoindex, email builders+indexoptout@decocms.com from an",
      "address on that domain. Removal is honoured within 24h and the domain is never",
      "re-mirrored without an explicit request from the merchant.",
      "",
      "You can also block us at the edge: we identify ourselves as `decoindex` in the",
      "User-Agent of every request and we do not work around blocks.",
    ].join("\n"),
  ),
);

/**
 * OpenAI Plugin directory domain verification. One-time challenge, not a
 * secret — it exists specifically to be read at this fixed public URL, so
 * committing it is correct, not a leak.
 */
app.get("/.well-known/openai-apps-challenge", (c) => c.text("v2E1ZHPwOGh720oMzrX_Un5fhOMgdzkH2f3Ye-XWThc"));

app.get("/support", (c) =>
  c.text(
    [
      "decoindex support.",
      "",
      "A tool call or a page returned something wrong? File it at POST /feedback — no",
      "key needed, and it goes straight into triage:",
      "",
      "  curl -X POST https://decoindex.com/feedback \\",
      "    -H 'content-type: application/json' \\",
      "    -d '{\"url\":\"https://decoindex.com/<domain><path>\",\"kind\":\"wrong_data\",\"message\":\"what you expected vs what you got\"}'",
      "",
      "kind: wrong_data · missing · broken · unsupported · other.",
      "",
      "Anything else — email builders+indexsupport@decocms.com. Merchant asking about a",
      "domain: see /opt-out. What this service is and isn't: see /about.",
      "",
      "Built by deco (https://decocms.com).",
    ].join("\n"),
  ),
);

/**
 * Agent feedback. Public and unauthenticated on purpose: an agent that just hit
 * a wrong document will not stop to go get a key, and a report we never receive
 * is a bug we never learn about. Rate limited per IP instead.
 */
app.get("/feedback", (c) =>
  c.json({
    how: "POST JSON here. No authentication.",
    fields: {
      url: "The decoindex URL that was wrong (or pass domain + path separately).",
      kind: "wrong_data | missing | broken | unsupported | other",
      message: "Required. What went wrong, in your own words.",
      expected: "Optional. What you expected instead.",
    },
    example: {
      url: `${c.env.PUBLIC_ORIGIN}/farmrio.com.br/some-product/p`,
      kind: "wrong_data",
      message: "Variants table was empty but the storefront shows four sizes.",
    },
  }),
);

app.post("/feedback", async (c) => {
  if (c.env.FEEDBACK_LIMIT) {
    const ip = c.req.header("cf-connecting-ip") ?? "local";
    const { success } = await c.env.FEEDBACK_LIMIT.limit({ key: ip });
    if (!success) {
      return c.json({ error: "Too many reports from this address. Try again shortly." }, 429);
    }
  }
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body) return c.json({ error: "Body must be JSON. GET this URL for the shape." }, 400);

  try {
    const result = await submitFeedback(c.env, body, {
      ua: c.req.header("user-agent"),
      country: (c.req.raw.cf?.country as string) ?? undefined,
    });
    track(c.env, c.executionCtx, {
      name: "feedback",
      domain: typeof body.domain === "string" ? body.domain : undefined,
      surface: "feedback",
      ua: c.req.header("user-agent"),
      cf: c.req.raw.cf,
      meta: { kind: body.kind, id: result.id },
    });
    return c.json(result, 201);
  } catch (err) {
    if (err instanceof BadReport) return c.json({ error: err.message }, 400);
    throw err;
  }
});

/** Private control plane. Fails closed when MCP_AUTH_TOKEN is unset. */
app.all("/mcp", (c) => handleMcp(c.req.raw, c.env, c.executionCtx));
app.all("/mcp/*", (c) => handleMcp(c.req.raw, c.env, c.executionCtx));

/** Client-side beacon for the landing page. Cookieless. */
app.post("/e", async (c) => {
  const body = await c.req
    .json<{ name?: string; meta?: Record<string, unknown> }>()
    .catch(() => null);
  if (body?.name) {
    track(c.env, c.executionCtx, {
      name: body.name,
      surface: "landing",
      ua: c.req.header("user-agent"),
      cf: c.req.raw.cf,
      meta: body.meta,
    });
  }
  return c.body(null, 204);
});

/** Everything else is /{domain}/... */
app.get("*", async (c) => {
  const started = Date.now();
  const url = new URL(c.req.url);
  const parsed = parsePath(url.pathname);
  if (!parsed) return c.notFound();

  const { domain, path, ext } = parsed;
  const result = await readThrough(c.env, c.executionCtx, domain, path, ext, url.searchParams, {
    publicOrigin: c.env.PUBLIC_ORIGIN,
    attribution: { param: c.env.ATTRIBUTION_PARAM, value: c.env.ATTRIBUTION_VALUE },
  }, c.req.header("cf-connecting-ip"));

  logRead(c.env, c.executionCtx, c.req.raw, {
    domain,
    surface: classifySurface(path),
    started,
    cache: result.cache,
    ext,
    status: result.doc.status,
  });
  return forClient(result.response);
});

// ------------------------------------------------------------------ responses

/**
 * Last stop before the caller: shorten the *shared* TTL. On a Workers custom domain, Cloudflare's zone
 * cache sits in front of the Worker and honours s-maxage, so a long one means
 * the public URL is answered without the Worker ever running — and RENDER_VERSION,
 * which only exists inside our own cache key, cannot reach it. A category fix
 * stayed invisible on decoindex.com for hours while being correct on workers.dev,
 * with `cf-cache-status: HIT, age: 322` as the giveaway.
 *
 * The long TTL still applies to what we store in the Cache API ourselves, where
 * the key is versioned and a deploy busts it. The zone layer keeps 60 seconds,
 * which is plenty of protection against a stampede and short enough that a fix
 * is live within a minute.
 */
function forClient(res: Response): Response {
  const out = new Response(res.body, res);
  const browser = /max-age=(\d+)/.exec(res.headers.get("cache-control") ?? "")?.[1] ?? "300";
  out.headers.set("cache-control", `public, max-age=${browser}, s-maxage=60`);
  return out;
}

function pathOf(req: Request): string {
  const u = new URL(req.url);
  return (u.pathname + u.search).slice(0, 300);
}

function logRead(
  env: Env,
  ctx: { waitUntil(p: Promise<unknown>): void },
  req: Request,
  o: { domain: string; surface: string; started: number; cache: string; ext: string; status: number },
): void {
  track(env, ctx, {
    name: "read",
    domain: o.domain,
    surface: o.surface,
    ua: req.headers.get("user-agent") ?? undefined,
    firstParty: req.headers.get(FIRST_PARTY) === "shop",
    cf: req.cf,
    ms: Date.now() - o.started,
    // The query rides along with the path: ?page=/?sort= walks were the crawl.
    meta: { cache: o.cache, ext: o.ext, status: o.status, path: pathOf(req) },
  });
}

/**
 * First-party callers: the deco shop Worker binds to this entrypoint
 * (`"entrypoint": "FirstParty"` in its service binding). Only Workers on this
 * account can bind it, so that *is* the trust boundary — no shared secret. It
 * marks the request first-party: exempt from the blocklist, classified
 * `first-party` so the scraper sweep never counts it. Invariant 1 still holds:
 * the per-domain READ_THROUGH bound and the per-caller limit (keyed on the
 * shopper IP the shop forwards) apply exactly as for anyone else.
 */
const FIRST_PARTY = "x-decoindex-first-party";

export class FirstParty extends WorkerEntrypoint<Env> {
  fetch(request: Request) {
    const req = new Request(request);
    req.headers.set(FIRST_PARTY, "shop");
    return app.fetch(req, this.env, this.ctx);
  }
}

export default {
  // From the internet the first-party marker is never trusted: strip it.
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    if (request.headers.has(FIRST_PARTY)) {
      request = new Request(request);
      request.headers.delete(FIRST_PARTY);
    }
    return app.fetch(request, env, ctx);
  },
  // Hourly (wrangler.jsonc triggers): find scraper-like traffic, block it.
  scheduled(_e: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sweepScrapers(env).then(() => {}, (err) => console.error("sweep failed", err)));
  },
};

export { normalizeDomain } from "./lib/url";
