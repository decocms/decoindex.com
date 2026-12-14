/**
 * The guides. Each one is a Markdown file in content/guides: agents are served
 * that text, people are served the same text as HTML, so the two cannot drift.
 * Adding a guide means adding the file and one entry below.
 */

import { STYLE, FAVICON, header, FOOTER } from "./chrome";
import browseStores from "../../../content/guides/browse-online-stores-as-markdown.md";
import agentNative from "../../../content/guides/agent-native-shopping-storefront.md";

export interface Guide {
  slug: string;
  title: string;
  /** Meta description, OG description, index blurb and llms.txt line. */
  description: string;
  published: string;
  updated: string;
  body: string;
}

export const GUIDES: Guide[] = [
  {
    slug: "browse-online-stores-as-markdown",
    title: "How to browse online stores as Markdown",
    description:
      "Four ways to read a product page as Markdown: ask the store, use Shopify or VTEX public JSON, swap the URL, or convert the HTML. With commands and limits.",
    published: "2026-12-14",
    updated: "2026-12-14",
    body: browseStores,
  },
  {
    slug: "agent-native-shopping-storefront",
    title: "What is an agent-native shopping storefront?",
    description:
      "A working definition, seven properties you can test with curl, a live example, and which facts an agent may repeat and which only the merchant can confirm.",
    published: "2026-12-14",
    updated: "2026-12-14",
    body: agentNative,
  },
];

const INDEX = {
  title: "Guides for developers building shopping agents",
  description:
    "Practical guides to reading online stores from an agent: working commands, real responses, and what the data can and cannot tell you.",
};

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ------------------------------------------------------------------ markdown

/** Code spans are split out first, so nothing inside one is read as markup. */
const inline = (s: string) =>
  s
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.length > 1 && part.startsWith("`")
        ? `<code>${esc(part.slice(1, -1))}</code>`
        : esc(part).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"),
    )
    .join("")
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');

const cells = (row: string) => row.slice(1, -1).split("|").map((c) => inline(c.trim()));

// ponytail: only the Markdown our own guides use (## headings, fences, flat
// lists, tables, paragraphs). Nested lists or images need a real parser.
export function mdToHtml(md: string): string {
  // Odd entries are fenced code, so a blank line inside one never splits it.
  return md
    .split(/^```\w*\n([\s\S]*?)^```$/m)
    .map((chunk, i) => (i % 2 ? `<pre tabindex="0"><code>${esc(chunk)}</code></pre>` : blocks(chunk)))
    .join("\n");
}

function blocks(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((raw) => raw.trim())
    .filter(Boolean)
    .map((b) => {
      const lines = b.split("\n");
      if (b.startsWith("## ")) {
        const id = b.slice(3).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        return `<h2 id="${id}">${inline(b.slice(3))}</h2>`;
      }
      if (b.startsWith("- ")) {
        return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join("")}</ul>`;
      }
      if (b.startsWith("|")) {
        const right = lines[1]!.slice(1, -1).split("|").map((c) => c.trim().endsWith(":"));
        const row = (l: string, tag: string) =>
          `<tr>${cells(l).map((c, i) => `<${tag}${right[i] ? ' class="num"' : ""}>${c}</${tag}>`).join("")}</tr>`;
        return (
          `<div class="scroll" tabindex="0"><table><thead>${row(lines[0]!, "th")}</thead>` +
          `<tbody>${lines.slice(2).map((l) => row(l, "td")).join("")}</tbody></table></div>`
        );
      }
      return `<p>${inline(lines.join(" "))}</p>`;
    })
    .join("\n");
}

// --------------------------------------------------------------------- pages

export function guideMarkdown(origin: string, g: Guide): string {
  return `# ${g.title}\n\n> ${g.description}\n\nBy decoindex. Updated ${g.updated}. ${origin}/guides/${g.slug}\n\n${g.body}`;
}

export function guidesIndexMarkdown(origin: string): string {
  const list = GUIDES.map((g) => `- [${g.title}](${origin}/guides/${g.slug}): ${g.description}`);
  return `# ${INDEX.title}\n\n> ${INDEX.description}\n\n${list.join("\n")}\n`;
}

export function guideHtml(origin: string, g: Guide): string {
  const url = `${origin}/guides/${g.slug}`;
  const org = { "@type": "Organization", name: "decoindex", url: `${origin}/` };
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: g.title,
    description: g.description,
    datePublished: g.published,
    dateModified: g.updated,
    inLanguage: "en",
    image: `${origin}/og.png`,
    mainEntityOfPage: url,
    author: org,
    publisher: org,
  };
  return page({
    origin,
    url,
    title: g.title,
    description: g.description,
    type: "article",
    head:
      `<meta property="article:published_time" content="${g.published}">\n` +
      `<meta property="article:modified_time" content="${g.updated}">\n` +
      `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>`,
    main: `<article>
  <p class="eyebrow"><a href="/guides">Guides</a></p>
  <h1>${esc(g.title)}</h1>
  <p class="fine">By decoindex · <time datetime="${g.updated}">${g.updated}</time> · <a href="/guides/${g.slug}.md">Read as Markdown</a></p>
  ${mdToHtml(g.body)}
</article>`,
  });
}

export function guidesIndexHtml(origin: string): string {
  return page({
    origin,
    url: `${origin}/guides`,
    title: INDEX.title,
    description: INDEX.description,
    type: "website",
    head: "",
    main: `<h1>${INDEX.title}</h1>
  <p class="lede" style="margin-top:24px">${INDEX.description}</p>
  <div class="rows" style="margin-top:48px">
${GUIDES.map(
  (g) => `    <div class="entry"><h2><a href="/guides/${g.slug}">${esc(g.title)}</a></h2><p>${esc(g.description)}</p></div>`,
).join("\n")}
  </div>`,
  });
}

/** Our own pages only. A storefront page is a mirror and never belongs here. */
export function sitemapXml(origin: string): string {
  const own = ["/", "/benchmark", "/guides", "/about", "/opt-out"].map((p) => `  <url><loc>${origin}${p}</loc></url>`);
  const guides = GUIDES.map(
    (g) => `  <url><loc>${origin}/guides/${g.slug}</loc><lastmod>${g.updated}</lastmod></url>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...own, ...guides].join("\n")}
</urlset>
`;
}

const page = (p: {
  origin: string;
  url: string;
  title: string;
  description: string;
  type: "article" | "website";
  head: string;
  main: string;
}) => /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)} | decoindex</title>
<meta name="description" content="${esc(p.description)}">
<meta name="theme-color" content="#ffffff">
<link rel="canonical" href="${p.url}">
<link rel="alternate" type="text/markdown" href="${p.url}.md">
<meta property="og:type" content="${p.type}">
<meta property="og:site_name" content="decoindex">
<meta property="og:url" content="${p.url}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:image" content="${p.origin}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="A bar chart comparing one product page as .html and as .md: 1.3 MB against 4 KB, 99.7% fewer tokens.">
<meta name="twitter:card" content="summary_large_image">
${p.head}
<link rel="icon" href="${FAVICON}">
<link rel="preload" href="https://www.decocms.com/fonts/switzer/Switzer-Variable.woff2" as="font" type="font/woff2" crossorigin="anonymous">
<style>
${STYLE}
html{background:var(--paper);color-scheme:light}
main{max-width:768px;margin:0 auto;padding:56px 24px 96px}
@media(min-width:768px){main{padding:88px 24px 120px}}
main h1{font-size:clamp(34px,5vw,52px)}
main .eyebrow a{text-decoration:none}
article>.fine{margin:20px 0 40px}
article h2{font-size:clamp(24px,3vw,30px);line-height:1.2;margin:56px 0 16px}
article>p,article li{font-size:17px;line-height:1.65}
article>p{margin:0 0 20px}
article>p.eyebrow{font-size:13px;margin:0 0 14px}
article>p.fine{font-size:14px;margin:20px 0 40px}
article ul{margin:0 0 20px;padding-left:22px}
article li{margin-bottom:8px}
article b{font-weight:600}
main :is(p,li,td) a{color:var(--soft);text-underline-offset:3px}
article code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88em;
  background:var(--paper-3);border-radius:5px;padding:2px 5px;overflow-wrap:anywhere}
article pre{margin:0 0 24px;padding:18px;overflow:auto;background:var(--paper-3);
  border:1px solid var(--hairline);border-radius:12px;line-height:1.6;tab-size:8}
article pre code{font-size:13px;background:none;padding:0;overflow-wrap:normal}
.scroll{overflow-x:auto;margin:0 0 24px}
article table{border-collapse:collapse;width:100%;font-size:15px;line-height:1.5}
article th,article td{text-align:left;vertical-align:top;padding:10px 16px 10px 0;border-bottom:1px solid var(--hairline)}
article th{font-weight:500;color:var(--muted)}
article .num{text-align:right;padding-right:0}
.entry{padding:28px 0;border-bottom:1px solid var(--hairline)}
.entry h2{font-size:24px;margin-bottom:8px}
.entry h2 a{text-decoration:none}
.entry h2 a:hover{text-decoration:underline;text-underline-offset:4px}
.entry p{color:var(--muted)}
</style>
</head>
<body>
${header("guides", "/#claim")}
<main>
  ${p.main}
</main>
${FOOTER}
</body>
</html>`;
