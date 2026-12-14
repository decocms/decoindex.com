/**
 * Binary modules, resolved by the "Data" rule in wrangler.jsonc. tsc has no idea
 * these exist, so declare the shape wrangler actually hands the Worker.
 */
declare module "*.png" {
  const bytes: ArrayBuffer;
  export default bytes;
}

/** Guide text, resolved by the "Text" rule in wrangler.jsonc. */
declare module "*.md" {
  const text: string;
  export default text;
}
