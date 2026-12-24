// Wapstore (simulador): integração da empresa 1 ligada ao simulador (demo/wapstore_simulado.js, porta 3107 — nada sai da
// máquina), gravada pela API em duas vezes (o histórico mostra uma alteração), situações escolhidas na lista da loja, formas
// de pagamento ligadas (o boleto fica de propósito sem ligação), canais → intermediador, frete econômico → transportadora (o
// expresso fica sem ligação: o pedido 8005 espera na lista), cupom → vendedor (o 8006), produtos e um kit do demo ligados aos
// códigos da loja e pedidos fictícios importados em duas leituras (na 2ª, o boleto pago vira pedido aprovado e um pedido
// cancelado na loja é cancelado no SAX). Por fim um produto novo, estoque e preço vão pela fila; um produto sem categoria
// principal fica com o motivo na fila.
// Sozinho: node demo/dados/wapstore.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_WAPSTORE || 3107;
const URL_LOJA = `http://127.0.0.1:${PORTA}`;
const CODIGOS = [501, 502, 503];
const BASE = '/integracao/wapstore';

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  const ids = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE WAPSTORE = 'S'`)).map((o) => Number(o.c));
  if (ids.length) {
    const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${ids.join(',')})`)).map((n) => Number(n.c));
    if (notas.length) {
      await u.sql(`DELETE FROM ${T('principal', 'postagem_reversa_correios')} WHERE NOTA_FISCAL_ID IN (${notas.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'xml_fatur')} WHERE FATUR IN (${notas.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (${notas.join(',')})`);
    }
    await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
  }
  for (const t of ['cad_prod', 'grades', 'cad_padr']) await u.sql(`UPDATE ${T('publico', t)} SET INTEGRAR_WAPSTORE = 'N', DESTACAR = 'N', WAPSTORE_ID = NULL WHERE INTEGRAR_WAPSTORE = 'S' OR WAPSTORE_ID IS NOT NULL`);
  for (const t of ['cad_forn', 'cad_vend', 'cad_pgru', 'subgrupos', 'cad_pmar', 'cad_categ', 'carac_grade', 'itens_carac']) await u.sql(`UPDATE ${T('publico', t)} SET WAPSTORE_ID = NULL WHERE WAPSTORE_ID IS NOT NULL`);
  for (const t of ['fotos_prod', 'fotos_grade', 'fotos_padronizados']) await u.sql(`UPDATE ${T('publico', t)} SET WAPSTORE = 'N' WHERE WAPSTORE = 'S'`);
  for (const t of ['produto_wapstore', 'categoria_produto_wapstore', 'categoria_padronizado_wapstore']) await u.sql(`DELETE FROM ${T('publico', t)}`);
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_marketplaces_ids')} WHERE MARKETPLACE = 'WAPSTORE'`);
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'WAPSTORE'`);
  for (const [b, t] of [['principal', 'pedido_wapstore'], ['principal', 'wapstore_foto'], ['xlog', 'log_wapstore'], ['principal', 'tipo_recebimento_sax_wapstore'], ['principal', 'vendedores_sax_wapstore'], ['principal', 'integracao_wapstore_setor_estoq'], ['principal', 'integracao_wapstore']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_LOJA}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_wapstore'))) { aviso(ctx, 'Wapstore: rode antes o scripts_banco/script_integracao_wapstore.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_wapstore')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Wapstore: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try { await simulador('reiniciar'); } catch (e) { aviso(ctx, `Wapstore: simulador fora do ar em ${URL_LOJA} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../wapstore_simulado');

  const tipos = await u.sql(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO`);
  const fornecedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 3`);
  const produtos = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d, TRIM(NUM_ORIGINAL) sku FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' AND IFNULL(GRADE, 0) = 0
    AND TRIM(IFNULL(NUM_ORIGINAL, '')) <> '' ORDER BY CODIGO LIMIT 5`);
  if (tipos.length < 2 || fornecedores.length < 3 || produtos.length < 5) { aviso(ctx, 'Wapstore: o demo precisa de 2 tipos de recebimento, 3 fornecedores e 5 produtos ativos'); return 0; }
  const [cartao] = tipos;
  const outro = tipos.find((t) => t.nome === 'PIX') || tipos[1];
  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const vendedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [kit] = await u.sql(`SELECT p.CODIGO c FROM ${T('publico', 'cad_padr')} p WHERE EXISTS (SELECT 1 FROM ${T('publico', 'ite_padr')} i WHERE i.PADRONIZADO = p.CODIGO AND i.PROD_SERV > 0) ORDER BY p.CODIGO LIMIT 1`);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);
  // Os produtos da loja simulada usam o SKU e o nome dos cadastros do demo
  for (let i = 0; i < CODIGOS.length; i += 1) await simulador('produto', { id: CODIGOS[i], sku: produtos[i].sku, nome: produtos[i].d });

  // 1ª gravação desligada (endereço e chaves); a 2ª liga e escolhe as regras
  await u.api('PUT', `${BASE}/empresa/1`, { ativo: 'N', url: URL_LOJA, api_key: sim.API_KEY, secret_key: sim.SECRET_KEY, formato_acesso: 'CORPO' });
  const teste = await u.api('POST', `${BASE}/testar`, { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `Wapstore: o teste de conexão com o simulador falhou (${teste && (teste.motivo || teste.message)})`);
  await u.api('PUT', `${BASE}/empresa/1`, {
    ativo: 'S', processado_por: 'WEB', sincronizar_pedidos: 'AUTOMATICA', pedido_fila: 'S', status_pedido_id: sim.S.APROVADO, status_orcamento_id: sim.S.AGUARDANDO, status_cancelado_id: sim.S.CANCELADO,
    status_final_id: sim.S.ENTREGUE, consultar_final: 'S', tipo_recebimento_padrao_id: outro.codigo, vendedor_padrao_id: vendedores[0].c, utilizar_vendedor_padrao: 'S', setor_pedido_id: setor.c, frete_cif: 'S',
    estoque_ao_importar: 'S', integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', codigo_estoque: 'IDENTIFICACAO_1', formato_produto: 'SKU', setores_estoque: [setor.c],
    integrar_preco: 'S', integrar_preco_grade: 'S', tabela_preco_id: tabela.c, conferencia_noturna: 'S', integrar_produto: 'S', integrar_grade: 'S', integrar_kit: 'S', alterar_produto: 'S', integrar_foto: 'S',
    fator_peso: 1, integrar_nota: 'S', enviado_ao_faturar: 'S', integrar_reversa: 'S',
  });
  await u.api('PUT', `${BASE}/empresa/1/ligacoes`, {
    canais: [{ chave: sim.CANAIS.loja, alvo: fornecedores[0].c }, { chave: sim.CANAIS.marketplace, alvo: fornecedores[1].c }],
    transportadoras: [{ chave: sim.FRETES.economico.id, alvo: fornecedores[2].c }],
    cupons: [{ chave: sim.CUPOM.id, alvo: vendedores[1].c }],
    pagamentos: [{ chave: sim.FORMAS.cartao, alvo: cartao.codigo }, { chave: sim.FORMAS.pix, alvo: outro.codigo }],
  });
  const categorias = [{ id: 22, descricao: 'Loja > Ferramentas > Manuais', principal: 'S' }, { id: 24, descricao: 'Loja > Decoração', principal: 'N' }];
  const ligar = (tipo, id, codigo, extra = {}, corpo = {}) => u.api('PUT', `${BASE}/vinculos/${tipo}/${id}`, { integrar: 'S', destacar: 'S', wapstore_id: codigo, ...corpo, empresas: [{ empresa_id: 1, categorias, ...extra }] });
  await ligar('produto', produtos[0].c, CODIGOS[0]);
  await ligar('produto', produtos[1].c, CODIGOS[1], { reserva: 'RESERVA', saldo_reserva: 2 });
  await ligar('produto', produtos[2].c, CODIGOS[2], { reserva: 'RESERVA_PERCENTUAL', saldo_reserva: 10 });
  if (kit) await ligar('padronizado', kit.c, '');
  // Mais um orçamento, um pedido de empresa (CNPJ) e um que a loja cancela depois
  const item = (k, quantidade, valor) => ({ id: CODIGOS[k], sku: produtos[k].sku, nome: produtos[k].d, quantidade, valor });
  await simulador('pedido', { status: sim.S.AGUARDANDO, parcelas: 2, itens: [item(2, 1, 259)] });
  await simulador('pedido', { cnpj: sim.cnpjFicticio(90300300), forma: sim.FORMAS.pix, valorFrete: 49.9, itens: [item(0, 10, 35)] });
  const cancelado = await simulador('pedido', { itens: [item(2, 1, 75)] });

  const r1 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });
  await simulador('pedido/8002', { status: sim.S.APROVADO });
  await simulador(`pedido/${cancelado.numeroPedido}`, { status: sim.S.CANCELADO });
  const r2 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });
  // Um produto novo na loja, um sem categoria principal (fica na fila com o motivo) e estoque e preço de todos
  await ligar('produto', produtos[3].c, '');
  await ligar('produto', produtos[4].c, '', { categorias: [] });
  for (const p of [produtos[3], produtos[4]]) await u.api('POST', `${BASE}/vinculos/produto/${p.c}/enviar`, {}, { tolerar: true });
  await u.api('POST', `${BASE}/empresa/1/fila/enviar`, {}, { tolerar: true });
  await u.api('POST', `${BASE}/empresa/1/fila/conferir`, {}, { tolerar: true });
  await u.api('POST', `${BASE}/empresa/1/fila/enviar`, {}, { tolerar: true });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('xlog', 'log_wapstore')}) chamadas, (SELECT COUNT(*) FROM ${T('principal', 'pedido_wapstore')}) pedidos,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_wapstore')} WHERE SITUACAO = 'E') erros`);
  if (ctx && ctx.contagem) ctx.contagem['Wapstore (chamadas/pedidos/erros)'] = `${r.chamadas}/${r.pedidos}/${r.erros}`;
  else console.log('Wapstore:', { ...r }, r1 && r1.message, '|', r2 && r2.message);
  return 1;
}

module.exports = { gerar, limpar, URL_LOJA, CODIGOS };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Wapstore: dados do demo apagados'); }
      await gerar(null);
      if (u.falhas && u.falhas.length) console.log('Falhas da API:', u.falhas);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
