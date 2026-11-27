import type { WooConfig } from "../config.ts";

/** Minimal WooCommerce REST API (wc/v3) reader. Read permission is all it needs. */
export class WooClient {
	private readonly base: string;
	private readonly auth: string;

	constructor(cfg: WooConfig) {
		this.base = `${cfg.url}/wp-json/wc/v3`;
		this.auth = "Basic " + Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`).toString("base64");
	}

	async get<T>(path: string, params: Record<string, string | number> = {}): Promise<{ data: T; totalPages: number; total: number }> {
		const url = new URL(`${this.base}/${path.replace(/^\//, "")}`);
		for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
		const res = await fetch(url, { redirect: "error", headers: { Authorization: this.auth, Accept: "application/json" } });
		if (!res.ok) {
			let detail = "";
			try {
				const body = (await res.json()) as { code?: string; message?: string };
				detail = body.message ? ` (${body.code ?? "error"}: ${body.message})` : "";
			} catch {
				/* not JSON */
			}
			throw new Error(`WooCommerce ${res.status} on ${url.pathname}${detail}`);
		}
		return {
			data: (await res.json()) as T,
			totalPages: Number(res.headers.get("x-wp-totalpages") ?? "1"),
			total: Number(res.headers.get("x-wp-total") ?? "0"),
		};
	}

	/** Iterate every item of a paginated collection endpoint, 100 per request. */
	async *all<T>(path: string, params: Record<string, string | number> = {}, limit?: number): AsyncGenerator<T> {
		let page = 1;
		let yielded = 0;
		for (;;) {
			const { data, totalPages } = await this.get<T[]>(path, { ...params, per_page: 100, page });
			for (const item of data) {
				yield item;
				yielded += 1;
				if (limit !== undefined && yielded >= limit) return;
			}
			if (page >= totalPages || data.length === 0) return;
			page += 1;
		}
	}

	/** Returns null when the endpoint does not exist on this store (older WooCommerce). */
	async optional<T>(path: string, params: Record<string, string | number> = {}): Promise<T | null> {
		try {
			return (await this.get<T>(path, params)).data;
		} catch (e) {
			if (e instanceof Error && /WooCommerce 404/.test(e.message)) return null;
			throw e;
		}
	}
}
