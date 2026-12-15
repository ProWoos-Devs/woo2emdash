# woo2emdash

Command line tool that copies a WooCommerce catalog into [EmDash CMS](https://emdashcms.com) collections. It reads the store through the WooCommerce REST API with a read-only key and writes through EmDash's documented REST API, so it works against EmDash on Cloudflare or on Node.

Status: pre-release. `analyze`, `schema apply`, `import` and `redirects` work for products, variations, taxonomy terms and images, including images inside descriptions. Customers, orders and reviews are not in scope yet. The target schema is documented in [docs/target-schema.md](docs/target-schema.md).

## Why

EmDash's built-in WordPress importer keeps titles and body text but drops every product field, and WooCommerce orders are not even in a WordPress export anymore. This tool carries the catalog across with prices, stock, variations, attributes, categories, tags, brands and images intact, into a schema other EmDash tools can rely on.

## Requirements

- Node.js 22.16 or later
- A WooCommerce REST API key with Read permission (WooCommerce, Settings, Advanced, REST API)
- An EmDash site on EmDash 1.8 or later. On localhost nothing else is needed. For a remote site, an EmDash API token.

## Usage

```sh
export WOO_URL=https://shop.example.com
export WOO_CONSUMER_KEY=ck_...
export WOO_CONSUMER_SECRET=cs_...
export EMDASH_URL=http://127.0.0.1:4321

npx woo2emdash analyze                 # what the store contains
npx woo2emdash analyze --lang en       # multilingual stores, one language at a time
npx woo2emdash schema show             # the target schema
npx woo2emdash schema apply --dry-run  # what would be created in EmDash
npx woo2emdash schema apply            # create collections, fields and taxonomies (safe to re-run)
npx woo2emdash import --dry-run --lang en --limit 5   # rehearse on five products, nothing written
npx woo2emdash import --lang en        # the real thing, safe to re-run
```

Re-running `import` updates entries in place. For large stores, `--since 2026-09-01` limits a re-run to products WooCommerce modified after that date. Every entry is matched by its WooCommerce ID, images are deduplicated by EmDash, and terms are reused by slug. Published products stay published, everything else is a draft.

A re-run never publishes edits that someone saved in EmDash without publishing. Such an entry is left untouched and listed in the summary, and the command exits with an error. Publish or discard the edits in the EmDash admin and run again, or add `--publish-pending-drafts` to publish them together with the update.

An image that cannot be downloaded never removes one that is already in EmDash. The entry keeps its current images, the summary lists it, and the command exits with an error so the run can be repeated.

The location of downloadable files and the purchase note are buyer-only in WooCommerce, and published EmDash content is public, so they are not copied. Downloadable products keep the id and name of each file. Add `--include-buyer-data` if the EmDash side keeps them private.

A product or variation deleted in WooCommerce keeps its EmDash entry. A run over the whole catalog lists the published ones, and `--unpublish-removed` moves them to draft. Runs narrowed with `--limit` or `--since`, or with `--lang` and no `--locale`, do not check, because they cannot tell a removed product from one they did not read.

Import one WooCommerce store per EmDash site. WooCommerce IDs are only unique inside one store, so the import stops when the site already holds a catalog from another address. The store is identified by the address given to the importer, including its path, so two shops on one domain count as two stores. `--allow-other-store` is for a store that moved to a new address.

After the import, `redirects` writes a 301 map from every published product's old WooCommerce URL to its EmDash URL, in the EmDash seed `redirects` format. Pass `--pattern /shop/{slug}` if your product pages do not live under the collection's URL pattern, and `--out redirects.json` to write a file.

```sh
npx woo2emdash redirects --out redirects.json
```

Multilingual stores (WPML, Polylang, WC Multilang) hold one product per language. Import one language per run with `--lang`, which matches the language prefix in the product's permalink. Terms are created only for the products actually imported, so the other languages' categories and tags stay out. If the EmDash site has locales configured, add `--locale fr` to store that run's entries and terms under the matching locale. With [WC Multilang](https://github.com/ProWoos-Devs/wc-multilang) 1.3.0 or later on the store, the language is read from the product itself, filtering happens server-side, and each language copy is linked to the already imported ones as an EmDash translation. Import the default language first, then the others.

Run `woo2emdash --help` for every flag.

## EmDash on Cloudflare Workers

Tested on 2026-09-10 against an EmDash 0.37 site on Cloudflare Workers with D1 and R2. On the **free Workers plan** the import does not go through. Cloudflare allows 10 ms of CPU per request on that plan (30 s on the paid plan, see [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)), and EmDash's media upload and even plain content writes run past it, returning Cloudflare error 1102 as HTTP 503. Of a 30-product catalog, 4 products landed on the first run and 23 with the client's retries, with most images and every variation lost. Listing more than about 20 products through the API hits the same limit.

The importer retries 429 and 5xx responses with backoff and reports how many retries a run needed, but retries cannot fix a per-request CPU budget. Use the paid Workers plan for a site that holds a catalog, or import into a Node deployment. The paid-plan run has not been done yet.

## Development

```sh
npm install
npm run typecheck
npm run dev -- analyze     # runs the TypeScript source directly
npm run build              # emits dist/
```

## License

MIT
