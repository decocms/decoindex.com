To browse an online store as Markdown, try four things in this order: ask the store itself, read the store platform's public JSON, use a service that renders that JSON as Markdown, and only then convert the HTML. The first three read the price from catalog data. The last one only works when the price was in the HTML to begin with.

Everything below was run on 14 December 2026, except the benchmark figures, which come from a run on 1 September 2026 that is [published in full](https://decoindex.com/benchmark). decoindex is our service, so read step 3 with that in mind. Steps 1, 2 and 4 don't need it.

## Why not just convert the HTML?

For a blog post, converting is usually fine. Product pages are harder: they are large, and the data an agent wants is often in a script tag or loaded later. In our September run we asked 15 storefronts for one in-stock product each, using a browser user agent:

| What came back | Storefronts |
|---|---:|
| The product page, with the price in the HTML | 12 |
| The product name, but no price | 1 |
| An empty JavaScript shell with no product in it | 1 |
| A 403 bot challenge | 1 |

Among the 12 that worked, the median page was 610 KB. The same products as decoindex documents had a median of 5.2 KB. At a rough 4 bytes per token, that is about 152,000 tokens against 1,300.

A converter would shrink those 12 pages too, and for many jobs that is enough. It cannot help with the other three, because the price was never in the response.

## Step 1: ask the store

Some stores already publish Markdown. Send an `Accept` header and see what happens:

```sh
curl -sI -H 'accept: text/markdown' \
  'https://www.farmrio.com.br/vestido-midi-estampado-porcelana-porcelana_malha_off-white-357977-55612/p'
```

FARM Rio, a Brazilian fashion brand, answers with a `302` to the same URL plus `.md`. That document starts like this:

```
---
type: product
name: Vestido Midi Estampado Porcelana
brand: Farm
currency: BRL
price: 219.5
list_price: 439
availability: InStock
sizes_in_stock: [GG]
as_of: "2026-12-14T20:52:00.065Z"
live: true
---
```

(Trimmed. Disclosure: that site runs on deco, the company behind decoindex.)

When a store offers this, use it and stop here. It comes from the merchant, so it is more authoritative than any third party, including us.

Many stores don't. Another large Brazilian store got the same header and returned its usual HTML, 483,097 bytes of it. So check two more addresses:

- `/agents.md` and `/llms.txt`. [Shopify generates both by default](https://shopify.dev/docs/storefronts/themes/architecture/templates/agents-md-liquid). They describe the store and its rules for agents rather than listing products.
- `/.well-known/ucp`. On Shopify this advertises an MCP endpoint for the Universal Commerce Protocol, which covers product search, cart and checkout. If your agent is going to build carts on Shopify, start there.

Read the rules as well as the endpoints. Some stores ask agents to identify themselves, and some ask them not to touch the cart.

## Step 2: read the platform's JSON

Shopify and VTEX storefronts have public catalog endpoints that use the same slug as the product page. You need no key.

On Shopify, add `.js` to the product URL:

```sh
curl -s https://www.allbirds.com/products/mens-wool-runner-nz.js |
  jq -r '.title, (.variants[:4][] | [.id, .title, .price, .available] | @tsv)'
```

```
Men's Wool Runner NZ - Dark Grey (Light Grey Sole)
41243558576208	8	11000	true
41243558608976	8.5	11000	true
41243558641744	9	11000	true
41243558674512	9.5	11000	true
```

The price is in cents. On VTEX, put the product path after the catalog search endpoint:

```sh
curl -s 'https://www.farmrio.com.br/api/catalog_system/pub/products/search/vestido-midi-estampado-porcelana-porcelana_malha_off-white-357977-55612/p' |
  jq -r '.[0] | .productName, (.items[] | [.itemId, .Tamanho[0],
    .sellers[0].commertialOffer.Price,
    .sellers[0].commertialOffer.AvailableQuantity] | @tsv)'
```

```
Vestido Midi Estampado Porcelana
593001	PP	219.5	0
593002	P	219.5	0
593003	M	219.5	0
593004	G	219.5	0
593005	GG	219.5	1
```

`commertialOffer` is VTEX's spelling. `Tamanho` ("size") is an attribute this store chose, so it will differ elsewhere.

Four things will trip you up:

- **A miss is a success.** VTEX answers a slug that doesn't exist with `200` and `[]`. Check the payload, not the status.
- **The status can't tell you the platform.** In earlier work we saw a VTEX store answer Shopify's `/products.json` with `200` and an HTML page. Check `content-type` before parsing.
- **"In stock" is per size.** The dress above is in stock in one size out of five. A product-level flag hides that.
- **You will be rate limited.** A few requests in, Allbirds answered us with `429` and the text `local_rate_limited`. Back off when that happens, and cache what you already have.

These endpoints are public, but that is not permission to crawl them. FARM Rio's `robots.txt`, for one, disallows `/api/` for crawlers. Fetch the product your user asked about, identify your client, and leave bulk copies to an agreement with the merchant.

## Step 3: swap the origin

decoindex does step 2 for you and returns Markdown. Remove `https://www.` from the store URL and put `https://decoindex.com/` in front. It works for VTEX and Shopify storefronts only, with no key or signup.

Search works the same way, so an agent can start without a product URL:

```sh
curl -s 'https://decoindex.com/farmrio.com.br/search?q=vestido%20midi&sort=price_asc'
```

```
# Search: vestido midi

123 matches for **vestido midi**. Showing 24.

| Product | Price | Was | Stock | Details |
|---|---:|---:|---|---|
| Vestido Midi Estampado Porcelana | R$ 219,50 | R$ 439,00 | yes | https://decoindex.com/farmrio.com.br/vestido-midi-estampado-porcelana-porcelana_malha_off-white-357977-55612/p |
```

Each row links to a product document. This is the variant table from the first one, trimmed to two rows:

```
| SKU | tamanho | Price | Stock | Add to cart |
|---|---|---:|---|---|
| 593004 | G | R$ 219,50 | sold out | — |
| 593005 | GG | R$ 219,50 | in stock | https://www.farmrio.com.br/checkout/cart/add?sku=593005&qty=1&seller=1&sc=1&ref=decoindex |
```

The full document was 5,388 bytes, against 37,260 for the JSON in step 2. Add `.json` to the URL if you want structured data instead.

As a tool for an agent, it is one function:

```js
async function readStore(url) {
  const u = new URL(url);
  const domain = u.host.replace(/^www\./, "");
  const res = await fetch(`https://decoindex.com/${domain}${u.pathname}${u.search}`);
  return { ok: res.ok, status: res.status, markdown: await res.text() };
}
```

Pass the status to the model along with the text. `404` means we have nothing for that path, or the merchant opted out. `415` means we can't read that store, `502` that the store refused us, and `429` that you should slow down. If your tool flattens all four into "no results", the model will tell the user the store doesn't sell the product.

## Step 4: convert the HTML

For a store on any other platform, fetch the page and convert it, with a headless browser if the page needs JavaScript. Look for a `<script type="application/ld+json">` block first. Many stores put the name, price and availability there, and converters often throw scripts away.

Then check that the price in the output belongs to the product you asked for. Product pages are full of other prices: related items, instalments, the price before the discount.

## What the Markdown can't tell you

Cleaner input does not make the data more current. There are two kinds of facts on a product page, and they age differently:

| Safe to repeat, with the time it was read | Only the merchant can confirm |
|---|---|
| Title, description, attributes | Whether that size is still available now |
| Variants and their SKUs | The final price after promotions and coupons |
| The price and stock observed at that time | The delivery cost and date for an address |

decoindex documents carry an `observed_at` timestamp and say `live_commercial_data: false`, because they are cached and we are not the store. Put the same distinction in your agent's instructions, whichever step the data came from. "It was R$ 219,50 in GG when I checked; the store confirms the total at checkout" is a sentence it can stand behind.

## Which one should you use?

- **The store publishes Markdown or an agent endpoint:** use that.
- **You only need one platform, or want full control:** call its JSON directly.
- **You need VTEX and Shopify without writing two parsers:** swap the origin.
- **Anything else:** convert the HTML, and verify the price.

If you are building the store rather than the agent, read [what makes a storefront agent-native](https://decoindex.com/guides/agent-native-shopping-storefront).
