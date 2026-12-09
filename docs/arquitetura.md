# Arquitetura do ZapRelay

```text
ChatGPT
   │ OAuth 2.1 + MCP Streamable HTTP
   ▼
Cloudflare Worker (ferramenta enviar_whatsapp)
   │ HTTPS + header apikey
   ▼
Evolution API (Google Cloud Run)
   ├── PostgreSQL externo
   ├── Redis externo
   └── sessão persistente em /evolution/instances
          │
          ▼
       WhatsApp do proprietário
```

O Worker não recebe um destinatário. Ele aceita somente o texto da mensagem e
usa `WHATSAPP_TARGET_NUMBER`, configurado no deploy. Essa decisão reduz o risco
de o MCP virar um serviço de mensagens para terceiros.

Em desenvolvimento, a Evolution, o PostgreSQL e o Redis rodam no Compose. A API
é publicada apenas em `127.0.0.1:8080`; banco e cache não publicam portas. A
Evolution precisa de acesso de saída à internet para manter a sessão do
WhatsApp.

No Cloud Run, o container pode escalar a zero e o sistema de arquivos local é
efêmero. O banco, o cache e a sessão precisam permanecer fora do container. O
primeiro pedido depois de um período ocioso pode aguardar cold start e
reconexão. A confiabilidade desse fluxo só fica comprovada após o teste descrito
em `infra/cloud-run/README.md`.

O endpoint da Evolution pode ser público para que o Worker o alcance. As rotas
administrativas e de envio são protegidas por uma chave longa e aleatória no
header `apikey`; a raiz e os health checks podem ser públicos.
A chave fica em secrets do Worker e do Google, nunca no Git. O MCP
remoto usa OAuth 2.1 e restringe a autorização ao proprietário configurado.
