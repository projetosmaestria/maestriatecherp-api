// Xkey Marketplace (hub Plug4Market; simulador demo/plug4market_simulado.js, porta 3093 — nada sai da máquina).
// Etapas 0 a 2 (banco, conexão e configuração): canais de venda (quatro ativos dos canais do simulador e um antigo
// inativo), a integração da empresa 1 gravada pela API em duas vezes (1ª desligada pelo desktop; 2ª ligada e
// processada pelo SAX Web, com setores, vendedores por canal, canais usados e faturamento por canal — o histórico mostra
// a alteração) e a conexão testada (login, token da loja e pedidos do simulador); a empresa 2 fica configurada como o
// desktop deixa (processada pelo desktop, desligada, usuário e senha nas colunas do desktop, fotos por FTP).
// Etapas 3 e 4 (gerarPedidos): SKUs do simulador ligados a produtos do demo (anúncios; um SKU de propósito em dois produtos),
// canal com etiqueta, intermediadores por canal, transportadora pelo nome do envio, e duas sincronizações pela API: a 1ª
// importa os pedidos (aprovados, cancelados, repetido na leitura, SKU inexistente, SKU repetido no cadastro, kit) e a 2ª
// mostra os "já importados" e envia a fila (estoque, preço e confirmação; um SKU recusado pelo marketplace de propósito).
// Etapa 5: "Importar os pedidos fulfillment já faturados" ligado, faturamento por canal do Mercado Livre (fulfillment com a
// nota do marketplace, só a empresa do CNPJ emitente; os demais só faturados) e um pedido fulfillment faturado a mais.
// Comissão marketplace: duas regras fictícias (produtos 12% com coparticipação de 50% no desconto; frete pelo canal 50%),
// calculadas nos pedidos aprovados na importação.
// Sozinho: node demo/dados/xkey_marketplace.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh;
// DEMO_API aponta para outra cópia da API demo)
const u = require('./util');

const PORTA = process.env.PORTA_PLUG4MARKET || 3093;
const PREFIXO_REGRA = 'Xkey Marketplace (demo):';
const URL_SIM = `http://127.0.0.1:${PORTA}`;

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.warn(texto);
}

async function limpar() {
  const T = u.T;
  const ids = (await u.sql(`SELECT ID FROM ${T('principal', 'integracao_plug4market')}`)).map((x) => Number(x.ID));
  if (ids.length) {
    for (const t of ['integracao_plug4market_setor_est', 'vendedores_sax_plug4market', 'integracao_plug4market_canais', 'faturamento_pedido_plug4market']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE INTEGRACAO_PLUG4MARKET_ID IN (${ids.join(',')})`).catch(() => {});
    }
  }
  if (await u.existeTabela('principal', 'pedido_plug4market')) {
    const pedidos = (await u.sql(`SELECT PEDIDO_ID p FROM ${T('principal', 'pedido_plug4market')} WHERE PEDIDO_ID > 0`)).map((x) => Number(x.p));
    if (pedidos.length) {
      // Notas de venda do faturamento automático (etapa 5; a de entrada usa PEDIDO para o pedido de compra): sem isso, a nova geração repete os números do simulador na série (409)
      const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (${pedidos.join(',')}) AND CLI_FOR = 'C'`)).map((x) => Number(x.c));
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
      await u.sql(`DELETE FROM ${T('principal', 'aviso_pedido_fulfillment')} WHERE PEDIDO_ID IN (${pedidos.join(',')})`).catch(() => {});
      const comissoes = (await u.sql(`SELECT ID i FROM ${T('principal', 'comissao_marketplace')} WHERE PEDIDO_ID IN (${pedidos.join(',')})`).catch(() => [])).map((x) => Number(x.i));
      if (comissoes.length) {
        for (const t of ['item_comissao_produto_marketplace', 'item_comissao_frete_marketplace']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE COMISSAO_MARKETPLACE_ID IN (${comissoes.join(',')})`).catch(() => {});
        await u.sql(`DELETE FROM ${T('principal', 'comissao_marketplace')} WHERE ID IN (${comissoes.join(',')})`).catch(() => {});
      }
      for (const t of ['pro_orca', 'par_orca']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (${pedidos.join(',')})`).catch(() => {});
      await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (${pedidos.join(',')}) AND PLUG4MARKET = 'S'`).catch(() => {});
    }
    await u.sql(`DELETE FROM ${T('principal', 'pedido_plug4market')}`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'PLUG4MARKET'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'produto_plug4market_anuncio')} WHERE PLUG4MARKET_ID LIKE 'P4M-%'`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'fornecedor_marketplaces_ids')} WHERE MARKETPLACE = 'PLUG4MARKET'`).catch(() => {});
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET PLUG4MARKET_ID = NULL WHERE PLUG4MARKET_ID = 'Transportadora Fictícia Expressa'`).catch(() => {});
  const regras = (await u.sql(`SELECT ID i FROM ${T('principal', 'regra_comis_marketplace')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO_REGRA}%`]).catch(() => [])).map((x) => Number(x.i));
  if (regras.length) {
    for (const t of ['empresa', 'regiao', 'formapgto', 'vendedor', 'produto', 'clasfiscal', 'marca', 'grupo', 'subgrupo']) {
      await u.sql(`DELETE FROM ${T('principal', `regra_comis_marketplace_${t}`)} WHERE REGRA_ID IN (${regras.join(',')})`).catch(() => {});
    }
    await u.sql(`DELETE FROM ${T('principal', 'regra_comis_marketplace')} WHERE ID IN (${regras.join(',')})`).catch(() => {});
  }
  await u.sql(`DELETE FROM ${T('principal', 'integracao_plug4market')}`);
  await u.sql(`DELETE FROM ${T('principal', 'canais_vendas_plug4market')} WHERE CANAL_VENDA_ID BETWEEN 101 AND 199 OR CANAL_VENDA_ID = 26`).catch(() => {});
  if (await u.existeTabela('xlog', 'log_plug4market')) await u.sql(`DELETE FROM ${T('xlog', 'log_plug4market')}`);
}

async function gerar(ctx) {
  const T = u.T;
  const [coluna] = await u.sql(`SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'integracao_plug4market' AND COLUMN_NAME = 'PROCESSADO_POR'`,
    [`${u.PREFIXO}_principal`]);
  if (!Number(coluna.qtd)) { aviso(ctx, 'Xkey Marketplace: rode antes o scripts_banco/script_integracao_plug4market.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_plug4market')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Xkey Marketplace: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_SIM}/_simulador/reiniciar`, { method: 'POST' });
  } catch (e) { aviso(ctx, `Xkey Marketplace: simulador fora do ar em ${URL_SIM} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../plug4market_simulado');

  // Cadastros usados (os primeiros ativos da empresa 1)
  const [tabela] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
  const tipos = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 3`);
  const [forma] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_fpgt')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
  const setores = await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'setores')} WHERE FILIAL = 1 AND IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 2`);
  const vendedores = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_vend')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 3`).catch(() => u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_vend')} ORDER BY CODIGO LIMIT 3`));
  const [transacao] = await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 ORDER BY CODIGO LIMIT 1`);
  const [serie] = await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'series')} WHERE FILIAL = 1 ORDER BY CODIGO LIMIT 1`);
  const [status] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'status')} ORDER BY CODIGO LIMIT 1`);
  if (tipos.length < 2 || !setores.length || !vendedores.length || !transacao || !serie) {
    aviso(ctx, 'Xkey Marketplace: o demo precisa de tipos de recebimento, setor de estoque, vendedor, transação e série da empresa 1'); return 0;
  }

  // Canais de venda (489): os quatro do simulador e um antigo inativo
  const canais = [];
  for (const c of sim.CANAIS) {
    const r = await u.api('POST', '/integracao/plug4market/canais', { canal_venda_id: Number(c.id), descricao: c.nome.replace(' (simulado)', ''), tipo_listagem: c.id === '101' ? 'CLASSICO' : 'NENHUM', tabela_preco_id: tabela ? tabela.codigo : null });
    canais.push(r.data);
  }
  await u.api('POST', '/integracao/plug4market/canais', { canal_venda_id: 199, descricao: 'Canal antigo (não usado)', ativo: 'N' });

  // Empresa 1: 1ª gravação como o desktop deixa (desligada); 2ª ligada pelo SAX Web (fica no histórico)
  await u.api('PUT', '/integracao/plug4market/empresa/1', {
    ativo: 'N', processado_por: 'DESKTOP', url: URL_SIM, usuario: sim.USUARIO, senha: sim.SENHA, sku_produto: 'CODIGO', campo_descricao_produto: 'INFORMACAO_HTML',
    sincronizar_estoque: 'ESTOQUE_ATUAL', sincronizar_pedidos_orcamentos: 'PEDIDO', modalidade_frete_pedido: 'C', endereco_pedido: 'ENTREGA',
  });
  await u.api('PUT', '/integracao/plug4market/empresa/1', {
    ativo: 'S', processado_por: 'WEB', fotos_origem: 'URL', integracao_automatica: 'S',
    tabela_preco_produto_id: tabela ? tabela.codigo : null, integrar_preco: 'S', fator_peso: 1,
    integrar_estoque: 'S', sincronizar_estoque: 'ESTOQUE_CUSTOMIZADO', formula_parcelas: ['estoque_geral', 'pedido_venda', 'orcamento_venda'],
    setores_estoque: setores.map((s) => s.codigo), setor_estoque_pedido_id: setores[0].codigo, integra_estoque_sincronizar_ped: 'S',
    sincronizar_pedidos: 'S', sincronizar_orcamentos: 'N', sincronizar_cancelados: 'S', sincronizar_pedidos_integrados: 'N',
    tipo_recebimento_pedido_id: tipos[0].codigo, forma_pagamento_pedido_id: forma ? forma.codigo : null, tabela_preco_pedido_id: tabela ? tabela.codigo : null,
    status_pedido_id: status ? status.codigo : null, vendedor_padrao_id: vendedores[0].codigo, modalidade_frete_pedido: 'F',
    vendedores: canais.slice(0, 3).map((c, i) => ({ canal: String(c.canal_venda_id), vendedor_id: vendedores[i % vendedores.length].codigo, tipo_recebimento_id: tipos[i % 2].codigo })),
    canais: canais.map((c) => c.id),
    faturamento: canais.slice(0, 2).map((c, i) => ({ canal_id: c.id, empresa_id: 1, transacao_id: transacao.codigo, serie_id: serie.codigo, faturar: i ? 'FATURAR' : 'FATURAR_TRANSMITIR', fulfillment: 'N' })),
  });
  const teste = await u.api('POST', '/integracao/plug4market/testar', { empresa_id: 1 });
  if (!teste || !teste.ok) aviso(ctx, `Xkey Marketplace: o teste de conexão com o simulador falhou (${teste && teste.motivo})`);

  // Empresa 2: como o desktop deixa (sem a web), desligada, acesso nas colunas do desktop (texto fictício) e fotos por FTP
  await u.sql(`INSERT INTO ${T('principal', 'integracao_plug4market')} (EMPRESA_ID, ATIVO, URL, USUARIO, SENHA, SERVIDOR_FTP, USUARIO_SERVIDOR_FTP, URL_IMAGENS_FTP, PROCESSADO_POR)
    VALUES (2, 'N', ?, 'empresa2@xkeymarketplace.ficticio', 'senha-ficticia-empresa2', 'ftp.exemplo.ficticio', 'fotos', 'https://imagens.exemplo.ficticio/', 'DESKTOP')`, [URL_SIM]);

  const r = { canais: canais.length + 1, conexao: teste && teste.ok ? 'ok' : 'falhou' };
  if (ctx && ctx.contagem) ctx.contagem['Xkey Marketplace (canais/conexão)'] = `${r.canais}/${r.conexao}`;
  else console.log('Xkey Marketplace:', r);
  await gerarPedidos(ctx, { canais, vendedores, tipos, forma, tabela });
  return 1;
}

// ------------------------------------------------------------------------------------------- etapas 3 e 4

async function gerarPedidos(ctx, { canais, vendedores, tipos, tabela }) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'pedido_plug4market'))) { aviso(ctx, 'Xkey Marketplace: rode antes a parte das etapas 3 e 4 do script_integracao_plug4market.sql no demo'); return; }
  const sim = require('../plug4market_simulado');
  const produtos = await u.sql(`SELECT p.CODIGO c FROM ${T('publico', 'cad_prod')} p
    WHERE IFNULL(p.ATIVO, 'S') = 'S' AND IFNULL(p.GRADE, 0) = 0 AND IFNULL(p.BLOQ_RECALC, 'N') <> 'S' AND EXISTS (SELECT 1 FROM ${T('publico', 'prod_tabprecos')} t WHERE t.PRODUTO = p.CODIGO AND t.PRECO > 0)
    ORDER BY p.CODIGO LIMIT 7`);
  if (produtos.length < 7) { aviso(ctx, 'Xkey Marketplace: o demo precisa de 7 produtos ativos com preço para os pedidos'); return; }
  // Anúncios: os 6 SKUs do simulador e o P4M-DUP-006 de propósito em dois produtos (pedido com SKU repetido no cadastro)
  const ligacoes = [...sim.PRODUTOS.map((p, i) => [produtos[i].c, p.sku]), [produtos[5].c, sim.PRODUTO_DUP.sku], [produtos[6].c, sim.PRODUTO_DUP.sku]];
  const anuncios = [];
  for (const [i, [produto, sku]] of ligacoes.entries()) {
    const tipo = i === 2 ? 'RESERVA' : 'SALDO_REAL';
    const r = await u.sql(`INSERT INTO ${T('publico', 'produto_plug4market_anuncio')} (PRODUTO_ID, EMPRESA_ID, INTEGRAR_PLUG4MARKET, ATIVO_PAINEL, PLUG4MARKET_ID, DESCRICAO, TABELA_PRECO_ID, PRAZO_ADICIONAL, SALDO_FIXO, TIPO_SALDO)
      VALUES (?, 1, 'S', 'S', ?, ?, ?, 0, ?, ?)`, [produto, sku, `Anúncio ${sku} (demonstração)`, tabela ? tabela.codigo : null, i === 2 ? 5 : 0, tipo]);
    anuncios.push(r.insertId);
  }
  // Canais do 1º anúncio (preço por canal; o 101 com o tipo de anúncio clássico)
  for (const c of canais.filter((x) => Number(x.canal_venda_id) !== 26).slice(0, 2)) await u.sql(`INSERT INTO ${T('publico', 'produto_plug4market_canais')} (CANAL_VENDA_ID, ANUNCIO_ID, TABELA_PRECO_ID) VALUES (?, ?, ?)`, [c.id, anuncios[0], tabela ? tabela.codigo : null]);
  // Intermediador por canal (fornecedor marketplace) e transportadora pelo nome do envio
  const fornecedores = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 6`);
  for (const [i, c] of sim.CANAIS.entries()) {
    await u.sql(`INSERT IGNORE INTO ${T('publico', 'fornecedor_marketplaces_ids')} (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE) VALUES (?, ?, 'PLUG4MARKET')`, [fornecedores[i % fornecedores.length].c, c.id]);
  }
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET PLUG4MARKET_ID = 'Transportadora Fictícia Expressa' WHERE CODIGO = ?`, [fornecedores[fornecedores.length - 1].c]);
  // Canal com etiqueta (26) e vendedores por canal; etiqueta ao faturar e transportadora padrão
  const etiqueta = canais.find((c) => Number(c.canal_venda_id) === 26);
  const todos = canais;
  await u.api('PUT', '/integracao/plug4market/empresa/1', {
    recuperar_etiqueta_ao_faturar: 'S', transportador_padrao_id: fornecedores[0].c, canais: todos.map((c) => c.id),
    vendedores: [...canais.slice(0, 3), ...(etiqueta ? [etiqueta] : [])].map((c, i) => ({ canal: String(c.canal_venda_id), vendedor_id: vendedores[i % vendedores.length].codigo, tipo_recebimento_id: tipos[i % 2].codigo })),
  }, { tolerar: true });
  // Etapa 5: pedidos já faturados no marketplace (fulfillment) e faturamento automático pelo "Faturamento por canal":
  // Mercado Livre fulfillment com a nota do marketplace ("faturar e receber", só a empresa do CNPJ emitente, transação de
  // faturamento automático, se aceitar pessoa física, que é o comprador do marketplace) e os demais do Mercado Livre só faturados; Shopee sem linha (o pedido faturado fica com aviso)
  const [trFulfillment] = await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND ENT_SAI = 'S' AND TIPO = 'V' AND IFNULL(ATIVA, 'S') = 'S' AND IFNULL(TIPO_PESSOA, 'INDIFERENTE') <> 'JURIDICA' ORDER BY NOME LIKE '%autom%' DESC, CODIGO LIMIT 1`);
  const [trVenda] = await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND ENT_SAI = 'S' AND TIPO = 'V' AND IFNULL(ATIVA, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
  const [serieNfe] = await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'series')} WHERE FILIAL = 1 AND MODELO = '55' ORDER BY CODIGO LIMIT 1`);
  const ml = canais.find((c) => Number(c.canal_venda_id) === 101);
  const [statusFul] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'status')} ORDER BY CODIGO DESC LIMIT 1`);
  // Comissão marketplace (decisão 11 da etapa 5): regras fictícias, calculadas nos pedidos aprovados ao importar
  const hoje = new Date();
  const ano = hoje.getFullYear();
  for (const regra of [
    { descricao: `${PREFIXO_REGRA} produtos 12%`, tipo_regra: 'PRODUTO', perc_comissao: 12, coparticipacao_desconto: 50 },
    { descricao: `${PREFIXO_REGRA} frete pelo canal 50%`, tipo_regra: 'FRETE', frete_por_conta: 'C', perc_comissao: 50 },
  ]) {
    await u.api('POST', '/regra_comissao_marketplace', {
      ...regra, ativo: 'S', data_inicio: `${ano - 1}-01-01`, data_fim: `${ano + 1}-12-31`, considerar_cancelamento: 'N', permitir_aplicacao_conjunta: 'N',
    }, { tolerar: true });
  }
  if (ml && trVenda && serieNfe) {
    await u.api('PUT', '/integracao/plug4market/empresa/1', {
      sincronizar_fulfillment: 'S', aviso_faturamento_fulfillment: 'S', status_pedido_fulfillment_id: statusFul ? statusFul.codigo : null,
      faturamento: [
        { canal_id: ml.id, empresa_id: 1, transacao_id: (trFulfillment || trVenda).codigo, serie_id: serieNfe.codigo, faturar: 'FATURAR_RECEBER', fulfillment: 'S', buscar_cnpj: 'S' },
        { canal_id: ml.id, empresa_id: 1, transacao_id: trVenda.codigo, serie_id: serieNfe.codigo, faturar: 'FATURAR', fulfillment: 'N', buscar_cnpj: 'N' },
      ],
    }, { tolerar: true });
    await fetch(`${URL_SIM}/_simulador/pedido`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'INVOICED', OrderType: 1, saleChannel: '101', saleChannelName: 'Mercado Livre (simulado)' }) });
  }
  // 1ª sincronização (só pedidos) e 2ª (rodada completa: "já importados", fila com um SKU recusado de propósito)
  const r1 = await u.api('POST', '/integracao/plug4market/empresa/1/pedidos/sincronizar', {}, { tolerar: true });
  await fetch(`${URL_SIM}/_simulador/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recusarSkus: ['P4M-TOR-005'] }) });
  const r2 = await u.api('POST', '/integracao/plug4market/empresa/1/sincronizar', {}, { tolerar: true });
  const [c] = await u.sql(`SELECT COUNT(*) pedidos, SUM(SITUACAO = 'I') importados, SUM(SITUACAO = 'E') erros FROM ${T('principal', 'pedido_plug4market')}`);
  const [f] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'PLUG4MARKET'`);
  const texto = `${c.pedidos}/${c.importados}/${c.erros}/${f.qtd}`;
  if (ctx && ctx.contagem) ctx.contagem['Xkey Marketplace (pedidos/importados/com erro/na fila)'] = texto;
  else console.log('Xkey Marketplace pedidos (lidos/importados/com erro/na fila):', texto, '|', r1 && r1.message, '|', r2 && r2.message);
}

module.exports = { gerar, limpar, gerarPedidos };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Xkey Marketplace: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
