import assert from "node:assert/strict";
import { test } from "node:test";

import type { EmDashClient, EntryItem } from "../src/emdash/client.ts";
import { changedFields, EntryWriter, PendingDraftError } from "../src/import/entries.ts";

/** In-memory stand-in for the EmDash content API with its draft model: a save on a published entry stages a draft, publish promotes it. */
function fakeClient(entry: EntryItem & { draft?: Record<string, unknown> }) {
	const calls: string[] = [];
	let version = 1;
	const rev = () => `rev-${version}`;
	const conflict = () => new Error("EmDash 409 on PUT /content/x: CONFLICT Content has been modified since last read (version conflict)");
	const view = (): EntryItem => ({ ...entry, data: { ...entry.data, ...entry.draft } });
	const client = {
		calls,
		editElsewhere() {
			version += 1;
		},
		async findByField() {
			return { ...entry, data: { ...entry.data } };
		},
		async getEntry() {
			calls.push("get");
			return { item: view(), rev: rev() };
		},
		slugs: [] as string[],
		async updateEntry(_c: string, _id: string, body: { data: Record<string, unknown>; _rev?: string; slug?: string }) {
			if (body.slug) client.slugs.push(body.slug);
			calls.push(`put ${JSON.stringify(body.data)} ${body._rev}`);
			if (body._rev !== rev()) throw conflict();
			if (Object.keys(body.data).length > 0) {
				entry.draft = { ...entry.draft, ...body.data };
				entry.draftRevisionId = `draft-${version}`;
				version += 1;
			}
			return { item: view(), rev: rev() };
		},
		async publishEntry(_c: string, _id: string, r?: string) {
			calls.push(`publish ${r}`);
			if (r !== rev()) throw conflict();
			entry.data = { ...entry.data, ...entry.draft };
			delete entry.draft;
			entry.liveRevisionId = entry.draftRevisionId ?? entry.liveRevisionId ?? "live";
			entry.draftRevisionId = null;
			entry.status = "published";
			version += 1;
			return rev();
		},
		async unpublishEntry() {
			calls.push("unpublish");
			return rev();
		},
	};
	return client;
}

const published = (data: Record<string, unknown>): EntryItem => ({ id: "e1", slug: "shirt", status: "published", data, liveRevisionId: "live-1", draftRevisionId: null });
const upsert = (writer: EntryWriter, data: Record<string, unknown>) =>
	writer.upsert({ collection: "product_variations", wooId: 121, slug: "shirt", data, publish: true });

test("a changed published entry is saved and published with the revision each step produced", async () => {
	const entry = published({ price: 12.5, stock_quantity: 7 });
	const client = fakeClient(entry);
	const writer = new EntryWriter(client as unknown as EmDashClient, false);
	await upsert(writer, { price: 29.95, stock_quantity: 2 });
	assert.deepEqual(entry.data, { price: 29.95, stock_quantity: 2 });
	assert.deepEqual(client.calls, ["get", 'put {"price":29.95,"stock_quantity":2} rev-1', "publish rev-2"]);
	assert.equal(writer.republished, 1);
});

test("an unchanged entry is not published again", async () => {
	const client = fakeClient(published({ price: 12.5, content: [{ _type: "block", _key: "a1", children: [] }] }));
	const writer = new EntryWriter(client as unknown as EmDashClient, false);
	await upsert(writer, { price: 12.5, content: [{ _type: "block", _key: "zz", children: [] }] });
	assert.deepEqual(client.calls, ["get", "put {} rev-1"]);
	assert.equal(writer.unchanged, 1);
	assert.equal(writer.republished, 0);
});

test("a published entry with unpublished edits is left untouched", async () => {
	const entry = { ...published({ price: 12.5 }), draftRevisionId: "draft-0", draft: { note: "Draft-only text" } };
	const client = fakeClient(entry);
	const writer = new EntryWriter(client as unknown as EmDashClient, false);
	await assert.rejects(upsert(writer, { price: 29.95 }), PendingDraftError);
	assert.deepEqual(client.calls, ["get"]);
	assert.deepEqual(entry.data, { price: 12.5 });
});

test("--publish-pending-drafts updates the entry and publishes the edits with it", async () => {
	const entry = { ...published({ price: 12.5 }), draftRevisionId: "draft-0", draft: { note: "Draft-only text" } };
	const client = fakeClient(entry);
	const writer = new EntryWriter(client as unknown as EmDashClient, false, undefined, true);
	await upsert(writer, { price: 29.95 });
	assert.deepEqual(entry.data, { price: 29.95, note: "Draft-only text" });
});

test("an edit made in EmDash between the two passes stops the second pass", async () => {
	const entry = published({ price: 12.5 });
	const client = fakeClient(entry);
	const writer = new EntryWriter(client as unknown as EmDashClient, false);
	await upsert(writer, { price: 29.95 });
	client.editElsewhere();
	await assert.rejects(writer.patch("products", "e1", { product_links: { upsells: ["x"] } }, true), /changed in EmDash while the import was running/);
	assert.equal(entry.data.product_links, undefined);
});

test("changedFields ignores Portable Text keys and treats null like a missing value", () => {
	assert.deepEqual(changedFields({ a: null, b: 1, c: [{ _key: "x", t: "same" }] }, { b: 2, c: [{ _key: "y", t: "same" }] }), { b: 1 });
});

test("a slug shortened in WooCommerce is updated, the importer's own collision suffix is kept", async () => {
	const renamed = fakeClient({ ...published({ price: 1 }), slug: "shirt-blue" });
	const writer = new EntryWriter(renamed as unknown as EmDashClient, false);
	await upsert(writer, { price: 1 });
	assert.ok(renamed.slugs.includes("shirt"));

	const suffixed = fakeClient({ ...published({ price: 1 }), slug: "shirt-121" });
	await upsert(new EntryWriter(suffixed as unknown as EmDashClient, false), { price: 1 });
	assert.deepEqual(suffixed.slugs, []);
});
