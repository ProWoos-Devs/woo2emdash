import assert from "node:assert/strict";
import { test } from "node:test";
import { entrySlug, gmtDate, int, languagePrefix, num, stripHtml, toPortableText } from "../src/import/convert.ts";
import { attributeTaxonomyName } from "../src/schema/catalog.ts";
import { variationData, productData } from "../src/import/convert.ts";

test("num and int handle WooCommerce's string numbers and blanks", () => {
	assert.equal(num("170"), 170);
	assert.equal(num("12.50"), 12.5);
	assert.equal(num(""), undefined);
	assert.equal(num(null), undefined);
	assert.equal(num("abc"), undefined);
	assert.equal(int("7.9"), 7);
	assert.equal(int(null), undefined);
});

test("gmtDate adds the missing zone and normalizes to ISO", () => {
	assert.equal(gmtDate("2026-03-22T10:11:12"), "2026-03-22T10:11:12.000Z");
	assert.equal(gmtDate("2026-03-22T10:11:12Z"), "2026-03-22T10:11:12.000Z");
	assert.equal(gmtDate(null), undefined);
	assert.equal(gmtDate(""), undefined);
	assert.equal(gmtDate("not a date"), undefined);
});

test("entrySlug decodes percent-encoding and strips what EmDash rejects", () => {
	assert.equal(entrySlug("64%e2%80%b3-m5500-chamber", 1), "64-m5500-chamber");
	assert.equal(entrySlug("Cámara-Hiperbárica", 2), "camara-hiperbarica");
	assert.equal(entrySlug("%%%", 3), "product-3");
	assert.equal(entrySlug("ok-slug", 4), "ok-slug");
});

test("attributeTaxonomyName keeps the pa_ prefix and replaces hyphens", () => {
	assert.equal(attributeTaxonomyName("pa_plug-type"), "pa_plug_type");
	assert.equal(attributeTaxonomyName("pa_color"), "pa_color");
	assert.equal(attributeTaxonomyName("Ships-From"), "pa_ships_from");
});

test("languagePrefix reads the first path segment when it looks like a language", () => {
	assert.equal(languagePrefix("https://shop.test/en/product/x/"), "en");
	assert.equal(languagePrefix("https://shop.test/pt-br/product/x/"), "pt-br");
	assert.equal(languagePrefix("https://shop.test/product/x/"), "(none)");
	assert.equal(languagePrefix("not a url"), "(none)");
});

test("stripHtml turns a short description into readable text", () => {
	assert.equal(stripHtml("<p>Hello&nbsp;<strong>world</strong></p><p>Second &amp; last</p>"), "Hello world\nSecond & last");
});

test("toPortableText handles classic HTML and Gutenberg markup", () => {
	const classic = toPortableText("<h3>Specs</h3><p>Two <em>lines</em></p>") as Array<{ _type: string; style?: string }>;
	assert.equal(classic.length, 2);
	assert.equal(classic[0]?.style, "h3");
	const blocks = toPortableText("<!-- wp:paragraph --><p>Block</p><!-- /wp:paragraph -->") as Array<{ _type: string }>;
	assert.equal(blocks.length, 1);
	assert.equal(blocks[0]?._type, "block");
	assert.deepEqual(toPortableText("   "), []);
});

test("WooCommerce empty values clear stale commerce and gallery fields", () => {
	const emptyProduct = {
		id: 7, name: "Fixture", slug: "fixture", permalink: "https://shop.test/fixture",
		date_created_gmt: "", date_modified_gmt: "", type: "simple", status: "publish", featured: false,
		catalog_visibility: "visible", description: "", short_description: "", sku: "", global_unique_id: "",
		price: "", regular_price: "", sale_price: "", date_on_sale_from_gmt: null, date_on_sale_to_gmt: null,
		virtual: false, downloadable: false, downloads: [], download_limit: -1, download_expiry: -1,
		external_url: "", button_text: "", tax_status: "taxable", tax_class: "", manage_stock: false,
		stock_quantity: null, stock_status: "instock", backorders: "no", low_stock_amount: null,
		sold_individually: false, weight: "", dimensions: { length: "", width: "", height: "" },
		shipping_class: "", reviews_allowed: true, average_rating: "0", rating_count: 0,
		upsell_ids: [], cross_sell_ids: [], parent_id: 0, purchase_note: "", categories: [], tags: [],
		images: [], attributes: [], default_attributes: [], variations: [], grouped_products: [], menu_order: 0, meta_data: [],
	};
	const data = productData(emptyProduct, { currency: "EUR", weightUnit: "kg", dimensionUnit: "cm" }, () => null, undefined, []);
	assert.equal(data.sale_price, null);
	assert.equal(data.sku, null);
	assert.equal(data.featured_image, null);
	assert.deepEqual(data.gallery, []);
	assert.deepEqual(data.product_links, undefined);
});

test("variation stock inheritance is stored explicitly", () => {
	const variation = {
		id: 9, name: "", permalink: "https://shop.test/fixture", date_created_gmt: "", date_modified_gmt: "",
		description: "", sku: "", price: "", regular_price: "", sale_price: "", date_on_sale_from_gmt: null,
		date_on_sale_to_gmt: null, status: "publish", virtual: false, downloadable: false, downloads: [],
		download_limit: -1, download_expiry: -1, tax_status: "taxable" as const, tax_class: "",
		manage_stock: "parent" as const, stock_quantity: null, stock_status: "instock" as const, backorders: "no" as const,
		low_stock_amount: null, weight: "", dimensions: { length: "", width: "", height: "" }, shipping_class: "",
		image: null, attributes: [], menu_order: 0, parent_id: 7,
	};
	const data = variationData(variation, "Fixture", { currency: "EUR", weightUnit: "kg", dimensionUnit: "cm" }, () => null, undefined);
	assert.equal(data.manage_stock, false);
	assert.equal(data.stock_managed_by_parent, true);
});

test("download locations and purchase notes are left out unless asked for", () => {
	const product = {
		id: 15, name: "Manual", slug: "manual", permalink: "https://shop.test/product/manual/", date_created_gmt: "2026-01-01T00:00:00",
		date_modified_gmt: "2026-01-01T00:00:00", type: "simple", status: "publish", featured: false, catalog_visibility: "visible" as const,
		description: "", short_description: "", sku: "", price: "5", regular_price: "5", sale_price: "", date_on_sale_from_gmt: null,
		date_on_sale_to_gmt: null, virtual: true, downloadable: true,
		downloads: [{ id: "abc", name: "Manual", file: "https://shop.test/wp-content/uploads/woocommerce_uploads/manual.pdf" }],
		download_limit: -1, download_expiry: -1, external_url: "", button_text: "", tax_status: "taxable" as const, tax_class: "",
		manage_stock: false, stock_quantity: null, stock_status: "instock" as const, backorders: "no" as const, low_stock_amount: null,
		sold_individually: false, weight: "", dimensions: { length: "", width: "", height: "" }, shipping_class: "", reviews_allowed: true,
		average_rating: "0", rating_count: 0, upsell_ids: [], cross_sell_ids: [], parent_id: 0, purchase_note: "<p>Buyer only note</p>",
		categories: [], tags: [], images: [], attributes: [], default_attributes: [], variations: [], grouped_products: [], menu_order: 0, meta_data: [],
	};
	const units = { currency: "EUR", weightUnit: "kg", dimensionUnit: "cm" };
	const safe = productData(product, units, () => null, undefined, []);
	assert.deepEqual(safe.downloads, [{ id: "abc", name: "Manual" }]);
	assert.equal(safe.purchase_note, null);
	assert.ok(!JSON.stringify(safe).includes("woocommerce_uploads"));
	const full = productData(product, units, () => null, undefined, [], { buyerData: true });
	assert.deepEqual(full.downloads, product.downloads);
	assert.equal(full.purchase_note, "Buyer only note");
});
