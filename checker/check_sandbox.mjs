/**
 * Test that a misbehaving instrument only hurts itself: node checker/check_sandbox.mjs
 * Each fixture is loaded by the real host. The page around it must keep running and be told what happened.
 */
import { fileURLToPath } from "node:url";
import { runPage } from "./browser.mjs";

const EXPECT = {
  hangs: (r) => r.first === 255 && r.told === "draw_timeout",
  crashes: (r) => r.first === 255 && r.told === "draw: broken on purpose",
  draws_late: (r) => r.first === null && r.told?.startsWith("draw: draw must finish before it returns"),
  never_loads: (r) => r.first === null && r.told === "load_timeout",
  loses_device: (r) => r.first === 255 && r.second === 255 && r.told === null && r.restarts > 0,
  stays_lost: (r) => r.first === null && r.told?.startsWith("device_lost") && r.restarts === 3,
  leaves: (r) => r.first === 255 && r.told === null && leaks.length === 0,
  reaches_out: (r) => r.first === 255 && r.second === 255 && r.told === null,
  wasm_draws: (r) => r.first === 255 && r.second === 255 && r.told === null,
  wasm_hangs: (r) => r.first === 255 && r.told === "draw_timeout",
};
const leaks = [];
const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const { results } = await runPage({ page: "sandbox.html", song: fixtures, roots: { "/fixtures/": fixtures },
  routes: { "GET /leak": (request, response) => { leaks.push(request.url); response.writeHead(204).end(); } },
  job: { ids: Object.keys(EXPECT) }, timeoutMs: 60_000 });
let ok = results.map((r) => r.id).join() === Object.keys(EXPECT).join();
if (!ok) console.log(`FAIL  one answer was expected for each of ${Object.keys(EXPECT).join(", ")}`);
for (const r of results) {
  const good = EXPECT[r.id]?.(r) && r.page_kept_running && r.frames_left === 0;
  ok &&= good;
  console.log(`${good ? "pass" : "FAIL"}  ${r.id}: ${JSON.stringify(r)}`);
}
if (leaks.length) console.log(`left through: ${leaks.join(", ")}`);
process.exit(ok ? 0 : 1);
