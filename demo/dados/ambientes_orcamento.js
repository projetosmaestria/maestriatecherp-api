// Ambientes e contatos nos itens do orçamento 3 (Edificações Vale Norte), para o relatório "Por ambiente / contato" do
// Mais ações de Vendas e os prints da wiki. Tudo fictício. Reexecutável: só cria o que falta e regrava os vínculos.
// Sozinho: node demo/dados/ambientes_orcamento.js
const u = require('./util');

const ORCAMENTO = 3;
const AMBIENTES = ['Cozinha', 'Banheiro social', 'Área de serviço', 'Suíte'];
const CONTATO_NOVO = 'Renata Albuquerque Siqueira';
// sequência do item -> [ambiente, contato ('principal' = o contato do cliente que já existe)]
const ITENS = { 1: ['Cozinha', 'principal'], 2: ['Banheiro social', 'principal'], 3: ['Cozinha', 'novo'], 4: ['Área de serviço', 'novo'] };

async function gerar(ctx) {
  const T = u.T;
  const [orc] = await u.sql(`SELECT CLIENTE FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, [ORCAMENTO]);
  if (!orc) {
    const aviso = `ambientes do orçamento: orçamento ${ORCAMENTO} não existe no demo`;
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const codigos = {};
  for (const nome of AMBIENTES) {
    const [a] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'ambientes')} WHERE DESCRICAO = ? LIMIT 1`, [nome]);
    codigos[nome] = a ? a.CODIGO : await u.inserir('publico', 'ambientes', [{ DESCRICAO: nome }]);
  }
  const contatos = await u.sql(`SELECT CODIGO, NOME FROM ${T('publico', 'cli_cont')} WHERE CLIENTE = ? ORDER BY CODIGO`, [orc.CLIENTE]);
  let novo = contatos.find((c) => c.NOME === CONTATO_NOVO);
  if (!novo) {
    const [{ s }] = await u.sql(`SELECT COALESCE(MAX(SEQUENCIA), 0) + 1 s FROM ${T('publico', 'cli_cont')} WHERE CLIENTE = ?`, [orc.CLIENTE]);
    novo = { CODIGO: await u.inserir('publico', 'cli_cont', [{ CLIENTE: orc.CLIENTE, SEQUENCIA: s, NOME: CONTATO_NOVO, TELEFONE: '(47)3355-0192', EMAIL: 'renata.siqueira@exemplo.com.br' }]) };
  }
  const principal = contatos.find((c) => c.NOME !== CONTATO_NOVO) || novo;
  let itens = 0;
  for (const [seq, [ambiente, contato]] of Object.entries(ITENS)) {
    const r = await u.sql(`UPDATE ${T('principal', 'pro_orca')} SET AMBIENTE = ?, CONTATO_ID = ? WHERE ORCAMENTO = ? AND SEQUENCIA = ?`,
      [codigos[ambiente], contato === 'novo' ? novo.CODIGO : principal.CODIGO, ORCAMENTO, Number(seq)]);
    itens += r.affectedRows || 0;
  }
  if (ctx && ctx.contagem) ctx.contagem['Ambientes e contatos dos itens (orçamento 3)'] = `${AMBIENTES.length} ambientes, ${itens} itens`;
  return itens;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    const qtd = await gerar();
    console.log(`ambientes do orçamento: ${qtd} itens com ambiente e contato`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
