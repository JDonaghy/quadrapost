/**
 * `@usebruno/lang` ships no types (it's a plain CommonJS package). This
 * covers only the two parsers `src/collection.ts` calls; everything each
 * returns is treated as `unknown` at the leaves and narrowed defensively in
 * `src/collection.ts`, since a `.bru` file's content -- and so the shape the
 * parser hands back for it -- is not under this app's control.
 */
declare module "@usebruno/lang" {
  /** Parses one request `.bru` file's text into its loosely-typed JSON form. Throws on a syntax error. */
  export function bruToJsonV2(input: string): unknown;

  /** Parses one `environments/*.bru` file's text into its loosely-typed JSON form. Throws on a syntax error. */
  export function bruToEnvJsonV2(input: string): unknown;
}
