import assert from "node:assert/strict";
import { test } from "node:test";
import { holdBackFailedMedia, MediaImporter } from "../src/import/media.ts";
import { assignSlugs } from "../src/import/terms.ts";

const term = (id: number, name: string, slug: string) => ({ id, name, slug }) as never;

test("assignSlugs gives plain slugs on a fresh site and suffixes only duplicates", () => {
	const terms = [term(30, "Blue", "blue"), term(12, "Red", "red"), term(40, "Rojo", "red")];
	assert.deepEqual(Object.fromEntries(assignSlugs(terms, new Map())), { 12: "red", 30: "blue", 40: "red-40" });
});

test("assignSlugs keeps the plain slug with the EmDash term of the same name", () => {
	const terms = [term(12, "Red", "red"), term(40, "Rojo", "red")];
	assert.deepEqual(Object.fromEntries(assignSlugs(terms, new Map([["red", { label: "Rojo" }]]))), { 12: "red-12", 40: "red" });
});

test("assignSlugs suffixes every term when EmDash holds the slug under another name", () => {
	const terms = [term(12, "Red", "red")];
	assert.deepEqual(Object.fromEntries(assignSlugs(terms, new Map([["red", { label: "Crimson" }]]))), { 12: "red-12" });
});

const noUpload = { uploadMedia: () => { throw new Error("must not upload"); } } as never;

test("dry-run media never touches the network or EmDash", async () => {
	const realFetch = globalThis.fetch;
	globalThis.fetch = () => { throw new Error("must not fetch"); };
	try {
		const media = new MediaImporter(noUpload, new Set(["https://shop.test"]), true);
		const ok = await media.image({ id: 1, src: "https://shop.test/a.jpg", name: "", alt: "A" });
		assert.equal(ok?.id, "dry-run");
		assert.equal(await media.image({ id: 2, src: "https://elsewhere.test/b.jpg", name: "", alt: "" }), undefined);
		assert.equal(media.failed, 1);
	} finally {
		globalThis.fetch = realFetch;
	}
});

test("a failing image is skipped instead of failing the entry", async () => {
	const realFetch = globalThis.fetch;
	let calls = 0;
	globalThis.fetch = (async () => { calls += 1; return new Response("gone", { status: 404 }); }) as typeof fetch;
	try {
		const media = new MediaImporter(noUpload, new Set(["https://shop.test"]));
		const img = { id: 1, src: "https://shop.test/missing.jpg", name: "", alt: "" };
		assert.equal(await media.image(img), undefined);
		assert.equal(await media.image(img), undefined);
		assert.equal(media.failed, 1);
		assert.equal(calls, 1);
		assert.equal(await media.image({ id: 3, src: "https://other.test/x.jpg", name: "", alt: "" }), undefined);
		assert.equal(media.failed, 2);
		assert.equal(media.hasFailed(img), true);
		assert.equal(media.hasFailed(undefined), false);
		assert.equal(media.hasFailed({ src: "https://shop.test/never-tried.jpg" }), false);
	} finally {
		globalThis.fetch = realFetch;
	}
});

test("fields whose images failed are held back from an update, the rest go through", () => {
	const data: Record<string, unknown> = { title: "Shirt", featured_image: null, gallery: [{ image: { id: "m1" } }], content: [] };
	assert.deepEqual(holdBackFailedMedia(data, { featured_image: true, gallery: true }), ["featured_image", "gallery"]);
	assert.deepEqual(data, { title: "Shirt", content: [] });
	const removed: Record<string, unknown> = { featured_image: null, gallery: [] };
	assert.deepEqual(holdBackFailedMedia(removed, {}), []);
	assert.deepEqual(removed, { featured_image: null, gallery: [] });
});
