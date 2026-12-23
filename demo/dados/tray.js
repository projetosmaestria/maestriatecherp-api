// Tray (simulador): integração da empresa 1 ligada ao simulador (demo/tray_simulado.js, portas 3105 e 3106 — nada sai da
// máquina), gravada pela API em duas vezes (o histórico mostra uma alteração), acesso autorizado com o código fictício,
// formas de pagamento ligadas (o boleto fica de propósito sem ligação), canais → intermediador, uma forma de entrega →
// transportadora (a outra fica sem ligação: o pedido 7005 espera na lista), produtos e um kit do demo ligados aos códigos da
// loja, um produto com compra automática e pedidos fictícios importados em duas leituras (na 2ª, o boleto pago vira pedido
// aprovado e um pedido cancelado na loja é cancelado no SAX). Por fim cadastro, estoque, preço e fotos vão pela fila; o código
// 9999, que a loja não tem, fica com o erro na fila.
// Sozinho: node demo/dados/tray.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_TRAY || 3105;
const PORTA_FTP = process.env.PORTA_TRAY_FTP || 3106;
const URL_LOJA = `http://127.0.0.1:${PORTA}`;
const CODIGOS = ['501', '502', '503'];
const KIT = '510';
const BASE = '/integracao/tray';

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  const ids = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE TRAY = 'S'`)).map((o) => Number(o.c));
  if (ids.length) {
    const compras = (await u.sql(`SELECT PEDIDO_COMPRA_ID c FROM ${T('principal', 'pedido_compra_automatico')} WHERE PEDIDO_VENDA_ID IN (${ids.join(',')})`)).map((x) => Number(x.c));
    if (compras.length) {
      await u.sql(`DELETE FROM ${T('principal', 'produto_pedido_compra_automatic')} WHERE PEDIDO_COMPRA_AUTOMATICO_ID IN (SELECT ID FROM ${T('principal', 'pedido_compra_automatico')} WHERE PEDIDO_VENDA_ID IN (${ids.join(',')}))`);
      await u.sql(`DELETE FROM ${T('principal', 'pedido_compra_automatico')} WHERE PEDIDO_VENDA_ID IN (${ids.join(',')})`);
      for (const t of ['pro_comp', 'par_comp']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORDEM IN (${compras.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (${compras.join(',')})`);
    }
    const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${ids.join(',')})`)).map((n) => Number(n.c));
    if (notas.length) {
      await u.sql(`DELETE FROM ${T('principal', 'xml_fatur')} WHERE FATUR IN (${notas.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (${notas.join(',')})`);
    }
    await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
  }
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET COMPRA_AUTOMATICA = 'N', FORNECEDOR_COMPRA_AUTOMATICA_ID = NULL WHERE CODIGO IN (SELECT PRODUTO_ID FROM ${T('publico', 'produto_tray_filial')})`);
  for (const t of ['produto_tray', 'grade_tray', 'padronizado_tray']) for (const s of ['filial', 'ids']) await u.sql(`DELETE FROM ${T('publico', `${t}_${s}`)}`);
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_marketplaces_ids')} WHERE MARKETPLACE = 'TRAY'`);
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_transportad_tray_ids')}`);
  for (const t of ['cad_pgru', 'subgrupos']) await u.sql(`UPDATE ${T('publico', t)} SET TRAY_ID = NULL WHERE TRAY_ID IS NOT NULL`);
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'TRAY'`);
  for (const [b, t] of [['principal', 'integracao_tray_pagamento'], ['principal', 'pedido_tray'], ['principal', 'tray_foto'], ['xlog', 'log_tray']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'integracao_tray_setor_estoq')}`);
  await u.sql(`DELETE FROM ${T('principal', 'integracao_tray')}`);
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_LOJA}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_tray'))) { aviso(ctx, 'Tray: rode antes o scripts_banco/script_integracao_tray.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_tray')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Tray: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try { await simulador('reiniciar'); } catch (e) { aviso(ctx, `Tray: simulador fora do ar em ${URL_LOJA} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../tray_simulado');

  const tipos = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO`);
  const fornecedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 4`);
  const produtos = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' AND IFNULL(GRADE, 0) = 0 ORDER BY CODIGO LIMIT 4`);
  if (tipos.length < 2 || fornecedores.length < 4 || produtos.length < 4) { aviso(ctx, 'Tray: o demo precisa de 2 tipos de recebimento, 4 fornecedores e 4 produtos ativos'); return 0; }
  const [cartao, ...outros] = tipos;
  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const vendedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [kit] = await u.sql(`SELECT p.CODIGO c FROM ${T('publico', 'cad_padr')} p WHERE EXISTS (SELECT 1 FROM ${T('publico', 'ite_padr')} i WHERE i.PADRONIZADO = p.CODIGO AND i.PROD_SERV > 0) ORDER BY p.CODIGO LIMIT 1`);
  const [forma] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_fpgt')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
  const [tipoPagar] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);

  // Dropship: um setor do fornecedor, e o produto do código 502 comprado sozinho a cada pedido
  const [drop] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL = 1 AND TRIM(NOME) = 'Dropship fornecedor' LIMIT 1`);
  const setorDrop = drop ? drop.c : (await u.sql(`INSERT INTO ${T('principal', 'setores')} SET NOME = 'Dropship fornecedor', FILIAL = 1, ATIVO = 'S'`)).insertId;
  await u.sql(`UPDATE ${T('principal', 'setores')} SET DROPSHIP = 'S' WHERE CODIGO = ?`, [setorDrop]);
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET SETOR_ESTOQUE_DROPSHIP_ID = ?, FORMA_PAGTO_PEDIDO_DROPSHIP_ID = ?, TIPO_PAGTO_PEDIDO_DROPSHIP_ID = ? WHERE CODIGO = ?`, [setorDrop, forma.c, tipoPagar.c, fornecedores[3].c]);
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET COMPRA_AUTOMATICA = 'S', FORNECEDOR_COMPRA_AUTOMATICA_ID = ? WHERE CODIGO = ?`, [fornecedores[3].c, produtos[1].c]);

  // 1ª gravação desligada (endereço); o acesso é autorizado com o código; a 2ª liga e escolhe as regras
  await u.api('PUT', `${BASE}/empresa/1`, { ativo: 'N', url: URL_LOJA });
  await u.api('PUT', `${BASE}/empresa/1`, {
    ativo: 'S', processado_por: 'WEB', sincronizar_pedidos: 'S', status_pedido: ['A ENVIAR', 'EM SEPARAÇÃO'], sincronizar_orcamentos: 'S', status_orcamento: ['AGUARDANDO PAGAMENTO'],
    verificar_cancelados: 'S', tipo_recebimento_padrao_id: outros[0].codigo, vendedor_padrao_id: vendedores[0].c, setor_pedido_id: setor.c, setores_estoque: [setor.c], frete_pedido: 'C',
    estoque_ao_importar: 'S', status_enviado_id: 4, enviado_ao_faturar: 'S', gerar_compra: 'S', filial_compra: 'FILIAL_PEDIDO_VENDA', comprador_compra_id: vendedores[1].c,
    integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', integrar_preco: 'S', tabela_preco_produto_id: tabela.c, conferencia_noturna: 'S',
    integrar_produto: 'S', integrar_descricao: 'S', integrar_foto: 'S', fator_peso: 1000,
  });
  await u.api('POST', `${BASE}/empresa/1/autorizar`, { codigo: sim.CODIGO });
  const teste = await u.api('POST', `${BASE}/testar`, { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `Tray: o teste de conexão com o simulador falhou (${teste && (teste.motivo || teste.message)})`);
  await u.api('PUT', `${BASE}/empresa/1/pagamentos`, {
    formas: [{ forma: sim.FORMAS.cartao, tipo_recebimento_id: cartao.codigo }, { forma: sim.FORMAS.pix, tipo_recebimento_id: outros[0].codigo }],
  });
  await u.api('PUT', `${BASE}/canais`, {
    canais: [{ canal: sim.CANAIS.loja, fornecedor: fornecedores[0].c }, { canal: sim.CANAIS.marketplace, fornecedor: fornecedores[1].c }],
    envios: [{ forma_envio: sim.ENVIOS.economico, fornecedor: fornecedores[2].c }],
  });
  const ligar = (tipo, id, codigos, extra = {}) => u.api('PUT', `${BASE}/vinculos/${tipo}/${id}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos, ...extra }] });
  for (let i = 0; i < CODIGOS.length; i += 1) await ligar('produto', produtos[i].c, i === 0 ? [CODIGOS[i], '9999'] : [CODIGOS[i]], i === 2 ? { saldo: 'FIXO', valor_fixo: 10 } : { margem: 1 });
  if (kit) await ligar('padronizado', kit.c, [KIT]);
  // Mais um orçamento, um pedido de empresa (CNPJ) e um que a loja cancela depois
  await simulador('pedido', { status: 'AGUARDANDO PAGAMENTO', parcelas: 2, itens: [{ product_id: 503, name: produtos[2].d, price: 259, quantity: 1 }] });
  await simulador('pedido', { cnpj: sim.cnpjFicticio(90300200), forma: sim.FORMAS.pix, valorFrete: 49.9, itens: [{ product_id: 501, name: produtos[0].d, price: 35, quantity: 10 }] });
  const cancelado = await simulador('pedido', { itens: [{ product_id: 503, name: produtos[2].d, price: 75, quantity: 1 }] });

  const r1 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });
  await simulador('pedido/7002', { status: 'A ENVIAR' });
  await simulador(`pedido/${cancelado.id}`, { status: 'CANCELADO' });
  const r2 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });
  // Produto novo na loja (sem código) e estoque e preço de todos pela fila
  await ligar('produto', produtos[3].c, []);
  await u.api('POST', `${BASE}/vinculos/produto/${produtos[3].c}/enviar`, {}, { tolerar: true });
  await u.api('POST', `${BASE}/empresa/1/fila/conferir`, {}, { tolerar: true });
  await u.api('POST', `${BASE}/empresa/1/fila/enviar`, {}, { tolerar: true });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('xlog', 'log_tray')}) chamadas, (SELECT COUNT(*) FROM ${T('principal', 'pedido_tray')}) pedidos,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_tray')} WHERE SITUACAO = 'E') erros`);
  if (ctx && ctx.contagem) ctx.contagem['Tray (chamadas/pedidos/erros)'] = `${r.chamadas}/${r.pedidos}/${r.erros}`;
  else console.log('Tray:', { ...r }, r1 && r1.message, '|', r2 && r2.message);
  return 1;
}

module.exports = { gerar, limpar, URL_LOJA, CODIGOS, KIT };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Tray: dados do demo apagados'); }
      await gerar(null);
      if (u.falhas && u.falhas.length) console.log('Falhas da API:', u.falhas);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
