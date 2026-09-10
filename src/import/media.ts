import { log } from "../log.ts";
import type { EmDashClient } from "../emdash/client.ts";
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

/**
 * Downloads WooCommerce images and uploads them to EmDash media. One upload
 * per distinct source URL per run; EmDash itself deduplicates by content hash,
 * so re-runs do not pile up copies either.
 */
export class MediaImporter {
	private readonly cache = new Map<string, Promise<MediaValue | undefined>>();
	uploaded = 0;
	reused = 0;
	failed = 0;

	private readonly client: EmDashClient;
	private readonly dryRun: boolean;

	constructor(client: EmDashClient, dryRun: boolean) {
		this.client = client;
		this.dryRun = dryRun;
	}

	/** Same as image(), for a bare URL found inside description HTML. */
	fromUrl(src: string, alt: string): Promise<MediaValue | undefined> {
		return this.image({ id: 0, src, name: "", alt });
	}

	async image(img: WooImage | undefined): Promise<MediaValue | undefined> {
		if (!img?.src) return undefined;
		if (this.dryRun) return { id: "dry-run", src: img.src, alt: img.alt };
		let p = this.cache.get(img.src);
		if (!p) {
			p = this.fetchAndUpload(img);
			this.cache.set(img.src, p);
		}
		return p;
	}

	private async fetchAndUpload(img: WooImage): Promise<MediaValue | undefined> {
		try {
			const res = await fetch(img.src, { headers: { "User-Agent": "woo2emdash/0.0.1" } });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const bytes = new Uint8Array(await res.arrayBuffer());
			const contentType = res.headers.get("content-type")?.split(";")[0] ?? "application/octet-stream";
			const filename = decodeURIComponent(new URL(img.src).pathname.split("/").pop() || "image") || `image-${img.id}`;
			const item = await this.client.uploadMedia(bytes, filename, contentType);
			if (item.deduplicated) this.reused += 1;
			else this.uploaded += 1;
			const value: MediaValue = { id: item.id, src: item.url, filename: item.filename, mimeType: item.mimeType };
			if (item.width !== undefined) value.width = item.width;
			if (item.height !== undefined) value.height = item.height;
			if (img.alt) value.alt = img.alt;
			return value;
		} catch (e) {
			this.failed += 1;
			log.warn(`image ${img.src}: ${e instanceof Error ? e.message : String(e)}`);
			return undefined;
		}
	}
}
