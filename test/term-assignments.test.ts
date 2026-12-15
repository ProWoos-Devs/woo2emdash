import assert from "node:assert/strict";
import { test } from "node:test";

import { termAssignments, variationTerms } from "../src/commands/import.ts";
import type { TermSync } from "../src/import/terms.ts";
import type { WooProduct, WooVariation } from "../src/woo/types.ts";

const terms = {
	attributeTaxonomies: new Map([["pa_color", "pa_color"], ["pa_size", "pa_size"]]),
	attributeTaxonomy: (slug: string) => (slug === "pa_color" || slug === "pa_size" ? slug : null),
	ensureById: async (_taxonomy: string, id: number) => `term-${id}`,
	ensureByName: async (_taxonomy: string, name: string) => name.toLowerCase(),
} as unknown as TermSync;

test("a product names every managed taxonomy, empty when WooCommerce has nothing in it", async () => {
	const product = { categories: [{ id: 1 }], tags: [], attributes: [{ id: 1, slug: "pa_color", options: ["Red"] }] } as unknown as WooProduct;
	assert.deepEqual(await termAssignments(product, terms), { pa_color: ["red"], pa_size: [], product_category: ["term-1"], product_tag: [] });
});

test("brands are only named when the store reports them", async () => {
	const product = { categories: [], tags: [], brands: [], attributes: [] } as unknown as WooProduct;
	assert.deepEqual((await termAssignments(product, terms)).product_brand, []);
});

test("a variation attribute set to any clears its taxonomy", async () => {
	const variation = { attributes: [{ id: 1, slug: "pa_color", option: "" }, { id: 2, slug: "pa_size", option: "L" }] } as unknown as WooVariation;
	assert.deepEqual(await variationTerms(variation, terms), { pa_color: [], pa_size: ["l"] });
});

test("missingLinks names the relationship and the WooCommerce ids that have no entry", async () => {
	const { missingLinks } = await import("../src/commands/import.ts");
	const resolved = new Map([[11, "a"], [14, "b"]]);
	assert.equal(missingLinks({ upsell_ids: [11], cross_sell_ids: [7], grouped_products: [11, 999, 14] }, resolved), "cross-sells 7; grouped products 999");
	assert.equal(missingLinks({ upsell_ids: [11], cross_sell_ids: [], grouped_products: [14] }, resolved), "");
});
