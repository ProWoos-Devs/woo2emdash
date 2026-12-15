import assert from "node:assert/strict";
import { test } from "node:test";

import { fromOtherStore } from "../src/import/reconcile.ts";
import { WooClient, type ListingCheck } from "../src/woo/client.ts";

/** Serve `pages` in order; `headers(page)` gives the pagination headers of each response. */
async function read(pages: Array<Array<{ id: number }>>, headers: (page: number) => Record<string, string>, limit?: number) {
	const realFetch = globalThis.fetch;
	let requests = 0;
	globalThis.fetch = (async (input: URL | string) => {
		requests += 1;
		const page = Number(new URL(String(input)).searchParams.get("page"));
		return new Response(JSON.stringify(pages[page - 1] ?? []), { status: 200, headers: headers(page) });
	}) as typeof fetch;
	try {
		const check: ListingCheck = { complete: false };
		const ids: number[] = [];
		const woo = new WooClient({ url: "https://shop.test", consumerKey: "ck", consumerSecret: "cs" });
		for await (const item of woo.all<{ id: number }>("products", {}, limit, check)) ids.push(item.id);
		return { ids, check, requests };
	} finally {
		globalThis.fetch = realFetch;
	}
}

const items = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: from + i }));

test("a listing with both headers and matching counts is complete", async () => {
	const { ids, check } = await read([items(1, 100), items(101, 20)], () => ({ "x-wp-total": "120", "x-wp-totalpages": "2" }));
	assert.equal(ids.length, 120);
	assert.deepEqual(check, { complete: true });
});

test("a total without a page count is never taken as complete", async () => {
	const { ids, check } = await read([items(1, 2)], () => ({ "x-wp-total": "4" }));
	assert.deepEqual(ids, [1, 2]);
	assert.equal(check.complete, false);
	assert.match(check.reason ?? "", /no pagination headers/);
});

test("without a page count the reader goes on until a page comes back short", async () => {
	const { ids, check, requests } = await read([items(1, 100), items(101, 100), items(201, 5)], () => ({}));
	assert.equal(ids.length, 205);
	assert.equal(requests, 3);
	assert.equal(check.complete, false);
});

test("fewer items than announced, an id listed twice and an early empty page are each incomplete", async () => {
	const short = await read([items(1, 3)], () => ({ "x-wp-total": "4", "x-wp-totalpages": "1" }));
	assert.match(short.check.reason ?? "", /3 items were read, WooCommerce announced 4/);
	const twice = await read([[{ id: 1 }, { id: 2 }, { id: 2 }]], () => ({ "x-wp-total": "3", "x-wp-totalpages": "1" }));
	assert.match(twice.check.reason ?? "", /id 2 was listed twice/);
	const empty = await read([items(1, 100), []], () => ({ "x-wp-total": "250", "x-wp-totalpages": "3" }));
	assert.match(empty.check.reason ?? "", /page 2 of 3 came back empty/);
	for (const r of [short, twice, empty]) assert.equal(r.check.complete, false);
});

test("a listing cut short by a limit is not complete", async () => {
	const { ids, check } = await read([items(1, 100)], () => ({ "x-wp-total": "100", "x-wp-totalpages": "1" }), 10);
	assert.equal(ids.length, 10);
	assert.equal(check.complete, false);
});

test("an entry whose stored WooCommerce URL is on another origin belongs to another store", () => {
	assert.equal(fromOtherStore("https://shop-a.test/product/book/", "https://shop-b.test/product/other/"), true);
	assert.equal(fromOtherStore("https://shop-a.test/product/book/", "https://shop-a.test/product/book-renamed/"), false);
	assert.equal(fromOtherStore("https://shop-a.test/product/x/?attribute_pa_color=red", "https://shop-a.test/product/x/"), false);
	assert.equal(fromOtherStore(undefined, "https://shop-b.test/product/other/"), false);
});
