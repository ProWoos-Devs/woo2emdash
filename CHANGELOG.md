# Changelog

## Unreleased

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
