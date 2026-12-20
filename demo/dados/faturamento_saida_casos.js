// Faturamento de saída: casos para testar a ordem de faturamento, o faturar pedido e a nota de saída manual (20/12/2026,
// docs/ordem_faturamento/02_faturar_estornar.md e docs/faturamento_saida/). Tudo fictício, na empresa 1:
//   - parâmetros de bloqueio de venda com "cliente bloqueado no cadastro" e liberação manual, mas DESLIGADOS (Finalizar pedido
//     sem mensagem): ligados, valem para todo o demo (os clientes com dias de bloqueio e títulos atrasados também barram).
//     Para testar, ligue com `ligarBloqueio(true)` e desligue depois (`ligarBloqueio(false)`); e o cliente
//     "Construtora Bloqueio Exemplo Ltda" bloqueado no cadastro;
//   - colaborador 7 (Patrícia) com Faturar/Estornar a ordem, Faturar pedido, Saídas e NF-e, mas sem a 031.08 (liberar a venda);
//   - moeda "Dólar americano" (USD) para a nota de exportação;
//   - transação 61 "Devolução de compra com financeiro (demo)" (cópia da 11 que gera o financeiro: contas a pagar com rateio);
//   - ordem "desconto": pedido com desconto da ordem de R$ 10,00 (rateado nos produtos ao faturar);
//   - ordem "crédito": um pedido do cliente bloqueado e um de cliente livre;
//   - ordem "trava": dois pedidos para conferir a trava contra execução dupla;
//   - comissão: dois pedidos aprovados do mesmo cliente com o mesmo produto e a mesma quantidade, de vendedores diferentes
//     (Carla e Juliana), para faturar juntos numa nota;
//   - faturar pedido: um pedido com produto controlado por lote (selante no grupo 7, lote separado) e um pedido de serviços (prestação de
//     serviços, série SV), mais um pedido do cliente bloqueado.
// Reexecutável: pedidos achados pela marca nas observações, ordens pelos pedidos.
// Sozinho: node demo/dados/faturamento_saida_casos.js   (DEMO_API=http://localhost:3044 para outra porta)
const u = require('./util');
const { finalizar } = require('./pedidos_venda');
const { criarOrdem } = require('./ordem_faturamento_faturar');

const MARCA = 'Demo: faturamento de saída';
const CLIENTE_BLOQUEADO = 'Construtora Bloqueio Exemplo Ltda';
const arred = (v) => Math.round(v * 100) / 100;
const somaDias = (data, n) => { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const mesSeguinte = () => { const d = new Date(u.dia(0) + 'T12:00:00'); d.setDate(1); d.setMonth(d.getMonth() + 1); return `${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };

/**
 * Pedido de venda aprovado: produtos [produto, quantidade, preço], servicos [serviço, quantidade, preço],
 * lotes { sequência: [[lote, quantidade]] } (lote separado no pedido).
 */
async function pedido(chave, cliente, vendedor, produtos, { servicos = [], transacao = 1, lotes = {} } = {}) {
  const T = u.T;
  const obs = `${MARCA} ${chave}`;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES = ?`, [obs]);
  if (existe) return { codigo: existe.CODIGO, novo: false };
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY TRIM(NOME) = 'Loja' DESC, CODIGO LIMIT 1`);
  const [cli] = await u.sql(`SELECT ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP, TRIM(APELIDO) APELIDO FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [cliente]);
  const c = cli || {};
  const cadastro = u.dia(-2);
  const totalProd = arred(produtos.reduce((s, [, q, p]) => s + q * p, 0));
  const totalServ = arred(servicos.reduce((s, [, q, p]) => s + q * p, 0));
  const total = arred(totalProd + totalServ);
  const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = ?, SITUACAO = 'EA', STATUS = 1,
      DATA_CADASTRO = ?, HORA_CADASTRO = '10:00:00', DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, FORMA_PAGAMENTO = 2, TIPO_PEDIDO = 1,
      QTDE_PARCELAS = 1, DIAS_PRIMEIRA = 30, INTERVALO_PARCELAS = 0, TOTAL_PRODUTOS = ?, DESC_PROD = 0, TOTAL_SERVICOS = ?, DESC_SERV = 0,
      VALOR_FRETE = 0, TOTAL_GERAL = ?, VAL_PROD_MANIP = ?, FRETE = 'S', ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?,
      ESTADO_CLI = ?, CEP_CLI = ?, CONTATO = ?, LIG_ID_USUARIO = ?, SIT_SEPAR = 'I', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, TRANSACAO = ?`,
  [cliente, vendedor, cadastro, somaDias(cadastro, 15), somaDias(cadastro, 7), totalProd, totalServ, total, totalProd,
    c.ENDERECO || '', c.NUMERO || '', c.BAIRRO || '', c.CIDADE || '', c.ESTADO || '', c.CEP || '', c.APELIDO || '', vendedor, obs,
    setor ? setor.CODIGO : 0, transacao]);
  const codigo = r.insertId;
  if (produtos.length) {
    await u.inserir('principal', 'pro_orca', produtos.map(([produto, quantidade, preco], i) => ({
      ORCAMENTO: codigo, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: 'UN', SETOR_ESTOQUE_ID: setor ? setor.CODIGO : 0, ITEM_UNID: 1, FATOR_QTDE: 1,
      FATOR_VAL: 1, QUANTIDADE: quantidade, QTDE_SEPARADA: quantidade, UNITARIO: preco, UNIT_ORIG: preco, PRECO_TABELA: preco, DESCONTO: 0,
      TOTAL_LIQ: arred(quantidade * preco), APROVADO: 'P',
    })));
  }
  if (servicos.length) {
    await u.inserir('principal', 'ser_orca', servicos.map(([servico, quantidade, preco], i) => ({
      ORCAMENTO: codigo, SEQUENCIA: i + 1, SERVICO: servico, COMPLEMENTO: '', QUANTIDADE: quantidade, UNITARIO: preco, UNIT_ORIG: preco,
      PRECO_TABELA: preco, DESCONTO: 0, APROVADO: 'A',
    })));
  }
  for (const [seq, lista] of Object.entries(lotes)) {
    await u.inserir('principal', 'lotes_series_orca', lista.map(([lote, q]) => ({ ORCAMENTO: codigo, SEQUENCIA: Number(seq), LOTE_SERIE: lote, QTDE_SEPARADA: q, QTDE_MOV: 0 })));
  }
  await u.inserir('principal', 'par_orca', [{ ORCAMENTO: codigo, PARCELA: 1, VENCIMENTO: somaDias(cadastro, 30), TIPO_RECEB: 2, FATURADO: 'N', VALOR: total }]);
  await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vendedor, SEQ: 1, COMISSIONADO: 'S' }]);
  await finalizar(codigo, { indice: codigo - 1, forma: 2, cadastro });
  return { codigo, novo: true };
}

/** Cliente bloqueado no cadastro: cópia de um cliente pessoa jurídica do demo com outro nome e documento. */
async function clienteBloqueado(ctx) {
  const clientes = u.T('publico', 'cad_clie');
  const [existe] = await u.sql(`SELECT CODIGO FROM ${clientes} WHERE NOME = ?`, [CLIENTE_BLOQUEADO]);
  if (existe) return existe.CODIGO;
  const [modelo] = await u.sql(`SELECT * FROM ${clientes} WHERE FIS_JUR = 'J' AND IFNULL(ATIVO, 'S') <> 'N' AND ESTADO = 'PR' ORDER BY CODIGO LIMIT 1`);
  const linha = { ...modelo };
  delete linha.CODIGO;
  Object.assign(linha, {
    NOME: CLIENTE_BLOQUEADO, APELIDO: 'Construtora Bloqueio', CPF: u.cnpj(), BLOQUEADO: 'S', ATIVO: 'S',
    EMAIL: 'financeiro@construtora-bloqueio.exemplo', EMAIL_FISCAL: 'nfe@construtora-bloqueio.exemplo',
  });
  await u.inserir('publico', 'cad_clie', [linha]);
  ctx.contagem['faturamento de saída: cliente bloqueado'] = 1;
  const [novo] = await u.sql(`SELECT CODIGO FROM ${clientes} WHERE NOME = ?`, [CLIENTE_BLOQUEADO]);
  return novo.CODIGO;
}

/** Parâmetros de bloqueio de venda: só "cliente bloqueado no cadastro", com liberação manual; a etapa Finalizar pedido fica desligada. */
async function bloqueioVenda() {
  const tabela = u.T('principal', 'bloq_venda');
  const [linha] = await u.sql(`SELECT CODIGO FROM ${tabela} ORDER BY CODIGO LIMIT 1`);
  if (!linha) await u.sql(`INSERT INTO ${tabela} SET BLOQUEADO = 'S', MSG = 'S', LIBMANUAL = 'S', FIN_PED_MSG = 'N', FIN_PED_BLOQ = 'N'`);
}

/** Liga (mensagem e bloqueio no Finalizar pedido, que vale no faturamento) ou desliga o bloqueio de venda do demo. */
async function ligarBloqueio(ligar) {
  const v = ligar ? 'S' : 'N';
  await u.sql(`UPDATE ${u.T('principal', 'bloq_venda')} SET FIN_PED_MSG = ?, FIN_PED_BLOQ = ?`, [v, v]);
}

/**
 * Produto com lote fora dos grupos com balanço aberto no demo (3 e 5): "Selante PU branco 400 g (lote)", cópia do produto 14
 * no grupo 7, com 20 unidades no lote SL-2612 lançadas por uma nota de entrada pela API (rotina única de estoque).
 */
async function produtoLote() {
  const T = u.T;
  const descricao = 'Selante PU branco 400 g (lote)';
  let [p] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [descricao]);
  if (!p) {
    const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_prod' AND COLUMN_NAME <> 'CODIGO' ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_publico`])).map((l) => l.c);
    const fixos = { DESCRICAO: descricao, DESCR_REDUZ: descricao, CONTR_LOTE_SERIE: 'S', NUM_ORIGINAL: '', NUM_FABRICANTE: '', CUSTO_MEDIO: 18.5, ULT_CUSTO: 18.5, ATIVO: 'S', BLOQ_RECALC: 'N', GRUPO: 7 };
    const r = await u.sql(`INSERT INTO ${T('publico', 'cad_prod')} (${cols.map((c) => `\`${c}\``).join(', ')})
      SELECT ${cols.map((c) => (fixos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${T('publico', 'cad_prod')} WHERE CODIGO = 14`,
    cols.filter((c) => fixos[c] !== undefined).map((c) => fixos[c]));
    await u.inserir('publico', 'unid_prod', [{ PRODUTO: r.insertId, ITEM: 1, DESCRICAO: 'Unidade', SIGLA: 'UN', FATOR_VAL: 1, FATOR_QTDE: 1, PADR_ENT: 'S', PADR_SAI: 'S', FRACIONAVEL: 'N' }]);
    await u.sql(`INSERT IGNORE INTO ${T('publico', 'prod_tabprecos')} (PRODUTO, TABELA, PRECO, LBV, LBC)
      SELECT ?, TABELA, 29.9, LBV, LBC FROM ${T('publico', 'prod_tabprecos')} WHERE PRODUTO = 14`, [r.insertId]).catch(() => null);
    p = { CODIGO: r.insertId };
  }
  const [lote] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'lotes_series')} WHERE PRODUTO = ? AND LOTE = 'SL-2612'`, [p.CODIGO]);
  if (!lote) {
    const [serie] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'series')} ORDER BY CODIGO LIMIT 1`);
    const [un] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'unid_prod')} WHERE PRODUTO = ? ORDER BY ITEM LIMIT 1`, [p.CODIGO]);
    await u.api('POST', '/faturamentos', {
      filial: 1, serie: serie.CODIGO, transacao: 2, cli_for: 'F', codigo_cli_for: 1, setor_id: 1, vendedor_id: 1, dt_saida_entrada: u.dia(-10),
      observacoes: 'Demonstração: compra de selante (lote)', contas_pagar: [{ valor: 370, vencimento: u.dia(20) }],
      itens: [{ produto_id: p.CODIGO, quantidade: 20, valor_unitario: 18.5, valor_desconto: 0, cfop: '1.102', unidade_id: un.CODIGO,
        lotes: [{ lote: 'SL-2612', fabricacao: u.dia(-40), validade: u.dia(500), quantidade: 20 }] }],
    });
  }
  const [l] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'lotes_series')} WHERE PRODUTO = ? AND LOTE = 'SL-2612'`, [p.CODIGO]);
  return { produto: p.CODIGO, lote: l ? l.CODIGO : 0 };
}

/**
 * Transação 61 "Devolução de compra com financeiro (demo)": cópia da 11 (devolução de compra, fornecedor) que gera o
 * financeiro, para a nota de saída a fornecedor gravar o contas a pagar com rateio.
 */
async function transacaoDevolucaoFinanceiro() {
  const tabela = u.T('principal', 'transacoes');
  const [ja] = await u.sql(`SELECT CODIGO FROM ${tabela} WHERE FILIAL = 1 AND CODIGO = 61`);
  if (ja) return 61;
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'transacoes' AND COLUMN_NAME <> 'ID' ORDER BY ORDINAL_POSITION`, [`${u.PREFIXO}_principal`])).map((l) => l.c);
  const fixos = { CODIGO: 61, NOME: 'Devolução de compra com financeiro (demo)', GERA_FINANCEIRO: 'S' };
  await u.sql(`INSERT INTO ${tabela} (${cols.map((c) => `\`${c}\``).join(', ')})
    SELECT ${cols.map((c) => (fixos[c] !== undefined ? '?' : `\`${c}\``)).join(', ')} FROM ${tabela} WHERE FILIAL = 1 AND CODIGO = 11`,
  cols.filter((c) => fixos[c] !== undefined).map((c) => fixos[c]));
  return 61;
}

async function moeda() {
  const tabela = u.T('principal', 'moedas');
  const [m] = await u.sql(`SELECT ID FROM ${tabela} WHERE SIMBOLO = 'USD'`);
  if (m) return m.ID;
  const r = await u.sql(`INSERT INTO ${tabela} SET DESCRICAO = 'Dólar americano', SIMBOLO = 'USD', CASASDECIMAIS = 2, ATIVO = -1, MOEDA = 'DOLAR_COMERCIAL', ATUALIZAR_COTACAO = 'VENDA'`);
  return r.insertId;
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const T = u.T;
  const bloqueado = await clienteBloqueado(ctx);
  await bloqueioVenda();
  const usd = await moeda();
  const devolucao = await transacaoDevolucaoFinanceiro();
  // Colaborador 7: fatura e estorna a ordem, fatura pedido e emite nota manual, sem liberar a venda bloqueada (031.08);
  // com Clientes > Consultar (001.01), sem a qual a busca de cliente da nota manual volta vazia para vendedor
  await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES
    (7, '001.01'), (7, '330.01'), (7, '330.04'), (7, '330.07'), (7, '330.09'), (7, '033.01'), (7, '033.20'), (7, '019.03'), (7, '019.09'), (7, '019.16'), (7, '031.01')`);
  // ... e as transações de venda e de serviços liberadas na empresa 1 (Colaboradores > Transações liberadas)
  for (const tr of [1, 19]) {
    const [ja] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'transacoes_vendedor')} WHERE VENDEDOR = 7 AND COD_TRANSACAO = ? AND EMPRESA = 1`, [tr]);
    if (!ja) await u.sql(`INSERT INTO ${T('principal', 'transacoes_vendedor')} (VENDEDOR, COD_TRANSACAO, EMPRESA) VALUES (7, ?, 1)`, [tr]);
  }

  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE RECEITA_DESPESA = 'R' ORDER BY CODIGO DESC LIMIT 1`);
  const vencimento = mesSeguinte();
  const ordem = (pedidos, desconto = {}) => criarOrdem({
    transacao: 1, serie: 1, plano: plano.CODIGO, venc_contrato: vencimento,
    pedidos: pedidos.map((p) => ({ codigo: p.codigo, desconto: desconto[p.codigo] || 0 })),
  });
  let novas = 0;

  // Ordem com desconto da ordem (R$ 10,00 num pedido de R$ 165,00 em dois produtos)
  const d1 = await pedido('desconto D1', 17, 2, [[4, 5, 21.9], [17, 4, 13.875]]);
  const od = await ordem([d1], { [d1.codigo]: 10 });
  if (od.nova) novas++;
  // Ordem com um pedido do cliente bloqueado e um de cliente livre
  const c1 = await pedido('crédito C1 (cliente bloqueado)', bloqueado, 2, [[18, 6, 9.9]]);
  const c2 = await pedido('crédito C2', 19, 4, [[17, 3, 12.9]]);
  const oc = await ordem([c1, c2]);
  if (oc.nova) novas++;
  // Ordem para a trava contra execução dupla
  const t1 = await pedido('trava T1', 20, 2, [[4, 2, 21.9]]);
  const t2 = await pedido('trava T2', 21, 5, [[18, 2, 9.9]]);
  const ot = await ordem([t1, t2]);
  if (ot.nova) novas++;

  // Comissão: mesmo cliente, mesmo produto e quantidade, vendedores diferentes (Carla 2 e Juliana 4), preços diferentes
  const k1 = await pedido('comissão K1 (Carla)', 22, 2, [[17, 5, 10]]);
  const k2 = await pedido('comissão K2 (Juliana)', 22, 4, [[17, 5, 20]]);
  // Faturar pedido: lote separado (selante, lote SL-2612), serviços e cliente bloqueado
  const sl = await produtoLote();
  const l1 = sl.lote ? await pedido('lote L2 (selante)', 23, 2, [[sl.produto, 2, 29.9]], { lotes: { 1: [[sl.lote, 2]] } }) : null;
  if (!sl.lote) ctx.avisos.push('Faturamento de saída: o lote SL-2612 do selante não foi criado.');
  const s1 = await pedido('serviços S1', 24, 2, [], { servicos: [[9, 2, 150]], transacao: 19 });
  const b1 = await pedido('cliente bloqueado B1', bloqueado, 2, [[4, 1, 21.9]]);

  ctx.contagem['faturamento de saída: ordens de teste'] = novas;
  return {
    cliente_bloqueado: bloqueado, moeda: usd, produto_lote: sl, transacao_devolucao: devolucao,
    ordens: { desconto: od.codigo, credito: oc.codigo, trava: ot.codigo },
    pedidos: { desconto: d1.codigo, credito: [c1.codigo, c2.codigo], comissao: [k1.codigo, k2.codigo], lote: l1 && l1.codigo, servicos: s1.codigo, bloqueado: b1.codigo },
  };
}

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const r = await gerar(ctx);
    console.log('Faturamento de saída (casos):', JSON.stringify(r));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, ligarBloqueio, CLIENTE_BLOQUEADO };
