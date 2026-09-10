import assert from "node:assert/strict";
import { test } from "node:test";
import { entrySlug, gmtDate, int, languagePrefix, num, stripHtml, toPortableText } from "../src/import/convert.ts";
import { attributeTaxonomyName } from "../src/schema/catalog.ts";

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
