import type { MediaImporter } from "./media.ts";

/**
 * After HTML or Gutenberg conversion, image blocks still point at the
 * WooCommerce upload URLs. Upload each one to EmDash media and repoint the
 * block's asset reference at the EmDash media item. Walks nested structures
 * (galleries, columns) generically, so it does not depend on the converter's
 * block catalogue.
 */
export async function relinkImages(blocks: unknown[], media: MediaImporter): Promise<{ blocks: unknown[]; relinked: number; failed: number }> {
	let relinked = 0;
	let failed = 0;
	const seen = new Map<string, Promise<{ id: string; src?: string } | undefined>>();

	const walk = async (node: unknown): Promise<unknown> => {
		if (Array.isArray(node)) {
			const result = [];
			for (const child of node) result.push(await walk(child));
			return result;
		}
		if (!node || typeof node !== "object") return node;
		const obj = { ...(node as Record<string, unknown>) };
		if (obj._type === "image" && obj.asset && typeof obj.asset === "object") {
			const asset = { ...(obj.asset as Record<string, unknown>) };
			const url = typeof asset.url === "string" ? asset.url : "";
			if (/^https?:\/\//i.test(url)) {
				let p = seen.get(url);
				if (!p) {
					p = media.fromUrl(url, typeof obj.alt === "string" ? obj.alt : "");
					seen.set(url, p);
				}
				const item = await p;
				if (item) {
					asset._ref = item.id;
					if (item.src) asset.url = item.src;
					relinked += 1;
				} else {
					failed += 1;
				}
			}
			obj.asset = asset;
		}
		for (const [k, v] of Object.entries(obj)) {
			if (k !== "asset" && (Array.isArray(v) || (v && typeof v === "object"))) obj[k] = await walk(v);
		}
		return obj;
	};

	const out = (await walk(blocks)) as unknown[];
	return { blocks: out, relinked, failed };
}


/** Image-bearing descriptions must retain their uploaded references during a media-free rerun. */
export function hasImageBlock(node: unknown): boolean {
	if (!node || typeof node !== "object") return false;
	if ("_type" in node && node._type === "image") return true;
	return Object.values(node).some(hasImageBlock);
}
