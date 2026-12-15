import assert from "node:assert/strict";
import { test } from "node:test";

import type { EmDashClient } from "../src/emdash/client.ts";
import { assignSlugs, TermSync } from "../src/import/terms.ts";
import { attributeNameCollisions } from "../src/schema/catalog.ts";
import type { WooClient } from "../src/woo/client.ts";

test("assignSlugs does not hand a term a suffixed slug that EmDash holds under another name", () => {
	const terms = [{ id: 12, name: "Red", slug: "red" }];
	const existing = new Map([["red", { label: "Crimson" }], ["red-12", { label: "Blue" }]]);
	assert.deepEqual(Object.fromEntries(assignSlugs(terms, existing)), { 12: "red-12-12" });
});

test("assignSlugs reuses a suffixed slug that EmDash holds under the term's own name", () => {
	const terms = [{ id: 12, name: "Red", slug: "red" }];
	const existing = new Map([["red", { label: "Crimson" }], ["red-12", { label: "Red" }]]);
	assert.deepEqual(Object.fromEntries(assignSlugs(terms, existing)), { 12: "red-12" });
});

/** EmDash term store that rejects a taken slug with 409, as the real API does. */
function fakeStores(wooTerms: Array<{ id: number; name: string; slug: string }>, emdashTerms: Array<{ id: string; slug: string; label: string }>) {
	const created: string[] = [];
	const woo = {
		async optional() { return []; },
		async *all(path: string) { if (path === "products/tags") yield* wooTerms; },
	} as unknown as WooClient;
	const emdash = {
		async terms() { return emdashTerms.map((t) => ({ ...t })); },
		async createTerm(_taxonomy: string, body: { slug: string; label: string }) {
			if (emdashTerms.some((t) => t.slug === body.slug)) throw new Error("EmDash 409 on POST /taxonomies/product_tag/terms: CONFLICT slug taken");
			const term = { id: `new-${body.slug}`, slug: body.slug, label: body.label };
			emdashTerms.push(term);
			created.push(body.slug);
			return term;
		},
	} as unknown as EmDashClient;
	return { woo, emdash, created, emdashTerms };
}

test("a second run resolves a term to the same EmDash term and creates nothing", async () => {
	const store = [{ id: "e1", slug: "red", label: "Crimson" }, { id: "e2", slug: "red-12", label: "Blue" }];
	const first = fakeStores([{ id: 12, name: "Red", slug: "red" }], store);
	const one = new TermSync(first.woo, first.emdash, false);
	await one.load();
	assert.equal(await one.ensureById("product_tag", 12), "red-12-12");
	assert.deepEqual(first.created, ["red-12-12"]);

	const second = fakeStores([{ id: 12, name: "Red", slug: "red" }], store);
	const two = new TermSync(second.woo, second.emdash, false);
	await two.load();
	assert.equal(await two.ensureById("product_tag", 12), "red-12-12");
	assert.deepEqual(second.created, []);
});

test("a slug taken by an unrelated term while the import runs is not adopted", async () => {
	const stores = fakeStores([{ id: 12, name: "Red", slug: "red" }], []);
	const sync = new TermSync(stores.woo, stores.emdash, false);
	await sync.load();
	stores.emdashTerms.push({ id: "x", slug: "red", label: "Something else" });
	assert.equal(await sync.ensureById("product_tag", 12), "red-12");
	assert.deepEqual(stores.created, ["red-12"]);
});

test("attribute names that collapse into one EmDash taxonomy are reported", () => {
	assert.deepEqual(attributeNameCollisions(["pa_color", "pa_size"]), []);
	const [message] = attributeNameCollisions(["pa_plug-type", "pa_color", "pa_plug_type"]);
	assert.match(message ?? "", /pa_plug-type and pa_plug_type would both become the EmDash taxonomy pa_plug_type/);
});

test("a dry run counts the terms it would create, each once", async () => {
	const stores = fakeStores([{ id: 12, name: "Red", slug: "red" }], []);
	const sync = new TermSync(stores.woo, stores.emdash, true);
	await sync.load();
	await sync.ensureById("product_tag", 12);
	await sync.ensureById("product_tag", 12);
	assert.equal(sync.created, 1);
	assert.deepEqual(stores.created, []);
});
