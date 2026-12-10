<p align="right"><a href="README.md">Versão em português</a></p>

<h1 align="center">ZapRelay</h1>

<p align="center">
A private MCP server that lets ChatGPT send messages to its owner's WhatsApp using Baileys.
</p>

<p align="center">
  <a href="#-project">Project</a> |
  <a href="#-architecture">Architecture</a> |
  <a href="#-local-testing">Local testing</a> |
  <a href="#-deployment">Deployment</a> |
  <a href="#-security-and-limitations">Security</a>
</p>

## 📖 Project

**ZapRelay** connects ChatGPT to the owner's WhatsApp through the
`enviar_whatsapp` MCP tool. The tool accepts only message text. The recipient is
fixed in the backend and cannot be selected by the model.

This version talks to Baileys directly, removing Evolution API, PostgreSQL, and
Redis. The WhatsApp session is encrypted before it reaches a local volume or
Cloudflare R2.

- TypeScript MCP with OAuth 2.1 on Cloudflare Workers;
- Node.js/Baileys WhatsApp service on Google Cloud Run;
- AES-256-GCM encrypted session snapshots;
- lease and conditional writes to prevent concurrent writers;
- single delivery attempt when the result may be ambiguous;
- recipient configured only in the backend.

## 🏗️ Architecture

```text
ChatGPT ──OAuth/MCP──► Cloudflare Worker
                              │ text + Bearer token
                              ▼
                      Baileys on Cloud Run ──► WhatsApp
                              │
                              └── encrypted session ──► Cloudflare R2
```

See [docs/arquitetura.md](docs/arquitetura.md) for implementation details. The
previous Evolution-based stack is kept under `infra/legacy` as a reference;
this migration does not remove its local containers or volumes.

## ✅ Local requirements

- Node.js 24 LTS;
- Docker with Compose;
- a WhatsApp account able to scan a linked-device QR code.

## 🧪 Local testing

Install dependencies and update local environment files without overwriting
existing values:

```bash
npm install
npm run env:init
```

Edit `.env` and verify `WHATSAPP_TARGET_NUMBER`, using country code, area code,
and number with digits only. The new service requires new pairing; the
Evolution session is not copied automatically.

Start the service on local port `8090`:

```bash
npm run whatsapp:up
npm run whatsapp:status
npm run whatsapp:connect
```

If the port is busy, change `WHATSAPP_HTTP_PORT` in `.env` and set
`WHATSAPP_API_URL` in `apps/mcp-worker/.dev.vars` to the same port.

The last command keeps the connection open and saves the QR code to
`.local/whatsapp-qr.png`. Scan it from **WhatsApp → Linked devices → Link a
device**, then confirm that the state is connected.

Start the MCP in another terminal:

```bash
npm run dev:mcp
npm run mcp:tools
```

After pairing, make an explicit real delivery with:

```bash
npm run mcp:send -- "ZapRelay test"
```

Automated tests do not send real messages:

```bash
npm run check
npm run build
```

Stop the service without deleting its session:

```bash
npm run whatsapp:down
```

Do not run `docker compose down --volumes` if you want to preserve local pairing.

## 🚀 Deployment

Follow [docs/deploy.md](docs/deploy.md). In production:

- the Baileys service scales to zero on Cloud Run;
- its encrypted snapshot is stored in R2;
- the MCP runs on a Cloudflare Worker with OAuth;
- keys, recipient, and R2 credentials stay in secrets outside Git.

Validate reconnection after Cloud Run scales to zero before relying on the
service. Cloud Run, R2, and Workers have separate pricing and allowances; this
repository does not promise zero cost.

## 🔐 Security and limitations

- `.env`, `.dev.vars`, QR codes, and snapshots are ignored by Git;
- the session encryption key is never stored in R2;
- the delivery endpoint does not accept a recipient;
- the Worker never automatically retries an uncertain POST;
- production OAuth login should be rate limited;
- Baileys uses WhatsApp Web and is not Meta's official API.

---

Developed by [Guilherme Santos](https://github.com/invencaosts).
