// Commerceplus (simulador): integração da empresa 1 ligada ao simulador (demo/commerceplus_simulado.js, portas 3079 e 3080 —
// nada sai da máquina), gravada pela API em duas vezes (o histórico mostra uma alteração), instituições de pagamento ligadas
// aos tipos de recebimento (o boleto fica de propósito sem ligação), canais → intermediador, um tipo de frete → transportadora
// (o outro fica sem ligação: o pedido 9005 espera na lista, para a tela mostrar "Ligar transportadora"), produtos do demo
// ligados aos SKUs da loja e pedidos fictícios importados em duas leituras (na 2ª, o boleto pago vira pedido aprovado). Por
// fim cadastro, estoque e preço vão à loja pela fila; o SKU CP-9999, que a loja não tem, fica com o erro na fila.
// Sozinho: node demo/dados/commerceplus.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_COMMERCEPLUS || 3079;
const PORTA_FTP = process.env.PORTA_COMMERCEPLUS_FTP || 3080;
const URL_LOJA = `http://127.0.0.1:${PORTA}`;
const SKUS = ['CP-1001', 'CP-1002', 'CP-1003'];
const BASE = '/integracao/commerceplus';

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  const orcas = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE COMMERCEPLUS = 'S'`).catch(() => []);
  if (orcas.length) {
    const ids = orcas.map((o) => Number(o.c));
    const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${ids.join(',')})`).catch(() => [])).map((n) => Number(n.c));
    if (notas.length) {
      await u.sql(`DELETE FROM ${T('principal', 'xml_fatur')} WHERE FATUR IN (${notas.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (${notas.join(',')})`);
    }
    await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    for (const t of ['pro_orca', 'par_orca', 'ser_orca', 'obs_orc']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${ids.join(',')})`).catch(() => {});
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${ids.join(',')})`);
  }
  await u.sql(`DELETE FROM ${T('publico', 'produto_commerceplus_filial')} WHERE EMPRESA_ID = 1`);
  await u.sql(`DELETE FROM ${T('publico', 'produto_commerceplus_ids')} WHERE EMPRESA_ID = 1`);
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_marketplaces_ids')} WHERE MARKETPLACE = 'COMMERCEPLUS'`);
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET COMMERCEPLUS_ID = NULL WHERE IFNULL(COMMERCEPLUS_ID, '') <> ''`);
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'COMMERCEPLUS'`);
  for (const [b, t] of [['principal', 'integracao_commerceplus_pagamento'], ['principal', 'pedido_commerceplus'], ['xlog', 'log_commerceplus']]) {
    if (await u.existeTabela(b, t)) await u.sql(`DELETE FROM ${T(b, t)}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'integracao_commerceplus_setor_e')}`);
  await u.sql(`DELETE FROM ${T('principal', 'integracao_commerceplus')}`);
}

async function simulador(rota, corpo) {
  const r = await fetch(`${URL_LOJA}/_simulador/${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.json();
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_commerceplus'))) { aviso(ctx, 'Commerceplus: rode antes o scripts_banco/script_integracao_commerceplus.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_commerceplus')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Commerceplus: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try { await simulador('reiniciar'); } catch (e) { aviso(ctx, `Commerceplus: simulador fora do ar em ${URL_LOJA} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../commerceplus_simulado');

  const tipos = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY (IFNULL(CARTAO, 'N') = 'S') DESC, CODIGO`);
  const fornecedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(COMMERCEPLUS_ID, '') = '' ORDER BY CODIGO LIMIT 3`);
  const produtos = await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'cad_prod')} WHERE IFNULL(ATIVO, 'S') <> 'N' AND IFNULL(BLOQ_RECALC, 'N') <> 'S' ORDER BY CODIGO LIMIT 4`);
  if (tipos.length < 2 || fornecedores.length < 3 || produtos.length < 4) { aviso(ctx, 'Commerceplus: o demo precisa de 2 tipos de recebimento, 3 fornecedores e 4 produtos ativos'); return 0; }
  const [cartao, ...outros] = tipos;
  const [setor] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [vendedor] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE CODIGO > 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [tabela] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [tr] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND TIPO = 'V' ORDER BY CODIGO LIMIT 1`);
  if (tr) await u.sql(`UPDATE ${T('principal', 'empresa_parametros')} SET transacao_venda = ? WHERE empresa_id = 1 AND IFNULL(transacao_venda, 0) = 0`, [tr.c]);

  // 1ª gravação desligada (endereço e acesso); a 2ª liga e escolhe as regras — o histórico mostra a alteração
  await u.api('PUT', `${BASE}/empresa/1`, { ativo: 'N', url: URL_LOJA, usuario: sim.USUARIO, senha: sim.SENHA });
  await u.api('PUT', `${BASE}/empresa/1`, {
    ativo: 'S', processado_por: 'WEB', sincronizar_pedidos: 'S', sincronizar_orcamentos: 'S', tipo_recebimento_padrao_id: outros[0].codigo,
    vendedor_padrao_id: vendedor.c, setor_pedido_id: setor.c, setores_estoque: [setor.c], frete_pedido: 'C', estoque_ao_importar: 'S',
    integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', integrar_preco: 'S', tabela_preco_produto_id: tabela.c, conferencia_noturna: 'S', integrar_produto: 'S',
    ftp_servidor: `127.0.0.1:${PORTA_FTP}`, ftp_usuario: sim.FTP_USUARIO, ftp_senha: sim.FTP_SENHA, ftp_url_imagens: 'https://fotos.exemplo.com.br/loja',
  });
  const teste = await u.api('POST', `${BASE}/testar`, { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `Commerceplus: o teste de conexão com o simulador falhou (${teste && (teste.motivo || teste.message)})`);
  await u.api('PUT', `${BASE}/empresa/1/pagamentos`, {
    formas: [
      { forma: sim.INSTITUICOES.cartao, descricao: 'Cartões Fictícios Pagamentos', tipo_recebimento_id: cartao.codigo },
      { forma: sim.INSTITUICOES.pix, descricao: 'Pix Fictício Pagamentos', tipo_recebimento_id: outros[0].codigo },
    ],
  });
  await u.api('PUT', `${BASE}/canais`, {
    canais: [{ canal: sim.CANAIS.loja.canal, fornecedor: fornecedores[0].c }, { canal: sim.CANAIS.marketplace.canal, fornecedor: fornecedores[1].c }],
    envios: [{ forma_envio: sim.FRETES.economico, fornecedor: fornecedores[2].c }],
  });
  for (let i = 0; i < SKUS.length; i += 1) {
    await u.api('PUT', `${BASE}/vinculos/produto/${produtos[i].c}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: i === 1 ? [SKUS[i], 'CP-9999'] : [SKUS[i]] }] });
  }
  // Mais um orçamento (fica em aberto) e um pedido de empresa (CNPJ)
  await simulador('pedido', { status: 'aguardando', parcelas: 2, itens: [{ sku: SKUS[2], descricao: produtos[2].d, precounit: 259, qtd: 1 }] });
  await simulador('pedido', { cnpj: sim.cnpjFicticio(90300100), instituicao: sim.INSTITUICOES.pix, valorFrete: 49.9, itens: [{ sku: SKUS[0], descricao: produtos[0].d, precounit: 35, qtd: 10 }] });

  const r1 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });
  await simulador('pedido/9002', { status: 'aprovado' });
  const r2 = await u.api('POST', `${BASE}/empresa/1/sincronizar`, {}, { tolerar: true });
  // Produto novo na loja (sem código: vai com o do SAX) e estoque e preço de todos pela fila
  await u.api('PUT', `${BASE}/vinculos/produto/${produtos[3].c}`, { empresas: [{ empresa_id: 1, integrar: 'S', ativo: 'S', codigos: [] }] });
  await u.api('POST', `${BASE}/vinculos/produto/${produtos[3].c}/enviar`, {}, { tolerar: true });
  await u.api('POST', `${BASE}/empresa/1/fila/conferir`, {}, { tolerar: true });
  await u.api('POST', `${BASE}/empresa/1/fila/enviar`, {}, { tolerar: true });

  const [r] = await u.sql(`SELECT (SELECT COUNT(*) FROM ${T('xlog', 'log_commerceplus')}) chamadas, (SELECT COUNT(*) FROM ${T('principal', 'pedido_commerceplus')}) pedidos,
    (SELECT COUNT(*) FROM ${T('principal', 'pedido_commerceplus')} WHERE SITUACAO = 'E') erros`);
  if (ctx && ctx.contagem) ctx.contagem['Commerceplus (chamadas/pedidos/erros)'] = `${r.chamadas}/${r.pedidos}/${r.erros}`;
  else console.log('Commerceplus:', { ...r }, r1 && r1.message, '|', r2 && r2.message);
  return 1;
}

module.exports = { gerar, limpar, URL_LOJA, SKUS };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Commerceplus: dados do demo apagados'); }
      await gerar(null);
      if (u.falhas && u.falhas.length) console.log('Falhas da API:', u.falhas);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
