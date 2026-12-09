<p align="right"><a href="README.en.md">English version</a></p>

<h1 align="center">ZapRelay</h1>

<p align="center">
MCP privado que permite ao ChatGPT enviar mensagens para o WhatsApp do proprietário por meio da Evolution API.
</p>

<p align="center">
  <a href="#-projeto">Projeto</a> |
  <a href="#-arquitetura">Arquitetura</a> |
  <a href="#-teste-local">Teste local</a> |
  <a href="#-deploy">Deploy</a> |
  <a href="#-segurança-e-limites">Segurança</a>
</p>

## 📖 Projeto

O **ZapRelay** conecta o ChatGPT ao WhatsApp por meio de uma ferramenta MCP chamada `enviar_whatsapp`. A ferramenta recebe apenas o texto: o destinatário fica fixo na configuração e não pode ser alterado pelo modelo.

O projeto inclui:

- servidor MCP em TypeScript para Cloudflare Workers;
- OAuth 2.1 para autorização privada no ChatGPT;
- Evolution API 2.3.8, PostgreSQL e Redis em Docker Compose para desenvolvimento;
- container e roteiro de implantação da Evolution no Google Cloud Run;
- scripts para configurar o ambiente, conectar a instância e testar o envio;
- testes automatizados que não enviam mensagens reais.

## 🏗️ Arquitetura

```text
ChatGPT
   │ OAuth 2.1 + MCP Streamable HTTP
   ▼
Cloudflare Worker
   │ HTTPS + API key
   ▼
Evolution API no Google Cloud Run
   │
   ▼
WhatsApp do proprietário
```

O monorepo está organizado assim:

- `apps/mcp-worker`: servidor MCP para Cloudflare Workers;
- `compose.yaml`: ambiente local com Evolution, PostgreSQL e Redis;
- `infra/cloud-run`: imagem e configuração de referência para o Cloud Run;
- `scripts`: inicialização segura e conexão da instância;
- `docs`: arquitetura e guia completo de publicação.

Veja mais detalhes em [docs/arquitetura.md](docs/arquitetura.md).

## ✅ Pré-requisitos locais

- Node.js 24 LTS (recomendado; as ferramentas exigem pelo menos 22.12);
- Docker com Compose;
- uma conta de WhatsApp que possa ler o QR Code de conexão.

## 🧪 Teste local

Instale as dependências e gere os arquivos locais com segredos aleatórios:

```bash
npm install
npm run env:init
```

Edite `.env` e coloque seu número em `WHATSAPP_TARGET_NUMBER`, usando somente DDI, DDD e número, por exemplo `5571999999999`. Coloque o mesmo valor em `apps/mcp-worker/.dev.vars`. O script já cria esse arquivo e copia a chave da Evolution para ele.

Suba a Evolution e crie a instância:

```bash
npm run evolution:up
docker compose ps
npm run evolution:setup
```

O comando salva o QR Code em `.local/whatsapp-qr.png`. No WhatsApp, abra **Dispositivos conectados → Conectar dispositivo** e escaneie o arquivo. Consulte o estado até aparecer `open`:

```bash
npm run evolution:status
```

Se o QR Code expirar, gere outro com:

```bash
npm run evolution:connect
```

Inicie o MCP em outro terminal:

```bash
npm run dev:mcp
```

O endpoint local é `http://localhost:8787/mcp`. O cliente incluído lê o `DEV_BEARER_TOKEN` de `apps/mcp-worker/.dev.vars` sem exibi-lo. Liste a ferramenta sem enviar mensagem:

```bash
npm run mcp:tools
```

Depois de confirmar que o número configurado é o seu, faça um envio real:

```bash
npm run mcp:send -- "Teste do ZapRelay"
```

Execute as validações automatizadas:

```bash
npm run check
npm run build
```

Para acompanhar ou encerrar os containers:

```bash
npm run evolution:logs
npm run evolution:down
```

`docker compose down` preserva os volumes. Usar `docker compose down --volumes` apaga banco, cache e sessão e exige uma nova conexão do WhatsApp.

## 🚀 Deploy

Em produção, o Worker MCP roda na Cloudflare e a Evolution roda no Google Cloud Run com PostgreSQL, Redis e armazenamento de sessão externos.

O passo a passo completo está em [docs/deploy.md](docs/deploy.md). A referência específica do container está em [infra/cloud-run/README.md](infra/cloud-run/README.md).

O Cloud Run e os serviços auxiliares exigem faturamento habilitado. As franquias gratuitas podem atender a um volume baixo, mas não garantem custo zero. Antes de considerar o ambiente confiável, valide que a sessão do WhatsApp sobrevive ao scale-to-zero e reconecta sem um novo QR Code.

## 🔐 Segurança e limites

- `.env`, `.dev.vars`, QR Codes e chaves não são versionados;
- a ferramenta não aceita outro número de destino;
- o MCP remoto usa OAuth 2.1 e restringe o acesso ao proprietário configurado;
- um envio com resultado ambíguo não é repetido automaticamente, evitando duplicatas;
- a integração usa WhatsApp Web por meio da Evolution/Baileys e pode exigir reconexão;
- a integração não é a API oficial do WhatsApp;
- em produção, proteja `POST /authorize` com rate limiting na Cloudflare e use uma senha administrativa longa, aleatória e exclusiva.

---

Desenvolvido por [Guilherme da Invenção](https://github.com/invencaosts).
