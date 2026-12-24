// Vendas: mais ordens de serviço para o relatório de OS e o link de pagamento — vários estados, tipos de OS e situações
// (em aberto, aprovada, faturada em parte, faturada, baixada, reprovada e cancelada), com serviços e produtos; numa delas o
// técnico só está vinculado à OS (vend_orca), sem técnico de execução. Tudo fictício; as três OS de pedidos_venda.js ficam.
// Sozinho: node demo/dados/ordens_servico.js [--limpar]   (não precisa da API)
const u = require('./util');

const MARCA = 'Atendimento agendado com o cliente.';
// [cliente (UF), vendedor, técnico de execução, técnico vinculado, tipo de OS, dias, situação, status, serviços [código, qtde, unitário], produtos [código, unidade, qtde, unitário]]
const ORDENS = [
  ['SC', 2, 9, 0, 'Manutenção preventiva', 2, 'EA', 1, [[8, 1, 2400]], []],
  ['SP', 4, 0, 9, 'Visita técnica', 5, 'EA', 5, [[2, 3, 110]], [[17, 'UN', 4, 12.9]]],
  ['SP', 2, 9, 0, 'Instalação', 8, 'AI', 2, [[3, 2, 180]], [[33, 'UN', 1, 689]]],
  ['PR', 4, 9, 0, 'Manutenção corretiva', 9, 'FP', 7, [[1, 4, 95]], [[12, 'UN', 2, 64.9]]],
  ['RS', 5, 9, 0, 'Instalação', 11, 'FI', 9, [[3, 3, 180]], [[34, 'UN', 2, 159]]],
  ['PR', 2, 9, 0, 'Manutenção preventiva', 13, 'BM', 9, [[8, 1, 2400]], []],
  ['SC', 5, 0, 0, 'Visita técnica', 6, 'RE', 13, [[2, 1, 110]], []],
  ['PR', 4, 9, 0, 'Manutenção corretiva', 10, 'CA', 1, [[1, 2, 95]], []],
];
const arred = (v) => Math.round(v * 100) / 100;

async function limpar() {
  const T = u.T;
  const os = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE TIPO = '3' AND OBSERVACOES = ?`, [MARCA]);
  for (const { CODIGO } of os) {
    for (const t of ['pro_orca', 'ser_orca', 'par_orca', 'vend_orca']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO = ?`, [CODIGO]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO = ?`, [CODIGO]);
  }
}

async function gerar(ctx) {
  const T = u.T;
  const [{ qtd: jaTem }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_orca')} WHERE TIPO = '3' AND OBSERVACOES = ?`, [MARCA]);
  if (jaTem > 0) return 0;
  const tipos = Object.fromEntries((await u.sql(`SELECT CODIGO, TRIM(DESCRICAO) D FROM ${T('publico', 'tipos_os')}`)).map((t) => [t.D, t.CODIGO]));
  const [transacao] = await u.sql(`SELECT MIN(CODIGO) t FROM ${T('principal', 'transacoes')} WHERE TRIM(NOME) LIKE 'Venda%' AND FILIAL = 1`);
  let qtd = 0;
  for (const [i, [uf, vendedor, tecnico, vinculado, tipoOs, dias, situacao, status, servicos, produtos]] of ORDENS.entries()) {
    const clientes = await u.sql(`SELECT CODIGO, ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP FROM ${T('publico', 'cad_clie')} WHERE ESTADO = ? AND ATIVO = 'S' ORDER BY CODIGO LIMIT 6`, [uf]);
    const cli = clientes[i % clientes.length];
    if (!cli) continue;
    const cadastro = u.dia(-dias);
    const totalServicos = arred(servicos.reduce((s, [, q, v]) => s + q * v, 0));
    const totalProdutos = arred(produtos.reduce((s, [, , q, v]) => s + q * v, 0));
    const total = arred(totalServicos + totalProdutos);
    const pedido = ['AI', 'FP', 'FI', 'BM'].includes(situacao) ? u.dia(-dias + 1) : '0000-00-00';
    const faturado = (n, quantidade) => (['FI', 'BM'].includes(situacao) || (situacao === 'FP' && n === 0) ? quantidade : 0);
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '3', FILIAL = 1, CLIENTE = ?, VENDEDOR = ?, SITUACAO = ?, STATUS = ?, DATA_CADASTRO = ?,
        HORA_CADASTRO = '10:15:00', DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, DATA_PEDIDO = ?, DATA_APROV = ?, FORMA_PAGAMENTO = 2, QTDE_PARCELAS = 1, DIAS_PRIMEIRA = 30,
        TOTAL_PRODUTOS = ?, TOTAL_SERVICOS = ?, TOTAL_GERAL = ?, FRETE = 'S', ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?, ESTADO_CLI = ?, CEP_CLI = ?,
        EXT_INT_OS = 'E', TECNICO_ORCAMENTO_OS_ID = ?, TECNICO_EXECUCAO_OS_ID = ?, DATA_INICIO = ?, LIG_ID_USUARIO = ?, SIT_SEPAR = 'N', OBSERVACOES = ?, OBSERVACOES2 = '',
        TIPO_OS = ?, TRANSACAO = ?`,
    [cli.CODIGO, vendedor, situacao, status, cadastro, u.dia(-dias + 15), u.dia(-dias + 5), pedido, pedido, totalProdutos, totalServicos, total,
      cli.ENDERECO || '', cli.NUMERO || '', cli.BAIRRO || '', cli.CIDADE || '', cli.ESTADO || '', cli.CEP || '', tecnico, tecnico, cadastro, vendedor, MARCA,
      tipos[tipoOs] || 0, (transacao && transacao.t) || 0]);
    const codigo = r.insertId;
    if (servicos.length) {
      await u.inserir('principal', 'ser_orca', servicos.map(([servico, q, v], n) => ({ ORCAMENTO: codigo, SEQUENCIA: n + 1, SERVICO: servico, QUANTIDADE: q, QTDE_FATURADA: faturado(n, q),
        UNITARIO: v, UNIT_ORIG: v, PRECO_TABELA: v, CUSTO_MEDIO: arred(v * 0.4), ULT_CUSTO: arred(v * 0.4) })));
    }
    if (produtos.length) {
      await u.inserir('principal', 'pro_orca', produtos.map(([produto, unidade, q, v], n) => ({ ORCAMENTO: codigo, SEQUENCIA: n + 1, PRODUTO: produto, UNIDADE: unidade, ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1,
        QUANTIDADE: q, QTDE_FATURADA: ['FI', 'BM'].includes(situacao) ? q : 0, UNITARIO: v, UNIT_ORIG: v, PRECO_TABELA: v, TOTAL_LIQ: arred(q * v), APROVADO: 'P' })));
    }
    await u.inserir('principal', 'par_orca', [{ ORCAMENTO: codigo, PARCELA: 1, VENCIMENTO: u.dia(-dias + 30), TIPO_RECEB: 2, FATURADO: ['FI', 'BM'].includes(situacao) ? 'S' : 'N', VALOR: total }]);
    if (vinculado) await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vinculado, SEQ: 1 }]);
    qtd++;
  }
  if (ctx && ctx.contagem) ctx.contagem['Ordens de serviço para o relatório'] = qtd;
  return qtd;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    console.log('ordens de serviço:', await gerar(), 'geradas');
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
