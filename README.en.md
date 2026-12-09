<p align="right"><a href="README.md">Versão em português</a></p>

<h1 align="center">ZapRelay</h1>

<p align="center">
A private MCP server that lets ChatGPT send messages to its owner's WhatsApp through Evolution API.
</p>

<p align="center">
  <a href="#-project">Project</a> |
  <a href="#-architecture">Architecture</a> |
  <a href="#-local-testing">Local testing</a> |
  <a href="#-deployment">Deployment</a> |
  <a href="#-security-and-limitations">Security</a>
</p>

## 📖 Project

**ZapRelay** connects ChatGPT to WhatsApp through an MCP tool named `enviar_whatsapp`. The tool accepts only the message text: the recipient is fixed in the configuration and cannot be changed by the model.

The project includes:

- a TypeScript MCP server for Cloudflare Workers;
- OAuth 2.1 for private authorization from ChatGPT;
- Evolution API 2.3.8, PostgreSQL, and Redis in Docker Compose for development;
- a container and deployment guide for running Evolution on Google Cloud Run;
- scripts for environment setup, instance connection, and delivery testing;
- automated tests that never send real messages.

## 🏗️ Architecture

```text
ChatGPT
   │ OAuth 2.1 + MCP Streamable HTTP
   ▼
Cloudflare Worker
   │ HTTPS + API key
   ▼
Evolution API on Google Cloud Run
   │
   ▼
Owner's WhatsApp
```

The monorepo is organized as follows:

- `apps/mcp-worker`: MCP server for Cloudflare Workers;
- `compose.yaml`: local environment with Evolution, PostgreSQL, and Redis;
- `infra/cloud-run`: image and reference configuration for Cloud Run;
- `scripts`: secure initialization and instance connection;
- `docs`: architecture and the complete deployment guide.

See [docs/arquitetura.md](docs/arquitetura.md) for more details. That document is currently available in Portuguese.

## ✅ Local prerequisites

- Node.js 24 LTS (recommended; the tooling requires at least 22.12);
- Docker with Compose;
- a WhatsApp account that can scan the connection QR Code.

## 🧪 Local testing

Install the dependencies and generate local files with random secrets:

```bash
npm install
npm run env:init
```

Edit `.env` and set your number in `WHATSAPP_TARGET_NUMBER`, using country code, area code, and number with digits only, for example `5571999999999`. Set the same value in `apps/mcp-worker/.dev.vars`. The setup script creates this file and copies the Evolution key to it.

Start Evolution and create the instance:

```bash
npm run evolution:up
docker compose ps
npm run evolution:setup
```

The command saves the QR Code to `.local/whatsapp-qr.png`. In WhatsApp, open **Linked devices → Link a device** and scan the file. Check the connection state until it becomes `open`:

```bash
npm run evolution:status
```

If the QR Code expires, generate another one with:

```bash
npm run evolution:connect
```

Start the MCP server in another terminal:

```bash
npm run dev:mcp
```

The local endpoint is `http://localhost:8787/mcp`. The bundled client reads `DEV_BEARER_TOKEN` from `apps/mcp-worker/.dev.vars` without displaying it. List the tool without sending a message:

```bash
npm run mcp:tools
```

After confirming that the configured number is yours, send a real test message:

```bash
npm run mcp:send -- "ZapRelay test"
```

Run the automated checks:

```bash
npm run check
npm run build
```

To follow logs or stop the containers:

```bash
npm run evolution:logs
npm run evolution:down
```

`docker compose down` preserves the volumes. Running `docker compose down --volumes` deletes the database, cache, and session, requiring WhatsApp to be linked again.

## 🚀 Deployment

In production, the MCP Worker runs on Cloudflare while Evolution runs on Google Cloud Run with external PostgreSQL, Redis, and session storage.

The complete step-by-step guide is available in [docs/deploy.md](docs/deploy.md). Container-specific reference material is available in [infra/cloud-run/README.md](infra/cloud-run/README.md).

Cloud Run and the supporting services require billing to be enabled. Free quotas may cover a low-volume workload, but they do not guarantee a zero bill. Before considering the environment reliable, verify that the WhatsApp session survives scale-to-zero and reconnects without a new QR Code.

## 🔐 Security and limitations

- `.env`, `.dev.vars`, QR Codes, and keys are excluded from version control;
- the tool does not accept a different recipient number;
- the remote MCP server uses OAuth 2.1 and restricts access to the configured owner;
- an ambiguous delivery result is never retried automatically, preventing duplicates;
- the integration uses WhatsApp Web through Evolution/Baileys and may require reconnection;
- this integration does not use the official WhatsApp API;
- in production, protect `POST /authorize` with Cloudflare rate limiting and use a long, random, unique administrator password.

---

Developed by [Guilherme da Invenção](https://github.com/invencaosts).
