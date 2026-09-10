# Changelog

## 0.1.0 (2026-09-10)

First working version.

- `analyze` reports what a WooCommerce store contains, with a language breakdown for multilingual stores.
- `schema show` and `schema apply` create the documented target schema: `products` and `product_variations` collections, `product_category`, `product_tag` and `product_brand` taxonomies, and one taxonomy per WooCommerce global attribute.
- `import` copies products, variations, taxonomy terms and images, including images inside descriptions. Entries are matched by WooCommerce ID, so re-runs update in place. Options: `--lang`, `--locale`, `--since`, `--limit`, `--dry-run`, `--skip-media`, `--skip-variations`.
- `redirects` writes a 301 map from the old product URLs to the EmDash ones in the EmDash seed format.
