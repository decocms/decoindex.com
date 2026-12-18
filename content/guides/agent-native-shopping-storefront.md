An agent-native shopping storefront is a store that a software agent can use directly, on a shopper's behalf, without driving a page built for eyes and a mouse. The agent can read the catalog, search it, understand which facts it may repeat, and prepare a cart. A person still approves the purchase.

There is no standard definition, so that one is ours. Three nearby terms get mixed up with it:

- **Agentic storefront** often means a sales channel. Shopify uses the name for listing a merchant's products inside AI chat products.
- **A shopping assistant** is a chatbot on the merchant's own site. It can be very good while the site stays unreadable to everyone else's agents.
- **Agent-ready** usually describes an existing store with machine-readable parts added. That is how most stores will get here, and the tests below apply to them too.

The examples were run on 14 December 2026. decoindex is our service, and it is only a partial answer to this question, as explained further down.

## What it looks like

FARM Rio, a Brazilian fashion brand, has a working one. (Disclosure: the site runs on deco, the company behind decoindex.) Here is a search with a size and a budget:

```sh
curl -s 'https://www.farmrio.com.br/agent/search?q=vestido%20midi&size=G&max_price=300'
```

```
---
type: search_results
query: vestido midi
max_price: 300
size: G
results: 3
candidates_scanned: 48
currency: BRL
as_of: "2026-12-14T20:52:07.038Z"
live: true
---

# Busca: vestido midi (tamanho G) (até R$ 300,00)

## 1. Vestido Midi Estampado Flor De Palma
- Preço: R$ 298,50 (de R$ 398,00)
- Tamanhos em estoque: M, G, GG
- SKU (G): 652444
```

(The output continues with a cart link, the reason the item matched, and two more dresses.)

This is the same shop, catalog and checkout that people use. The difference is in what the response gives an agent: a size filter applied to real stock, a time, a SKU, and a count of how many candidates were scanned, so the agent knows the search was not exhaustive.

## Seven properties, and how to test them

**1. A product URL returns facts without JavaScript.** Fetch a product page with `curl` and look for the price. In [our September benchmark](https://decoindex.com/benchmark), 12 of 15 storefronts passed. One had the name but no price, one returned an empty shell, and one returned a `403`.

**2. The readable version is easy to find.** An agent usually arrives holding an ordinary product URL. The store can answer `Accept: text/markdown`, or advertise the alternative with `<link rel="alternate" type="text/markdown">`. FARM Rio does both. A separate API that nobody links to doesn't help that agent.

**3. Navigation is made of links.** Some hosted agents will only open URLs they were given or have already seen on a page. A sentence saying "add `?sort=price_asc`" is useless to them, while a link to the sorted page works. The same goes for search, the next page and each product.

**4. Facts belong to a variant.** "In stock" for a dress means little if only one size is left. Price, availability and SKU should sit on the size or colour the shopper will buy.

**5. Failures are distinct.** "No such product", "your filters matched nothing" and "something broke" need different answers. VTEX's public catalog endpoint returns `200` and an empty list for a product that doesn't exist. An agent that isn't expecting that can't tell a wrong URL from an empty shelf.

**6. The response says what it doesn't know.** More on this in the next section.

**7. The purchase stops at a person.** The agent prepares a cart, and the shopper reviews the total, the delivery and the payment. FARM Rio's agent manual says this in plain words: the cart URL "não conclui a compra" (does not complete the purchase) and should be handed to a person.

## Catalog facts and commercial facts

This property is easy to overlook, and missing it does the most damage. A store publishes two kinds of facts:

| | Catalog facts | Commercial facts |
|---|---|---|
| Examples | Title, attributes, variants, the price observed at a given time | Live stock, the final price after promotions, the delivery date |
| Change | Slowly | By the minute, the cart or the address |
| Who can state them | Anyone who read them, with a timestamp | Only the merchant |

An agent that mixes them promises a price the checkout won't honour. The merchant pays for that with a cancelled order or a support ticket.

So each response should mark the boundary itself, because an agent may read that page and no other. FARM Rio's documents end with a "Before promising anything" section: the final price can change with cart promotions and coupons, delivery depends on the postcode, and stock is regional.

Only the merchant can go further, by answering commercial questions live for a given cart and address. That is what checkout protocols are for.

## What exists today

A store doesn't have to build all of this. The layers have different owners:

| Layer | What you can use now |
|---|---|
| Rules and discovery | `robots.txt`, `/agents.md`, `/llms.txt` |
| Reading the catalog | Markdown pages, schema.org markup, the platform's public JSON |
| Cart and checkout | Cart links; the Universal Commerce Protocol (UCP) |
| Agent identity | Signed requests, such as Web Bot Auth |

Shopify ships the most by default. [It generates an `agents.md` for every store](https://shopify.dev/docs/storefronts/themes/architecture/templates/agents-md-liquid), and the one Allbirds serves points to a UCP endpoint for search, carts and checkout, and tells agents to place orders only with the buyer's authorization.

Having the files is not the same as being useful. [A study of 122 top Shopify stores](https://searchenginejournal.com/your-store-is-agent-ready-by-default-we-tested-122-shopify-stores/591767) published by Search Engine Journal found that 89 served an `agents.md` and 83 of those were near-identical copies of one template. All 74 test checkouts could be created, and all required human approval. The delivery date was empty on every one.

decoindex covers the reading layer, for VTEX and Shopify stores that don't publish Markdown themselves. Put `decoindex.com/` in front of a store URL and you get the catalog page as Markdown, with a timestamp and the boundary above:

```sh
curl -s https://decoindex.com/allbirds.com/products/mens-wool-runner-nz
```

That makes a store readable. It doesn't make it agent-native: we don't know live stock, we can't quote a delivery date, and the cart link leads back to the merchant. If a store publishes its own agent interface, agents should use that instead.

## Does it change what an agent can do?

In our September benchmark we gave agents a store's homepage and one task: find the cheapest item of a certain kind and a link to buy it. Each model ran twice per store, once against the store's own site and once against the decoindex version. The agent was a simple loop with a single fetch tool.

Five models on two stores gave nine usable pairs; in the tenth, the request never reached the model. We counted an answer as correct if the product existed, was in stock and cost what the agent said.

| Starting point | Correct answers |
|---|---:|
| The store's own homepage | 2 of 9 |
| The decoindex overview | 9 of 9 |

Nine pairs is a small sample, and it is our own benchmark. "Correct" also doesn't mean cheapest: on one store, two models named a R$ 189,98 game when two others had found one for R$ 86,90. Readable pages helped the agents finish, but not always to shop well.

## Check a store in five requests

Replace the domain and the product path with your own:

```sh
S=https://www.example.com
P=/your/product/path
# What are crawlers asked not to do?
curl -s $S/robots.txt | head -40
# Are there rules for agents?
curl -sI $S/agents.md
# Is there a readable version?
curl -sI -H 'accept: text/markdown' $S$P
# Is there structured data in the HTML?
curl -s -A 'Mozilla/5.0' $S$P | grep -c 'application/ld+json'
# Does a missing page return 404?
curl -sI $S/this-page-does-not-exist
```

If you run the store, start with the product page. Make the price, variants and availability readable without JavaScript, give it a Markdown version, and state what has to be confirmed at checkout. Search with real filters comes next. Take care of checkout last, and use your platform's protocol rather than inventing one.

If you are building the agent, see [how to browse online stores as Markdown](https://decoindex.com/guides/browse-online-stores-as-markdown), which also covers stores that do none of this.
