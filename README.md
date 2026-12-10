<p align="right"><a href="README.en.md">English version</a></p>

<h1 align="center">ZapRelay</h1>

<p align="center">
MCP privado que permite ao ChatGPT enviar mensagens para o WhatsApp do proprietário usando Baileys.
</p>

<p align="center">
  <a href="#-projeto">Projeto</a> |
  <a href="#-arquitetura">Arquitetura</a> |
  <a href="#-teste-local">Teste local</a> |
  <a href="#-deploy">Deploy</a> |
  <a href="#-segurança-e-limites">Segurança</a>
</p>

## 📖 Projeto

O **ZapRelay** conecta o ChatGPT ao próprio WhatsApp por meio da ferramenta MCP
`enviar_whatsapp`. A ferramenta recebe somente o texto. O destinatário é fixado
no serviço e não pode ser escolhido pelo modelo.

Esta versão usa Baileys diretamente e dispensa Evolution API, PostgreSQL e
Redis. A sessão é cifrada antes de ser salva em um volume local ou no
Cloudflare R2.

- MCP TypeScript com OAuth 2.1 no Cloudflare Workers;
- serviço WhatsApp Node.js/Baileys no Google Cloud Run;
- snapshot de sessão cifrado com AES-256-GCM;
- lease e gravação condicional para impedir escritores concorrentes;
- envio único, sem repetição automática quando o resultado é ambíguo;
- destino configurado apenas no backend.

## 🏗️ Arquitetura

```text
ChatGPT ──OAuth/MCP──► Cloudflare Worker
                              │ texto + Bearer token
                              ▼
                      Baileys no Cloud Run ──► WhatsApp
                              │
                              └── sessão cifrada ──► Cloudflare R2
```

Veja [docs/arquitetura.md](docs/arquitetura.md) para os detalhes. A instalação
anterior baseada em Evolution foi preservada em `infra/legacy` somente como
referência; seus containers e volumes locais não são removidos pela migração.

## ✅ Pré-requisitos locais

- Node.js 24 LTS;
- Docker com Compose;
- WhatsApp capaz de ler o QR Code de um novo dispositivo.

## 🧪 Teste local

Instale as dependências e atualize o ambiente sem substituir valores que já
existem:

```bash
npm install
npm run env:init
```

Edite `.env` e confirme `WHATSAPP_TARGET_NUMBER` com DDI, DDD e número, somente
dígitos. O novo serviço exige um novo pareamento; a sessão da Evolution não é
copiada automaticamente.

Suba o serviço na porta local `8090`:

```bash
npm run whatsapp:up
npm run whatsapp:status
npm run whatsapp:connect
```

Se a porta estiver ocupada, altere `WHATSAPP_HTTP_PORT` no `.env` e ajuste
`WHATSAPP_API_URL` em `apps/mcp-worker/.dev.vars` para a mesma porta.

O último comando mantém a conexão aberta e salva o QR Code em
`.local/whatsapp-qr.png`. Escaneie em **WhatsApp → Dispositivos conectados →
Conectar dispositivo** e confirme que o estado passou para conectado.

Inicie o MCP em outro terminal:

```bash
npm run dev:mcp
npm run mcp:tools
```

Depois do pareamento, um envio real e explícito pode ser feito com:

```bash
npm run mcp:send -- "Teste do ZapRelay"
```

Os testes automatizados não enviam mensagens reais:

```bash
npm run check
npm run build
```

Para encerrar sem apagar a sessão:

```bash
npm run whatsapp:down
```

Não use `docker compose down --volumes` se quiser preservar o pareamento local.

## 🚀 Deploy

O roteiro completo está em [docs/deploy.md](docs/deploy.md). Em produção:

- o serviço Baileys escala a zero no Cloud Run;
- o snapshot cifrado fica no R2;
- o MCP fica em um Cloudflare Worker com OAuth;
- chaves, número e credenciais R2 ficam em secrets, fora do Git.

Valide a reconexão depois de o Cloud Run escalar a zero antes de depender do
serviço. Cloud Run, R2 e Workers possuem cobranças e franquias próprias; este
repositório não promete custo zero.

## 🔐 Segurança e limites

- `.env`, `.dev.vars`, QR Code e snapshots são ignorados pelo Git;
- a chave de cifragem da sessão nunca é salva no R2;
- o endpoint de envio não aceita destinatário;
- o Worker não repete automaticamente um POST com resultado incerto;
- o login OAuth deve receber rate limiting em produção;
- Baileys usa WhatsApp Web e não é a API oficial da Meta.

---

Desenvolvido por [Guilherme Santos](https://github.com/invencaosts).
