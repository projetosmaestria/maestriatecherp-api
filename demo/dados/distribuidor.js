// API Distribuidor (simulador): integração da empresa 1 ligada ao simulador (demo/distribuidor_simulado.js, porta 3077 — nada
// sai da máquina), gravada pela API em duas vezes (o histórico mostra uma alteração), uma forma de pagamento ligada, pedidos
// fictícios importados em duas leituras (na 2ª, o 5002 mudou no distribuidor e o 5003 foi cancelado, para a tela mostrar os
// dois avisos), produtos vinculados e enviados pela fila (um recusado, que fica com o motivo).
// Sozinho: node demo/dados/distribuidor.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_DISTRIBUIDOR || 3077;
const URL_API = `http://127.0.0.1:${PORTA}`;
const BASE = '/integracao/distribuidor';
const OBS = 'Cadastro feito por integração API-Distribuidor';

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  const ids = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE APIDISTRIBUIDOR = 'S'`)).map((o) => Number(o.c));
  if (ids.length) {
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
  }
  await u.sql(`DELETE FROM ${T('publico', 'projeto')} WHERE OBS_GERAL = ?`, [OBS]);
  await u.sql(`DELETE FROM ${T('publico', 'cad_forn')} WHERE OBSERVACOES = ?`, [OBS]);
  await u.sql(`DELETE FROM ${T('publico', 'produto_distribuidor')} WHERE EMPRESA_ID = 1`);
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'DISTRIBUIDOR'`);
  for (const [b, t] of [['principal', 'integracao_distribuidor_pagamento'], ['principal', 'pedido_distribuidor'], ['xlog', 'log_distribuidor'], ['principal', 'integracao_distribuidor']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_API}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_distribuidor'))) { aviso(ctx, 'API Distribuidor: rode antes o scripts_banco/script_integracao_distribuidor.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_distribuidor')}`);
  if (existe.qtd > 0) { aviso(ctx, 'API Distribuidor: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try { await simulador('reiniciar'); } catch (e) { aviso(ctx, `API Distribuidor: simulador fora do ar em ${URL_API} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../distribuidor_simulado');

  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [vendedor] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const tipos = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 2`);
  const [comissao] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ORDER BY CODIGO DESC LIMIT 1`);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);

  // 1ª gravação desligada (endereço e acesso); a 2ª liga e escolhe as regras — o histórico mostra a alteração
  await u.api('PUT', `${BASE}/empresa/1`, { ativo: 'N', url: URL_API, usuario: sim.USUARIO, senha: sim.SENHA, identificador: sim.IDENTIFICADOR });
  await u.api('PUT', `${BASE}/empresa/1`, {
    ativo: 'S', processado_por: 'WEB', situacao_pedido: 'ORCAMENTO', sku_produto: 'CODIGO', produto_comissao_id: comissao.c, vendedor_padrao_id: vendedor.c, setor_pedido_id: setor.c,
    tipo_recebimento_padrao_id: tipos[0].c, forma_pagamento_padrao_id: 1, status_cancelados: '9', enviar_produtos: 'S', tabela_preco_produto_id: tabela.c, calculo_estoque: 'ESTOQUE_ATUAL', setores_estoque: [setor.c],
  });
  const teste = await u.api('POST', `${BASE}/testar`, { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `API Distribuidor: o teste de conexão com o simulador falhou (${teste && (teste.motivo || teste.message)})`);
  await u.api('PUT', `${BASE}/empresa/1/pagamentos`, { formas: [{ forma: 3, descricao: 'Boleto em duas vezes', forma_pagamento_id: 3, tipo_recebimento_id: tipos[tipos.length - 1].c }] });

  const r1 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });
  await simulador('pedido/5002', { itens: { modulos: [{ id_item: 2, quantidade: 15, valor: 18.9 }], carregadores_veiculares: [{ id_item: 15, quantidade: 2, valor: 79.9 }] }, valor_total: 443.3 });
  await simulador('pedido/5003', { status: 9, motivo_cancelamento: 'Desistência fictícia' });
  const r2 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });

  await simulador('config', { recusarProduto: '4' });
  for (const p of [1, 2, 3, 4]) {
    await u.api('PUT', `${BASE}/produto/${p}`, { empresas: [{ empresa_id: 1, situacao: p === 3 ? 'N' : 'S' }] });
    await u.api('POST', `${BASE}/produto/${p}/enviar`, {}, { tolerar: true });
  }
  await u.api('POST', `${BASE}/empresa/1/fila/enviar`, {}, { tolerar: true });
  await simulador('config', { recusarProduto: null });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('xlog', 'log_distribuidor')}) chamadas, COUNT(*) pedidos, SUM(SITUACAO = 'E') erros FROM ${T('principal', 'pedido_distribuidor')}`);
  if (ctx && ctx.contagem) ctx.contagem['API Distribuidor (chamadas/pedidos/erros)'] = `${r.chamadas}/${r.pedidos}/${r.erros}`;
  else console.log('API Distribuidor:', { ...r }, r1 && r1.message, '|', r2 && r2.message);
  return 1;
}

module.exports = { gerar, limpar, URL_API };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('API Distribuidor: dados do demo apagados'); }
      await gerar(null);
      if (u.falhas && u.falhas.length) console.log('Falhas da API:', u.falhas);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
