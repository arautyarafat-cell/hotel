# Guia de Armazenamento de Imagens & Documentos (Cloudflare R2 / Render / VPS)

O **Aurelia HMS** utiliza uma camada de abstração de armazenamento ([`server/storage/`](server/storage/index.ts)) independente do fornecedor, com separação estrita entre **conteúdo público** e **conteúdo privado**.

---

## 1. Arquitetura de Buckets

| Bucket | Variável | Visibilidade | Conteúdo |
|---|---|---|---|
| `hotel-public` | `R2_PUBLIC_BUCKET` | Público (via `R2_PUBLIC_URL`) | Fotos de quartos (`rooms`), instalações (`facilities`), áreas comuns (`common-areas`), logótipo (`logos`) e imagens institucionais (`institutional`). |
| `hotel-private` | `R2_PRIVATE_BUCKET` | **Privado** (URLs assinados temporários) | Fotos de hóspedes (`guests`), fotos de funcionários (`employees`), documentos pessoais/RH (`documents`) e avatares (`avatars`). |

> **Regra de segurança:** Nunca ative acesso público ou domínio `r2.dev` no bucket **`hotel-private`**. Todos os ficheiros privados são guardados na base de dados apenas como referência interna (`storage://private/...`) e resolvidos no backend através de endpoints autenticados (`/api/storage/signed-url` e `/api/storage/signed-urls`) com expiração temporária (`STORAGE_SIGNED_URL_TTL_SECONDS`, padrão `900` segundos / 15 min).

---

## 2. Configuração no Cloudflare R2

1. Aceda ao painel **Cloudflare Dashboard → R2 Object Storage**.
2. Crie dois buckets independentes:
   - `hotel-public`
   - `hotel-private`
3. No bucket **`hotel-public`** apenas:
   - Abra **Settings → Public Access** e associe um **Custom Domain** (ex.: `https://cdn.seuhotel.com`) ou ative o subdomínio público `r2.dev`.
   - Copie esse URL base (sem `/` no final) para `R2_PUBLIC_URL`.
4. No bucket **`hotel-private`**:
   - Mantenha **Public Access desativado**.
5. Em **R2 → Manage R2 API Tokens → Create API Token**:
   - Permissões: **Object Read & Write** aplicado aos buckets `hotel-public` e `hotel-private`.
   - Guarde o **Account ID**, **Access Key ID**, **Secret Access Key** e o endpoint S3 (`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`).

---

## 3. Configuração das Variáveis no Render

No painel do serviço Web no **Render**, aceda a **Environment → Environment Variables** e adicione:

```env
STORAGE_DRIVER=r2
STORAGE_SIGNED_URL_TTL_SECONDS=900

R2_ACCOUNT_ID=seu_account_id_cloudflare
R2_ACCESS_KEY_ID=sua_access_key_id
R2_SECRET_ACCESS_KEY=sua_secret_access_key
R2_ENDPOINT=https://seu_account_id_cloudflare.r2.cloudflarestorage.com
R2_REGION=auto

R2_PUBLIC_BUCKET=hotel-public
R2_PRIVATE_BUCKET=hotel-private
R2_PUBLIC_URL=https://cdn.seuhotel.com
```

> **Importante:** Nunca coloque `R2_ACCESS_KEY_ID` nem `R2_SECRET_ACCESS_KEY` com prefixo `VITE_` nem no código do frontend. Todas as operações de escrita e geração de assinaturas são executadas exclusivamente no servidor Express.

Após guardar as variáveis no Render, faça **Manual Deploy** (ou aguarde o reinício automático do serviço).

---

## 4. Migração Futura para Servidor Privado (VPS)

A camada [`StorageProvider`](server/storage/types.ts) permite trocar de fornecedor apenas por variáveis de ambiente, sem reescrever módulos:

- **Opção A — Continuar com Cloudflare R2 na VPS:** mantenha exatamente as mesmas variáveis `R2_*`.
- **Opção B — Disco local na VPS:**
  ```env
  STORAGE_DRIVER=local
  LOCAL_STORAGE_DIR=/var/data/aurelia-storage
  STORAGE_SIGNED_URL_TTL_SECONDS=900
  ```
  Os ficheiros ficam em `/var/data/aurelia-storage/public` e `/var/data/aurelia-storage/private` (protegidos por HMAC-SHA256 com `SESSION_SECRET`). Inclua essa pasta na rotina de backup da VPS.
- **Opção C — MinIO / Outro S3 compatível na VPS:**
  ```env
  STORAGE_DRIVER=s3
  S3_ENDPOINT=https://s3.seudominio.com
  S3_REGION=us-east-1
  S3_ACCESS_KEY_ID=...
  S3_SECRET_ACCESS_KEY=...
  S3_PUBLIC_BUCKET=hotel-public
  S3_PRIVATE_BUCKET=hotel-private
  S3_PUBLIC_URL=https://s3.seudominio.com/hotel-public
  S3_FORCE_PATH_STYLE=true
  ```

---

## 5. Processamento no Frontend

Antes do envio para `/api/storage/upload`, as imagens são processadas automaticamente no navegador ([`src/lib/imageProcessor.ts`](src/lib/imageProcessor.ts)) via HTML5 Canvas:

- **Quartos, instalações e áreas comuns:** largura máxima `1200 px`, WebP, compressão adaptativa (`50 KB – 150 KB`).
- **Hóspedes e funcionários:** largura máxima `400 px`, WebP, compressão adaptativa (`50 KB – 150 KB`).
- **Logótipos:** preserva dimensões originais e canal alfa/transparência.
