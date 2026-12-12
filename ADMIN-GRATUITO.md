# Admin: gerenciando o atendimento gratuito

O painel de administrador gerencia os **dois** atendimentos no mesmo lugar. No topo da tela do admin há o seletor **Pago | Gratuito**.

- **Pago** (padrão): tabelas originais (`fichas_triagem`, `terapeutas`, `agendamentos`, `admin_notificacoes`, `fichas_casal`).
- **Gratuito**: tabelas separadas com prefixo `g_` (`g_fichas_triagem`, `g_terapeutas`, ...), as mesmas usadas pelo repositório `painel-gratuito`. Uma faixa verde fica visível enquanto você estiver nesse modo, e a aba *Assinaturas* (só do pago) some.

## Como funciona
- O front manda `escopo: "gratuito"` em cada chamada a `/api/db` quando o modo gratuito está ativo. No modo pago o corpo da requisição é idêntico ao de antes.
- `api/db.js` troca o nome da tabela por `public."g_<tabela>"` (via `api/_tabelas.js`, igual ao do `painel-gratuito`) e cria as tabelas `g_` que ainda não existirem.
- **Só o token de administrador** pode usar o escopo gratuito. Terapeuta do pago recebe 403, e um escopo inválido recebe 400.
- O modo sempre volta para **Pago** ao entrar ou sair. Trocar de modo descarta respostas que ainda estavam em voo, para nunca misturar dados dos dois atendimentos.
- Terapeutas do gratuito têm conta própria (em `g_terapeutas`), cadastrada pelo admin com o modo Gratuito ligado.

## Configuração
Nenhuma variável nova. Se o `painel-gratuito` usar um `TABLE_PREFIX` diferente de `g_`, defina o **mesmo** valor aqui no projeto do `painel`.
