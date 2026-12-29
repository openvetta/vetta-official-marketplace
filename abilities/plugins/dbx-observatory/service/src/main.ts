import { join } from "node:path";
import { DbxMcpClient } from "./dbx-mcp-client";
import { createDbxHttpServer } from "./http-router";
import { createMetricsCollector } from "./metrics-collector";
import { ObservatoryService } from "./observatory-service";

const port = Number(process.env.VETTA_SERVICE_PORT);
const token = process.env.VETTA_DBX_TOKEN;
if (!Number.isInteger(port) || port <= 0 || !token) {
  console.error("VETTA_SERVICE_PORT and VETTA_DBX_TOKEN are required");
  process.exit(1);
}
// Child processes and crash reports have no use for the service credential.
delete process.env.VETTA_DBX_TOKEN;

const dataDir = process.env.VETTA_SERVICE_DATA_DIR ?? join(process.cwd(), "service-data");
let service: ObservatoryService;
const collector = createMetricsCollector((connectionId, sql, options) =>
  service.queryDatabase(connectionId, sql, options),
);
service = new ObservatoryService({
  dataDir,
  version: "0.1.0",
  collector,
  createClient: (customPath) => new DbxMcpClient({ customPath }),
});
void service.start().catch(() => undefined);

const server = createDbxHttpServer(service, token);
server.listen(port, "127.0.0.1");

let stopping = false;
function stop(): void {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  // Always finish the dbx-mcp child before exiting so it is not left behind.
  void service.close().finally(() => process.exit(0));
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);

// The service owns a child process, so it must not outlive Vetta even after a host crash.
const parent = process.ppid;
setInterval(() => {
  try {
    process.kill(parent, 0);
  } catch {
    stop();
  }
}, 5_000).unref();
