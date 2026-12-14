// Compras / Estoque > Acertos MPT (mercadoria em poder de terceiros; tela nova, API /acerto_mpt):
// - movimentos de nota (como o faturamento do desktop grava em mvto_saldos, histórico "Movimento gerado por Faturamento")
//   para dois clientes e um fornecedor, nas notas que já existem no demo;
// - pela API (o histórico de alterações fica real): acertos manuais de cliente (entrada e saída, um com dois produtos),
//   um de fornecedor com o acerto de estoque junto (setor Depósito) e um acerto estornado;
// - a colaboradora Carla (2) só com a permissão de consultar (324.01), para os prints do "Acesso negado".
// Reexecutável: os movimentos de nota são refeitos; os acertos pela API só são lançados quando ainda não há o acerto
// "Conferência do R.M.A." gravado pela tela.
//   DEMO_API=http://localhost:3030 node demo/dados/acertos_mpt.js
const u = require('./util');

const HISTORICO_NOTA = 'Movimento gerado por Faturamento';

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '324.01')`);

  // 1. Movimentos de nota: a última nota de dois clientes e de um fornecedor (empresa 1)
  await u.sql(`DELETE FROM ${T('principal', 'mvto_saldos')} WHERE CHAVE_MVTO > 0 AND HISTORICO = ?`, [HISTORICO_NOTA]);
  const notas = [
    ...(await u.sql(`SELECT MAX(nf.CODIGO) codigo, nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR terceiro FROM ${T('principal', 'cad_nf')} nf
      JOIN ${T('publico', 'cad_clie')} c ON c.CODIGO = nf.CODIGO_CLI_FOR WHERE nf.CLI_FOR = 'C' AND nf.FILIAL = 1 AND nf.CODIGO_CLI_FOR IN (4, 5)
      GROUP BY nf.CLI_FOR, nf.CODIGO_CLI_FOR`)),
    ...(await u.sql(`SELECT MAX(nf.CODIGO) codigo, nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR terceiro FROM ${T('principal', 'cad_nf')} nf
      JOIN ${T('publico', 'cad_forn')} f ON f.CODIGO = nf.CODIGO_CLI_FOR WHERE nf.CLI_FOR = 'F' AND nf.FILIAL = 1
      GROUP BY nf.CLI_FOR, nf.CODIGO_CLI_FOR ORDER BY 1 DESC LIMIT 1`)),
  ];
  const siglas = new Map((await u.sql(`SELECT PRODUTO, MIN(TRIM(SIGLA)) SIGLA FROM ${T('publico', 'unid_prod')} WHERE PRODUTO IN (2, 6) AND ABS(FATOR_QTDE - 1) < 0.0000001 GROUP BY PRODUTO`))
    .map((x) => [Number(x.PRODUTO), x.SIGLA]));
  const linhas = [];
  for (const [i, n] of notas.entries()) {
    const [nf] = await u.sql(`SELECT DATA_EMISSAO FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?`, [n.codigo]);
    const data = nf && nf.DATA_EMISSAO ? new Date(nf.DATA_EMISSAO).toISOString().slice(0, 10) : u.dia(-20);
    [[2, 'E', 4], [6, 'E', 2]].slice(0, i === 1 ? 1 : 2).forEach(([produto, es, qtd], k) => {
      linhas.push({ COD_CLI_FOR: n.terceiro, CLI_FOR: n.cli_for, ITEM: k + 1, CHAVE_MVTO: n.codigo, PRODUTO: produto, ENT_SAI: es, QUANTIDADE: qtd, VALOR_UNITARIO: 42.9 + k * 18,
        PRECO_TABELA: 42.9 + k * 18, CUSTO_MEDIO: 28.4 + k * 9, UNIDADE: siglas.get(produto) || 'UND', FATOR_VAL: 1, FATOR_QTDE: 1, DATA_MVTO: data, HORA_MVTO: '10:12:00', RESPONSAVEL: 1, HISTORICO: HISTORICO_NOTA });
    });
  }
  // Relatório 325: na nota do primeiro cliente, um produto com lote (Argamassa AC-III, lotes AC3-7781 e AC3-7790), para o
  // extrato mostrar os lotes/séries do movimento (ITEM 90, longe dos itens das outras rotinas do demo)
  const comLote = notas.find((n) => n.cli_for === 'C');
  await u.sql(`DELETE FROM ${T('principal', 'mvto_lotes_series')} WHERE ITEM = 90 AND TIPO = 'F' AND LOTE_SERIE IN (5, 6)`);
  if (comLote) {
    const [nf] = await u.sql(`SELECT DATA_EMISSAO FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?`, [comLote.codigo]);
    linhas.push({ COD_CLI_FOR: comLote.terceiro, CLI_FOR: 'C', ITEM: 90, CHAVE_MVTO: comLote.codigo, PRODUTO: 223, ENT_SAI: 'E', QUANTIDADE: 5, VALOR_UNITARIO: 64.5,
      PRECO_TABELA: 64.5, CUSTO_MEDIO: 41.2, UNIDADE: 'SC', FATOR_VAL: 1, FATOR_QTDE: 1, DATA_MVTO: nf && nf.DATA_EMISSAO ? new Date(nf.DATA_EMISSAO).toISOString().slice(0, 10) : u.dia(-20),
      HORA_MVTO: '10:12:00', RESPONSAVEL: 1, HISTORICO: HISTORICO_NOTA });
    await u.inserir('principal', 'mvto_lotes_series', [
      { CHAVE_MVTO: comLote.codigo, ITEM: 90, TIPO: 'F', LOTE_SERIE: 5, QUANTIDADE: 3, ENT_SAI: 'E' },
      { CHAVE_MVTO: comLote.codigo, ITEM: 90, TIPO: 'F', LOTE_SERIE: 6, QUANTIDADE: 2, ENT_SAI: 'E' },
    ]);
  }
  if (linhas.length) await u.inserir('principal', 'mvto_saldos', linhas);
  else if (ctx.avisos) ctx.avisos.push('Acertos MPT: nenhuma nota do demo encontrada para os movimentos de nota.');

  const contar = async () => {
    const [total] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'mvto_saldos')}`);
    if (ctx.contagem) ctx.contagem['movimentos MPT'] = Number(total.qtd);
  };
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'mvto_saldos')} WHERE CHAVE_MVTO = 0 AND HISTORICO LIKE 'Conferência do R.M.A.%'`);
  if (Number(ja.qtd)) return contar();

  const acerto = (corpo) => u.api('POST', '/acerto_mpt', corpo);
  // 2. Cliente: conferência do R.M.A. (dois produtos) e a devolução registrada sem nota
  await acerto({ cli_for: 'C', cod_cli_for: 4, data: u.dia(-12), historico: 'Conferência do R.M.A.: peças recebidas para análise sem nota', itens: [
    { produto: 2, ent_sai: 'E', quantidade: 3 },
    { produto: 6, ent_sai: 'E', quantidade: 1 },
  ] });
  await acerto({ cli_for: 'C', cod_cli_for: 4, data: u.dia(-4), historico: 'Peça devolvida ao cliente após o conserto (entregue no balcão)', itens: [{ produto: 6, ent_sai: 'S', quantidade: 1 }] });

  // 3. Fornecedor: remessa para conserto com o acerto de estoque junto (Depósito)
  await acerto({ cli_for: 'F', cod_cli_for: 2, historico: 'Remessa para conserto na assistência do fornecedor', acertar_estoque: true, setor: 2, itens: [{ produto: 2, ent_sai: 'S', quantidade: 2 }] });

  // 4. Estorno: lançado no cliente errado
  const errado = await acerto({ cli_for: 'C', cod_cli_for: 5, historico: 'Saldo inicial do comodato da obra', itens: [{ produto: 2, ent_sai: 'E', quantidade: 5 }] });
  const codigo = errado && errado.acertos && errado.acertos[0] && errado.acertos[0].codigo;
  if (codigo) await u.api('POST', `/acerto_mpt/${codigo}/estornar`, { motivo: 'Lançado no cliente errado' });

  await contar();
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Acertos MPT: ${ctx.contagem['movimentos MPT'] || 0} movimento(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
