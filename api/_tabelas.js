// Tabelas do atendimento GRATUITO: mesmo banco do painel pago, mas tabelas separadas (prefixo "g_").
// Cada tabela "g_x" é criada como cópia da estrutura da tabela "x" do painel pago, sem os dados.
// O prefixo NUNCA pode ser vazio: vazio apontaria para as tabelas do pago.
const PREFIXO = process.env.TABLE_PREFIX === undefined ? 'g_' : process.env.TABLE_PREFIX;
if (!/^[a-z][a-z0-9_]{0,20}_$/.test(PREFIXO)) {
  throw new Error('TABLE_PREFIX inválido (precisa ser minúsculo, terminar com "_" e nunca vazio): "' + PREFIXO + '"');
}

export { PREFIXO };
export const BASE = ['fichas_triagem', 'terapeutas', 'agendamentos', 'admin_notificacoes', 'fichas_casal'];

// Nome seguro e entre aspas da tabela do gratuito: T('terapeutas') -> public."g_terapeutas"
export function T(nome) {
  if (!/^[a-z][a-z0-9_]*$/.test(nome)) throw new Error('Nome de tabela inválido: ' + nome);
  return `public."${PREFIXO}${nome}"`;
}

let _pronto = null;
// Cria (uma vez por instância) as tabelas do gratuito que ainda não existem.
export function garantirTabelas(sql) {
  if (!_pronto) {
    _pronto = (async () => {
      for (const nome of BASE) {
        try {
          await sql(`CREATE TABLE IF NOT EXISTS ${T(nome)} (LIKE public."${nome}" INCLUDING ALL)`);
        } catch (e) {
          // duas instâncias criando ao mesmo tempo: a segunda recebe "already exists"/"duplicate key"; é seguro ignorar
          if (!/already exists|duplicate key/i.test(e.message || '')) throw e;
        }
      }
    })().catch(e => { _pronto = null; throw e; }); // se falhar, tenta de novo na próxima chamada
  }
  return _pronto;
}
