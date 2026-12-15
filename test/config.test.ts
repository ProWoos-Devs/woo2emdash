import assert from "node:assert/strict";
import { test } from "node:test";

import { isRealDate, parseCli } from "../src/config.ts";

test("--limit takes whole positive numbers only", () => {
	assert.equal(parseCli(["import", "--limit", "25"]).flags.limit, 25);
	for (const bad of ["1x", "2.5", "0", "", "1e3", "99999999999999999999"]) {
		assert.throws(() => parseCli(["import", "--limit", bad]), /--limit must be a positive whole number/, bad);
	}
});

test("--since takes dates that exist", () => {
	assert.equal(isRealDate("2026-09-01"), true);
	assert.equal(isRealDate("2026-09-01T00:00:00Z"), true);
	assert.equal(isRealDate("2028-02-29"), true);
	for (const bad of ["2026-02-31", "2027-02-29", "2026-13-01", "yesterday", "09/01/2026", "2026-9-1"]) assert.equal(isRealDate(bad), false, bad);
	assert.throws(() => parseCli(["import", "--since", "2026-02-31"]), /--since must be an ISO 8601 date/);
});
