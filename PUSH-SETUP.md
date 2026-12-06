# Aviso de sessão com o app fechado (push) — configuração

O painel já avisa 6 horas antes de cada sessão **com o painel aberto**. Este passo a passo ativa o aviso
**mesmo com o app fechado**. Enquanto você não configurar, nada muda: o painel simplesmente continua só com o aviso local.

## Como funciona
1. Ao entrar no painel e permitir notificações, o aparelho do terapeuta se inscreve no servidor.
2. A cada 10 minutos um agendador (GitHub Actions) chama `/api/cron-avisos`.
3. O servidor procura sessões nas próximas 6 horas, descobre o terapeuta de cada paciente e envia o aviso.
4. Cada sessão (e horário) gera **um único** aviso. Se for remarcada, avisa de novo.

Por privacidade, a notificação **não tem nome de paciente** (ela aparece na tela bloqueada). Ex.: "Sessão em 5h — Às 19:00 — Online".

## Passo a passo

### 1. Gerar as chaves (no seu computador)
```
npx web-push generate-vapid-keys
```
Guarde a **Public Key** e a **Private Key**. A privada é secreta: não cole em chat nem em arquivo do repositório.

Gere também um segredo para o agendador:
```
openssl rand -hex 32
```

### 2. Variáveis de ambiente na Vercel
Projeto `painel` → Settings → Environment Variables (Production). Depois faça um **Redeploy**.

| Nome | Valor |
|---|---|
| `VAPID_PUBLIC_KEY` | a Public Key |
| `VAPID_PRIVATE_KEY` | a Private Key |
| `VAPID_SUBJECT` | `mailto:seu-email@exemplo.org` (precisa começar com `mailto:`) |
| `CRON_SECRET` | o segredo gerado no passo 1 |

### 3. Segredos no GitHub
Repositório `painel` → Settings → Secrets and variables → Actions → New repository secret:

| Nome | Valor |
|---|---|
| `CRON_SECRET` | o **mesmo** valor da Vercel |
| `SITE_URL` | endereço do painel, ex.: `https://seu-painel.vercel.app` (sem barra no final) |

### 4. Criar o agendador (GitHub Actions)
O arquivo precisa ficar em `.github/workflows/`, e eu não consigo criá-lo daqui (o token usado nos envios não tem permissão para workflows).
Crie pelo site do GitHub, é rápido:

1. No repositório `painel`: **Add file → Create new file**.
2. No nome do arquivo, digite `.github/workflows/avisos.yml` (as barras criam as pastas).
3. Cole o conteúdo de [`docs/workflow-avisos.yml`](docs/workflow-avisos.yml) e clique em **Commit changes**.
4. Teste: Actions → "Avisos de sessão (push)" → **Run workflow**. Deve terminar verde e mostrar algo como
   `{"ok":true,"sessoes":0,"enviados":0,...}`. Se mostrar `nenhum aparelho inscrito`, está certo até aqui.

(Sem os segredos do passo 3, o job só escreve "não configurados; nada a fazer" e termina.)

### 5. Testar no celular
1. Abra o painel, faça login e **permita as notificações**.
   - **iPhone:** só funciona com iOS 16.4 ou mais novo e com o painel **instalado na Tela de Início** (Compartilhar → Adicionar à Tela de Início). Abra pelo ícone.
2. Marque uma sessão para daqui a 5 horas, de um paciente desse terapeuta.
3. Feche o app e aguarde até ~10 minutos. Deve chegar "Sessão em 5h".

## Limites e cuidados
- O GitHub pode atrasar execuções agendadas em alguns minutos. Com a janela de 6 h isso não atrapalha.
- O GitHub **desativa** workflows agendados após 60 dias sem atividade no repositório. Se os avisos pararem, reative em Actions.
- O cron da Vercel não serve aqui: no plano Hobby ele roda no máximo 1 vez por dia.
- Alternativa ao GitHub Actions: um serviço como cron-job.org chamando `GET {SITE_URL}/api/cron-avisos` a cada 10 min com o cabeçalho `Authorization: Bearer <CRON_SECRET>`.
- Se o terapeuta sair da conta, o aparelho deixa de receber os avisos dele.

## Respostas do endpoint `/api/cron-avisos`
| Código | Significado |
|---|---|
| 200 | funcionou (veja `enviados`) |
| 401 | segredo errado |
| 503 | faltam variáveis na Vercel (`CRON_SECRET`, `VAPID_*`) |
| 500 | erro no banco ou chaves VAPID inválidas (veja os logs da função na Vercel) |
