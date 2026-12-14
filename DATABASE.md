# Guia de Base de Dados PostgreSQL — Aurelia HMS

O **Aurelia HMS** utiliza **PostgreSQL padrão** (compatível com **PostgreSQL 14 a 18+**), sem dependência de funcionalidades exclusivas de nenhum fornecedor. A ligação é feita exclusivamente pela variável de ambiente `DATABASE_URL`.

---

## 1. Instalação e Criação do Banco de Dados

### Opção A — PostgreSQL 18 Local (Windows / Linux / macOS)
1. Instale o PostgreSQL 18 e abra o terminal `psql` (ou pgAdmin).
2. Crie um utilizador e a base de dados:
   ```sql
   CREATE USER aurelia WITH PASSWORD 'sua_senha_forte';
   CREATE DATABASE aurelia_hms OWNER aurelia ENCODING 'UTF8';
   ```
3. No ficheiro `.env` na raiz do projeto, configure:
   ```env
   DATABASE_URL="postgresql://aurelia:sua_senha_forte@localhost:5432/aurelia_hms"
   DATABASE_SSL="false"
   ```

### Opção B — Docker (Qualquer VPS)
```bash
docker run -d \
  --name aurelia-postgres \
  -e POSTGRES_USER=aurelia \
  -e POSTGRES_PASSWORD=sua_senha_forte \
  -e POSTGRES_DB=aurelia_hms \
  -p 5432:5432 \
  -v aurelia_pgdata:/var/lib/postgresql/data \
  postgres:18
```
```env
DATABASE_URL="postgresql://aurelia:sua_senha_forte@127.0.0.1:5432/aurelia_hms"
DATABASE_SSL="false"
```

### Opção C — Cloud Gerida (Supabase, Neon, Railway, RDS, VPS remota)
Basta copiar a string de ligação PostgreSQL do painel do fornecedor para `DATABASE_URL` (com `?sslmode=require` quando exigido):
```env
DATABASE_URL="postgresql://UTILIZADOR:SENHA@HOST:PORTA/BANCO?sslmode=require"
```
> **Nota:** o sistema usa apenas SQL padrão e `node-postgres` (`pg`), pelo que pode migrar entre local, Supabase, Neon, Railway ou VPS alterando apenas a variável `DATABASE_URL`.

---

## 2. Aplicação do Schema e Migrations

Tem duas formas de inicializar as tabelas:

### Via Migrations (Recomendado)
O projeto inclui um sistema versionado na pasta `migrations/` controlado pela tabela `schema_migrations`:
- Ver estado das migrations:
  ```bash
  npm run db:migrate:status
  ```
- Aplicar migrations pendentes:
  ```bash
  npm run db:migrate
  ```
> Ao iniciar o servidor (`npm run dev` ou `npm start`), o `initializeSchema()` também aplica automaticamente quaisquer migrations pendentes.

### Via `schema.sql` Direto
Se preferir aplicar o schema manualmente com `psql`:
```bash
psql "$DATABASE_URL" -f schema.sql
```
*(No Windows PowerShell, substitua `$DATABASE_URL` pela URL entre aspas ou por `$env:DATABASE_URL`.)*

---

## 3. Como Criar Novas Migrations (Atualizações Futuras)
1. Crie um ficheiro na pasta `migrations/` com prefixo numérico sequencial, por exemplo:
   `migrations/002_add_loyalty_points.sql`
2. Escreva SQL padrão PostgreSQL idempotente (ex.: `ALTER TABLE guests ADD COLUMN IF NOT EXISTS ...;`).
3. Atualize também o ficheiro `schema.sql` para refletir o estado completo atualizado.
4. Execute `npm run db:migrate` (ou reinicie o servidor). O ficheiro será registado em `schema_migrations` com o respetivo checksum SHA-256 e não voltará a ser executado.

---

## 4. Exportar e Importar o Banco de Dados

### Exportar (Backup Completo Portátil)
- **Formato SQL puro (mais portátil entre servidores e versões):**
  ```bash
  pg_dump "$DATABASE_URL" --no-owner --no-privileges --clean --if-exists -f aurelia_hms_dump.sql
  ```
- **Formato custom comprimido (ideal para bancos grandes):**
  ```bash
  pg_dump "$DATABASE_URL" --no-owner --no-privileges -Fc -f aurelia_hms_dump.dump
  ```

### Importar (Restaurar noutro Servidor / Fornecedor)
- **A partir de `.sql`:**
  ```bash
  psql "$NOVA_DATABASE_URL" -f aurelia_hms_dump.sql
  ```
- **A partir de `.dump`:**
  ```bash
  pg_restore --no-owner --no-privileges --clean --if-exists -d "$NOVA_DATABASE_URL" aurelia_hms_dump.dump
  ```

---

## 5. Subir para Produção
1. Configure as variáveis de ambiente (`DATABASE_URL`, `SESSION_SECRET`, `NODE_ENV=production`, `SEED_DEMO_DATA=false` se quiser iniciar sem dados de demonstração).
2. Instale e compile o frontend:
   ```bash
   npm install
   npm run build
   ```
3. Aplique as migrations (opcional, pois o arranque também verifica):
   ```bash
   npm run db:migrate
   ```
4. Inicie o servidor:
   ```bash
   npm start
   ```
5. Verifique a saúde do servidor e da base de dados em `GET /api/health`.
