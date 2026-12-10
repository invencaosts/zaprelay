# Serviço Baileys no Google Cloud Run

Este diretório contém a imagem do serviço WhatsApp e a configuração do Cloud
Build. A imagem executa somente Node.js e Baileys: não há PostgreSQL nem Redis.

A sessão é serializada, cifrada com AES-256-GCM e gravada no Cloudflare R2. A
chave `SESSION_ENCRYPTION_KEY` permanece no Secret Manager da GCP. O objeto R2
combina sessão e lease; gravações condicionais evitam sobrescrita por uma
instância que perdeu a lease.

O build precisa usar a raiz do monorepo:

```bash
gcloud builds submit . \
  --config infra/cloud-run/cloudbuild.yaml \
  --substitutions '_IMAGE=REGIAO-docker.pkg.dev/PROJETO/zaprelay/whatsapp:0.2.0'
```

O deploy recomendado usa `--min 0`, `--max 1`, `--concurrency 1` e
`--timeout 300`. Esses limites reduzem concorrência, enquanto a lease protege o
estado durante sobreposição de revisões. O endpoint é público para o Worker,
mas todas as rotas além de `/health` exigem `WHATSAPP_API_KEY`.

Copie `env.example.yaml` para `.env.cloud-run.yaml`, preencha somente endpoint
e bucket R2 e entregue as credenciais, número, chave da API e chave de cifragem
por Secret Manager.

Veja o roteiro completo em [../../docs/deploy.md](../../docs/deploy.md).
