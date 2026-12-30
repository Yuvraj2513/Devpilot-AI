import test from "node:test";
import assert from "node:assert/strict";
import { diagnose } from "../scripts/doctor.mjs";
import pkg from "../package.json" with { type: "json" };
const mock = (op, flag, service) =>
  op === "ps"
    ? "api\r\nredis\r\nworker\r\nmongo\r\nqdrant"
    : service === "redis"
      ? "PONG"
      : "1";
test("local diagnostics cover services, version and heartbeat", async () => {
  const rows = await diagnose(mock, async () => ({
    version: pkg.version,
    helperReady: true,
  }));
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.ok));
});
test("offline or wrong version never shows all green and does not log raw errors", async () => {
  const offline = await diagnose(
    () => null,
    async () => {
      throw Error("secret");
    },
  );
  assert.ok(offline.every((r) => !r.ok));
  assert.ok(!JSON.stringify(offline).includes("secret"));
  const stale = await diagnose(mock, async () => ({
    version: "old",
    helperReady: false,
  }));
  assert.equal(stale.filter((r) => !r.ok).length, 2);
});
test("a missing vector service is visible",async()=>{
 const rows=await diagnose((...args)=>mock(...args).replace("qdrant",""),async()=>({version:pkg.version,helperReady:true}));
 assert.equal(rows[0].ok,false);assert.match(rows[0].hint,/qdrant/);
});

import { spawnSync } from "node:child_process";
test("hosted configuration requires HTTPS, keeps local execution off and validates Gemini setup",()=>{
 const run=extra=>spawnSync(process.execPath,["--input-type=module","-e",'import "./packages/core/src/config.js"'],{env:{NODE_ENV:"production",APP_ORIGIN:"https://demo.example.org",REDIS_URL:"redis://localhost",MONGO_URL:"mongodb://localhost",JWT_SECRET:"x".repeat(48),AI_MODE:"demo",...extra},encoding:"utf8"});
 assert.equal(run({}).status,0);
 assert.match(run({APP_ORIGIN:"http://localhost:4000"}).stderr,/HTTPS origin/);
 assert.match(run({DEVPILOT_LOCAL_CHECKS:"1"}).stderr,/trusted desktop/);
 assert.match(run({AI_MODE:"gemini",GEMINI_API_KEY:""}).stderr,/GEMINI_API_KEY/);
});
