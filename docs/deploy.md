# Deploy do ZapRelay com Baileys

Este roteiro publica o serviço Baileys no Google Cloud Run, persiste a sessão
cifrada no Cloudflare R2 e publica o MCP no Cloudflare Workers. Esses recursos
podem gerar cobrança.

## 1. Preparar o ambiente

Instale o [Google Cloud CLI](https://cloud.google.com/sdk/docs/install), use
Node.js 24 e autentique as duas plataformas:

```bash
gcloud auth login
npx wrangler login
bash
```

Execute os próximos comandos na raiz do repositório e defina:

```bash
export GCP_PROJECT_ID="zaprelay"
export GCP_REGION="us-central1"
export GCP_SERVICE="zaprelay-whatsapp"
export GCP_AR_REPOSITORY="zaprelay"
export GCP_IMAGE="$GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/$GCP_AR_REPOSITORY/whatsapp:0.2.0"
export GCP_RUN_SA_NAME="zaprelay-run"
export GCP_RUN_SA="$GCP_RUN_SA_NAME@$GCP_PROJECT_ID.iam.gserviceaccount.com"
gcloud config set project "$GCP_PROJECT_ID"
```

## 2. Criar o armazenamento R2

No painel Cloudflare, habilite R2 e crie um bucket privado chamado
`zaprelay-sessions`. Crie um token S3 limitado à leitura e gravação desse bucket
e guarde o endpoint, Access Key ID e Secret Access Key.

O R2 recebe somente o snapshot cifrado. A chave AES fica no Secret Manager da
GCP. O serviço usa gravações condicionais para impedir que uma instância
atrasada sobrescreva estado mais novo. Consulte as
[operações condicionais](https://developers.cloudflare.com/r2/api/s3/conditional-operations/).

## 3. Preparar o Google Cloud

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  --project "$GCP_PROJECT_ID"

gcloud artifacts repositories create "$GCP_AR_REPOSITORY" \
  --project "$GCP_PROJECT_ID" \
  --location "$GCP_REGION" \
  --repository-format docker \
  --description "ZapRelay container images"

gcloud iam service-accounts create "$GCP_RUN_SA_NAME" \
  --project "$GCP_PROJECT_ID" \
  --display-name "ZapRelay Cloud Run"
```

Se um recurso já existir, confirme que pertence ao projeto e continue.

## 4. Criar os secrets

Use o helper para evitar valores na tela e no histórico:

```bash
create_zaprelay_secret() {
  local secret_name="$1"
  local secret_prompt="$2"
  local zaprelay_secret_value
  read -rsp "$secret_prompt: " zaprelay_secret_value
  printf '\n'
  printf '%s' "$zaprelay_secret_value" | gcloud secrets create "$secret_name" \
    --project "$GCP_PROJECT_ID" \
    --replication-policy automatic \
    --data-file -
  unset zaprelay_secret_value
}

create_zaprelay_secret zaprelay-whatsapp-api-key "WHATSAPP_API_KEY"
create_zaprelay_secret zaprelay-target-number "Número com DDI e DDD, somente dígitos"
create_zaprelay_secret zaprelay-session-encryption-key "SESSION_ENCRYPTION_KEY base64"
create_zaprelay_secret zaprelay-r2-access-key-id "R2 Access Key ID"
create_zaprelay_secret zaprelay-r2-secret-access-key "R2 Secret Access Key"
```

Use os valores do `.env` local para os três primeiros se quiser manter o
cliente local compatível. Autorize a conta do Cloud Run:

```bash
for zaprelay_secret_name in \
  zaprelay-whatsapp-api-key \
  zaprelay-target-number \
  zaprelay-session-encryption-key \
  zaprelay-r2-access-key-id \
  zaprelay-r2-secret-access-key
do
  gcloud secrets add-iam-policy-binding "$zaprelay_secret_name" \
    --project "$GCP_PROJECT_ID" \
    --member "serviceAccount:$GCP_RUN_SA" \
    --role roles/secretmanager.secretAccessor
done
```

## 5. Construir e publicar o serviço

Crie um arquivo ignorado pelo Git e preencha `R2_ENDPOINT` e `R2_BUCKET`:

```bash
cp infra/cloud-run/env.example.yaml .env.cloud-run.yaml

gcloud builds submit . \
  --project "$GCP_PROJECT_ID" \
  --config infra/cloud-run/cloudbuild.yaml \
  --substitutions "_IMAGE=$GCP_IMAGE"
```

Faça o deploy:

```bash
gcloud run deploy "$GCP_SERVICE" \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --image "$GCP_IMAGE" \
  --service-account "$GCP_RUN_SA" \
  --port 8080 \
  --min 0 \
  --max 1 \
  --concurrency 1 \
  --memory 1Gi \
  --timeout 300 \
  --env-vars-file .env.cloud-run.yaml \
  --update-secrets WHATSAPP_API_KEY=zaprelay-whatsapp-api-key:1,WHATSAPP_TARGET_NUMBER=zaprelay-target-number:1,SESSION_ENCRYPTION_KEY=zaprelay-session-encryption-key:1,R2_ACCESS_KEY_ID=zaprelay-r2-access-key-id:1,R2_SECRET_ACCESS_KEY=zaprelay-r2-secret-access-key:1 \
  --allow-unauthenticated
```

O endpoint é público para que o Worker o alcance, mas sessão e envio exigem a
chave compartilhada. Capture a URL e confira a saúde:

```bash
export GCP_RUN_URL="$(gcloud run services describe "$GCP_SERVICE" \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --format 'value(status.url)')"
curl "$GCP_RUN_URL/health"
```

## 6. Parear e validar a sessão remota

```bash
read -rsp "WHATSAPP_API_KEY: " ZAPRELAY_WHATSAPP_KEY
printf '\n'
WHATSAPP_API_URL="$GCP_RUN_URL" \
WHATSAPP_API_KEY="$ZAPRELAY_WHATSAPP_KEY" \
npm run whatsapp:connect
unset ZAPRELAY_WHATSAPP_KEY
```

Escaneie `.local/whatsapp-qr.png`. Para consultar o estado, repita com
`npm run whatsapp:status`. Depois deixe o Cloud Run escalar a zero e consulte
novamente. Continue somente se ele recuperar a sessão do R2 sem outro QR Code.

## 7. Publicar o MCP

```bash
npx wrangler kv namespace create OAUTH_KV \
  --binding OAUTH_KV \
  --update-config \
  --config apps/mcp-worker/wrangler.jsonc
```

Em `apps/mcp-worker/wrangler.jsonc`, ajuste `WHATSAPP_API_URL` para
`GCP_RUN_URL` e `MCP_RESOURCE` para a URL final do Worker terminada em `/mcp`.

```bash
npx wrangler secret put WHATSAPP_API_KEY --config apps/mcp-worker/wrangler.jsonc
npx wrangler secret put ADMIN_EMAIL --config apps/mcp-worker/wrangler.jsonc
npx wrangler secret put ADMIN_PASSWORD --config apps/mcp-worker/wrangler.jsonc
npm run deploy:mcp
```

Use a mesma `WHATSAPP_API_KEY` do Cloud Run. Teste `/health` e configure rate
limiting para `POST /authorize`.

## 8. Conectar ao ChatGPT

Adicione um servidor MCP personalizado no ChatGPT, usando a URL HTTPS terminada
em `/mcp` e OAuth. Os menus e a disponibilidade dependem da conta e das
políticas do workspace. Confira o domínio antes de informar `ADMIN_EMAIL` e
`ADMIN_PASSWORD`.

Faça um envio controlado. Se houver timeout depois que o POST começou, não
repita automaticamente: a mensagem pode ter sido entregue.

## Checklist

- `/health` do Cloud Run responde;
- novo pareamento foi salvo no R2;
- sessão volta depois de scale-to-zero;
- `/health` do Worker responde e `/mcp` exige OAuth;
- ferramenta recebe somente texto;
- número, chaves, QR Code e snapshot estão fora do Git.

O pareamento mantém uma requisição SSE aberta para conservar CPU no Cloud Run.
Consulte o [contrato do container](https://cloud.google.com/run/docs/container-contract)
e a [autorização MCP da Cloudflare](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/).
