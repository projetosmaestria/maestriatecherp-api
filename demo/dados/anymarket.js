// AnyMarket (simulador): integração da empresa 1 ligada ao simulador (demo/anymarket_simulado.js, porta 3104 — nada sai
// da máquina), gravada pela API em duas vezes (o histórico mostra uma alteração): token cifrado, setores de estoque,
// vendedores por marketplace (Mercado Livre premium e clássico, Shopee sem frete no pedido), intermediador do Mercado
// Livre e da Shopee (o Magalu fica sem, para a pendência), transportadora pelo código do envio, produtos do demo ligados por SKU (e um pelo próprio código, sem vínculo), o
// kit do demo ligado a um SKU e pedidos fictícios importados pela API em duas leituras do feed: na 2ª, um pedido
// aguardando pagamento é pago e um pedido pago é cancelado na AnyMarket. Ficam pedidos importados, orçamento, cancelado,
// Full, com erro de produto não ligado e cliente PJ para a tela e os prints. Catálogo (etapa 2): os quatro produtos
// ligados por SKU (com marca, grupo e fotos fictícias) e uma grade com foto são criados na AnyMarket pela fila (marca,
// categoria, local, produto, SKUs, variações e fotos); um produto sem marca fica com o erro na fila. Por fim o estoque e
// o preço dos ligados vão à AnyMarket pela fila (um SKU que a AnyMarket recusa, AM-990001, fica com o erro na fila).
// Full (etapa 3): faturamento automático ligado (transação de venda e série de NF-e da empresa 1); um Full do Mercado
// Livre faturado com a nota do marketplace, um com o XML indisponível (XML pendente), um sem a chave (nota emitida, a
// transmissão falha no demo) e um da Shopee que fica com o aviso "faturar manualmente".
// Sozinho: node demo/dados/anymarket.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_ANYMARKET || 3104;
const URL_ANYMARKET = `http://127.0.0.1:${PORTA}`;
const SKU = (codigo) => `AM-${codigo}`;
const MARCA_FOTO = 'AnyMarket demo'; // DESCRICAO das fotos fictícias (o --limpar apaga só elas)

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  if (await u.existeTabela('principal', 'pedido_anymarket')) {
    const orcas = await u.sql(`SELECT DISTINCT PEDIDO_ID c FROM ${T('principal', 'pedido_anymarket')} WHERE IFNULL(PEDIDO_ID, 0) > 0`);
    if (orcas.length) {
      const ids = orcas.map((o) => Number(o.c));
      for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
      // Notas e rastreios fictícios do teste de ponta a ponta (demo/testar_anymarket.js)
      await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${ids.join(',')}) AND NUMERO_CLI_FOR = 'ANYMARKET-DEMO'`).catch(() => {});
      // Notas de venda do faturamento do Full (etapa 3): sem isso, a nova geração repete os números do simulador na série (409)
      const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${ids.join(',')}) AND CLI_FOR = 'C'`)).map((x) => Number(x.c));
      if (notas.length) {
        const l = notas.join(',');
        await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CHAVE_MVTO IN (${l}) AND DOCUMENTO LIKE 'NF-%'`).catch(() => {});
        await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (${l})`).catch(() => {});
        await u.sql(`DELETE FROM ${T('principal', 'mvto_tributos')} WHERE ENT_SAI = 'S' AND CHAVE_MVTO IN (${l})`).catch(() => {});
        for (const [t, c] of [['itens_ped_fatur', 'FATUR'], ['pedidos_nf', 'NF'], ['vend_nf', 'COD_NF'], ['xml_fatur', 'FATUR'], ['aviso_nota_fiscal_fulfillment', 'NOTA_FISCAL_ID']]) {
          await u.sql(`DELETE FROM ${T('principal', t)} WHERE ${c} IN (${l})`).catch(() => {});
        }
        await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (${l})`).catch(() => {});
      }
      await u.sql(`DELETE FROM ${T('principal', 'aviso_pedido_fulfillment')} WHERE PEDIDO_ID IN (${ids.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
    }
  }
  await u.sql(`DELETE FROM ${T('publico', 'fotos_prod')} WHERE DESCRICAO LIKE ?`, [`${MARCA_FOTO}%`]).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'fotos_grade')} WHERE DESCRICAO LIKE ?`, [`${MARCA_FOTO}%`]).catch(() => {});
  for (const t of ['produto_anymarket_filial', 'produto_anymarket_ids', 'grade_anymarket_filial', 'grade_anymarket_ids', 'padronizado_anymarket_ids']) {
    if (await u.existeTabela('publico', t)) await u.sql(`DELETE FROM ${T('publico', t)} WHERE EMPRESA_ID = 1`);
  }
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_marketplaces_ids')} WHERE MARKETPLACE = 'ANYMARKET'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'transportadora_anymarket')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_anymarket_estados')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'ANYMARKET'`).catch(() => {});
  for (const [b, t] of [['principal', 'pedido_anymarket'], ['xlog', 'log_anymarket']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'vendedores_sax_anymarket')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_anymarket_setor_est')}`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_anymarket')}`).catch(() => {});
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_ANYMARKET}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

/** Fotos fictícias (PNG gerado na hora) no produto ou na grade. */
async function fotosDemo(tipo, id, cores) {
  const T = u.T;
  const { pngDemo } = require('./magento2');
  const [tabela, coluna] = tipo === 'grade' ? ['fotos_grade', 'GRADE'] : ['fotos_prod', 'PRODUTO'];
  await u.sql(`DELETE FROM ${T('publico', tabela)} WHERE ${coluna} = ? AND DESCRICAO LIKE ?`, [id, `${MARCA_FOTO}%`]);
  const [m] = await u.sql(`SELECT IFNULL(MAX(SEQ), 0) s FROM ${T('publico', tabela)} WHERE ${coluna} = ?`, [id]);
  for (const [i, cor] of cores.entries()) {
    await u.sql(`INSERT INTO ${T('publico', tabela)} (${coluna}, SEQ, DESCRICAO, FOTO) VALUES (?, ?, ?, ?)`, [id, Number(m.s) + i + 1, `${MARCA_FOTO} ${i + 1}`, pngDemo(cor)]);
  }
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_anymarket'))) { aviso(ctx, 'AnyMarket: rode antes o scripts_banco/script_integracao_anymarket.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_anymarket')}`);
  if (existe.qtd > 0) { aviso(ctx, 'AnyMarket: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_ANYMARKET}/_simulador/reiniciar`, { method: 'POST' });
  } catch (e) { aviso(ctx, `AnyMarket: simulador fora do ar em ${URL_ANYMARKET} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../anymarket_simulado');

  const [tipo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO LIMIT 1`);
  if (!tipo) { aviso(ctx, 'AnyMarket: o demo precisa de um tipo de recebimento ativo da empresa 1'); return 0; }
  const setores = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const vendedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 3`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);
  const carac = async (nome) => ((await u.sql(`SELECT CODIGO c FROM ${T('publico', 'caracteristicas')} WHERE DESCRICAO = ?`, [nome]))[0] || {}).c || null;
  // Faturamento do Full (etapa 3): transação de venda que aceita pessoa física e a série de NF-e da empresa 1
  const [trFull] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND ENT_SAI = 'S' AND TIPO = 'V' AND IFNULL(ATIVA, 'S') = 'S'
    AND IFNULL(TIPO_PESSOA, 'INDIFERENTE') <> 'JURIDICA' ORDER BY NOME LIKE '%autom%' DESC, CODIGO LIMIT 1`);
  const [serieFull] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'series')} WHERE FILIAL = 1 AND MODELO = '55' ORDER BY CODIGO LIMIT 1`);
  if (!setores.length || vendedores.length < 2) { aviso(ctx, 'AnyMarket: o demo precisa de um setor da empresa 1 e de dois vendedores ativos'); return 0; }

  // Empresa 1: 1ª gravação desligada (endereço e token), 2ª liga e escolhe as regras — o histórico mostra a alteração
  await u.api('PUT', '/integracao/anymarket/empresa/1', { ativo: 'N', url: URL_ANYMARKET, token: sim.TOKEN });
  await u.api('PUT', '/integracao/anymarket/empresa/1', {
    ativo: 'S', processado_por: 'WEB', tipo_recebimento_padrao_id: tipo.c, importar_pagos: 'S', pagos_como: 'PEDIDO',
    importar_pendentes: 'S', importar_fulfillment: 'S', remover_full_sem_endereco: 'N', cancelar_no_sax: 'S', cancelar_aprovados: 'S',
    data_pedido: 'DATA_ANYMARKET', produto_pedido_por: 'SKU', setor_pedido_id: setores[0].c, vendedor_padrao_id: vendedores[0].c,
    confirmar_feed: 'S', integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', produto_estoque_por: 'SKU', setores: setores.map((s) => s.c),
    integrar_preco: 'S', tabela_preco_produto_id: tabela ? tabela.c : null,
    faturar_full: trFull && serieFull ? 'S' : 'N', transacao_full_id: trFull ? trFull.c : null, serie_full_id: serieFull ? serieFull.c : null,
    avisar_faturamento_full: 'S',
    integrar_produto: 'S', caracteristica_largura_id: await carac('Largura'), caracteristica_altura_id: await carac('Espessura'), caracteristica_comprimento_id: await carac('Comprimento'),
    vendedores: [
      { marketplace: 'MERCADO_LIVRE', vendedor: vendedores[1].c, gerar_parcela: 'UNICA', tipo_anuncio: 'MERCADOLIVRE_PREMIUM', preencher_frete: 'S' },
      { marketplace: 'MERCADO_LIVRE', vendedor: vendedores[1].c, gerar_parcela: 'TODAS', tipo_anuncio: 'MERCADOLIVRE_CLASSICO', preencher_frete: 'S' },
      { marketplace: 'SHOPEE', vendedor: (vendedores[2] || vendedores[1]).c, gerar_parcela: 'UNICA', tipo_anuncio: 'TODOS', preencher_frete: 'N' },
    ],
  });
  const teste = await u.api('POST', '/integracao/anymarket/testar', { empresa_id: 1 }, { tolerar: true });
  if (!teste || !teste.ok) aviso(ctx, `AnyMarket: o teste de conexão com o simulador falhou (${teste && teste.motivo})`);

  // Intermediador do Mercado Livre (fornecedor fictício do demo) e transportadora pelo código do envio
  const [ml] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE 'Mercado Livre%' ORDER BY CODIGO LIMIT 1`);
  if (ml) await u.sql(`INSERT IGNORE INTO ${T('publico', 'fornecedor_marketplaces_ids')} (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (?, 'MERCADO_LIVRE', 'ANYMARKET')`, [ml.c]);
  const [shopee] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE '%Comércio Digital%' ORDER BY CODIGO LIMIT 1`);
  if (shopee) await u.sql(`INSERT IGNORE INTO ${T('publico', 'fornecedor_marketplaces_ids')} (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (?, 'SHOPEE', 'ANYMARKET')`, [shopee.c]);
  // O Magazine Luiza fica de propósito sem intermediador: o pedido dele fica com a pendência para a tela
  const [transp] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE 'Transportes%' ORDER BY CODIGO LIMIT 1`);
  if (transp) await u.api('PUT', `/integracao/anymarket/transportadora/${transp.c}`, { codigos: ['MERCADO_ENVIOS', 'SHOPEE_XPRESS'], estados: [] }, { tolerar: true });

  // Produtos simples do demo (com marca e grupo) ligados por SKU (pela API, com o histórico) e com "Atualizar cadastro":
  // o catálogo cria o produto na AnyMarket e grava o id do SKU. O 5º fica marcado sem códigos e sem "Atualizar cadastro"
  // (no pedido vale o próprio código; o preço dele fica com o erro na fila até ser ligado pela consulta de produtos)
  const produtos = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S'
    AND IFNULL(GRADE, 0) = 0 AND MARCA > 0 AND GRUPO > 0 ORDER BY CODIGO LIMIT 5`);
  if (produtos.length < 5) { aviso(ctx, 'AnyMarket: o demo precisa de 5 produtos ativos com marca e grupo'); return 0; }
  for (let i = 0; i < 5; i += 1) {
    await u.api('PUT', `/integracao/anymarket/vinculos/produto/${produtos[i].c}`, {
      empresas: [{ empresa_id: 1, integrar: 'S', prazo_adicional: i === 2 ? 3 : 0, controle_preco: i === 1 ? 'SKU_MARKETPLACE' : 'SKU', atualizar_cadastro: i < 4 ? 'S' : 'N', codigos: i < 4 ? [SKU(produtos[i].c)] : [] }],
    });
    if (i < 2) await fotosDemo('produto', produtos[i].c, i === 0 ? [[38, 82, 101], [214, 120, 40]] : [[60, 130, 80]]);
  }
  // Um produto sem marca marcado com "Atualizar cadastro": fica com o erro na fila (a AnyMarket exige a marca)
  const [semMarca] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(GRADE, 0) = 0 AND IFNULL(MARCA, 0) = 0 AND GRUPO > 0 ORDER BY CODIGO LIMIT 1`);
  if (semMarca) await u.api('PUT', `/integracao/anymarket/vinculos/produto/${semMarca.c}`, { empresas: [{ empresa_id: 1, integrar: 'S', atualizar_cadastro: 'S', codigos: [SKU(semMarca.c)] }] }, { tolerar: true });
  // Uma grade (com marca, grupo e foto) enviada como produto com variações
  const [grade] = await u.sql(`SELECT g.CODIGO c FROM ${T('publico', 'grades')} g WHERE g.MARCA > 0 AND g.GRUPO > 0
    AND (SELECT COUNT(*) FROM ${T('publico', 'cad_prod')} p WHERE p.GRADE = g.CODIGO AND IFNULL(p.ATIVO, 'S') <> 'N') BETWEEN 2 AND 6 ORDER BY g.CODIGO DESC LIMIT 1`);
  if (grade) {
    await u.api('PUT', `/integracao/anymarket/vinculos/grade/${grade.c}`, { empresas: [{ empresa_id: 1, integrar: 'S', atualizar_cadastro: 'S', codigos: [] }] }, { tolerar: true });
    await fotosDemo('grade', grade.c, [[180, 40, 40]]);
  }
  // "Enviar agora" de cada um (menos o 5º, que fica fora da AnyMarket): catálogo e fotos (e o estoque e o preço) na fila;
  // a fila manda o catálogo antes do preço
  for (const c of [...produtos.slice(0, 4).map((p) => p.c), ...(semMarca ? [semMarca.c] : [])]) await u.api('POST', `/integracao/anymarket/vinculos/produto/${c}/enviar`, {}, { tolerar: true });
  if (grade) await u.api('POST', `/integracao/anymarket/vinculos/grade/${grade.c}/enviar`, {}, { tolerar: true });
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {}, { tolerar: true });
  // Anúncios do produto com o preço por anúncio (SKU_MARKETPLACE) no Mercado Livre e na Shopee
  await simulador('/_simulador/anuncio', { partnerId: SKU(produtos[1].c), marketPlace: 'MERCADO_LIVRE', price: 149 });
  await simulador('/_simulador/anuncio', { partnerId: SKU(produtos[1].c), marketPlace: 'SHOPEE', price: 149 });
  const [kit] = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_padr')} ORDER BY CODIGO LIMIT 1`);
  if (kit) await u.api('PUT', `/integracao/anymarket/vinculos/padronizado/${kit.c}`, { empresas: [{ empresa_id: 1, codigos: [`KIT-${kit.c}`] }] }, { tolerar: true });
  const item = (i, quantidade, preco, extra = {}) => ({ partnerId: SKU(produtos[i].c), titulo: produtos[i].d, quantidade, preco, ...extra });

  // Pedidos na AnyMarket simulada
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', parcelas: 3, itens: [item(0, 2, 89.9), item(1, 1, 149)] });
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [item(2, 1, 259, { listingType: 'gold_pro' })], frete: 0 });
  const pendente = await simulador('/_simulador/pedido', { marketPlace: 'SHOPEE', status: 'PENDING', metodo: 'Boleto', itens: [item(3, 3, 39.5)] });
  const cancelar = await simulador('/_simulador/pedido', { marketPlace: 'MAGAZINE_LUIZA', itens: [item(1, 2, 149)], desconto: 10 });
  // Full (etapa 3): o do Mercado Livre com a nota do marketplace é faturado com ela; com o XML indisponível fica "XML
  // pendente"; sem a chave, a nota é emitida e a transmissão falha no demo (sem o serviço do desktop); o da Shopee não é
  // faturado sozinho (aviso "faturar manualmente")
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED', notaFull: 'COM_CHAVE', itens: [item(0, 1, 89.9)] });
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'PAID_WAITING_DELIVERY', notaFull: 'SEM_XML', itens: [item(2, 1, 259)], frete: 0 });
  await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', fulfillment: true, status: 'INVOICED', itens: [item(1, 1, 149)] });
  await simulador('/_simulador/pedido', { marketPlace: 'SHOPEE', fulfillment: true, status: 'INVOICED', itens: [item(3, 2, 39.5)] });
  await simulador('/_simulador/pedido', { marketPlace: 'SHOPEE', itens: [{ partnerId: 'AM-SEM-VINCULO', titulo: 'Caneca personalizada', quantidade: 2, preco: 39.9 }, item(0, 1, 89.9)] });
  await simulador('/_simulador/pedido', { marketPlace: 'SHOPEE', cnpj: '11222333000181', frete: 49.9, itens: [item(2, 10, 35), { partnerId: String(produtos[4].c), titulo: produtos[4].d, quantidade: 1, preco: 19.9 }] });
  await simulador('/_simulador/pedido', { marketPlace: 'MAGAZINE_LUIZA', itens: [item(3, 1, 39.5)] });
  if (kit) await simulador('/_simulador/pedido', { marketPlace: 'MERCADO_LIVRE', itens: [{ partnerId: `KIT-${kit.c}`, titulo: kit.d, quantidade: 1, preco: 499 }] });

  const r1 = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {}, { tolerar: true });
  // Na AnyMarket: o pedido aguardando pagamento é pago e um pedido pago é cancelado; a 2ª leitura aprova e cancela no SAX
  await simulador(`/_simulador/pedido/${pendente.id}`, { status: 'PAID_WAITING_SHIP' });
  await simulador(`/_simulador/pedido/${cancelar.id}`, { status: 'CANCELED' });
  const r2 = await u.api('POST', '/integracao/anymarket/empresa/1/sincronizar', {}, { tolerar: true });
  if (!ctx || !ctx.avisos) console.log('AnyMarket:', r1 && r1.message, '|', r2 && r2.message);

  // Estoque e preço de todos os ligados pela fila (um SKU que a AnyMarket recusa fica com o erro na fila, para a tela)
  await u.sql(`INSERT INTO ${T('publico', 'produto_anymarket_ids')} (PRODUTO_ID, ANYMARKET_ID, EMPRESA_ID, TIPO_CODIGO) VALUES (?, 'AM-990001', 1, 'SKU')`, [produtos[3].c]);
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/conferir', {}, { tolerar: true });
  await u.api('POST', '/integracao/anymarket/empresa/1/fila/enviar', {}, { tolerar: true });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('principal', 'integracao_anymarket')}) empresas,
    (SELECT COUNT(*) FROM ${T('xlog', 'log_anymarket')}) chamadas, (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')}) pedidos,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')} WHERE SITUACAO = 'IMPORTADO') importados,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')} WHERE SITUACAO = 'COM_ERRO') erros,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_anymarket')} WHERE SITUACAO = 'CANCELADO') cancelados,
    (SELECT COUNT(*) FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'ANYMARKET') fila`);
  if (ctx && ctx.contagem) ctx.contagem['AnyMarket (empresas/chamadas/pedidos/importados/erros/cancelados/fila)'] = `${r.empresas}/${r.chamadas}/${r.pedidos}/${r.importados}/${r.erros}/${r.cancelados}/${r.fila}`;
  else console.log('AnyMarket:', r, teste && teste.ok ? 'conexão ok' : 'conexão com falha');
  return Number(r.empresas) || 0;
}

module.exports = { gerar, limpar, URL_ANYMARKET, SKU, MARCA_FOTO };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('AnyMarket: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
