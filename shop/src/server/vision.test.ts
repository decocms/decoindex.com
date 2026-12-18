import { describe, expect, test } from "bun:test";
import { isMerchantImage } from "./vision";

describe("isMerchantImage", () => {
  test("accepts the merchant CDNs the shop already uses", () => {
    expect(isMerchantImage("https://farmrio.vteximg.com.br/arquivos/ids/1-480-auto/a.jpg")).toBe(true);
    expect(isMerchantImage("https://store.vtexassets.com/arquivos/ids/1/a.jpg")).toBe(true);
    expect(isMerchantImage("https://cdn.shopify.com/s/files/1/a.jpg")).toBe(true);
    expect(isMerchantImage("https://www.farmrio.com.br/cdn/shop/files/a.jpg")).toBe(true);
  });

  test("rejects other hosts, whatever the URL contains", () => {
    expect(isMerchantImage("https://other.example/cdn/shop/a.png")).toBe(false);
    expect(isMerchantImage("https://other.example?.vteximg.com.br/a.png")).toBe(false);
    expect(isMerchantImage("https://other.example#.vtexassets.com/a.png")).toBe(false);
    expect(isMerchantImage("https://cdn.shopify.com@other.example/a.png")).toBe(false);
    expect(isMerchantImage("https://evilcdn.shopify.com/a.png")).toBe(false);
    expect(isMerchantImage("https://vteximg.com.br.other.example/a.png")).toBe(false);
  });

  test("rejects non-https and unparseable input", () => {
    expect(isMerchantImage("http://farmrio.vteximg.com.br/a.jpg")).toBe(false);
    expect(isMerchantImage("not a url")).toBe(false);
    expect(isMerchantImage("")).toBe(false);
  });
});
