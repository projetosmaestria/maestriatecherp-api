// Conciliação marketplace, Pagar.me e Mercado Pago: pedidos da loja virtual fictícia (LV-...) com nota e títulos, contas
// movimento, fornecedores e planos próprios e as credenciais "do desktop" (as do simulador). As contas são conectadas na
// tela, com demo/gateways_simulado.js no ar. Casos em demo/gateways_simulado.js: à vista, parcelada em 3 títulos, antecipada,
// parcelada com um título só, estornada, sem pedido, contestada e com diferença de valor.
// Tudo fictício. Sozinho: node demo/dados/conciliacao_gateways.js [--limpar]
const u = require('./util');
const { copiar } = require('./conciliacao_marketplace');

const PREFIXO = 'LV-';
// [pedido, títulos]
const PEDIDOS = [
  ['LV-2001', [200]], ['LV-2002', [100, 100, 100]], ['LV-2003', [60, 60, 60]], ['LV-2004', [240]], ['LV-2005', [120]], ['LV-2007', [90]], ['LV-2008', [149]],
  ['LV-3001', [180]], ['LV-3002', [250]], ['LV-3004', [60]],
];

async function limpar() {
  const T = u.T;
  const contas = (await u.sql(`SELECT ID id FROM ${T('principal', 'marketplace_conta')} WHERE PLATAFORMA IN ('PAGAR.ME', 'MERCADO_PAGO')`)).map((c) => c.id);
  for (const id of contas) {
    await u.sql(`DELETE FROM ${T('principal', 'marketplace_lancamento')} WHERE CONTA_ID = ?`, [id]);
    for (const t of ['conciliacao_mktp_conta_receber', 'conciliacao_mktp_conciliacao_sax']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE CONCILIACAO_FINANCEIRO_MKTP_ID IN (SELECT ID FROM ${T('principal', 'conciliacao_financeiro_marketplace')} WHERE MARKETPLACE_CONTA_ID = ?)`, [id]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'conciliacao_financeiro_marketplace')} WHERE MARKETPLACE_CONTA_ID = ?`, [id]);
    for (const t of ['marketplace_movimento', 'marketplace_arquivo', 'marketplace_parametro']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE CONTA_ID = ?`, [id]);
    await u.sql(`DELETE FROM ${T('principal', 'marketplace_conta')} WHERE ID = ?`, [id]);
  }
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${PREFIXO}%'`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE PEDIDO IN (SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO}%')`);
  await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO}%'`);
}

async function gerar(ctx) {
  const T = u.T;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_orca')} WHERE PEDIDO_PARCEIRO_PRECODE LIKE '${PREFIXO}%'`);
  if (ja.qtd > 0) {
    const aviso = 'Conciliação do Pagar.me e do Mercado Pago: os pedidos já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const [{ empresa }] = await u.sql(`SELECT MIN(FILIAL) empresa FROM ${T('principal', 'empresas')}`);
  const um = async (sql, p = []) => ((await u.sql(sql, p))[0] || {}).c;

  for (const nome of ['Pagar.me - Loja virtual', 'Mercado Pago - Loja virtual']) {
    if (await um(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME = ?`, [nome])) continue;
    const base = await um(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE NOME LIKE 'Banco Inter%' LIMIT 1`);
    await copiar('financeiro', 'ct_mvto', 'CODIGO', base, { NOME: nome, SALDO_SISTEMA: 0, SALDO_CONCILIADO: 0, FILIAL: empresa, AGENCIA: '0001', CONTA: '5550001' });
  }
  for (const [nome, cnpj] of [['Pagar.me (demonstração)', '22.333.444/0001-81'], ['Mercado Pago (demonstração)', '33.444.555/0001-81']]) {
    if (await um(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE NOME_FANTASIA = ?`, [nome])) continue;
    const base = await um(`SELECT MIN(CODIGO) c FROM ${T('publico', 'cad_forn')}`);
    await copiar('publico', 'cad_forn', 'CODIGO', base, { RAZAO_SOCIAL: `${nome.split(' (')[0]} Exemplo Pagamentos Ltda`, NOME_FANTASIA: nome, CNPJ: cnpj, EMAIL: 'financeiro@pagamentos.exemplo.com.br' });
  }
  const planoTitulo = await um(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME = 'Venda de mercadorias no balcão' LIMIT 1`);
  const centro = await um(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE NOME = 'Vendas externas' LIMIT 1`);
  const tipo = await um(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = 'PIX' LIMIT 1`);
  const pedBase = await um(`SELECT MIN(CODIGO) c FROM ${T('principal', 'cad_orca')} WHERE FILIAL = ?`, [empresa]);
  const nfBase = await um(`SELECT MIN(CODIGO) c FROM ${T('principal', 'cad_nf')} WHERE IFNULL(CANCELADA, 'N') <> 'S'`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 12`)).map((l) => l.c);
  const colsNf = (await u.sql("SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_nf'", [`${u.PREFIXO}_principal`])).map((x) => x.c);

  for (const [i, [numero, titulos]] of PEDIDOS.entries()) {
    const cliente = clientes[(i + 3) % clientes.length];
    const pedido = await copiar('principal', 'cad_orca', 'CODIGO', pedBase, { PEDIDO_PARCEIRO_PRECODE: numero, FILIAL: empresa, CLIENTE: cliente, SITUACAO: 'FI' });
    const nf = { PEDIDO: pedido, CANCELADA: 'N', FILIAL: empresa };
    if (colsNf.includes('NUMERO')) nf.NUMERO = 990300 + i;
    if (colsNf.includes('CLIENTE')) nf.CLIENTE = cliente;
    const nota = await copiar('principal', 'cad_nf', 'CODIGO', nfBase, nf);
    for (const [p, valor] of titulos.entries()) {
      const venc = u.dia(-9 + p * 30);
      await u.inserir('financeiro', 'ct_receb', [{
        FILIAL: empresa, DOCUMENTO: `${numero}-${p + 1}`, CLIENTE: cliente, VALOR: valor, VENCIMENTO: venc, HISTORICO: `Venda da loja virtual ${numero}`,
        CENTRO_CUSTO: planoTitulo, DEPART: centro, TIPO_RECEBIMENTO: tipo, COMPETENCIA: `${venc.slice(5, 7)}/${venc.slice(0, 4)}`, DATA_LANCAMENTO: u.dia(-12),
        CHAVE_MVTO: nota, PARCELA: p + 1, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', PROVISAO: 'N', IMPRESSO: 'N', EM_REMESSA: 'N', PARCIAL: 'N',
        DESCONTO: 0, JUROS: 0, ACRESCIMO: 0, AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, COD_CAIXA: 0,
      }]);
    }
  }
  // "Usar a credencial do SAX desktop": só a do Pagar.me fica gravada, com a chave do simulador
  if (!(await um(`SELECT ID c FROM ${T('principal', 'integracao_pagarme')} WHERE EMPRESA_ID = ?`, [empresa]))) {
    await u.inserir('principal', 'integracao_pagarme', [{ EMPRESA_ID: empresa, ATIVO: 'S', URL: 'https://api.pagar.me/core/v5', TOKEN: 'sk_simulador_loja' }]);
  }
  if (ctx && ctx.contagem) ctx.contagem['Conciliação do Pagar.me e do Mercado Pago'] = `${PEDIDOS.length} pedidos da loja virtual`;
  return PEDIDOS.length;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    console.log(`Conciliação do Pagar.me e do Mercado Pago: ${await gerar()} pedidos da loja virtual`);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
