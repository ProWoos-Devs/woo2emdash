# Target EmDash schema for a WooCommerce catalog

This is the shape woo2emdash creates in an EmDash site and fills from a WooCommerce store. It is meant as a stable contract that storefront themes, commerce plugins and other tools can build on, so changes here are versioned. The code that creates it is `src/schema/catalog.ts`; `woo2emdash schema show` prints the same list from the code, which wins if the two ever disagree.

## Conventions

Money is stored as a decimal number in the store currency, exactly as WooCommerce reports it, with the currency code kept on every entry. Nothing is converted to minor units, that is a consumer's choice.

Every entry carries `woo_id`, the WooCommerce numeric ID, unique and indexed. Re-running the importer looks entries up by `woo_id` and updates them instead of creating duplicates. `woo_modified` allows incremental syncs and `woo_permalink` allows building redirects from the old shop URLs.

Field slugs follow EmDash rules, lowercase letters, digits and underscores, so WooCommerce's hyphenated attribute taxonomies are renamed (pa_plug-type becomes pa_plug_type). The original WooCommerce taxonomy slug is kept inside the `attributes` JSON.

Images referenced inside descriptions are uploaded to EmDash media too, and the Portable Text image blocks point at the EmDash media item, so nothing in an imported description depends on the old site staying up.

Entry status maps WooCommerce publish to published and everything else (draft, pending, private) to draft. Creation and publication dates are preserved from WooCommerce.

## Collection `products`

Routable, with drafts, revisions, search and SEO. One entry per WooCommerce product of any type. Variations are separate entries in `product_variations`.

| Field | Type | Source in wc/v3 |
|---|---|---|
| title | string, required | name |
| content | portableText | description, HTML converted to Portable Text |
| excerpt | text | short_description, HTML stripped to text |
| product_type | select simple, variable, grouped, external | type |
| sku | string, indexed | sku |
| gtin | string | global_unique_id |
| featured_image | image | images[0], uploaded to EmDash media |
| regular_price | number | regular_price |
| sale_price | number | sale_price |
| price | number, indexed | price |
| currency | string | woocommerce_currency (settings/general) |
| sale_from | datetime | date_on_sale_from_gmt |
| sale_to | datetime | date_on_sale_to_gmt |
| stock_status | select instock, outofstock, onbackorder | stock_status |
| manage_stock | boolean | manage_stock |
| stock_quantity | integer | stock_quantity |
| backorders | select no, notify, yes | backorders |
| low_stock_amount | integer | low_stock_amount |
| weight | number | weight |
| length, width, height | number | dimensions |
| weight_unit, dimension_unit | string | woocommerce_weight_unit, woocommerce_dimension_unit (settings/products) |
| shipping_class | string | shipping_class slug |
| tax_status | select taxable, shipping, none | tax_status |
| tax_class | string | tax_class |
| virtual | boolean | virtual |
| downloadable | boolean | downloadable |
| downloads | json | downloads, array of { id, name }. The file location is added only with `--include-buyer-data` |
| download_limit | integer | download_limit, -1 is unlimited |
| download_expiry | integer | download_expiry in days, -1 is never |
| gallery | repeater of image | images[1..], each uploaded to EmDash media |
| external_url | url | external_url |
| button_text | string | button_text |
| featured | boolean, indexed | featured |
| catalog_visibility | select visible, catalog, search, hidden | catalog_visibility |
| menu_order | integer, indexed | menu_order |
| sold_individually | boolean | sold_individually |
| purchase_note | text | purchase_note, only with `--include-buyer-data`, empty otherwise |
| reviews_allowed | boolean | reviews_allowed |
| average_rating | number | average_rating |
| rating_count | integer | rating_count |
| attributes | json | attributes, array of { name, taxonomy, visible, variation, options[] }, taxonomy is the EmDash taxonomy name for global attributes and null for custom ones |
| default_attributes | json | default_attributes |
| product_links | json | { upsells, cross_sells, grouped_products }, each an ordered array of EmDash product entry ids resolved from upsell_ids, cross_sell_ids and grouped_products. Replaces the three reference fields of 0.1.0 |
| woo_id | integer, required, unique, indexed | id |
| woo_permalink | url | permalink |
| woo_store | string, indexed | the store address given to the importer, with its installation path (not a wc/v3 field). Tells which WooCommerce installation an entry came from |
| woo_modified | datetime, indexed | date_modified_gmt |

## Collection `product_variations`

Not routable, drafts and revisions only. One entry per WooCommerce variation.

| Field | Type | Source in wc/v3 |
|---|---|---|
| title | string, required | name |
| product | reference to products, required | parent_id |
| content | portableText | description |
| stock_managed_by_parent | boolean, default false | true when manage_stock is "parent"; manage_stock itself is then stored as false |
| sku, gtin, featured_image, regular_price, sale_price, price, currency, sale_from, sale_to | as in products | same fields, featured_image from image |
| stock_status, manage_stock, stock_quantity, backorders, low_stock_amount | as in products | same fields |
| weight, length, width, height, weight_unit, dimension_unit, shipping_class | as in products | same fields |
| tax_status, tax_class, virtual, downloadable, downloads, download_limit, download_expiry | as in products | same fields |
| attributes | json | attributes, array of { name, taxonomy, option } |
| menu_order | integer, indexed | menu_order |
| woo_id, woo_permalink, woo_store, woo_modified | as in products | id, permalink, the store address, date_modified_gmt |

## Taxonomies

| EmDash taxonomy | Shape | Applies to | Source |
|---|---|---|---|
| product_category | hierarchical | products | product_cat |
| product_tag | flat | products | product_tag |
| product_brand | hierarchical | products | product_brand (WooCommerce 9.6 and later, skipped when the endpoint is missing) |
| pa_<attribute> | flat, one per global attribute | products, product_variations | the attribute taxonomy, hyphens replaced by underscores |

Custom (per-product) attributes have no taxonomy. They live only in the `attributes` JSON.

Term slugs and labels are copied from WooCommerce, category parents are preserved. Term assignments are made on import; the variation entries are assigned the attribute terms they carry.

## Out of scope for v1

Customers, orders, reviews, coupons, shipping zones and tax rates. Reviews are WooCommerce comments and could map to EmDash comments later. Orders need a schema no commerce plugin has agreed on yet.
