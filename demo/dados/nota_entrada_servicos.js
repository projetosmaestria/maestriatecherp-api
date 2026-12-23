// Serviços na nota de entrada (docs/nota_entrada/06_servicos.md, 23/12/2026): transações FICTÍCIAS da empresa 1, copiadas
// da 72 (nota_entrada_pedido.js):
//   77  Serviços tomados: só serviços, com financeiro, e pede a natureza da base de crédito
//   78  Compra com instalação: produtos e serviços na mesma nota
// e dois pedidos de compra da Fixapro (fornecedor 11), marca demo:nota-servico em IDENTIFICACAO_INTERNA:
//   SV-2201  só serviços: manutenção predial (3 meses) e instalação elétrica (24 horas, com desconto)
//   SV-2208  produto e serviço: cimento e montagem de esquadrias
// Reexecutável.
//
// Uso: node demo/dados/nota_entrada_servicos.js [--limpar]     (rode depois de nota_entrada_pedido.js)
const u = require('./util');

const MARCA = 'demo:nota-servico';
const EMPRESA = 1;
const FORNECEDOR = 11;
const MODELO = 72;
const SETOR = 2;
const TRANSACOES = [
  { CODIGO: 77, NOME: 'Serviços tomados', PRODUTOS: 'N', SERVICOS: 'S', TRIBUT: 'S', GERA_FINANCEIRO: 'S', TOTAL_NF: 'A', INFORMAR_NATU_BASE_CREDITO_SPED: 'S', NATUREZA_BASE_CREDITO_SPED: '03' },
  { CODIGO: 78, NOME: 'Compra com instalação', PRODUTOS: 'S', SERVICOS: 'S', TRIBUT: 'S', GERA_FINANCEIRO: 'S', TOTAL_NF: 'A' },
];
const CODIGOS = TRANSACOES.map((t) => t.CODIGO);

// produtos e servicos: [descrição, quantidade, unitário, desconto]
const PEDIDOS = [
  { chave: 'servicos', numero: 'SV-2201', dias: -12, produtos: [], servicos: [['Manutenção predial (contrato mensal)', 3, 2400, 0], ['Instalação elétrica', 24, 110, 120]] },
  { chave: 'misto', numero: 'SV-2208', dias: -5, produtos: [['Cimento CP II-E 32 50 kg', 30, 37.2, 0]], servicos: [['Montagem de esquadrias', 6, 180, 0]] },
];

async function limpar() {
  const T = u.T;
  const notas = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE FILIAL = ? AND TRANSACAO IN (?) ORDER BY CODIGO DESC`, [EMPRESA, CODIGOS]);
  for (const n of notas) await u.api('DELETE', `/faturamentos/${n.c}`);
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ?`, [MARCA])).map((l) => l.c);
  if (pedidos.length) {
    const [nota] = await u.sql(`SELECT NF FROM ${T('principal', 'pedidos_nf')} WHERE COMP_VEND = 'C' AND PEDIDO IN (?) LIMIT 1`, [pedidos]);
    if (nota) throw new Error(`A nota ${nota.NF} usa um destes pedidos: exclua a nota antes.`);
    for (const tabela of ['pro_comp', 'ser_comp']) await u.sql(`DELETE FROM ${T('principal', tabela)} WHERE ORDEM IN (?)`, [pedidos]);
    await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [pedidos]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO IN (?)`, [EMPRESA, CODIGOS]);
}

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  await u.prepararApi();
  await limpar();
  const [modelo] = await u.sql(`SELECT * FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, MODELO]);
  if (!modelo) throw new Error('Transação 72 não encontrada: rode antes demo/dados/nota_entrada_pedido.js.');
  for (const dados of TRANSACOES) {
    const t = { ...modelo, ...dados };
    delete t.ID;
    await u.sql(`INSERT INTO ${T('principal', 'transacoes')} SET ?`, [t]);
  }
  const codigos = {};
  for (const p of PEDIDOS) {
    const soma = (l) => l.reduce((s, i) => s + i[1] * i[2], 0);
    const descontos = (l) => l.reduce((s, i) => s + i[3], 0);
    const r = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = ?, FORNECEDOR = ?, FORMA_PAGAMENTO = 3, QTDE_PGTO = 1, PRIMEIRO_PGTO = 28, INTERVALO_PGTO = 0,
        TOTAL_PRODUTOS = ?, DESC_PROD = ?, TOTAL_GERAL = ?, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = 3, SITUACAO = 'AI', SETOR = ?, SIT_SEPAR = 'N',
        FRETE = 'C', NUMERO_PEDIDO_FORNECEDOR = ?, OBSERVACOES = ?, OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`,
    [EMPRESA, FORNECEDOR, soma(p.produtos), descontos(p.produtos), soma(p.produtos) + soma(p.servicos) - descontos(p.produtos) - descontos(p.servicos),
      u.dia(p.dias), u.dia(p.dias), u.dia(p.dias + 15), SETOR, p.numero, Buffer.from(`Serviço combinado no pedido ${p.numero}.`, 'latin1'), MARCA]);
    codigos[p.chave] = r.insertId;
    for (const [i, [descricao, quantidade, unitario, desconto]] of p.produtos.entries()) {
      const [x] = await u.sql(`SELECT p.CODIGO, x.SIGLA FROM ${T('publico', 'cad_prod')} p JOIN ${T('publico', 'unid_prod')} x ON x.PRODUTO = p.CODIGO AND x.ITEM = 1 WHERE p.DESCRICAO = ? ORDER BY p.CODIGO LIMIT 1`, [descricao]);
      if (!x) throw new Error(`Produto não encontrado no demo: ${descricao}.`);
      await u.inserir('principal', 'pro_comp', [{ ORDEM: r.insertId, SEQUENCIA: i + 1, PRODUTO: x.CODIGO, UNIDADE: x.SIGLA, ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: quantidade, QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: unitario, DESCONTO: desconto, APROVADO: 'A' }]);
    }
    for (const [i, [descricao, quantidade, unitario, desconto]] of p.servicos.entries()) {
      const [x] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} WHERE APLICACAO = ? ORDER BY CODIGO LIMIT 1`, [descricao]);
      if (!x) throw new Error(`Serviço não encontrado no demo: ${descricao}.`);
      await u.inserir('principal', 'ser_comp', [{ ORDEM: r.insertId, SEQUENCIA: i + 1, SERVICO: x.CODIGO, QUANTIDADE: quantidade, QTDE_MOV: 0, QTDE_FATURADA: 0, UNITARIO: unitario, DESCONTO: desconto, APROVADO: 'A' }]);
    }
  }
  if (ctx.contagem) ctx.contagem['pedidos de compra com serviços para a nota de entrada'] = PEDIDOS.length;
  return codigos;
}

module.exports = { gerar, limpar, MARCA };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) { await u.prepararApi(); await limpar(); }
    else console.log(JSON.stringify(await gerar(), null, 1));
    await u.fechar();
  })().catch(async (e) => {
    console.error('FALHOU: ' + (e.stack || e.message));
    await u.fechar();
    process.exit(1);
  });
}
