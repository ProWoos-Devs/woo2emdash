import assert from "node:assert/strict";
import { test } from "node:test";

import type { EntryItem } from "../src/emdash/client.ts";
import { removedFromStore } from "../src/import/reconcile.ts";

const entry = (id: string, data: Record<string, unknown>): EntryItem => ({ id, slug: id, status: "published", data });

test("removedFromStore returns only this store's entries that the run did not see", () => {
	const entries = [
		entry("kept", { woo_id: 11, woo_permalink: "https://shop.test/product/a/" }),
		entry("gone", { woo_id: 121, woo_permalink: "https://shop.test/product/b/?attribute_pa_color=red" }),
		entry("other-store", { woo_id: 121, woo_permalink: "https://other.test/product/b/" }),
		entry("hand-made", { title: "Written in EmDash" }),
		entry("no-url", { woo_id: 500 }),
	];
	const removed = removedFromStore(entries, new Set([11]), "https://shop.test", new Set(["https://shop.test"]));
	assert.deepEqual(removed.map((e) => e.id), ["gone"]);
});

test("removedFromStore leaves the entries of another installation on the same domain alone", () => {
	const entries = [
		entry("mine", { woo_id: 20, woo_store: "https://shop.test", woo_permalink: "https://shop.test/product/a/" }),
		entry("other-path", { woo_id: 21, woo_store: "https://shop.test/shop2", woo_permalink: "https://shop.test/shop2/product/b/" }),
	];
	const removed = removedFromStore(entries, new Set(), "https://shop.test", new Set(["https://shop.test"]));
	assert.deepEqual(removed.map((e) => e.id), ["mine"]);
});
