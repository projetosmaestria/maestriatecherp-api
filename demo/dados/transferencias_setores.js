// Compras e Estoque > Transferências entre setores (tela nova; API /transferencia_setores, estoque pela rotina única):
// pela API (o histórico de alterações e o log de estoque ficam reais):
//   em aberto (simples, uma com saldo insuficiente confirmada, uma com lote), efetuadas (duas), uma cancelada, uma
//   estornada (com o motivo), uma com ordem de produção (itens do empenho da OP 1001) e uma com pedido (itens do pedido);
// a colaboradora Carla (2) só consulta (053.01): para os prints do "Acesso negado" no Novo, no Efetuar e no Exportar.
// Reexecutável: apaga antes as transferências que ele criou (pelo histórico) e as de teste ("Teste agente"),
// devolvendo o estoque pelo log de estoque (o demo grava direto no banco, fora da regra da rotina única).
//   node demo/dados/transferencias_setores.js
const u = require('./util');

const HISTORICOS = [
  'Reposição da loja: argamassa e cal para a semana',
  'Pedido da loja acima do estoque do depósito (confirmado pelo supervisor)',
  'Rejunte para o mostruário da loja',
  'Reposição do estoque da loja',
  'Peças para o mostruário',
  'Transferência digitada em duplicidade',
  'Avarias separadas para conferência',
];
const PREFIXOS = ['Teste agente', 'Cópia da transferência', 'Ordem de Produção: 0001001', 'Pedido: '];

async function limpar() {
  const T = u.T;
  const cond = [...HISTORICOS.map(() => 'HISTORICO LIKE ?'), ...PREFIXOS.map(() => 'HISTORICO LIKE ?')].join(' OR ');
  const linhas = await u.sql(`SELECT CODIGO FROM ${T('principal', 'movinterno')} WHERE TIPO_MOV = 'T' AND (${cond})`,
    [...HISTORICOS.map((h) => `${h}%`), ...PREFIXOS.map((p) => `${p}%`)]);
  for (const { CODIGO: codigo } of linhas) {
    // Desfaz no saldo o que a rotina aplicou (log de estoque: quantidade no setor e lotes de cada movimento)
    const logs = await u.sql(`SELECT ID, PRODUTO, SETOR, QUANTIDADE_SETOR, LOTES FROM ${T('xlog', 'log_estoque')} WHERE DOC_TIPO = 'TRANSFERENCIA' AND DOC_CHAVE = ?`, [String(codigo)]);
    for (const l of logs) {
      await u.sql(`UPDATE ${T('principal', 'prod_setor')} SET ESTOQUE = ESTOQUE - ? WHERE PRODUTO = ? AND SETOR = ? AND LIG_COD_REFERENCIA = 0`, [l.QUANTIDADE_SETOR, l.PRODUTO, l.SETOR]);
      let lotes = [];
      try { lotes = JSON.parse(l.LOTES || '[]'); } catch (e) { lotes = []; }
      for (const x of lotes) {
        await u.sql(`UPDATE ${T('principal', 'lote_serie_setor')} SET ESTOQUE = ESTOQUE - ? WHERE SETOR = ? AND LOTE_SERIE = ?`, [x.quantidade_setor, l.SETOR, x.lote_serie]);
      }
    }
    await u.sql(`DELETE FROM ${T('xlog', 'log_estoque')} WHERE DOC_TIPO = 'TRANSFERENCIA' AND DOC_CHAVE = ?`, [String(codigo)]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_lotes_series')} WHERE TIPO = 'T' AND CHAVE_MVTO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'T' AND CHAVE_MVTO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'lotes_series_movint')} WHERE CODIGO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'prod_movint')} WHERE CODIGO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'movinterno')} WHERE CODIGO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'movinterno' AND REGISTRO_ID = ?`, [String(codigo)]).catch(() => {});
  }
  return linhas.length;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await limpar();
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (2, '053.01')`);

  const [lote] = await u.sql(`SELECT ls.CODIGO, ls.PRODUTO FROM ${T('publico', 'lotes_series')} ls JOIN ${T('principal', 'lote_serie_setor')} lss ON lss.LOTE_SERIE = ls.CODIGO
    WHERE lss.SETOR = 1 AND lss.ESTOQUE >= 3 ORDER BY ls.CODIGO LIMIT 1`);
  const criar = (corpo) => u.api('POST', '/transferencia_setores', { confirmar_saldo: true, ...corpo }, { tolerar: true });
  const codigos = {};

  // Em aberto
  codigos.aberta = await criar({ origem: 2, destino: 1, historico: HISTORICOS[0], itens: [{ produto: 3, quantidade: 10 }, { produto: 5, quantidade: 8 }] });
  codigos.insuficiente = await criar({ origem: 2, destino: 1, historico: HISTORICOS[1], itens: [{ produto: 13, quantidade: 999 }] });
  if (lote) codigos.lote = await criar({ origem: 1, destino: 3, historico: HISTORICOS[2], itens: [{ produto: lote.PRODUTO, quantidade: 2, lotes: [{ lote_serie_id: lote.CODIGO, quantidade: 2 }] }] });

  // Efetuadas
  for (const [chave, corpo] of [
    ['efetuada1', { origem: 2, destino: 1, historico: HISTORICOS[3], itens: [{ produto: 5, quantidade: 4 }, { produto: 3, quantidade: 6 }] }],
    ['efetuada2', { origem: 1, destino: 3, historico: HISTORICOS[4], itens: [{ produto: 3, quantidade: 2 }] }],
    ['estornada', { origem: 1, destino: 5, historico: HISTORICOS[6], itens: [{ produto: 13, quantidade: 2 }] }],
  ]) {
    const r = await criar(corpo);
    codigos[chave] = r;
    if (r && r.codigo) await u.api('POST', `/transferencia_setores/${r.codigo}/efetuar`, { confirmar_saldo: true }, { tolerar: true });
  }
  if (codigos.estornada && codigos.estornada.codigo) {
    await u.api('POST', `/transferencia_setores/${codigos.estornada.codigo}/estornar`, { motivo: 'Peças em bom estado: voltaram para a loja' }, { tolerar: true });
  }

  // Cancelada
  codigos.cancelada = await criar({ origem: 2, destino: 1, historico: HISTORICOS[5], itens: [{ produto: 3, quantidade: 10 }] });
  if (codigos.cancelada && codigos.cancelada.codigo) await u.api('POST', `/transferencia_setores/${codigos.cancelada.codigo}/cancelar`, {}, { tolerar: true });

  // Com ordem de produção: itens do empenho da OP 1001, uma unidade de cada (o resto continua disponível)
  const op = await u.api('GET', '/transferencia_setores/ops/1001/itens?origem=2', undefined, { tolerar: true });
  if (op && op.data && op.data.length) {
    const itens = op.data.filter((p) => p.controla_lote !== 'S').slice(0, 3).map((p) => {
      const un = p.unidades.find((x) => Number(x.fator_qtde) === 1) || p.unidade_padrao;
      return { produto: p.codigo, unidade: un.sigla, quantidade: Math.min(1, p.disponivel), ordem_producao: 1001 };
    });
    codigos.op = await criar({ origem: 2, destino: 6, producao: 1001, historico: op.op.historico, itens });
  } else if (ctx.avisos) ctx.avisos.push('Transferências entre setores: a OP 1001 não tem empenho (a transferência com OP ficou de fora).');

  // Com pedido: itens do pedido mais recente que não tem produto com lote
  const pedidos = await u.api('GET', '/transferencia_setores/pedidos?limit=10', undefined, { tolerar: true });
  for (const p of (pedidos && pedidos.data) || []) {
    const it = await u.api('GET', `/transferencia_setores/pedidos/${p.codigo}/itens?origem=2`, undefined, { tolerar: true });
    if (!it || !it.data || !it.data.length || it.data.some((x) => x.controla_lote === 'S' || x.ativo === 'N')) continue;
    codigos.pedido = await criar({ origem: 2, destino: 1, pedido: p.codigo, historico: it.pedido.historico, itens: it.data.map((x) => ({ produto: x.codigo, unidade: x.unidade, quantidade: x.quantidade })) });
    break;
  }

  const resumo = Object.entries(codigos).map(([k, v]) => `${k} ${v && v.codigo ? v.codigo : '-'}`).join(', ');
  if (ctx.contagem) ctx.contagem['transferências entre setores'] = Object.values(codigos).filter((v) => v && v.codigo).length;
  ctx.codigos = resumo;
  return resumo;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const resumo = await gerar(ctx);
    console.log(`Transferências entre setores: ${resumo}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
