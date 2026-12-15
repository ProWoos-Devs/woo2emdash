import type { EmDashClient } from "../emdash/client.ts";
import { log } from "../log.ts";
import type { WooImage } from "../woo/types.ts";

/** Value stored in an EmDash image field (the `MediaValue` shape from the emdash package). */
export interface MediaValue {
	id: string;
	src?: string;
	filename?: string;
	mimeType?: string;
	width?: number;
	height?: number;
	alt?: string;
}

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 5;

async function downloadImage(src: string, origins: ReadonlySet<string>) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 30_000);
	try {
		let url = new URL(src);
		for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
			if (!origins.has(url.origin) || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
				throw new Error(`Unapproved media origin ${url.origin}. Configure a trusted CDN with --media-origin.`);
			}
			const res = await fetch(url, { redirect: "manual", signal: controller.signal });
			if ([301, 302, 303, 307, 308].includes(res.status)) {
				const location = res.headers.get("location");
				await res.body?.cancel();
				if (!location) throw new Error("Image redirect has no destination.");
				url = new URL(location, url);
				continue;
			}
			if (!res.ok || !res.body) throw new Error(`Image download returned HTTP ${res.status}.`);
			const contentType = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
			if (!contentType?.startsWith("image/")) throw new Error("The media server did not return an image.");
			if (Number(res.headers.get("content-length")) > MAX_IMAGE_BYTES) throw new Error("Image exceeds 20 MiB.");
			const reader = res.body.getReader();
			const chunks: Uint8Array[] = [];
			let size = 0;
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				size += value.byteLength;
				if (size > MAX_IMAGE_BYTES) throw new Error("Image exceeds 20 MiB.");
				chunks.push(value);
			}
			if (!size) throw new Error("The media server returned an empty image.");
			return { bytes: Buffer.concat(chunks, size), contentType, url };
		}
		throw new Error("Too many image redirects.");
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
}

/**
 * Completed uploads are shared between entries. A failed image is logged and
 * returns nothing, like a missing one; `hasFailed` tells the two apart so the
 * caller can keep what the entry already has. In a dry run nothing is
 * downloaded or uploaded; only the origin check runs.
 */
export class MediaImporter {
	private readonly cache = new Map<string, MediaValue | null>();
	private readonly failedSources = new Set<string>();
	private readonly client: EmDashClient;
	private readonly origins: ReadonlySet<string>;
	private readonly dryRun: boolean;
	uploaded = 0;
	reused = 0;
	failed = 0;

	constructor(client: EmDashClient, origins: ReadonlySet<string>, dryRun = false) {
		this.client = client;
		this.origins = origins;
		this.dryRun = dryRun;
	}

	/** True when this image was attempted in this run and could not be transferred. */
	hasFailed(img: { src?: string } | undefined | null): boolean {
		return Boolean(img?.src) && this.failedSources.has(img!.src!);
	}

	fromUrl(src: string, alt: string): Promise<MediaValue | undefined> {
		return this.image({ id: 0, src, name: "", alt });
	}

	async image(img: WooImage | undefined): Promise<MediaValue | undefined> {
		if (!img?.src) return undefined;
		let value = this.cache.get(img.src);
		if (value === undefined) {
			try {
				if (this.dryRun) {
					const url = new URL(img.src);
					if (!this.origins.has(url.origin)) throw new Error(`Unapproved media origin ${url.origin}. Configure a trusted CDN with --media-origin.`);
					return { id: "dry-run", src: img.src, ...(img.alt ? { alt: img.alt } : {}) };
				}
				const { bytes, contentType, url } = await downloadImage(img.src, this.origins);
				const filename = decodeURIComponent(url.pathname.split("/").pop() || `image-${img.id}`);
				const item = await this.client.uploadMedia(bytes, filename, contentType);
				if (item.deduplicated) this.reused += 1;
				else this.uploaded += 1;
				value = { id: item.id, src: item.url, filename: item.filename, mimeType: item.mimeType };
				if (item.width !== undefined) value.width = item.width;
				if (item.height !== undefined) value.height = item.height;
				this.cache.set(img.src, value);
			} catch (error) {
				this.failed += 1;
				this.failedSources.add(img.src);
				log.warn(`image ${img.src}: ${error instanceof Error ? error.message : String(error)}`);
				value = null;
				if (!this.dryRun) this.cache.set(img.src, value);
			}
		}
		if (!value) return undefined;
		return img.alt ? { ...value, alt: img.alt } : value;
	}
}

/**
 * A failed transfer must not be written as "no image". On an entry that already
 * exists, the fields whose images failed are taken out of the update so EmDash
 * keeps what it has: the featured image, the whole gallery if any member
 * failed, and the description if an image inside it failed. Returns the names
 * of the fields held back.
 */
export function holdBackFailedMedia(data: Record<string, unknown>, failed: { featured_image?: boolean; gallery?: boolean; content?: boolean }): string[] {
	const held: string[] = [];
	for (const field of ["featured_image", "gallery", "content"] as const) {
		if (failed[field] && field in data) {
			delete data[field];
			held.push(field);
		}
	}
	return held;
}
