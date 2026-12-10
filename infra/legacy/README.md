# Stack Evolution legada

Esta pasta preserva a versão 0.1 baseada em Evolution API, PostgreSQL e Redis.
A migração para Baileys não remove nem altera os volumes Docker existentes.

Para inspecionar a stack antiga a partir da raiz do repositório:

```bash
docker compose --env-file .env -f infra/legacy/compose.evolution.yaml ps
node infra/legacy/evolution.mjs status
```

Não execute `down --volumes` se quiser preservar a sessão antiga. O novo
serviço usa outro nome de projeto Compose e a porta `8090`, portanto pode ser
validado sem parar os containers da Evolution na porta `8080`.
