import { createMailServer } from "./http-server";
import { MailHub } from "./mail-hub";

const port = Number(process.env.VETTA_SERVICE_PORT);
const token = process.env.VETTA_MAIL_TOKEN;
if (!Number.isInteger(port) || !token) {
  console.error("VETTA_SERVICE_PORT and VETTA_MAIL_TOKEN are required");
  process.exit(1);
}
// Child processes and crash reports have no use for it.
delete process.env.VETTA_MAIL_TOKEN;

const hub = new MailHub();
const server = createMailServer(hub, token);
server.listen(port, "127.0.0.1");

function stop(): void {
  hub.close();
  server.close();
  server.closeAllConnections();
  process.exit(0);
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);

// This process holds passwords in memory, so it must not outlive Vetta, even after a crash.
const parent = process.ppid;
setInterval(() => {
  try {
    process.kill(parent, 0);
  } catch {
    stop();
  }
}, 5_000).unref();
