# MedSeguro

Aplicação didática de telemedicina fictícia criada para a oficina de Criptografia Aplicada do TADS/IFPI. O projeto demonstra proteção de identidade, sessão e prontuários com dois modos de execução:

- **modo didático local:** inicialização rápida, armazenamento em memória e criptografia local;
- **modo integrado com Docker:** PostgreSQL, Redis, Vault Transit, aprovação administrativa, auditoria e HTTPS local.

> **Uso exclusivamente acadêmico.** Utilize somente nomes, e-mails e informações clínicas fictícias. O MedSeguro não é um produto médico certificado e não deve receber dados pessoais ou clínicos reais.

## Estado da entrega

| Item | Resultado |
|---|---|
| Versão | `1.1.0` |
| Testes automatizados | 10 testes aprovados em 4 arquivos |
| Integração Docker | 7 verificações de ponta a ponta aprovadas |
| Serviços integrados | Aplicação, PostgreSQL, Redis, Vault e Caddy |
| Interface | Responsiva para paciente, médico e administrador |
| Backup | Geração e restauração de PostgreSQL validadas |
| Relatório | Documento técnico com arquitetura, evidências e limitações |

## Sumário

1. [Funcionalidades](#funcionalidades)
2. [Arquitetura](#arquitetura)
3. [Controles de segurança](#controles-de-segurança)
4. [Pré-requisitos](#pré-requisitos)
5. [Execução didática local](#execução-didática-local)
6. [Execução integrada com Docker](#execução-integrada-com-docker)
7. [Tutorial completo pelo navegador](#tutorial-completo-pelo-navegador)
8. [Testes automatizados](#testes-automatizados)
9. [Operação e diagnóstico do Docker](#operação-e-diagnóstico-do-docker)
10. [Backup e restauração](#backup-e-restauração)
11. [API principal](#api-principal)
12. [Estrutura do projeto](#estrutura-do-projeto)
13. [Solução de problemas](#solução-de-problemas)
14. [Limites antes de uso real](#limites-antes-de-uso-real)
15. [Checklist de aceitação](#checklist-de-aceitação)

## Funcionalidades

- cadastro e login de pacientes e profissionais médicos;
- credenciamento administrativo antes do primeiro acesso médico no modo Docker;
- painel administrativo para aprovação, rejeição e consulta de auditoria;
- bloqueio explícito do administrador nas rotas de prontuário;
- MFA TOTP obrigatório para médicos aprovados;
- bloqueio distribuído contra reutilização do mesmo código TOTP;
- criação, listagem e leitura autorizada de prontuários fictícios;
- cifragem de prontuários e segredos MFA pelo Vault Transit no modo Docker;
- persistência de usuários, registros cifrados e auditoria no PostgreSQL;
- rate limit, replay de TOTP e revogação de JWT no Redis;
- interface responsiva para paciente, médico e administrador;
- logs estruturados com redução de dados sensíveis;
- healthcheck das dependências;
- respostas sensíveis sem cache;
- scripts de backup e verificação de restauração;
- testes unitários, de API, segurança HTTP, controles operacionais e integração.

## Arquitetura

```mermaid
flowchart LR
  B[Navegador] -->|HTTPS local| C[Caddy]
  C --> A[Aplicação Fastify]
  A --> P[(PostgreSQL)]
  A --> R[(Redis)]
  A --> V[Vault Transit]
  I[vault-init] --> V
```

| Componente | Responsabilidade |
|---|---|
| Interface HTML/CSS/JavaScript | Cadastro, login, MFA e painéis por perfil |
| Fastify | API, autenticação, autorização, auditoria e arquivos públicos |
| PostgreSQL 16 | Usuários, prontuários cifrados e eventos de auditoria |
| Redis 7 | Rate limit, replay de TOTP e revogação de sessão |
| Vault Transit | Cifragem de prontuários e proteção dos segredos MFA |
| `vault-init` | Criação das chaves, política mínima e token temporário do laboratório |
| Caddy | Entrada HTTPS, HSTS, TLS local e proxy reverso |

O código seleciona adaptadores conforme a configuração. Sem `DATABASE_URL`, `REDIS_URL` e `VAULT_ADDR`, utiliza memória e criptografia local para facilitar a oficina. No Docker, os serviços externos são conectados automaticamente pela composição.

## Controles de segurança

| Objetivo | Implementação |
|---|---|
| Proteger senhas | Argon2id com parâmetros explícitos |
| Proteger a sessão | JWT HS256 com algoritmo fixado, emissor, audiência, JTI e expiração de 10 minutos |
| Reduzir exposição do token | Cookie `HttpOnly`, `SameSite=Strict` e `Secure` em produção |
| Revogar sessões | JTI bloqueado no Redis até a expiração do token |
| Reforçar contas médicas | Aprovação administrativa, TOTP e rejeição distribuída de replay |
| Manter prontuários confidenciais | Vault Transit AES-256-GCM no Docker; AES-256-GCM local na oficina |
| Restringir acesso | Paciente acessa os próprios registros; médico acessa somente os que criou |
| Separar administração e clínica | Administrador credencia médicos, mas não lê nem cria prontuários |
| Reduzir abuso | Rate limit com Redis, validação de entrada e limite de corpo |
| Registrar responsabilidade | Auditoria sem senha, segredo MFA ou texto clínico |
| Proteger a interface | CSP restritiva, Helmet e ausência de scripts ou estilos externos |
| Evitar cache sensível | Respostas da API usam `Cache-Control: no-store` |

## Pré-requisitos

### Para o modo local

- Node.js 20 ou superior;
- npm;
- navegador atualizado.

### Para o modo Docker

- Docker Desktop iniciado;
- Docker Compose v2, disponível pelo comando `docker compose`;
- portas `80` e `443` livres;
- aplicativo autenticador compatível com TOTP para testar a conta médica;
- PowerShell para seguir os exemplos deste guia no Windows.

Confirme as ferramentas:

```powershell
node --version
npm --version
docker --version
docker compose version
```

Entre na pasta do projeto:

```powershell
cd "C:\medseguro\2026-07-30\files-mentioned-by-the-user-oficina"
```

## Execução didática local

Este modo é indicado para uma demonstração rápida sem Docker. Os usuários, segredos e prontuários permanecem somente na memória e são apagados ao encerrar o processo.

1. Instale exatamente as dependências do arquivo de bloqueio:

```powershell
npm ci
```

2. Valide a sintaxe:

```powershell
npm run check
```

3. Execute os testes:

```powershell
npm test
```

4. Inicie a aplicação:

```powershell
npm start
```

5. Acesse:

```text
http://localhost:3000
```

Para desenvolvimento com reinicialização automática:

```powershell
npm run dev
```

Use `Ctrl+C` no terminal para encerrar. Neste modo, a aprovação administrativa não é obrigatória e as integrações externas não são exercitadas.

## Execução integrada com Docker

### 1. Criar o arquivo de ambiente

Na raiz do projeto:

```powershell
Copy-Item .env.example .env
```

O arquivo `.env` é ignorado pelo Git e não deve ser enviado no ZIP, relatório, captura de tela ou repositório.

### 2. Gerar as três chaves da aplicação

Execute o comando abaixo três vezes e copie cada resultado para uma variável diferente: `JWT_SECRET`, `COOKIE_SECRET` e `AUDIT_HMAC_KEY`.

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Cada resultado representa 32 bytes aleatórios em Base64. Não reutilize o mesmo valor nas três variáveis.

### 3. Preencher o `.env`

Exemplo de estrutura, sem valores reais:

```dotenv
PORT=3000
NODE_ENV=production

JWT_SECRET=cole-a-primeira-chave-base64
COOKIE_SECRET=cole-a-segunda-chave-base64
AUDIT_HMAC_KEY=cole-a-terceira-chave-base64

POSTGRES_PASSWORD=defina-uma-senha-local-forte
DATABASE_POOL_SIZE=10

ADMIN_EMAIL=admin@medseguro.test
ADMIN_PASSWORD=defina-uma-senha-administrativa-com-12-ou-mais-caracteres

VAULT_DEV_ROOT_TOKEN_ID=defina-um-token-local
VAULT_RECORD_KEY=medseguro-records
VAULT_MFA_KEY=medseguro-mfa
```

Regras importantes:

- `ADMIN_PASSWORD` deve possuir pelo menos 12 caracteres;
- para o laboratório, prefira letras, números, hífen e sublinhado em `POSTGRES_PASSWORD`, evitando caracteres que precisariam ser codificados dentro de uma URL;
- a conta administrativa é criada apenas na primeira inicialização do banco;
- alterar `ADMIN_PASSWORD` no `.env` depois da criação não troca automaticamente a senha já armazenada;
- nunca use esses valores em outro sistema.

### 4. Validar a composição

```powershell
docker compose config --quiet
```

O comando termina sem saída quando a configuração está válida.

### 5. Construir e iniciar

```powershell
docker compose up -d --build
```

Na primeira execução, o download das imagens e a instalação das dependências podem levar alguns minutos.

### 6. Conferir o estado

```powershell
docker compose ps -a
```

Resultado esperado:

- `app`, `postgres`, `redis` e `vault`: `healthy`;
- `caddy`: `Up`;
- `vault-init`: encerrado com código `0`, pois é uma tarefa de inicialização única.

Consulte também o healthcheck pela entrada HTTPS:

```powershell
curl.exe -k https://localhost/health
```

O uso de `-k` é aceitável somente neste laboratório com certificado local. A resposta deve apresentar `status: "ok"` e dependências `database`, `redis` e `vault` como `ok`.

### 7. Abrir a aplicação

Acesse:

```text
https://localhost
```

O Caddy emite um certificado por uma autoridade local. O navegador pode exibir um aviso; prossiga somente porque o endereço é `localhost` e este é um ambiente acadêmico controlado. Não desative a verificação TLS globalmente para outros sites ou aplicações.

## Variáveis de ambiente

| Variável | Obrigatória no Docker | Finalidade |
|---|---:|---|
| `PORT` | Não | Porta interna da aplicação; padrão `3000` |
| `NODE_ENV` | Sim | Deve ser `production` na composição |
| `JWT_SECRET` | Sim | Assinatura dos JWTs; 32 bytes aleatórios em Base64 |
| `COOKIE_SECRET` | Sim | Proteção do cookie; 32 bytes aleatórios em Base64 |
| `AUDIT_HMAC_KEY` | Sim | Pseudonimização de dados técnicos da auditoria |
| `POSTGRES_PASSWORD` | Sim | Senha do usuário PostgreSQL `medseguro` |
| `DATABASE_POOL_SIZE` | Não | Limite de conexões do pool; padrão `10` |
| `ADMIN_EMAIL` | Sim | E-mail da conta administrativa inicial |
| `ADMIN_PASSWORD` | Sim | Senha inicial do administrador; mínimo de 12 caracteres |
| `VAULT_DEV_ROOT_TOKEN_ID` | Laboratório | Token raiz do Vault em modo de desenvolvimento |
| `VAULT_RECORD_KEY` | Não | Nome da chave Transit de prontuários |
| `VAULT_MFA_KEY` | Não | Nome da chave Transit de segredos MFA |

`DATABASE_URL`, `REDIS_URL`, `VAULT_ADDR` e `VAULT_TOKEN_FILE` são definidos internamente pelo `compose.yaml` e normalmente não precisam ser adicionados ao `.env`.

## Tutorial completo pelo navegador

Use dados fictícios. Para manter sessões separadas, utilize janelas anônimas diferentes ou faça logout sempre que trocar de perfil.

### Cenário de teste sugerido

- Paciente: `paciente.teste@example.test`;
- Médico: `medico.teste@example.test`;
- Senhas: crie valores exclusivos com 12 ou mais caracteres;
- Prontuário: escreva apenas uma observação claramente fictícia.

Os endereços e senhas acima são exemplos de laboratório. Não reutilize credenciais pessoais.

### 1. Cadastrar o paciente

1. Abra `https://localhost`.
2. Selecione a opção de cadastro.
3. Informe nome, e-mail fictício e senha.
4. Mantenha o perfil **Paciente**.
5. Conclua o cadastro.
6. Confirme que o painel do paciente abre sem prontuários.
7. Faça logout.

### 2. Solicitar o cadastro médico

1. Abra o cadastro novamente.
2. Informe outro nome, e-mail fictício e senha.
3. Selecione **Profissional médico**.
4. Conclua o cadastro.
5. Confirme a mensagem de que o credenciamento aguarda aprovação.
6. Tente entrar como médico e confirme que o acesso permanece bloqueado.

### 3. Aprovar o médico

1. Entre com os valores de `ADMIN_EMAIL` e `ADMIN_PASSWORD` definidos no `.env`.
2. No painel administrativo, localize **Médicos aguardando aprovação**.
3. Clique em **Aprovar**.
4. Confirme que a solicitação deixa a lista de pendências.
5. Verifique que o evento de aprovação aparece na auditoria.
6. Faça logout.

O administrador não deve conseguir acessar prontuários, mesmo conhecendo seus identificadores.

### 4. Ativar o MFA do médico

1. Entre com o e-mail e a senha do médico aprovado.
2. Clique em **Configurar agora**.
3. Abra Google Authenticator, Microsoft Authenticator, 2FAS, Aegis ou outro aplicativo TOTP.
4. Adicione uma chave manual e informe o segredo exibido pelo MedSeguro.
5. Digite o código atual de 6 dígitos.
6. Clique em **Ativar MFA**.
7. Confirme que a área clínica é liberada e o estado da sessão indica MFA ativa.

Não fotografe, publique ou reutilize o segredo MFA. Mesmo no laboratório, trate-o como credencial.

### 5. Criar um prontuário fictício

1. No painel médico, selecione o paciente cadastrado.
2. Escreva uma observação claramente fictícia.
3. Clique em **Cifrar e salvar prontuário**.
4. Confirme que o registro aparece na lista do médico.
5. Abra o registro e confirme que o conteúdo pode ser lido pela sessão autorizada.
6. Faça logout.

No modo Docker, o PostgreSQL armazena o ciphertext do Vault, não o texto clínico em claro.

### 6. Confirmar o acesso do paciente

1. Entre com a conta do paciente.
2. Confirme que o prontuário criado aparece em **Meus prontuários**.
3. Abra o registro e confira o texto fictício.
4. Confirme que registros de outros pacientes não aparecem.
5. Faça logout.

### 7. Confirmar o segundo login médico

1. Entre novamente com e-mail e senha do médico.
2. A interface solicitará o código do autenticador.
3. Informe o TOTP atual.
4. Confirme o acesso.
5. Não reutilize o mesmo código; o Redis bloqueia replay dentro da janela válida.

## Testes automatizados

Instale as dependências antes da primeira execução:

```powershell
npm ci
```

### Verificação de sintaxe

```powershell
npm run check
```

O comando valida servidor, armazenamento, cache, Vault e JavaScript da interface. A aprovação é indicada pela ausência de erro.

### Suíte automatizada

```powershell
npm test
```

Resultado esperado:

```text
Test Files  4 passed (4)
Tests       10 passed (10)
```

A suíte cobre:

- Argon2id, AES-GCM, nonce e adulteração;
- cadastro, login, logout, cookie e sessão;
- MFA, replay e autorização de prontuários;
- cabeçalhos HTTP, rate limit, validação e limite de corpo;
- aprovação administrativa e auditoria;
- revogação e rejeição da reutilização do JWT.

Para repetir os testes automaticamente durante o desenvolvimento:

```powershell
npm run test:watch
```

### Auditoria de dependências de produção

```powershell
npm audit --omit=dev
```

As bases de vulnerabilidades mudam com o tempo. Investigue qualquer achado novo antes de apresentar ou implantar o projeto; não trate um resultado antigo como garantia permanente.

### Integração com Docker

Mantenha a pilha ativa. O processo Node que executa o teste precisa receber as mesmas credenciais administrativas usadas na primeira inicialização do banco:

```powershell
$env:ADMIN_EMAIL="o-mesmo-email-do-arquivo-env"
$env:ADMIN_PASSWORD="a-mesma-senha-usada-na-primeira-inicializacao"
npm run test:integration
```

Resultado esperado:

```text
Integração MedSeguro: 7 verificações aprovadas.
```

As verificações cobrem:

1. PostgreSQL, Redis e Vault Transit ativos;
2. bloqueio do médico pendente;
3. aprovação pelo administrador;
4. segredo TOTP protegido e MFA confirmado;
5. prontuário cifrado, persistido e autorizado;
6. sessão revogada no Redis após logout;
7. auditoria sem conteúdo clínico.

O teste aceita o certificado local apenas dentro do próprio roteiro. Isso não deve ser copiado para uma implantação real.

### Executar todos os testes

Com Docker ativo e `ADMIN_EMAIL`/`ADMIN_PASSWORD` definidos no terminal:

```powershell
npm run test:all
```

## Operação e diagnóstico do Docker

### Ver os serviços

```powershell
docker compose ps
```

### Acompanhar os logs da aplicação

```powershell
docker compose logs --tail=100 app
docker compose logs -f app
```

Use `Ctrl+C` para sair do acompanhamento sem desligar os serviços.

### Ver logs de um serviço específico

```powershell
docker compose logs --tail=100 postgres
docker compose logs --tail=100 redis
docker compose logs --tail=100 vault
docker compose logs --tail=100 caddy
```

### Parar os contêineres

```powershell
docker compose stop
```

### Iniciar contêineres existentes

```powershell
docker compose start
```

### Remover contêineres e redes, preservando volumes

```powershell
docker compose down
```

### Recriar após alteração de código

```powershell
docker compose up -d --build
```

### Reiniciar o laboratório do zero

> **Atenção:** o comando abaixo apaga o banco PostgreSQL, os certificados locais e os volumes compartilhados. Use apenas com dados fictícios descartáveis.

```powershell
docker compose down -v
docker compose up -d --build
```

### Limitação de persistência do Vault local

O PostgreSQL usa volume persistente, mas o Vault desta oficina executa em modo de desenvolvimento e mantém as chaves em memória. Parar, reiniciar ou recriar o Vault pode tornar prontuários antigos indecifráveis, mesmo que o ciphertext continue no PostgreSQL.

Por isso:

- trate todos os registros do laboratório como descartáveis;
- não use `docker compose restart vault` esperando preservar chaves;
- para um recomeço consistente, use `docker compose down -v` somente depois de confirmar que não precisa dos dados fictícios;
- em produção, substitua o Vault de desenvolvimento por um cluster persistente, inicializado e desbloqueado por processo operacional seguro.

## Backup e restauração

### Gerar backup do PostgreSQL

Com a pilha ativa:

```powershell
.\scripts\backup-db.ps1
```

O arquivo é criado em `outputs/backups` com nome semelhante a:

```text
medseguro-AAAAMMDD-HHMMSS.dump
```

Para escolher outro diretório:

```powershell
.\scripts\backup-db.ps1 -OutputDirectory "C:\tmp\backup-medseguro"
```

### Verificar o backup por restauração

```powershell
.\scripts\verify-backup.ps1 -BackupPath ".\outputs\backups\medseguro-AAAAMMDD-HHMMSS.dump"
```

Resultado esperado:

```text
Backup restaurado e validado: 3 tabelas essenciais encontradas.
```

O verificador cria um banco temporário, restaura o arquivo, confirma `users`, `medical_records` e `audit_events` e remove o banco de teste.

> O dump protege somente o PostgreSQL. Ele não inclui as chaves do Vault de desenvolvimento. Portanto, este mecanismo prova o fluxo de backup da oficina, mas não é uma estratégia completa de recuperação de desastre para prontuários cifrados.

## API principal

Todas as rotas da API respondem com `Cache-Control: no-store`. A sessão é transportada por cookie e as rotas protegidas exigem autenticação.

### Autenticação

| Método | Rota | Finalidade |
|---|---|---|
| `POST` | `/api/auth/register` | Cadastrar paciente ou solicitar credenciamento médico |
| `POST` | `/api/auth/login` | Criar sessão; recebe TOTP quando o MFA está ativo |
| `GET` | `/api/auth/me` | Obter a pessoa autenticada e o estado da conta |
| `POST` | `/api/auth/logout` | Revogar o JTI e limpar a sessão |
| `POST` | `/api/auth/mfa/setup` | Gerar e proteger o segredo TOTP pendente |
| `POST` | `/api/auth/mfa/confirm` | Validar o código e ativar MFA |

### Área clínica

| Método | Rota | Regra |
|---|---|---|
| `GET` | `/api/patients` | Médico aprovado com MFA ativo |
| `POST` | `/api/records` | Médico aprovado com MFA cria para paciente existente |
| `GET` | `/api/records` | Lista somente registros visíveis para a sessão |
| `GET` | `/api/records/:id` | Decifra após validar vínculo e perfil |

### Administração

| Método | Rota | Finalidade |
|---|---|---|
| `GET` | `/api/admin/doctors?status=pending` | Listar solicitações médicas; aceita `pending`, `approved` ou `rejected` |
| `POST` | `/api/admin/doctors/:id/approve` | Aprovar profissional |
| `POST` | `/api/admin/doctors/:id/reject` | Rejeitar solicitação |
| `GET` | `/api/admin/audit?limit=100` | Consultar eventos sem conteúdo clínico |

### Operação

| Método | Rota | Finalidade |
|---|---|---|
| `GET` | `/health` | Verificar adaptadores e dependências ativas |

Exemplo de resposta saudável no Docker:

```json
{
  "status": "ok",
  "service": "medseguro",
  "storage": "postgresql",
  "securityState": "redis",
  "cryptography": "vault-transit",
  "dependencies": {
    "database": "ok",
    "redis": "ok",
    "vault": "ok"
  }
}
```

A resposta real também inclui o horário da verificação.

## Estrutura do projeto

```text
MedSeguro/
├── infra/
│   ├── Caddyfile
│   └── vault-init.sh
├── migrations/
│   └── 001_initial.sql
├── public/
│   ├── app.js
│   ├── favicon.svg
│   ├── index.html
│   └── styles.css
├── scripts/
│   ├── backup-db.ps1
│   └── verify-backup.ps1
├── src/
│   ├── auth.js
│   ├── cache.js
│   ├── config.js
│   ├── crypto.js
│   ├── server.js
│   ├── store.js
│   └── vault.js
├── test/
│   ├── api.test.js
│   ├── crypto.test.js
│   ├── integration-smoke.js
│   ├── production-controls.test.js
│   └── security.test.js
├── .dockerignore
├── .env.example
├── .gitignore
├── compose.yaml
├── Dockerfile
├── package-lock.json
├── package.json
├── README.md
└── vitest.config.js
```

### Responsabilidade dos módulos

| Arquivo | Responsabilidade |
|---|---|
| `src/server.js` | Inicialização, rotas, autorização, auditoria e arquivos públicos |
| `src/auth.js` | JWT, autenticação, TOTP e revogação |
| `src/store.js` | Adaptadores de memória/PostgreSQL e migrações |
| `src/cache.js` | Adaptadores de memória/Redis para replay e revogação |
| `src/vault.js` | Adaptadores de criptografia local/Vault Transit |
| `src/crypto.js` | Argon2id, AES-GCM local e utilitários criptográficos |
| `src/config.js` | Leitura e validação das variáveis de ambiente |
| `migrations/001_initial.sql` | Tabelas, índices e restrições iniciais |

## Solução de problemas

### Docker não está disponível

Sintoma:

```text
error during connect
```

Solução: abra o Docker Desktop, aguarde o mecanismo ficar ativo e repita `docker compose ps`.

### Variável obrigatória não definida

Sintomas possíveis:

```text
defina POSTGRES_PASSWORD no .env
gere uma chave de 32 bytes em Base64
defina ADMIN_PASSWORD com 12+ caracteres
```

Solução: confira se o arquivo se chama exatamente `.env`, está na raiz do projeto e não contém os valores de exemplo.

### Integração informa que `ADMIN_EMAIL` e `ADMIN_PASSWORD` são obrigatórios

O Docker Compose lê `.env` automaticamente, mas o processo `npm run test:integration` não importa esse arquivo. Defina as duas variáveis no terminal antes do teste:

```powershell
$env:ADMIN_EMAIL="o-mesmo-email-do-arquivo-env"
$env:ADMIN_PASSWORD="a-mesma-senha-usada-na-primeira-inicializacao"
npm run test:integration
```

### A senha administrativa do `.env` não funciona

A conta é criada apenas na primeira inicialização do banco. Se o PostgreSQL já possui o administrador, alterar o `.env` não substitui o hash armazenado. Em um laboratório descartável, recrie tudo com `docker compose down -v` e depois `docker compose up -d --build`.

> `docker compose down -v` apaga todos os dados e volumes do projeto.

### Aviso de certificado no navegador

É esperado em `https://localhost`, pois o Caddy usa uma autoridade local. Prossiga somente no laboratório. Não aceite esse comportamento em um domínio real.

### Porta 80 ou 443 ocupada

Confira no PowerShell:

```powershell
Get-NetTCPConnection -LocalPort 80,443 -ErrorAction SilentlyContinue
```

Encerre ou reconfigure o serviço que ocupa a porta antes de iniciar o Caddy.

### Serviço não fica saudável

```powershell
docker compose ps
docker compose logs --tail=200 app
docker compose logs --tail=200 postgres
docker compose logs --tail=200 redis
docker compose logs --tail=200 vault
```

Verifique primeiro o `.env`, depois PostgreSQL, Redis, Vault e, por último, a aplicação.

### `vault-init` aparece como encerrado

Código de saída `0` é esperado. Ele executa uma única vez para preparar o Vault. Um código diferente de `0` indica falha e deve ser investigado com:

```powershell
docker compose logs vault-init
```

### Médico permanece bloqueado

Confirme que:

1. o cadastro foi feito com o perfil médico;
2. o administrador aprovou a solicitação;
3. a conta não foi rejeitada;
4. após aprovação, o MFA foi configurado;
5. no segundo login, um TOTP atual foi informado.

### MFA rejeita o código

- confirme que o relógio do computador e do celular estão sincronizados;
- utilize o código atual de 6 dígitos;
- não reutilize um código já aceito;
- confirme que o segredo foi cadastrado como TOTP, não HOTP.

### Prontuário antigo não pode ser decifrado depois de reiniciar o Vault

Isso é uma limitação conhecida do Vault em modo de desenvolvimento. As chaves são efêmeras. Reinicie o laboratório do zero com volumes novos e utilize somente dados fictícios.

## Modelo de ameaças resumido

| Ameaça | Controle | Limite conhecido |
|---|---|---|
| Interceptação de rede | HTTPS e HSTS | Certificado local serve somente ao laboratório |
| Vazamento do banco | Argon2id e ciphertext do Vault | Metadados operacionais continuam visíveis |
| Credencial médica roubada | Aprovação, MFA e sessão curta | TOTP ainda pode sofrer phishing em tempo real |
| Reutilização de sessão | Revogação de JTI no Redis | Depende da disponibilidade do Redis |
| Chave comprometida | Transit, política mínima e chaves separadas | O Vault local usa modo de desenvolvimento |
| Acesso administrativo indevido | Rotas separadas e ausência de acesso clínico | A identidade administrativa depende de configuração segura |
| Abuso e enumeração | Rate limit distribuído e respostas genéricas | Não substitui WAF e monitoramento externo |

## Limites antes de uso real

A pilha Docker demonstra as integrações técnicas, mas não transforma o laboratório em produto médico certificado. Uma implantação real ainda exige:

- Vault externo em alta disponibilidade, TLS, autenticação de máquina, persistência e renovação de token;
- PostgreSQL gerenciado ou replicado, PITR, política de retenção e backups fora do host;
- Redis com alta disponibilidade e TLS quando a revogação distribuída for requisito;
- certificados de uma autoridade pública ou corporativa;
- credenciamento ligado a uma fonte oficial de profissionais;
- consentimento, vínculo assistencial e fluxos legais definidos;
- gestão de incidentes, alertas, métricas e auditoria imutável externa;
- recuperação segura de conta, passkeys ou WebAuthn;
- revisão LGPD, DPIA/RIPD, pentest independente, testes de carga e validação clínica.

Não há criptografia caseira: o modo local usa APIs criptográficas do Node.js; o modo integrado delega prontuários e segredos MFA ao Vault Transit.

## Checklist de aceitação

Considere a demonstração acadêmica aprovada quando todos os itens abaixo forem confirmados:

- [ ] `npm run check` termina sem erro;
- [ ] `npm test` informa 4 arquivos e 10 testes aprovados;
- [ ] `docker compose config --quiet` termina sem erro;
- [ ] aplicação, PostgreSQL, Redis e Vault aparecem saudáveis;
- [ ] `curl.exe -k https://localhost/health` retorna estado `ok`;
- [ ] paciente consegue cadastrar e entrar;
- [ ] médico permanece bloqueado antes da aprovação;
- [ ] administrador aprova o médico e vê o evento de auditoria;
- [ ] médico ativa MFA e acessa a área clínica;
- [ ] médico cria prontuário fictício para um paciente existente;
- [ ] paciente enxerga somente o próprio prontuário;
- [ ] logout impede a reutilização da sessão;
- [ ] `npm run test:integration` informa 7 verificações aprovadas;
- [ ] backup é criado e restaurado com as 3 tabelas essenciais;
- [ ] somente dados fictícios foram utilizados.

## Artefatos de entrega

- Código-fonte e configurações: raiz deste projeto;
- relatório técnico: `outputs/Relatorio-Tecnico-MedSeguro.docx` no workspace original;
- pacote final: `outputs/MedSeguro-entrega-final.zip` no workspace original.

O ZIP final inclui o relatório técnico na raiz da pasta `MedSeguro` e não inclui `node_modules`, `.env` ou dados de execução.
