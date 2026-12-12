// CRM e BI: concorrentes (193) e os concorrentes das oportunidades (aba da oportunidade). Tudo fictício:
//   - concorrentes pela API (com e sem endereço, um alterado para o histórico, um sem uso para a exclusão);
//   - concorrentes nas oportunidades já geradas (as da "Venda consultiva", de crm_estrategias.js), com o valor da
//     proposta: o concorrente em uso bloqueia a exclusão (409).
// Sozinho: node demo/dados/crm_concorrentes.js [--limpar]
const u = require('./util');

// [nome, telefone, observação, endereço]
const CONCORRENTES = [
  ['Revestir Acabamentos Finos', '(41) 3333-1020', 'Forte em porcelanato importado; prazo de entrega de 30 dias.',
    { cep: '80010-000', endereco: 'Rua das Flores', numero: '450', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', ibge: '4106902' }],
  ['Casa & Obra Materiais', '(41) 3222-4455', 'Atende construtoras com tabela própria e frete grátis acima de R$ 5.000.',
    { cep: '81070-000', endereco: 'Avenida Brasil Fictícia', numero: '1200', bairro: 'Portão', cidade: 'Curitiba', uf: 'PR' }],
  ['Pisos do Vale Distribuidora', '(47) 3030-7788', '', null],
  ['Telhas & Cia (sem uso)', '', 'Cadastrado para a demonstração da exclusão.', null],
];
// [descrição da oportunidade, [[concorrente, valor da proposta]]]
const PROPOSTAS = [
  ['Revestimento da área gourmet', [['Revestir Acabamentos Finos', 18450], ['Casa & Obra Materiais', 16990]]],
  ['Louças e metais do condomínio', [['Casa & Obra Materiais', 42300]]],
  ['Piso vinílico das salas comerciais', [['Pisos do Vale Distribuidora', 27800], ['Revestir Acabamentos Finos', 0]]],
];

const T = (b, t) => u.T(b, t);

async function limpar() {
  await u.sql(`DELETE FROM ${T('principal', 'crm_oportunidade_concorrencia')}`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_concorrente')}`);
}

async function gerar(ctx) {
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'crm_concorrente')}`);
  if (existentes.qtd > 0) {
    const aviso = 'CRM (concorrentes): já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const ids = {};
  for (const [descricao, telefone, observacao, endereco] of CONCORRENTES) {
    ids[descricao] = u.idDe(await u.api('POST', '/crm_concorrente', { descricao, telefone, observacao, endereco }));
  }
  // Alteração para o histórico: o terceiro ganha o endereço depois
  await u.api('PUT', `/crm_concorrente/${ids['Pisos do Vale Distribuidora']}`, {
    endereco: { cep: '89010-000', endereco: 'Rua XV de Novembro Fictícia', numero: '88', bairro: 'Centro', cidade: 'Blumenau', uf: 'SC' },
  });

  let vinculadas = 0;
  for (const [descricao, lista] of PROPOSTAS) {
    const [op] = await u.sql(`SELECT ID_OPORTUNIDADE id FROM ${T('principal', 'crm_oportunidade')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
    if (!op) continue;
    await u.api('PUT', `/crm_oportunidade/${op.id}/concorrentes`, {
      concorrentes: lista.map(([nome, valor]) => ({ concorrente: ids[nome], valor_proposta: valor })),
    });
    vinculadas++;
  }
  if (!vinculadas) {
    const aviso = 'CRM (concorrentes): nenhuma oportunidade da "Venda consultiva" no banco demo (gere crm_estrategias antes)';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
  }
  if (ctx && ctx.contagem) ctx.contagem['CRM: concorrentes'] = `${CONCORRENTES.length} (${vinculadas} oportunidades com concorrentes)`;
  return CONCORRENTES.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`CRM: ${qtd} concorrentes`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); u.fechar(); process.exit(1); });
}
