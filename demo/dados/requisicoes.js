// Compras e Estoque > Requisições (tela nova; API /requisicoes, estoque pela rotina única), pela API (o histórico de
// alterações e o log de estoque ficam reais):
//   em aberto (simples e com centro de custo), aguardando entrada de saldo, com saldo insuficiente (em aberto: o
//   efetuar pede a confirmação), com pedido (itens do pedido), efetuadas (uma com lote), estornada (com o motivo),
//   cancelada e uma criada "pelo aplicativo" pelo Rafael (3) para a Juliana (4) como requerente;
// o Rafael (3) consulta, inclui e efetua (053.01, 053.02, 053.06) e só baixa da Loja (Colaboradores > Setores), para os
// prints do setor da baixa sem acesso.
// Reexecutável: apaga antes só as requisições (TIPO_MOV 'Q') que ele criou, pelo histórico, e as de teste
// ("Teste agente"), devolvendo o estoque pelo log de estoque. Nunca mexe nas transferências (TIPO_MOV 'T').
//   node demo/dados/requisicoes.js
const u = require('./util');

const HISTORICOS = [
  'Material de limpeza e manutenção do mostruário',
  'Argamassa para o reparo da calçada da loja',
  'Reposição do kit de ferramentas da equipe de entregas',
  'Sifões para a reforma dos banheiros (aguardando chegada do fornecedor)',
  'Consumo da obra da loja: tinta e argamassa com lote',
  'Material para a vitrine nova',
  'Requisição lançada em duplicidade',
  'Cal e argamassa usadas no conserto do depósito',
  'Pedido do Mostruário acima do estoque',
  'Solicitação pelo aplicativo: material da equipe de entregas',
];
const PREFIXOS = ['Teste agente', 'Cópia da requisição', 'Pedido: '];

async function limpar() {
  const T = u.T;
  const cond = [...HISTORICOS, ...PREFIXOS].map(() => 'HISTORICO LIKE ?').join(' OR ');
  const linhas = await u.sql(`SELECT CODIGO FROM ${T('principal', 'movinterno')} WHERE TIPO_MOV = 'Q' AND (${cond})`,
    [...HISTORICOS.map((h) => `${h}%`), ...PREFIXOS.map((p) => `${p}%`)]);
  for (const { CODIGO: codigo } of linhas) {
    // Desfaz no saldo o que a rotina aplicou (log de estoque: quantidade no setor e lotes de cada movimento)
    const logs = await u.sql(`SELECT PRODUTO, SETOR, QUANTIDADE_SETOR, LOTES FROM ${T('xlog', 'log_estoque')} WHERE DOC_TIPO = 'REQUISICAO' AND DOC_CHAVE = ?`, [String(codigo)]);
    for (const l of logs) {
      await u.sql(`UPDATE ${T('principal', 'prod_setor')} SET ESTOQUE = ESTOQUE - ? WHERE PRODUTO = ? AND SETOR = ? AND LIG_COD_REFERENCIA = 0`, [l.QUANTIDADE_SETOR, l.PRODUTO, l.SETOR]);
      let lotes = [];
      try { lotes = JSON.parse(l.LOTES || '[]'); } catch (e) { lotes = []; }
      for (const x of lotes) {
        await u.sql(`UPDATE ${T('principal', 'lote_serie_setor')} SET ESTOQUE = ESTOQUE - ? WHERE SETOR = ? AND LOTE_SERIE = ?`, [x.quantidade_setor, l.SETOR, x.lote_serie]);
      }
    }
    await u.sql(`DELETE FROM ${T('xlog', 'log_estoque')} WHERE DOC_TIPO = 'REQUISICAO' AND DOC_CHAVE = ?`, [String(codigo)]);
    // CHAVE_MVTO > 0: os movimentos 'Q' de consumo das compras demo (CHAVE 0) ficam
    await u.sql(`DELETE FROM ${T('principal', 'mvto_lotes_series')} WHERE TIPO = 'Q' AND CHAVE_MVTO = ? AND CHAVE_MVTO > 0`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'Q' AND CHAVE_MVTO = ? AND CHAVE_MVTO > 0`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'lotes_series_movint')} WHERE CODIGO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'prod_movint')} WHERE CODIGO = ?`, [codigo]);
    await u.sql(`DELETE FROM ${T('principal', 'movinterno')} WHERE CODIGO = ? AND TIPO_MOV = 'Q'`, [codigo]);
    await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'movinterno' AND REGISTRO_ID = ?`, [String(codigo)]).catch(() => {});
  }
  return linhas.length;
}

/** Chamada à API como outro colaborador (o util usa sempre o 1), marcando o aplicativo. */
async function comoColaborador(codigo, metodo, rota, corpo) {
  const { gerar, tokenAplicacao } = require('../token');
  const r = await fetch(u.API + rota, {
    method: metodo, body: corpo === undefined ? undefined : JSON.stringify(corpo),
    headers: { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(codigo), 'x-origem': 'APP' },
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) { u.falhas.push(`${metodo} ${rota} (colaborador ${codigo}) -> ${r.status}: ${JSON.stringify(j).slice(0, 300)}`); return null; }
  return j;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  await limpar();
  // Rafael (3): consulta, inclui e efetua requisições; só baixa da Loja (setor 1)
  for (const p of ['053.01', '053.02', '053.06']) await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (3, ?)`, [p]);
  await u.sql(`INSERT IGNORE INTO ${T('publico', 'setores_vendedor')} (VENDEDOR, COD_SETOR, PADRAO, SINCRONIZADO) VALUES (3, 1, 'S', 0)`);

  const [centro] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'centro_custo')} WHERE ATIVO <> 'N' ORDER BY CODIGO LIMIT 1 OFFSET 3`);
  const [lote] = await u.sql(`SELECT ls.CODIGO, ls.PRODUTO FROM ${T('publico', 'lotes_series')} ls JOIN ${T('principal', 'lote_serie_setor')} lss ON lss.LOTE_SERIE = ls.CODIGO
    JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = ls.PRODUTO AND p.ATIVO <> 'N'
    WHERE lss.SETOR = 1 AND lss.ESTOQUE >= 4 ORDER BY ls.CODIGO LIMIT 1`);
  const criar = (corpo) => u.api('POST', '/requisicoes', corpo, { tolerar: true });
  const efetuar = (r, corpo) => (r && r.codigo ? u.api('POST', `/requisicoes/${r.codigo}/efetuar`, { confirmar_saldo: true, ...corpo }, { tolerar: true }) : null);
  const codigos = {};

  // Em aberto
  codigos.aberta = await criar({ destino: 3, requerente: 5, historico: HISTORICOS[0], itens: [{ produto: 5, quantidade: 2 }, { produto: 3, quantidade: 1 }] });
  codigos.centro = await criar({ destino: 1, centro_custo: centro ? centro.CODIGO : 0, historico: HISTORICOS[1], itens: [{ produto: 3, quantidade: 4 }] });
  codigos.insuficiente = await criar({ destino: 3, historico: HISTORICOS[8], itens: [{ produto: 13, quantidade: 999 }] });

  // Aguardando entrada de saldo
  codigos.aguardando = await criar({ destino: 4, requerente: 6, historico: HISTORICOS[3], itens: [{ produto: 13, quantidade: 12 }] });
  if (codigos.aguardando) await u.api('POST', `/requisicoes/${codigos.aguardando.codigo}/aguardar`, {}, { tolerar: true });

  // Efetuadas: do Depósito central e da Loja com lote
  codigos.efetuada = await criar({ destino: 4, requerente: 7, historico: HISTORICOS[2], itens: [{ produto: 3, quantidade: 2 }, { produto: 5, quantidade: 1 }] });
  await efetuar(codigos.efetuada, { setor_baixa: 2 });
  if (lote) {
    codigos.lote = await criar({ destino: 1, historico: HISTORICOS[4], itens: [{ produto: lote.PRODUTO, quantidade: 2 }] });
    await efetuar(codigos.lote, { setor_baixa: 1, itens: [{ produto: lote.PRODUTO, lotes: [{ lote_serie_id: lote.CODIGO, quantidade: 2 }] }] });
  } else if (ctx.avisos) ctx.avisos.push('Requisições: nenhum lote com saldo na Loja (a requisição com lote ficou de fora).');

  // Estornada (com o motivo) e cancelada
  codigos.estornada = await criar({ destino: 3, historico: HISTORICOS[7], itens: [{ produto: 5, quantidade: 2 }] });
  if (await efetuar(codigos.estornada, { setor_baixa: 2 })) {
    await u.api('POST', `/requisicoes/${codigos.estornada.codigo}/estornar`, { motivo: 'Material não foi usado: voltou para o depósito' }, { tolerar: true });
  }
  codigos.cancelada = await criar({ destino: 3, historico: HISTORICOS[6], itens: [{ produto: 3, quantidade: 1 }] });
  if (codigos.cancelada) await u.api('POST', `/requisicoes/${codigos.cancelada.codigo}/cancelar`, {}, { tolerar: true });

  // Com pedido: itens do pedido mais recente sem produto inativo
  const pedidos = await u.api('GET', '/requisicoes/pedidos?limit=10', undefined, { tolerar: true });
  for (const p of (pedidos && pedidos.data) || []) {
    const it = await u.api('GET', `/requisicoes/pedidos/${p.codigo}/itens`, undefined, { tolerar: true });
    if (!it || !it.data || !it.data.length || it.data.some((x) => x.ativo === 'N')) continue;
    codigos.pedido = await criar({ destino: 1, pedido: p.codigo, historico: it.pedido.historico, itens: it.data.map((x) => ({ produto: x.codigo, unidade: x.unidade, quantidade: x.quantidade })) });
    break;
  }

  // Pelo aplicativo: o Rafael (3) pede para a Juliana (4)
  codigos.app = await comoColaborador(3, 'POST', '/requisicoes', { canal: 'APP', requerente: 4, destino: 4, historico: HISTORICOS[9], itens: [{ produto: 5, quantidade: 3 }, { produto: 3, quantidade: 2 }] });

  const resumo = Object.entries(codigos).map(([k, v]) => `${k} ${v && v.codigo ? v.codigo : '-'}`).join(', ');
  if (ctx.contagem) ctx.contagem.requisições = Object.values(codigos).filter((v) => v && v.codigo).length;
  ctx.codigos = resumo;
  return resumo;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const resumo = await gerar(ctx);
    console.log(`Requisições: ${resumo}`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, limpar };
