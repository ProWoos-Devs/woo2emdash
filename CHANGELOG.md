# Changelog

## 0.4.0 (2026-12-15)

### Breaking

- Both collections get a new field, `woo_store`, holding the store address given to the importer with its installation path. `import` stops on a site that lacks it, so run `schema apply` once after updating. Every entry receives the value on its first update, which publishes each existing entry one more time.

### Fixes

- Two WooCommerce installations on one domain (`/` and `/shop2`) are now told apart. The store check compared the origin of product URLs, which is the same for both, so the second installation overwrote the first one's products. Entries are now compared on `woo_store`. Entries written before this version only have their WooCommerce URL and are still judged by its origin until their first update.
- A listing whose totals change between pages is no longer taken as complete. Before, only the last page's total was compared, so a product removed during the scan could leave a listing that looked whole.
- With `--unpublish-removed`, a variation listing that cannot be used (it fails its checks or does not match the parent's own list) now makes the command exit with an error. Before, the skipped check was only logged. `--skip-variations` is a choice and stays a plain note.

## 0.3.1 (2026-12-15)

### Fixes

- `--unpublish-removed` no longer acts on a WooCommerce listing it cannot prove complete. A product listing must carry both pagination headers on every page, be read to its last page, list no ID twice and contain as many products as WooCommerce announced; a variation listing must also match the parent's own list of variations. Otherwise nothing is checked for removal, and with `--unpublish-removed` the command exits with an error. Before, a response with a total and no page count was read as complete and could move existing products to draft.
- A listing without a page count is now read until a page comes back short. Before, only its first page was read.
- An EmDash site that already holds a catalog from another WooCommerce address is no longer written to: the import stops before the first write. An entry found by WooCommerce ID whose stored WooCommerce URL is on another origin is also left untouched. Before, a second store with overlapping IDs overwrote the first store's products. The new `--allow-other-store` flag is for a store that moved to a new domain.
- `--skip-media` keeps a variation's description when it contains images, as it already did for products. Before, the uploaded image was replaced by the WooCommerce address. The summary counts the descriptions left as they are.

## 0.3.0 (2026-12-15)

### Breaking

- Requires EmDash 1.8 or later. EmDash 1.x stores reference fields as relations, and 0.2.0 fails there on `schema apply` and on every variation.
- `import` leaves a published entry untouched, reports it and exits with an error when that entry holds edits saved in EmDash and not yet published. Earlier versions published those edits together with the WooCommerce data. Publish or discard the edits in the EmDash admin, or pass the new `--publish-pending-drafts` flag to publish them with the update. The flag is also how to finish an import that was interrupted between saving an entry and publishing it.
- The location of downloadable files and the purchase note are no longer copied. `downloads` holds `{ id, name }` per file and `purchase_note` stays empty, because published EmDash content is public. The next `import` also removes both from entries written by earlier versions; their revision history in EmDash still holds the old values. Pass the new `--include-buyer-data` flag to copy them as before.
- `import` exits with an error when an image could not be transferred. The entry itself is still written.

### Fixes

- A WooCommerce term is no longer attached to an unrelated EmDash term that happens to hold its suffixed slug (`red-12`). A slug EmDash already holds is reused only by the term of the same name, for the plain slug and every suffix.
- Two WooCommerce attributes whose names become the same EmDash taxonomy (`pa_plug-type` and `pa_plug_type`) stop `schema apply` and `import` with both named. Before, their terms were mixed in one taxonomy.
- A slug shortened in WooCommerce (`shirt-blue` to `shirt`) is now updated. Only the suffix the importer adds itself on a collision, the WooCommerce ID, is left alone.
- `--limit` rejects values such as `1x` and `2.5`, and `--since` rejects dates that do not exist such as 2026-02-31.
- A dry run counts the terms it would create. It reported 0.
- `analyze --lang fr --limit 1` counts the first product of that language. It counted nothing when the store listed other languages first. The total is labeled as the whole store's.
- A tag, category, brand or attribute value removed in WooCommerce is now removed from the entry. Before, the last term of a taxonomy stayed assigned.
- An image that fails to download no longer removes the image already in EmDash. On an existing entry the featured image, the whole gallery, or the description is left as it was when one of its images fails, and the entry is listed in the summary. Images are only removed when WooCommerce no longer lists them.

- Re-runs now publish changed variations. EmDash keeps a save on a published entry as a draft, and variations were never published again after their first import, so their live price and stock stayed at the first imported values.

### Changes

- `schema apply` creates the `product_variations.product` reference with the target collection EmDash 1.x asks for, and no longer requests an index on it (reference fields have no column to index).
- The parent product of a variation is written through the `references` key of the content API.
- A run over the whole catalog (no `--limit`, no `--since`, and `--lang` only together with `--locale`) lists published entries whose product or variation is no longer in WooCommerce. The new `--unpublish-removed` flag moves them to draft. Entries made by hand in EmDash and entries from another store are never touched.
- Upsells, cross-sells and grouped products that point at a product with no EmDash entry are listed per product. The links that resolve are still written.
- A variation listing that fails no longer stops the whole import.
- `import` checks the target before writing anything: every field the importer writes must exist with the right type, `woo_id` must be unique and indexed, and the taxonomies for the store must exist and be attached to their collections. A site set up by an older version is stopped with the list of what is missing, and `schema apply` adds it.
- `schema apply` stops when it cannot read a collection's fields, and reports existing fields and taxonomies that differ from the catalog, which it cannot change.
- A lookup by WooCommerce ID that matches two entries stops with both slugs named. Before, the first match was updated.
- Every save and publish carries the entry's revision token. An entry edited in EmDash while the import runs is reported and left as it is.
- An entry whose WooCommerce data did not change is no longer published again on every run. The summary counts republished, unchanged and skipped entries.
- Cross references to products that already exist are written with the product itself. The second pass only handles links to products created in the same run.
- A clearer error when a new local EmDash site refuses the dev bypass because its setup wizard has not been completed.

## 0.2.0 (2026-11-27)

### Breaking

- The `products` fields `upsells`, `cross_sells` and `grouped_products` (references) are replaced by one json field, `product_links`, holding `{ upsells, cross_sells, grouped_products }` as ordered arrays of EmDash product entry ids. Sites set up with 0.1.0 must run `schema apply` again to add the new field and then re-run `import` to fill it. `schema apply` never deletes fields, so the three old fields stay in place with the values from the last 0.1.0 import and are no longer updated. Delete them in the EmDash admin, or move any theme code that reads them over to `product_links`.

### Changes

- Remote WooCommerce and EmDash URLs must use HTTPS (plain HTTP is accepted on loopback only), and requests carrying credentials never follow redirects.
- Images are downloaded only from the WooCommerce site's origin plus any origin passed with the new repeatable `--media-origin` flag, with a 20 MiB cap and a 30 s timeout. An image that fails is logged and skipped, and the entry imports without it.
- Empty WooCommerce values now clear the matching EmDash field on re-runs (prices, SKU, featured image, gallery and the like).
- Variations whose stock is managed by the parent product store that in the new `stock_managed_by_parent` field (added by `schema apply`).
- `--skip-media` re-runs keep the images already on the entry instead of dropping them.
- Publish and unpublish failures are reported as errors instead of being ignored.
- Retry 429 and 5xx responses from EmDash with backoff; the summary reports the retry count.
- Serialize term creation per term and reload on slug conflicts (categories sharing a slug across languages).
- README: findings from the Cloudflare Workers free-plan test.

## 0.1.0 (2026-09-10)

First working version.

- `analyze` reports what a WooCommerce store contains, with a language breakdown for multilingual stores.
- `schema show` and `schema apply` create the documented target schema: `products` and `product_variations` collections, `product_category`, `product_tag` and `product_brand` taxonomies, and one taxonomy per WooCommerce global attribute.
- `import` copies products, variations, taxonomy terms and images, including images inside descriptions. Entries are matched by WooCommerce ID, so re-runs update in place. Options: `--lang`, `--locale`, `--since`, `--limit`, `--dry-run`, `--skip-media`, `--skip-variations`.
- `redirects` writes a 301 map from the old product URLs to the EmDash ones in the EmDash seed format.
- Multilingual stores: the language comes from WC Multilang 1.3.0's `wcml_language` field when present (permalink prefix otherwise), `--lang` filters server-side, and `--locale` stores entries and terms under an EmDash locale and links language copies as translations through `wcml_translations`.
