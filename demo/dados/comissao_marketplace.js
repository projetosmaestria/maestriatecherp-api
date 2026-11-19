// Comissão marketplace do pedido e canais na Lucratividade de pedidos: pedidos de marketplace fictícios com itens,
// nota faturada (transação com "Gerar BI"), linhas em comissao_marketplace (regra, planilha do desktop) e movimentos
// da planilha importada na web (marketplace_movimento), para o demonstrativo (Vendas > Pedidos > Mais ações >
// Comissão marketplace) e a visão Canais da Lucratividade. Intermediadores fictícios: "Mercado Livre (demonstração)"
// (o mesmo da conciliação marketplace) e "Casa & Obra Marketplace (demonstração)".
// Casos: planilha web com a regra como previsto, cupom do vendedor já no desconto do pedido, só regra com frete a
// pagar, planilha do desktop sobre a regra, Casa & Obra com prejuízo e um pedido de marketplace ainda sem comissões.
// Tudo fictício. Sozinho: node demo/dados/comissao_marketplace.js [--limpar]
const crypto = require('crypto');
const u = require('./util');

const PREFIXO = '2000091000000'; // + 3 dígitos (pedido no canal)
const MARCA_NF = 'demo:comissao_marketplace';
const LOTE_PLANILHA = 9001; // conciliação da planilha do desktop (fictícia; a tabela não tem chave estrangeira)
const r2 = (v) => Math.round(v * 100) / 100;

// [nº, intermediador ('ml' | 'co'), dias atrás, itens [[produto, qtd, unitário]], desconto, frete cliente, frete real (API), fontes]
const PEDIDOS = [
  [1, 'ml', 3, [[21, 1, 189.90]], 0, 0, 0, { web: { tarifa: -22.79, frete: -18.90 }, regra: { PRODUTO: 20.89 } }],
  [2, 'ml', 5, [[35, 1, 249.00]], 10, 0, 0, { web: { tarifa: -26.29, frete: -25.55, cupom: -10, bruto: 249.00 } }],
  [3, 'ml', 8, [[14, 2, 259.90]], 0, 0, 29.90, { regra: { PRODUTO: 62.38, FRETE: 12.00 } }],
  [4, 'ml', 12, [[31, 1, 139.90], [5, 2, 45.00]], 0, 0, 0, { planilha: { PRODUTO: -29.75, FRETE: -16.90 }, regra: { PRODUTO: 27.68 } }],
  [5, 'co', 4, [[9, 3, 159.00]], 0, 0, 0, { regra: { PRODUTO: 71.55 } }],
  [6, 'co', 9, [[27, 1, 329.00]], 0, 0, 0, { regra: { PRODUTO: 49.35, FRETE: 22.00 } }],
  [7, 'ml', 2, [[3, 1, 179.90]], 0, 0, 0, {}],
];

async function limpar() {
  const T = u.T;
  const pedidos = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO}%'`)).map((l) => l.CODIGO);
  const notas = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA_NF])).map((l) => l.CODIGO);
  if (notas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE COD_NF IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'marketplace_movimento')} WHERE PEDIDO_EXTERNO LIKE '${PREFIXO}%'`).catch(() => {});
  if (pedidos.length) {
    await u.sql(`DELETE FROM ${T('principal', 'comissao_marketplace')} WHERE PEDIDO_ID IN (?)`, [pedidos]);
    for (const t of ['pro_orca', 'par_orca']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [pedidos]);
  }
}

/** Fornecedor intermediador (cópia de um fornecedor do demo com nome e CNPJ fictícios). */
async function intermediador(fantasia, razao, cnpj) {
  const T = u.T;
  const [ja] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE NOME_FANTASIA = ?`, [fantasia]);
  if (ja) return ja.c;
  const [base] = await u.sql(`SELECT MIN(CODIGO) c FROM ${T('publico', 'cad_forn')}`);
  const cols = (await u.sql("SELECT COLUMN_NAME c, EXTRA e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_forn' ORDER BY ORDINAL_POSITION",
    [`${u.PREFIXO}_publico`])).filter((x) => !/auto_increment/.test(x.e)).map((x) => x.c);
  const sobre = { RAZAO_SOCIAL: razao, NOME_FANTASIA: fantasia, CNPJ: cnpj };
  const valores = [];
  const sel = cols.map((c) => (Object.prototype.hasOwnProperty.call(sobre, c) ? (valores.push(sobre[c]), '?') : `\`${c}\``));
  const r = await u.sql(`INSERT INTO ${T('publico', 'cad_forn')} (${cols.map((c) => `\`${c}\``).join(',')}) SELECT ${sel.join(',')} FROM ${T('publico', 'cad_forn')} WHERE CODIGO = ?`, [...valores, base.c]);
  return r.insertId;
}

async function gerar(ctx) {
  const T = u.T;
  const aviso = (texto) => { if (ctx && ctx.avisos) ctx.avisos.push(texto); else console.warn(texto); };
  if (!(await u.existeTabela('principal', 'comissao_marketplace'))) { aviso('Comissão marketplace: tabela comissao_marketplace ausente no demo'); return 0; }
  const [ja] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO}%'`);
  if (ja.q > 0) { aviso('Comissão marketplace: os pedidos já existem no banco demo; use --limpar para gerar de novo'); return 0; }

  const ml = await intermediador('Mercado Livre (demonstração)', 'Mercado Livre Exemplo Intermediações Ltda', '11.444.777/0001-61');
  const co = await intermediador('Casa & Obra Marketplace (demonstração)', 'Casa e Obra Comércio Digital Exemplo Ltda', '22.333.444/0001-81');
  const [venda] = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'transacoes')} WHERE TIPO = 'V' AND ENT_SAI = 'S' AND GERAR_BI = 'S' ORDER BY CODIGO LIMIT 1`);
  if (!venda) { aviso('Comissão marketplace: sem transação de venda com "Gerar BI" (rode o faturamento antes)'); return 0; }
  const temWeb = await u.existeTabela('principal', 'marketplace_movimento');
  const [conta] = temWeb ? await u.sql(`SELECT ID, EMPRESA_ID FROM ${T('principal', 'marketplace_conta')} ORDER BY ID LIMIT 1`) : [];
  if (!conta) aviso('Comissão marketplace: sem conta da conciliação marketplace; os pedidos com planilha importada na web ficam sem os movimentos');
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 8`)).map((l) => l.CODIGO);
  const custos = new Map((await u.sql(`SELECT CODIGO, CUSTO_MEDIO, 'UN' UNIDADE FROM ${T('publico', 'cad_prod')} WHERE CODIGO <= 40`)).map((p) => [p.CODIGO, p]));

  // Tipo de lançamento da planilha do desktop (débito de comissão do Mercado Livre)
  let tipoPlanilha = null;
  if (await u.existeTabela('principal', 'tipo_lancamento_comis_marketplace')) {
    const [t] = await u.sql(`SELECT ID FROM ${T('principal', 'tipo_lancamento_comis_marketplace')} WHERE DESCRICAO = 'Comissão Mercado Livre (planilha)'`);
    tipoPlanilha = t ? t.ID : await u.inserir('principal', 'tipo_lancamento_comis_marketplace', [{
      DESCRICAO: 'Comissão Mercado Livre (planilha)', ATIVO: 'S', DATA_CADASTRO: u.dia(-30), TIPO_VALOR: 'DEBITO', FORMA_LANCAMENTO: 'AUTOMATICO_CONCILIACAO',
      LAYOUT_MARKETPLACE_CONCILIACAO: 'MERCADO_LIVRE', TIPO_CONCILIACAO: 'COMISSAO', TIPO_COMISSAO_MARKETPLACE: 'PRODUTO',
    }]);
    const [f] = await u.sql(`SELECT ID FROM ${T('principal', 'tipo_lancamento_comis_marketplace')} WHERE DESCRICAO = 'Frete Mercado Livre (planilha)'`);
    tipoPlanilha = { PRODUTO: tipoPlanilha, FRETE: f ? f.ID : await u.inserir('principal', 'tipo_lancamento_comis_marketplace', [{
      DESCRICAO: 'Frete Mercado Livre (planilha)', ATIVO: 'S', DATA_CADASTRO: u.dia(-30), TIPO_VALOR: 'DEBITO', FORMA_LANCAMENTO: 'AUTOMATICO_CONCILIACAO',
      LAYOUT_MARKETPLACE_CONCILIACAO: 'MERCADO_LIVRE', TIPO_CONCILIACAO: 'FRETE', TIPO_COMISSAO_MARKETPLACE: 'FRETE',
    }]) };
  }

  let numeroNf = 990500;
  for (const [i, [n, canal, dias, itens, desconto, freteCliente, freteApi, fontes]] of PEDIDOS.entries()) {
    const data = u.dia(-dias);
    const externo = `${PREFIXO}${String(n).padStart(3, '0')}`;
    const cliente = clientes[i % clientes.length];
    const produtos = r2(itens.reduce((s, [, q, v]) => s + q * v, 0));
    const total = r2(produtos - desconto + freteCliente);
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = ?, CLIENTE = ?, VENDEDOR = 1, SITUACAO = 'FI', STATUS = 0,
        DATA_CADASTRO = ?, HORA_CADASTRO = '10:00:00', DATA_PEDIDO = ?, DATA_APROV = ?, FORMA_PAGAMENTO = 0, TOTAL_PRODUTOS = ?, DESC_PROD = ?,
        TOTAL_IPI = 0, VALOR_FRETE = ?, VALOR_FRETE_API = ?, TOTAL_GERAL = ?, VAL_PROD_MANIP = ?, FRETE = 'S', SIT_SEPAR = 'N', OBSERVACOES = '',
        OBSERVACOES2 = '', LIG_ID_USUARIO = 1, MARKETPLACE = 'S', MARKETPLACE_INTERMEDIADOR_ID = ?, PEDIDO_PARCEIRO_PRECODE = ?, ID_INTERNA = ?`,
    [venda.FILIAL, cliente, data, data, data, produtos, desconto, freteCliente, freteApi, total, produtos, canal === 'ml' ? ml : co, externo, `MKT-${7000 + n}`]);
    const pedido = r.insertId;
    // Desconto do pedido rateado no primeiro item
    await u.inserir('principal', 'pro_orca', itens.map(([produto, q, v], s) => ({
      ORCAMENTO: pedido, SEQUENCIA: s + 1, PRODUTO: produto, UNIDADE: (custos.get(produto) || {}).UNIDADE || 'UN', ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1,
      QUANTIDADE: q, QTDE_FATURADA: q, UNITARIO: v, UNIT_ORIG: v, PRECO_TABELA: v, DESCONTO: s === 0 ? desconto : 0, TOTAL_LIQ: r2(q * v - (s === 0 ? desconto : 0)),
      APROVADO: 'S', CUSTO_MEDIO: Number((custos.get(produto) || {}).CUSTO_MEDIO) || 0,
    })));

    // Nota faturada do pedido (entra na Lucratividade de pedidos)
    const nf = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} SET FILIAL = ?, SERIE = 1, NUMERO_NF = ?, TRANSACAO = ?, CLI_FOR = 'C',
        CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = 'N', TOTAL_PRODUTOS = ?, DESC_PROD = ?,
        VALOR_FRETE = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?, VEND1 = 1, CANCELADA = 'N', PEDIDO = ?, MARKETPLACE_INTERMEDIADOR_ID = ?, OBSERVACOES = ?`,
    [venda.FILIAL, numeroNf++, venda.CODIGO, cliente, data, data, data, produtos, desconto, freteCliente, total, produtos, pedido, canal === 'ml' ? ml : co, MARCA_NF]);
    await u.inserir('principal', 'vend_nf', [{ COD_NF: nf.insertId, VENDEDOR: 1, SEQ: 1, BASE_PROD: produtos - desconto }]);
    await u.inserir('principal', 'mvto_produtos', itens.map(([produto, q, v], s) => ({
      CHAVE_MVTO: nf.insertId, ITEM: s + 1, TIPO: 'F', ENT_SAI: 'S', PRODUTO: produto, UNIDADE: 'UN', CFOP: '5.102', QUANTIDADE: q, VALOR_UNITARIO: v,
      TOTAL: r2(q * v), VALOR_DESCONTO: s === 0 ? desconto : 0, CUSTO_MEDIO: Number((custos.get(produto) || {}).CUSTO_MEDIO) || 0, ULT_CUSTO: 0, SETOR: 1,
      DATA_MVTO: data, MOV_SALDO: 'N',
    })));

    // Comissões do desktop: regra (débito positivo) e planilha (débito negativo, com o tipo de lançamento e o lote)
    const linhas = [];
    const base = r2(produtos - desconto);
    for (const [tipo, valor] of Object.entries(fontes.regra || {})) {
      linhas.push({ PEDIDO_ID: pedido, TIPO: tipo, VENDEDOR_MARKETPLACE_ID: 1, API_INTEGRACAO: 'ANYMARKET', PARCELA: 1, VALOR_BASE_CALCULO: base,
        VALOR_COMISSAO: valor, DATA_CADASTRO: `${data} 10:05:00`, TIPO_LANCAMENTO_ID: 0, CONCILIACAO_FINANCEIRO_MKTP_ID: null, IDENTIFICADO_CONCILIACAO: 'N' });
    }
    for (const [tipo, valor] of Object.entries(fontes.planilha || {})) {
      if (!tipoPlanilha) continue;
      linhas.push({ PEDIDO_ID: pedido, TIPO: tipo, VENDEDOR_MARKETPLACE_ID: 1, API_INTEGRACAO: 'ANYMARKET', PARCELA: 1, VALOR_BASE_CALCULO: -base,
        VALOR_COMISSAO: valor, DATA_CADASTRO: `${u.dia(-dias + 2)} 15:30:00`, TIPO_LANCAMENTO_ID: tipoPlanilha[tipo], CONCILIACAO_FINANCEIRO_MKTP_ID: LOTE_PLANILHA, IDENTIFICADO_CONCILIACAO: 'S' });
    }
    if (linhas.length) await u.inserir('principal', 'comissao_marketplace', linhas);

    // Planilha importada na web (relatório de liberações do Mercado Pago), ainda não conciliada: liga pelo pedido no canal
    if (fontes.web && conta) {
      const w = fontes.web;
      const bruto = w.bruto || r2(produtos - desconto + freteCliente);
      const credito = r2(bruto + w.tarifa + w.frete + (w.cupom || 0));
      await u.inserir('principal', 'marketplace_movimento', [{
        CONTA_ID: conta.ID, EMPRESA_ID: conta.EMPRESA_ID, FONTE: 'LIBERACAO', ORIGEM: 'ARQUIVO', CHAVE: crypto.createHash('sha256').update(`demo-comissao-${externo}`).digest('hex'),
        TIPO_REGISTRO: 'release', DESCRICAO: 'pagamento', TIPO: 'venda', DATA_LIBERACAO: `${u.dia(-dias + 1)} 09:00:00`, DATA_TRANSACAO: `${data} 10:00:00`,
        PAGAMENTO_ID: `9${String(n).padStart(9, '0')}`, PEDIDO_EXTERNO: externo, GRUPO: externo, VALOR_BRUTO: bruto, VALOR_CREDITO: credito,
        TARIFA_MARKETPLACE: w.tarifa, TARIFA_FRETE: w.frete, CUPOM_VENDEDOR: w.cupom || 0, SITUACAO: 'P', CRIADO_EM: `${u.dia(-dias + 1)} 09:00:00`,
      }]);
    }
  }
  if (ctx && ctx.contagem) ctx.contagem['Comissão marketplace'] = `${PEDIDOS.length} pedidos de marketplace`;
  return PEDIDOS.length;
}

module.exports = { gerar, limpar, PREFIXO };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`Comissão marketplace: ${qtd} pedidos de marketplace`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
