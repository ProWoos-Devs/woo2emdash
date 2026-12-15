import assert from "node:assert/strict";
import { test } from "node:test";

import { catalogTaxonomies, productsCollection, variationsCollection } from "../src/schema/catalog.ts";
import { collectionProblems, taxonomyProblems } from "../src/schema/check.ts";

const asRemote = (def: typeof productsCollection) =>
	def.fields.map((f) => ({ slug: f.slug, type: f.type, unique: f.unique ?? false, indexed: f.indexed ?? false }));

test("a target that matches the catalog has no problems", () => {
	assert.deepEqual(collectionProblems(productsCollection, asRemote(productsCollection)), []);
	assert.deepEqual(collectionProblems(variationsCollection, asRemote(variationsCollection)), []);
});

test("a site set up by 0.1.0 is stopped by the fields added since", () => {
	const old = asRemote(productsCollection).filter((f) => f.slug !== "product_links");
	assert.deepEqual(collectionProblems(productsCollection, old), ["products.product_links is missing"]);
	const oldVariations = asRemote(variationsCollection).filter((f) => f.slug !== "stock_managed_by_parent");
	assert.deepEqual(collectionProblems(variationsCollection, oldVariations), ["product_variations.stock_managed_by_parent is missing"]);
});

test("a wrong type and a lookup field without its index or uniqueness are named", () => {
	const remote = asRemote(productsCollection).map((f) => {
		if (f.slug === "price") return { ...f, type: "string" };
		if (f.slug === "woo_id") return { ...f, unique: false, indexed: false };
		return f;
	});
	assert.deepEqual(collectionProblems(productsCollection, remote), [
		"products.price is of type string, the importer writes number",
		"products.woo_id is not indexed",
		"products.woo_id is not unique",
	]);
});

test("flags the site does not report are not held against it", () => {
	const remote = productsCollection.fields.map((f) => ({ slug: f.slug, type: f.type }));
	assert.deepEqual(collectionProblems(productsCollection, remote), []);
});

test("a missing taxonomy and one not attached to its collection are named", () => {
	const remote = [{ name: "product_category", collections: ["posts"] }, { name: "product_tag", collections: ["products"] }];
	assert.deepEqual(taxonomyProblems(catalogTaxonomies, remote), ["taxonomy product_category is not attached to products", "taxonomy product_brand is missing"]);
});

test("a lookup that matches two entries is refused instead of picking one", async () => {
	const { EmDashClient } = await import("../src/emdash/client.ts");
	const realFetch = globalThis.fetch;
	const items = [{ id: "a", slug: "shirt", status: "published", data: {} }, { id: "b", slug: "shirt-2", status: "draft", data: {} }];
	globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, data: { items } }), { status: 200 })) as typeof fetch;
	try {
		const client = new EmDashClient({ url: "https://cms.test", token: "t" });
		await assert.rejects(client.findByField("products", "woo_id", 11), /more than one entry with woo_id = 11 \(shirt, shirt-2\)/);
	} finally {
		globalThis.fetch = realFetch;
	}
});
