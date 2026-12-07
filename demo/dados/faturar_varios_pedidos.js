// Faturar vários pedidos numa nota (etapa 3 do faturamento de saída, 06/12/2026):
//   - três pedidos aprovados da Pinturas Arco-Íris (cliente 14) na empresa 1: dois em "30 dias" (Carla e Juliana) e um
//     em "30/60 dias" (Marcos), para a janela pedir a forma de pagamento da nota quando as formas diferem e mostrar os
//     vendedores de cada pedido;
//   - um pedido aprovado do Diego Cardoso Pacheco (cliente 15), para o aviso "só pedidos do mesmo cliente";
//   - um orçamento em aberto da Pinturas Arco-Íris, para o "Finalizar e faturar".
// Os itens já nascem separados (a transação de venda do demo fatura só o separado). Os registros nascem em aberto (como em pedidos_venda.js) e são finalizados pela API (auditoria real). Reexecutável:
// cada registro é achado pela marca nas observações e não é criado de novo; com --novos, cria outra leva (os de antes
// podem ter sido faturados no teste). Sozinho: node demo/dados/faturar_varios_pedidos.js [--novos]  (API demo no ar)
const u = require('./util');
const { finalizar } = require('./pedidos_venda');

const MARCA = 'Demo: faturar vários pedidos';
// [chave, cliente, vendedor, forma, dias desde o cadastro, itens [produto, unidade, quantidade, preço], finalizar?]
const REGISTROS = [
  ['A', 14, 2, 2, 6, [[4, 'UN', 10, 21.9], [17, 'UN', 20, 12.9]], true],
  ['B', 14, 4, 2, 4, [[18, 'UN', 15, 9.9], [15, 'UN', 4, 59.9]], true],
  ['C', 14, 5, 3, 3, [[21, 'UN', 2, 39.9], [27, 'UN', 6, 32.5]], true],
  ['D', 15, 2, 1, 2, [[4, 'UN', 5, 21.9]], true],
  ['E', 14, 4, 2, 1, [[17, 'UN', 8, 12.9], [18, 'UN', 6, 9.9]], false],
];
const PAGAMENTOS = { 1: [1, 0, 0], 2: [1, 30, 0], 3: [2, 30, 30] };
const RECEBIMENTO = { 1: 3, 2: 2, 3: 2 };
const arred = (v) => Math.round(v * 100) / 100;
const somaDias = (data, n) => { const d = new Date(data + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };

async function transacaoVenda() {
  const [p] = await u.sql(`SELECT transacao_venda t FROM ${u.T('principal', 'empresa_parametros')} WHERE empresa_id = 1`).catch(() => []);
  if (p && Number(p.t) > 0) return Number(p.t);
  const [v] = await u.sql(`SELECT MIN(CODIGO) t FROM ${u.T('principal', 'transacoes')} WHERE FILIAL = 1 AND TRIM(NOME) LIKE 'Venda%'`);
  return Number(v && v.t) || 0;
}

async function gerar(ctx = { contagem: {}, avisos: [] }, { novos = false } = {}) {
  const T = u.T;
  const transacao = await transacaoVenda();
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY TRIM(NOME) = 'Loja' DESC, CODIGO LIMIT 1`);
  const leva = novos ? ` (${new Date().toISOString().slice(0, 16).replace('T', ' ')})` : '';
  let qtd = 0;
  for (const [chave, cliente, vendedor, forma, dias, itens, aprovar] of REGISTROS) {
    const obs = `${MARCA} ${chave}${leva}`;
    if (!novos) {
      const [existe] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES LIKE ?`, [`${MARCA} ${chave}%`]);
      if (existe) continue;
    }
    const [cli] = await u.sql(`SELECT ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP, TRIM(APELIDO) APELIDO FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [cliente]);
    const c = cli || {};
    const cadastro = u.dia(-dias);
    const total = arred(itens.reduce((s, [, , q, p]) => s + q * p, 0));
    const [qtdeParc, primeira, intervalo] = PAGAMENTOS[forma];
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '1', FILIAL = 1, CLIENTE = ?, VENDEDOR = ?, SITUACAO = 'EA', STATUS = 1,
        DATA_CADASTRO = ?, HORA_CADASTRO = '10:00:00', DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, FORMA_PAGAMENTO = ?, TIPO_PEDIDO = 1,
        QTDE_PARCELAS = ?, DIAS_PRIMEIRA = ?, INTERVALO_PARCELAS = ?, TOTAL_PRODUTOS = ?, DESC_PROD = 0, VALOR_FRETE = 0, TOTAL_GERAL = ?,
        VAL_PROD_MANIP = ?, FRETE = 'S', ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?, ESTADO_CLI = ?, CEP_CLI = ?,
        CONTATO = ?, LIG_ID_USUARIO = ?, SIT_SEPAR = 'I', OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, TRANSACAO = ?`,
    [cliente, vendedor, cadastro, somaDias(cadastro, 15), somaDias(cadastro, 7), forma, qtdeParc, primeira, intervalo, total, total, total,
      c.ENDERECO || '', c.NUMERO || '', c.BAIRRO || '', c.CIDADE || '', c.ESTADO || '', c.CEP || '', c.APELIDO || '', vendedor, obs,
      setor ? setor.CODIGO : 0, transacao]);
    const codigo = r.insertId;
    await u.inserir('principal', 'pro_orca', itens.map(([produto, unidade, quantidade, preco], i) => ({
      ORCAMENTO: codigo, SEQUENCIA: i + 1, PRODUTO: produto, UNIDADE: unidade, SETOR_ESTOQUE_ID: setor ? setor.CODIGO : 0, ITEM_UNID: 1, FATOR_QTDE: 1,
      FATOR_VAL: 1, QUANTIDADE: quantidade, QTDE_SEPARADA: quantidade, UNITARIO: preco, UNIT_ORIG: preco, PRECO_TABELA: preco, DESCONTO: 0, TOTAL_LIQ: arred(quantidade * preco), APROVADO: 'P',
    })));
    const valor = arred(total / qtdeParc);
    await u.inserir('principal', 'par_orca', Array.from({ length: qtdeParc }, (_, i) => ({
      ORCAMENTO: codigo, PARCELA: i + 1, VENCIMENTO: somaDias(cadastro, primeira + intervalo * i), TIPO_RECEB: RECEBIMENTO[forma], FATURADO: 'N',
      VALOR: i === qtdeParc - 1 ? arred(total - valor * (qtdeParc - 1)) : valor,
    })));
    const [vend] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'vend_orca')} WHERE ORCAMENTO = ?`, [codigo]);
    if (!vend.qtd) await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vendedor, SEQ: 1, COMISSIONADO: 'S' }]);
    if (aprovar && !(await finalizar(codigo, { indice: codigo - 1, forma, cadastro }))) {
      ctx.avisos.push(`Faturar vários pedidos: o registro ${chave} (código ${codigo}) não foi finalizado.`);
    }
    qtd++;
  }
  ctx.contagem['faturar vários pedidos'] = qtd;
  return qtd;
}

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    const qtd = await gerar(ctx, { novos: process.argv.includes('--novos') });
    console.log(`Faturar vários pedidos: ${qtd} registro(s) criado(s).`);
    const lista = await u.sql(`SELECT CODIGO, CLIENTE, SITUACAO, FORMA_PAGAMENTO, VENDEDOR, TOTAL_GERAL, OBSERVACOES FROM ${u.T('principal', 'cad_orca')} WHERE OBSERVACOES LIKE ? ORDER BY CODIGO`, [`${MARCA}%`]);
    lista.forEach((l) => console.log(`  ${l.CODIGO}  cliente ${l.CLIENTE}  ${l.SITUACAO}  forma ${l.FORMA_PAGAMENTO}  vendedor ${l.VENDEDOR}  ${l.TOTAL_GERAL}  ${l.OBSERVACOES}`));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
