# Evolution no Google Cloud Run

Este diretório prepara a imagem oficial `evoapicloud/evolution-api:v2.3.8`
para o contrato do Cloud Run. A imagem contém variantes `linux/amd64` e
`linux/arm64`; o Cloud Run usa a variante `linux/amd64`.

## Serviços externos necessários

Uma instância do Cloud Run pode ser encerrada quando fica ociosa. Portanto, não
coloque dados duráveis dentro dela. Antes do deploy, providencie:

- PostgreSQL acessível pelo Cloud Run e defina `DATABASE_CONNECTION_URI`;
- Redis acessível pelo Cloud Run e defina `CACHE_REDIS_URI`;
- um local persistente para `/evolution/instances`.

O Cloud Storage pode ser montado nesse caminho com Cloud Storage FUSE. Ele não
tem todas as garantias de um sistema de arquivos POSIX. Use no máximo uma
instância do container (`--max-instances=1`) e valide a restauração da sessão e
a reconexão depois de o serviço escalar a zero. `max-instances=1` limita a
escala, mas não funciona como trava distribuída nem garante que nunca haverá
sobreposição durante reinicializações.

## Build e deploy manual

O passo a passo completo, incluindo APIs, conta de serviço, permissões,
segredos e Cloudflare Workers, está em [`docs/deploy.md`](../../docs/deploy.md).

Os comandos abaixo são um roteiro; eles não são executados pelo projeto. Ative
Cloud Run, Cloud Build, Artifact Registry e Secret Manager. Defina primeiro
`GCP_PROJECT_ID`, `GCP_REGION`, banco, Redis, bucket e estes segredos:
`zaprelay-evolution-api-key`, `zaprelay-database-uri` e
`zaprelay-redis-uri`. Crie também o repositório Docker `zaprelay` no Artifact
Registry e dê à conta do Cloud Run acesso aos segredos e ao bucket.

```bash
gcloud builds submit \
  --project "$GCP_PROJECT_ID" \
  --tag "$GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/zaprelay/evolution:2.3.8" \
  infra/cloud-run

gcloud run deploy zaprelay-evolution \
  --project "$GCP_PROJECT_ID" \
  --region "$GCP_REGION" \
  --image "$GCP_REGION-docker.pkg.dev/$GCP_PROJECT_ID/zaprelay/evolution:2.3.8" \
  --port 8080 \
  --min 0 \
  --max 1 \
  --concurrency 1 \
  --memory 1Gi \
  --timeout 60 \
  --env-vars-file .env.cloud-run.yaml \
  --set-secrets AUTHENTICATION_API_KEY=zaprelay-evolution-api-key:latest,DATABASE_CONNECTION_URI=zaprelay-database-uri:latest,CACHE_REDIS_URI=zaprelay-redis-uri:latest \
  --add-volume mount-path=/evolution/instances,type=cloud-storage,bucket="$GCP_SESSION_BUCKET",readonly=false \
  --allow-unauthenticated
```

Copie `env.example.yaml` para um arquivo ignorado pelo Git e substitua os
marcadores antes do comando. A sintaxe do volume acima corresponde ao comando
atual do Cloud Run para um único container.

`--allow-unauthenticated` deixa o endpoint alcançável pelo Worker. As rotas
administrativas e de envio da Evolution usam `AUTHENTICATION_API_KEY`; rotas
como a raiz ou health check podem continuar públicas. O Worker atual não gera
tokens de identidade do Google. Trocar para Cloud Run privado exige adicionar
essa autenticação entre os serviços.

O Cloud Run exige uma conta de faturamento. A franquia gratuita pode cobrir
este volume baixo, mas PostgreSQL, Redis, Secret Manager, Cloud Storage, build e
tráfego têm preços e franquias próprios. Configure alertas de orçamento. Um
alerta avisa; ele não interrompe automaticamente a cobrança.

## Critério de validação

Antes de conectar o ChatGPT, valide o protótipo:

1. conecte o número e confirme o estado `open`;
2. deixe o serviço escalar a zero;
3. chame o estado novamente e confirme a reconexão sem novo QR Code;
4. repita após uma nova revisão/deploy;
5. só então faça um envio controlado para o próprio número.

Esse teste é necessário porque o cold start e o armazenamento montado mudam o
comportamento em relação ao Docker Compose local.
