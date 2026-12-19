// Mercos (simulador): parâmetros da integração da empresa 1 ligados ao simulador (demo/mercos_simulado.js, porta 3085 —
// nada sai da máquina), gravados pela API em duas vezes (o histórico mostra uma alteração): tokens fictícios cifrados,
// estoque calculado (estoque geral − pedidos de venda) dos dois primeiros setores, duas tabelas de preço (uma padrão),
// pedidos entrando como orçamento, status por tipo de pedido e os padrões do pedido. Depois, os vínculos de cada
// cadastro pelo Mais ações > Mercos: clientes com segmento, uma transportadora, produtos com o código por unidade,
// formas de pagamento, tipos de recebimento, status e tipos de pedido. Para a janela mostrar o aviso de código repetido,
// um código da Mercos fica em dois clientes, gravado direto no banco (como o desktop gravava).
// "Quem processa" = SAX Web (etapa 2): o colaborador 2 recebe o código 7101 (criador dos pedidos do simulador) e o setor
// por tipo de pedido, e uma sincronização importa os pedidos fictícios do simulador — 3 importados, 1 cancelado e 2 com
// pendência (produto bloqueado para recálculo de preço e produto sem vínculo), para a tela "Pedidos da Mercos".
// Sozinho: node demo/dados/mercos.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');

const PORTA = process.env.PORTA_MERCOS || 3085;
const URL_MERCOS = `http://127.0.0.1:${PORTA}/api/v1`;
const TIPOS = ['cliente', 'fornecedor', 'forma_pagamento', 'tipo_recebimento', 'status', 'tipo_pedido', 'produto'];

function aviso(ctx, texto) {
  if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.log(texto);
}

async function limpar() {
  const T = u.T;
  for (const t of TIPOS) {
    await u.sql(`DELETE FROM ${T('publico', `${t}_mercos_ids`)} WHERE EMPRESA_ID = 1`).catch(() => {});
    await u.sql(`DELETE FROM ${T('publico', `${t}_mercos_filial`)} WHERE EMPRESA_ID = 1`).catch(() => {});
  }
  for (const t of ['mercos_setor_estoque', 'mercos_tabela_preco', 'mercos_tipo_pedido', 'pedido_mercos_importacao']) await u.sql(`DELETE FROM ${T('principal', t)}`).catch(() => {});
  await u.sql(`UPDATE ${T('publico', 'cad_vend')} SET MERCOS_ID = NULL WHERE MERCOS_ID = 7101`).catch(() => {});
  await u.sql(`DELETE FROM ${T('publico', 'setor_estoque_tipo_pedid_mercos')} WHERE VENDEDOR_ID = 2`).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'integracao_mercos')}`);
}

async function gerar(ctx) {
  const T = u.T;
  const colunas = await u.sql(`SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'integracao_mercos' AND COLUMN_NAME = 'CREDENCIAIS_WEB'`, [`${u.PREFIXO}_principal`]);
  if (!colunas[0].qtd) { aviso(ctx, 'Mercos: rode antes o scripts_banco/script_integracao_mercos.sql no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_mercos')}`);
  if (existe.qtd > 0) { aviso(ctx, 'Mercos: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  try {
    await fetch(`${URL_MERCOS}/segmentos`);
  } catch (e) { aviso(ctx, `Mercos: simulador fora do ar em ${URL_MERCOS} (rode demo/subir.sh)`); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const sim = require('../mercos_simulado');

  const primeiro = async (sql) => (await u.sql(sql))[0] || null;
  const lista = (sql) => u.sql(sql);
  const setores = await lista(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const tabelas = await lista(`SELECT CODIGO c FROM ${T('publico', 'tab_precos')} WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
  const tipoRec = await primeiro(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) AND IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
  const status = await lista(`SELECT CODIGO c FROM ${T('publico', 'cad_status')} ORDER BY CODIGO LIMIT 3`);
  const tiposPedido = await lista(`SELECT CODIGO c FROM ${T('publico', 'tipos_pedidos')} ORDER BY CODIGO LIMIT 2`);

  // 1ª gravação desligada (endereço e tokens), 2ª liga e escolhe as regras — o histórico mostra a alteração
  await u.api('PUT', '/mercos/empresa/1', { ativo: 'N', url: URL_MERCOS, application_token: sim.TOKENS.application, company_token: sim.TOKENS.company });
  await u.api('PUT', '/mercos/empresa/1', {
    ativo: 'S', processado_por: 'WEB', automatica_desktop: 'S', integrar_produtos: 'S', somente_site: 'S', integrar_estoque: 'S',
    calculo_estoque: 'ESTOQUE_CUSTOMIZADO', componentes_estoque: ['estoque_geral', 'pedido_venda'], setores_estoque: setores.map((s) => s.c),
    tabelas_preco: tabelas.map((t, i) => ({ tabela: t.c, padrao: i === 0 ? 'S' : 'N' })),
    pedidos_como: 'PEDIDO', importar_pedidos: 'S', importar_orcamentos: 'S', atualizar_cancelado: 'S', desconto_explicito: 'S',
    cor_pedido: '#2e7d32', status_pedido_id: status[0] ? status[0].c : null, setor_estoque_id: setores[0] ? setores[0].c : null,
    tipo_recebimento_padrao_id: tipoRec ? tipoRec.c : null, enviar_vinculo_vendedor: 'S', integrar_contas_receber: 'S',
    tipos_pedido_status: tiposPedido.length && status[1] ? [{ tipo: tiposPedido[0].c, status: status[1].c }] : [],
  });
  await u.api('POST', '/mercos/testar', { empresa_id: 1 }, { tolerar: true });

  // Vínculos pelo Mais ações > Mercos
  let vinculos = 0;
  const vincular = async (tipo, id, empresa) => {
    if (await u.api('PUT', `/mercos/vinculos/${tipo}/${id}`, { empresas: [{ empresa_id: 1, ...empresa }] }, { tolerar: true })) vinculos++;
  };
  const segmentos = sim.dadosIniciais().segmentos.map((s) => s.id);
  const clientes = await lista(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 4`);
  for (const [i, c] of clientes.entries()) await vincular('cliente', c.c, { integrar: 'S', segmento: segmentos[i % segmentos.length], codigos: [String(5551000 + i)] });
  const transp = await primeiro(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 1`);
  if (transp) await vincular('fornecedor', transp.c, { integrar: 'S', codigos: ['8801'] });
  const produtos = await lista(`SELECT DISTINCT p.CODIGO c FROM ${T('publico', 'cad_prod')} p JOIN ${T('publico', 'unid_prod')} up ON up.PRODUTO = p.CODIGO AND IFNULL(up.CODUNID, 0) > 0 ORDER BY p.CODIGO LIMIT 4`);
  for (const [i, p] of produtos.entries()) {
    const v = await u.api('GET', `/mercos/vinculos/produto/${p.c}`, undefined, { tolerar: true });
    const unidades = (v && v.unidades) || [];
    if (unidades.length) await vincular('produto', p.c, { codigos: unidades.map((x, j) => ({ codigo: String(9100 + i * 10 + j), unidade_id: x.unidade_id })) });
  }
  const formas = sim.dadosIniciais();
  const fpgt = await lista(`SELECT CODIGO c FROM ${T('publico', 'cad_fpgt')} ORDER BY CODIGO LIMIT 2`);
  for (const [i, f] of fpgt.entries()) await vincular('forma_pagamento', f.c, { integrar: 'S', codigos: [String((formas.condicoes_pagamento[i] || {}).id || 7700 + i)] });
  const tr = await lista(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL IN (0, 1) ORDER BY CODIGO LIMIT 2`);
  for (const [i, t] of tr.entries()) await vincular('tipo_recebimento', t.c, { integrar: 'S', codigos: [String((formas.formas_pagamento[i] || {}).id || 6600 + i)] });
  for (const [i, s] of status.entries()) await vincular('status', s.c, { integrar: 'S', codigos: [String(7001 + i)] });
  for (const [i, t] of tiposPedido.entries()) await vincular('tipo_pedido', t.c, { integrar: 'S', codigos: [String(4401 + i)] });

  // Código repetido em dois clientes (o desktop gravava sem conferir): a janela do vínculo mostra o aviso
  if (clientes.length > 1) {
    await u.sql(`INSERT INTO ${T('publico', 'cliente_mercos_ids')} (CLIENTE_ID, EMPRESA_ID, MERCOS_ID) VALUES (?, 1, ?)`, [clientes[1].c, '5551000']).catch(() => {});
  }
  // Colaborador da Mercos (Colaboradores > Mais ações > Mercos) e a importação dos pedidos
  const tipoVenda = tiposPedido[0] ? tiposPedido[0].c : null;
  const setorVenda = setores[1] || setores[0];
  await u.api('PUT', '/mercos/colaborador/2', { mercos_id: '7101', setores: tipoVenda && setorVenda ? [{ tipo_pedido_id: tipoVenda, setor_id: setorVenda.c }] : [] }, { tolerar: true });
  const sinc = await u.api('POST', '/mercos/empresa/1/sincronizar', {}, { tolerar: true });
  if (ctx && ctx.contagem) ctx.contagem.Mercos = `integração da empresa 1, ${vinculos} vínculo(s) e ${sinc ? sinc.lidos : 0} pedido(s) lido(s)`;
  return vinculos;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`Mercos: ${qtd} vínculo(s)`);
    if (u.falhas && u.falhas.length) console.log('Falhas:', u.falhas);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
