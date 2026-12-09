# Deploy do ZapRelay

Este guia publica a Evolution API no Google Cloud Run e o MCP no Cloudflare
Workers. Execute os comandos na raiz do repositório. Eles criam recursos que
podem gerar cobrança.

## 1. Pré-requisitos

Instale o [Google Cloud CLI](https://cloud.google.com/sdk/docs/install) e rode
`npm install` para disponibilizar o Wrangler do projeto. Abra uma sessão Bash,
mantenha-a durante todo o guia e autentique as CLIs:

```bash
bash
gcloud auth login
npx wrangler login
```

Você também precisa de:

- um projeto Google Cloud com faturamento habilitado;
- PostgreSQL externo acessível pelo Cloud Run;
- Redis externo acessível pelo Cloud Run;
- as URIs completas dos dois serviços, com TLS quando o provedor oferecer;
- uma conta Cloudflare com Workers e KV disponíveis.

Este projeto não cria PostgreSQL nem Redis. Verifique preço, persistência e
limites do provedor escolhido antes de continuar. A franquia do Cloud Run não
garante custo total zero.

Defina identificadores sem reutilizar variáveis do sistema:

```bash
export GCP_PROJECT_ID="seu-projeto"
export GCP_REGION="us-central1"
export GCP_SERVICE="zaprelay-evolution"
export GCP_AR_REPOSITORY="zaprelay"
export GCP_SESSION_BUCKET="zaprelay-sessions-seu-sufixo-unico"
export GCP_RUN_SA_NAME="zaprelay-run"
export GCP_RUN_SA="$GCP_RUN_SA_NAME@$GCP_PROJECT_ID.iam.gserviceaccount.com"

gcloud config set project "$GCP_PROJECT_ID"
```

O nome do bucket é global. Troque `seu-sufixo-unico` se já estiver em uso.

## 2. Preparar o Google Cloud

Ative as APIs e crie o repositório de imagens:

```bash
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  storage.googleapis.com \
  --project "$GCP_PROJECT_ID"

gcloud artifacts repositories create "$GCP_AR_REPOSITORY" \
  --project "$GCP_PROJECT_ID" \
  --location "$GCP_REGION" \
  --repository-format docker \
  --description "ZapRelay container images"
```

Crie o bucket privado que guardará a sessão do WhatsApp:

```bash
gcloud storage buckets create "gs://$GCP_SESSION_BUCKET" \
  --project "$GCP_PROJECT_ID" \
  --location "$GCP_REGION" \
  --uniform-bucket-level-access \
  --public-access-prevention
```

Crie uma conta de serviço exclusiva e dê acesso somente ao bucket dela:

```bash
gcloud iam service-accounts create "$GCP_RUN_SA_NAME" \
  --project "$GCP_PROJECT_ID" \
  --display-name "ZapRelay Cloud Run"

gcloud storage buckets add-iam-policy-binding "gs://$GCP_SESSION_BUCKET" \
  --member "serviceAccount:$GCP_RUN_SA" \
  --role roles/storage.objectUser
```

A conta de serviço dedicada e permissões mínimas seguem a orientação de
[identidade de serviço do Cloud Run](https://cloud.google.com/run/docs/securing/service-identity).

## 3. Criar os segredos

Use o helper abaixo na sessão Bash já aberta. Os valores são lidos sem aparecer
na tela nem no histórico:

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

create_zaprelay_secret zaprelay-evolution-api-key "Chave longa da Evolution"
create_zaprelay_secret zaprelay-database-uri "URI completa do PostgreSQL"
create_zaprelay_secret zaprelay-redis-uri "URI completa do Redis"
```

Use na primeira pergunta a mesma `EVOLUTION_API_KEY` do seu `.env` local se
quiser continuar usando os scripts sem trocar a chave. Depois, autorize a conta
do Cloud Run a ler somente esses segredos:

```bash
for zaprelay_secret_name in \
  zaprelay-evolution-api-key \
  zaprelay-database-uri \
  zaprelay-redis-uri
do
  gcloud secrets add-iam-policy-binding "$zaprelay_secret_name" \
    --project "$GCP_PROJECT_ID" \
    --member "serviceAccount:$GCP_RUN_SA" \
    --role roles/secretmanager.secretAccessor
done
```

Veja os detalhes de integração na documentação de
[segredos do Cloud Run](https://cloud.google.com/run/docs/configuring/services/secrets).

## 4. Publicar a Evolution no Cloud Run

Crie um arquivo de produção ignorado pelo Git:

```bash
cp infra/cloud-run/env.example.yaml .env.cloud-run.yaml
```

Edite `.env.cloud-run.yaml` e use temporariamente
`SERVER_URL: https://placeholder.invalid`. Não coloque segredos nesse arquivo.

Construa a imagem:

```bash
gcloud builds submit infra/cloud-run \
  --project "$GCP_PROJECT_ID" \
  --tag "$GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/$GCP_AR_REPOSITORY/evolution:2.3.8"
```

Em projetos novos, o Cloud Build pode não ter permissão de escrita no Artifact
Registry. Se o build retornar `PERMISSION_DENIED`, identifique no erro a conta
de serviço usada pelo build e conceda a ela `Artifact Registry Writer` somente
no repositório `zaprelay`. Consulte as
[mudanças da conta de serviço do Cloud Build](https://cloud.google.com/build/docs/cloud-build-service-account-updates).

Faça o primeiro deploy:

```bash
gcloud run deploy "$GCP_SERVICE" \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --image "$GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/$GCP_AR_REPOSITORY/evolution:2.3.8" \
  --service-account "$GCP_RUN_SA" \
  --port 8080 \
  --min 0 \
  --max 1 \
  --concurrency 1 \
  --memory 1Gi \
  --timeout 60 \
  --env-vars-file .env.cloud-run.yaml \
  --update-secrets AUTHENTICATION_API_KEY=zaprelay-evolution-api-key:1,DATABASE_CONNECTION_URI=zaprelay-database-uri:1,CACHE_REDIS_URI=zaprelay-redis-uri:1 \
  --add-volume mount-path=/evolution/instances,type=cloud-storage,bucket="$GCP_SESSION_BUCKET",readonly=false \
  --allow-unauthenticated
```

O endpoint precisa ser público porque o Worker ainda não gera um token de
identidade Google. As rotas administrativas e de envio continuam protegidas
pela chave da Evolution.

Capture a URL real e atualize `SERVER_URL`:

```bash
export GCP_RUN_URL="$(gcloud run services describe "$GCP_SERVICE" \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --format 'value(status.url)')"

gcloud run services update "$GCP_SERVICE" \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --update-env-vars "SERVER_URL=$GCP_RUN_URL"
```

O volume usa Cloud Storage FUSE, que não oferece todas as garantias POSIX nem
controle de lock. Por isso o serviço usa concorrência e máximo de instâncias
iguais a 1. Ainda assim, valide a sessão após reinicializações. Consulte as
[limitações do volume](https://cloud.google.com/run/docs/configuring/services/cloud-storage-volume-mounts).

## 5. Conectar e validar o WhatsApp remoto

Informe a mesma chave cadastrada no Secret Manager apenas na sessão atual:

```bash
read -rsp "Chave da Evolution: " ZAPRELAY_EVOLUTION_KEY
printf '\n'
EVOLUTION_API_URL="$GCP_RUN_URL" \
EVOLUTION_API_KEY="$ZAPRELAY_EVOLUTION_KEY" \
npm run evolution:setup
unset ZAPRELAY_EVOLUTION_KEY
```

Escaneie `.local/whatsapp-qr.png` e consulte o estado:

```bash
read -rsp "Chave da Evolution: " ZAPRELAY_EVOLUTION_KEY
printf '\n'
EVOLUTION_API_URL="$GCP_RUN_URL" \
EVOLUTION_API_KEY="$ZAPRELAY_EVOLUTION_KEY" \
npm run evolution:status
unset ZAPRELAY_EVOLUTION_KEY
```

O estado esperado é `open`. Deixe o serviço sem tráfego até escalar a zero e
repita a consulta. Continue somente se ele reconectar sem pedir outro QR Code.

## 6. Publicar o MCP no Cloudflare Workers

Crie o KV do OAuth e deixe o Wrangler atualizar o binding no arquivo:

```bash
npx wrangler kv namespace create OAUTH_KV \
  --binding OAUTH_KV \
  --update-config \
  --config apps/mcp-worker/wrangler.jsonc
```

Em `apps/mcp-worker/wrangler.jsonc`, ajuste:

- `EVOLUTION_API_URL` para o valor de `GCP_RUN_URL`;
- `MCP_RESOURCE` para
  `https://zaprelay-mcp.SEU_SUBDOMINIO.workers.dev/mcp`.

A flag `global_fetch_strictly_public` já está habilitada para a descoberta
OAuth. Veja o fluxo oficial de
[autorização MCP na Cloudflare](https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/).

Faça um deploy inicial e cadastre os segredos de produção. Cada comando pede o
valor de forma interativa:

```bash
npx wrangler deploy --config apps/mcp-worker/wrangler.jsonc

npx wrangler secret put EVOLUTION_API_KEY --config apps/mcp-worker/wrangler.jsonc
npx wrangler secret put WHATSAPP_TARGET_NUMBER --config apps/mcp-worker/wrangler.jsonc
npx wrangler secret put ADMIN_EMAIL --config apps/mcp-worker/wrangler.jsonc
npx wrangler secret put ADMIN_PASSWORD --config apps/mcp-worker/wrangler.jsonc
```

Use o número somente com dígitos, incluindo DDI e DDD. Use uma senha aleatória
e exclusiva para `ADMIN_PASSWORD`. Confira a saúde do Worker:

```bash
curl "https://zaprelay-mcp.SEU_SUBDOMINIO.workers.dev/health"
```

Configure também uma regra de rate limiting para `POST /authorize` no painel
da Cloudflare.

## 7. Conectar ao ChatGPT

No ChatGPT Web, procure a área de Plugins ou conectores MCP, clique em adicionar
um servidor MCP personalizado e informe:

- nome: `ZapRelay`;
- URL: `https://zaprelay-mcp.SEU_SUBDOMINIO.workers.dev/mcp`;
- autenticação: OAuth.

Os nomes dos menus e a disponibilidade dependem da conta e das políticas do
workspace. O fluxo esperado abre a página do ZapRelay; confira o domínio do
cliente, entre com `ADMIN_EMAIL` e `ADMIN_PASSWORD` e autorize a ferramenta.
Consulte o [guia de servidor MCP personalizado do ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server).

Faça primeiro um envio controlado para o número fixo. Se houver timeout depois
que o POST de envio começou, não repita automaticamente: o resultado pode ser
ambíguo e uma segunda tentativa pode duplicar a mensagem.

## 8. Checklist final

- Evolution responde pela URL do Cloud Run;
- a instância volta para `open` depois de scale-to-zero;
- PostgreSQL, Redis e bucket persistem entre revisões;
- `/health` do Worker responde;
- o OAuth aceita somente o proprietário;
- a ferramenta expõe somente o texto, sem parâmetro de destinatário;
- segredos, QR Code, número e arquivos de produção continuam fora do Git.

Referências adicionais: [comandos do KV](https://developers.cloudflare.com/kv/reference/kv-commands/#kv-namespace-create), [Artifact Registry](https://cloud.google.com/sdk/gcloud/reference/artifacts/repositories/create) e [criação de buckets](https://cloud.google.com/sdk/gcloud/reference/storage/buckets/create).
