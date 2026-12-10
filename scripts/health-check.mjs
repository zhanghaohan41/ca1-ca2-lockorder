import { probeAll } from "./lib/runtime.mjs";

const result = await probeAll();
let ok = true;
for (const [name, value] of Object.entries(result)) {
  const status = value.body ? value.body.status : "down";
  console.log("[health] " + name + " http=" + value.httpStatus + " status=" + status);
  if (value.httpStatus !== 200) ok = false;
}
if (!ok) {
  console.error("[health] one or more services are not ready");
  process.exit(1);
}
