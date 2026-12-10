import { loadConfig } from "./config.js";
import { createHttpServer } from "./server.js";
import { WhatsAppService } from "./whatsapp.js";

const config = loadConfig();
const server = createHttpServer(config, new WhatsAppService(config));

server.listen(config.port, "0.0.0.0", () => {
  console.log(`ZapRelay WhatsApp service listening on port ${config.port}`);
});

function shutdown(): void {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 9_000).unref();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
