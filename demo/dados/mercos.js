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
// Etapa 3 (gerarEtapa3, também sozinha com --etapa3): fila de envio à Mercos — tabelas de preço do site com código da
// Mercos, produtos 1 a 3 e 5 marcados "Site" (o 5 sem código da Mercos: erro para o usuário), a nota autorizada do
// pedido 267 ligada ao pedido 880005 do simulador, o status de um pedido trocado para um status sem código da Mercos
// (erro), estoque e preço na fila e o "Enviar títulos vencidos"; depois uma rodada da fila manda o resto ao simulador.
// Etapa 5 (gerarEtapa5, também sozinha com --etapa5): duas fotos fictícias no produto 1, a promoção já marcada do
// produto 2 (vai depois do preço), uma foto com erro (produto 16 sem código) e uma alteração do pedido 193 da Mercos, enviadas pela fila ao simulador.
// Sozinho: node demo/dados/mercos.js [--limpar | --etapa3 | --etapa4 | --etapa5]   (com a API demo e o simulador no ar: demo/subir.sh)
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
  const setores = await lista(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL = 1 AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`);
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
  // Por empresa: cada conta Mercos tem o seu número do usuário (a janela mostra um cartão por empresa)
  await u.api('PUT', '/mercos/colaborador/2', { empresas: [{ empresa_id: 1, mercos_id: '7101', setores: tipoVenda && setorVenda ? [{ tipo_pedido_id: tipoVenda, setor_id: setorVenda.c }] : [] }] }, { tolerar: true });
  const sinc = await u.api('POST', '/mercos/empresa/1/sincronizar', {}, { tolerar: true });
  const etapa3 = await gerarEtapa3(ctx);
  await gerarEtapa4(ctx);
  await gerarEtapa5(ctx);
  if (ctx && ctx.contagem) ctx.contagem.Mercos = `integração da empresa 1, ${vinculos} vínculo(s), ${sinc ? sinc.lidos : 0} pedido(s) lido(s) e ${etapa3} pendência(s) na fila`;
  return vinculos;
}

/** Etapa 3: fila de envio à Mercos com envios feitos e erros para a tela (dados fictícios do demo). */
async function gerarEtapa3(ctx) {
  const T = u.T;
  const tabelas = await u.sql(`SELECT TABELA_PRECO_ID c FROM ${T('principal', 'mercos_tabela_preco')} ORDER BY ID`);
  for (const [i, t] of tabelas.entries()) await u.sql(`UPDATE ${T('publico', 'tab_precos')} SET SITE = 'S', MERCOS_ID = ? WHERE CODIGO = ?`, [501 + i, t.c]);
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET DESTACAR = 'S' WHERE CODIGO IN (1, 2, 3, 5)`);
  // Nota autorizada de um pedido da Mercos (faturamento enviado à Mercos pela fila)
  const [nota] = await u.sql(`SELECT CODIGO c, PEDIDO p, TRANSACAO t FROM ${T('principal', 'cad_nf')} WHERE FILIAL = 1 AND SITUACAO_NFE = 'A' AND PEDIDO > 0 ORDER BY CODIGO DESC LIMIT 1`);
  if (nota) {
    await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET MERCOS = 'S', COD_EXTERNO = 880005 WHERE CODIGO = ?`, [nota.p]);
    await u.sql(`UPDATE ${T('principal', 'transacoes')} SET INTEGRA_FATURAMENTO_MERCOS = 'S' WHERE CODIGO = ?`, [nota.t]);
  }
  // Estoque (linhas de prod_setor dos setores da integração) e preço dos produtos marcados, como o SAX grava
  const linhas = await u.sql(`SELECT ps.CODIGO c FROM ${T('principal', 'prod_setor')} ps JOIN ${T('principal', 'mercos_setor_estoque')} s ON s.SETOR_ESTOQUE_ID = ps.SETOR
    WHERE ps.PRODUTO IN (1, 2, 3, 5)`);
  // Hora local (a conexão do gerador fica em UTC; o SAX grava a hora local)
  const d = new Date();
  const z = (x) => String(x).padStart(2, '0');
  const agora = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
  const inserir = (id, objeto, prioridade) => u.sql(`INSERT INTO ${T('principal', 'pendencias_integracao')} (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
    VALUES (?, ?, 'MERCOS', ?, 1, ?, '', 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, [id, objeto, agora, prioridade]);
  for (const l of linhas) await inserir(l.c, 'ESTOQUE_PRODUTO', 15);
  for (const p of [1, 2, 3, 5]) await inserir(p, 'PRECO_PRODUTO', 16);
  // Status sem código da Mercos num pedido da Mercos (a tela de Vendas põe na fila; o envio dá erro para o usuário)
  const [semCodigo] = await u.sql(`SELECT s.CODIGO c FROM ${T('publico', 'cad_status')} s WHERE s.SITE = 'S' AND IFNULL(s.EXIBIR_EM_PEDIDOS, 'S') <> 'N'
    AND NOT EXISTS (SELECT 1 FROM ${T('publico', 'status_mercos_ids')} m WHERE m.STATUS_ID = s.CODIGO AND m.EMPRESA_ID = 1) ORDER BY s.CODIGO LIMIT 1`);
  const [pedido] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE MERCOS = 'S' AND SITUACAO = 'AI' AND COD_EXTERNO <> 880005 ORDER BY CODIGO DESC LIMIT 1`);
  if (semCodigo && pedido) await u.api('PUT', `/pedidos_venda/${pedido.c}/status`, { status: semCodigo.c }, { tolerar: true });
  // O estoque só vai com a leitura dos pedidos em dia (como o desktop): lê de novo antes de enviar a fila
  await u.api('POST', '/mercos/empresa/1/sincronizar', {}, { tolerar: true });
  const titulos = await u.api('POST', '/mercos/empresa/1/fila/titulos', {}, { tolerar: true });
  await u.api('POST', '/mercos/empresa/1/fila/enviar', {}, { tolerar: true });
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'MERCOS'`);
  aviso(ctx, `Mercos (etapa 3): ${titulos ? titulos.vencidos : 0} título(s) vencido(s) enviado(s); ${qtd} pendência(s) na fila`);
  return qtd;
}

/*
 * Etapa 4 (gerarEtapa4, também sozinha com --etapa4): envio dos cadastros pela web — cargas iniciais dos cadastros
 * auxiliares, clientes e produtos (pela API, como o botão da tela), leitura dos pedidos (o produto leva o saldo) e o
 * envio da fila contra o simulador.
 */
async function gerarEtapa4(ctx) {
  const T = u.T;
  // O simulador guarda em memória: códigos criados por ele numa rodada anterior (770000 em diante) não existem mais
  await u.sql(`UPDATE ${T('publico', 'cad_pgru')} SET MERCOS_ID = NULL WHERE MERCOS_ID >= 770000`);
  await u.sql(`UPDATE ${T('publico', 'subgrupos')} SET MERCOS_ID = NULL WHERE MERCOS_ID >= 770000`);
  await u.sql(`UPDATE ${T('publico', 'carac_grade')} SET MERCOS_ID = NULL WHERE MERCOS_ID >= 770000`);
  for (const t of ['produto', 'cliente', 'fornecedor', 'forma_pagamento', 'tipo_recebimento', 'status', 'tipo_pedido']) {
    await u.sql(`DELETE FROM ${T('publico', `${t}_mercos_ids`)} WHERE MERCOS_ID >= 770000`);
  }
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'MERCOS' AND OBJETO IN ('GRUPO_PRODUTO', 'SUBGRUPO_PRODUTO', 'PRODUTO')`);
  const cargas = [];
  for (const tipo of ['auxiliares', 'clientes', 'produtos']) {
    const r = await u.api('POST', `/mercos/empresa/1/carga/${tipo}`, {}, { tolerar: true });
    if (r) cargas.push(`${r.rotulo}: ${r.total}`);
  }
  await u.api('POST', '/mercos/empresa/1/sincronizar', {}, { tolerar: true });
  const envio = await u.api('POST', '/mercos/empresa/1/fila/enviar', {}, { tolerar: true });
  aviso(ctx, `Mercos (etapa 4): cargas ${cargas.join(', ')}; ${envio ? envio.enviadas : 0} envio(s) feitos, ${envio ? envio.erros : 0} com erro`);
  return envio ? envio.enviadas : 0;
}

/** Etapa 5: fotos, promoção e alteração de pedido enviadas pela fila ao simulador (dados fictícios do demo). */
async function gerarEtapa5(ctx) {
  const T = u.T;
  const { fotosDemo } = require('./magento2');
  if (!(await u.existeTabela('principal', 'mercos_foto'))) { aviso(ctx, 'Mercos: rode o scripts_banco/script_integracao_mercos_fotos_promocao.sql no demo (etapa 5)'); return 0; }
  await u.sql(`DELETE FROM ${T('principal', 'mercos_foto')} WHERE EMPRESA_ID = 1`);
  await u.sql(`DELETE FROM ${T('publico', 'promocao_produto_mercos')} WHERE EMPRESA_ID = 1`);
  await u.sql(`DELETE FROM ${T('principal', 'pendencias_integracao')} WHERE API = 'MERCOS' AND OBJETO IN ('FOTO_PRODUTO', 'PRECO_PROMOCIONAL', 'ALTERACAO_PEDIDO_VENDA')`);
  // Fotos fictícias no produto 1 (a tela de produtos põe na fila ao incluir; aqui a foto entra direto no banco)
  await fotosDemo(1, [[38, 82, 101], [214, 120, 40]]);
  // Hora local (a conexão do gerador fica em UTC; o SAX grava a hora local)
  const d = new Date();
  const z = (x) => String(x).padStart(2, '0');
  const agora = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
  const fila = (id, objeto, prioridade) => u.sql(`INSERT INTO ${T('principal', 'pendencias_integracao')} (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
    VALUES (?, ?, 'MERCOS', ?, 1, ?, '', 0, '') ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, [id, objeto, agora, prioridade]);
  await fila(1, 'FOTO_PRODUTO', 14);
  // Erro para a tela: produto 16 com fotos, marcado "Site", mas ainda sem código da Mercos
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET DESTACAR = 'S' WHERE CODIGO = 16`);
  await fila(16, 'FOTO_PRODUTO', 14);
  // Preço do produto 2 (a promoção da tabela do site já está marcada): a promoção entra na fila depois do preço
  await fila(2, 'PRECO_PRODUTO', 16);
  // Alteração de um pedido da Mercos: liga o envio das alterações e grava o pedido pela API, como a tela de Vendas
  await u.sql(`UPDATE ${T('principal', 'integracao_mercos')} SET INTEGRAR_ATUALIZACAO_PEDIDO = 'S' WHERE EMPRESA_ID = 1`);
  const [pedido] = await u.sql(`SELECT o.CODIGO c FROM ${T('principal', 'cad_orca')} o JOIN ${T('principal', 'pedido_mercos')} m ON m.PEDIDO_SAX_ID = o.CODIGO
    WHERE o.MERCOS = 'S' AND o.SITUACAO IN ('EA', 'AI') AND o.COD_EXTERNO > 0 ORDER BY o.CODIGO DESC LIMIT 1`).catch(() => []);
  if (pedido) await u.api('PUT', `/pedidos_venda/${pedido.c}`, { observacoes: 'Entregar pela manhã (alterado no SAX Web)' }, { tolerar: true });
  let envio = null;
  for (let i = 0; i < 2; i += 1) envio = await u.api('POST', '/mercos/empresa/1/fila/enviar', {}, { tolerar: true });
  const [{ fotos }] = await u.sql(`SELECT COUNT(*) fotos FROM ${T('principal', 'mercos_foto')} WHERE EMPRESA_ID = 1`);
  aviso(ctx, `Mercos (etapa 5): ${fotos} foto(s) enviada(s); ${envio ? envio.enviadas : 0} envio(s) na última rodada, ${envio ? envio.erros : 0} com erro`);
  return Number(fotos);
}

module.exports = { gerar, gerarEtapa3, gerarEtapa4, gerarEtapa5, limpar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--etapa5')) {
      await u.prepararApi();
      console.log(`Mercos (etapa 5): ${await gerarEtapa5()} foto(s) enviada(s)`);
      if (u.falhas && u.falhas.length) console.log('Falhas:', u.falhas);
      return;
    }
    if (process.argv.includes('--etapa4')) {
      await u.prepararApi();
      console.log(`Mercos (etapa 4): ${await gerarEtapa4()} envio(s) de cadastro`);
      return;
    }
    if (process.argv.includes('--etapa3')) {
      await u.prepararApi();
      console.log(`Mercos (etapa 3): ${await gerarEtapa3()} pendência(s) na fila`);
      return;
    }
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`Mercos: ${qtd} vínculo(s)`);
    if (u.falhas && u.falhas.length) console.log('Falhas:', u.falhas);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
