import assert from "node:assert/strict";
import { test } from "node:test";
import { relinkImages } from "../src/import/images.ts";
import type { MediaImporter } from "../src/import/media.ts";

const fakeMedia = {
	calls: [] as string[],
	async fromUrl(src: string) {
		this.calls.push(src);
		return src.includes("missing") ? undefined : { id: `media-${this.calls.length}`, src: `/_emdash/api/media/file/${this.calls.length}.jpg` };
	},
} as unknown as MediaImporter & { calls: string[] };

test("relinkImages repoints image blocks, including nested ones, and leaves failures untouched", async () => {
	const blocks = [
		{ _type: "block", children: [{ _type: "span", text: "hi" }] },
		{ _type: "image", _key: "a", asset: { _type: "reference", _ref: "https://old/a.jpg", url: "https://old/a.jpg" }, alt: "A" },
		{ _type: "gallery", images: [{ _type: "image", asset: { _type: "reference", _ref: "1", url: "https://old/g.jpg" } }] },
		{ _type: "image", asset: { _type: "reference", _ref: "x", url: "https://old/missing.jpg" } },
		{ _type: "image", asset: { _type: "reference", _ref: "already", url: "/_emdash/api/media/file/z.jpg" } },
	];
	const { blocks: out, relinked, failed } = await relinkImages(blocks, fakeMedia);
	assert.equal(relinked, 2);
	assert.equal(failed, 1);
	const [, a, gallery, missing, already] = out as Array<Record<string, any>>;
	assert.equal(a?.asset._ref, "media-1");
	assert.equal(a?.asset.url, "/_emdash/api/media/file/1.jpg");
	assert.equal(gallery?.images[0].asset._ref, "media-2");
	assert.equal(missing?.asset._ref, "x");
	assert.equal(already?.asset._ref, "already");
	assert.deepEqual(blocks[1], { _type: "image", _key: "a", asset: { _type: "reference", _ref: "https://old/a.jpg", url: "https://old/a.jpg" }, alt: "A" });
});
