# Arquitetura do ZapRelay

```text
ChatGPT
   │ OAuth 2.1 + MCP Streamable HTTP
   ▼
Cloudflare Worker (ferramenta enviar_whatsapp)
   │ HTTPS + Bearer token
   ▼
Serviço Baileys no Google Cloud Run
   │
   ├── WhatsApp Web
   └── snapshot cifrado da sessão ──► Cloudflare R2
```

O Worker recebe somente o texto. O número de destino pertence ao serviço
Baileys e é configurado como secret no Cloud Run, portanto o modelo não pode
escolher outro destinatário.

O serviço acorda sob demanda, adquire uma lease dentro do mesmo snapshot da
sessão, recupera credenciais e chaves Signal, conecta, envia uma única vez e
persiste as atualizações antes de responder. O snapshot é cifrado com
AES-256-GCM antes de chegar ao R2. Gravações condicionais impedem que uma
instância atrasada sobrescreva estado mais novo.

Em desenvolvimento, o snapshot cifrado fica em um volume Docker local. Em
produção, fica no R2. PostgreSQL e Redis não fazem parte desta arquitetura.

`--max-instances=1` e `--concurrency=1` no Cloud Run reduzem concorrência, mas
a lease do snapshot continua necessária porque revisões podem se sobrepor. O
serviço não repete envios com resultado ambíguo para evitar mensagens
duplicadas.

A integração usa o protocolo do WhatsApp Web por meio do Baileys. Não é a API
oficial da Meta e pode exigir novo pareamento após mudanças do WhatsApp ou
revogação da sessão.
