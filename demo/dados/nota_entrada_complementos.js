// Complementos da nota de entrada (docs/nota_entrada/07_complementos.md, 23/12/2026): pedido de compra FICTÍCIO da Norte
// Paraná (fornecedor 6), empresa 1, marca demo:nota-complementos em IDENTIFICACAO_INTERNA:
//   NP-5230  dois itens com complemento, duas parcelas e rateio de 70% e 30% (plano financeiro e centro de custo)
// Usa a transação 72 (nota_entrada_pedido.js). Reexecutável.
//
// Uso: node demo/dados/nota_entrada_complementos.js [--limpar]     (rode depois de nota_entrada_pedido.js)
const u = require('./util');

const MARCA = 'demo:nota-complementos';
const NUMERO = 'NP-5230';
const EMPRESA = 1;
const FORNECEDOR = 6;
const ITENS = [['Cimento CP II-E 32 50 kg', 20, 37, 'Paletizado, entrega no depósito'], ['Prego 17 x 27 com cabeça', 24, 18.5, 'Embalagem de 1 kg']];
// plano financeiro, centro de custo e percentual
const RATEIO = [['Compra de mercadorias para revenda', 'Loja', 70], ['Equipamentos do depósito', 'Depósito', 30]];
const PARCELAS = 2;
const r2 = (v) => Math.round(v * 100) / 100;

async function limpar() {
  const T = u.T;
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_comp')} WHERE IDENTIFICACAO_INTERNA = ?`, [MARCA])).map((l) => l.c);
  if (!pedidos.length) return;
  const [nota] = await u.sql(`SELECT NF FROM ${T('principal', 'pedidos_nf')} WHERE COMP_VEND = 'C' AND PEDIDO IN (?) LIMIT 1`, [pedidos]);
  if (nota) throw new Error(`A nota ${nota.NF} usa este pedido: exclua a nota antes.`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_rateio')} WHERE ORDEM_COMPRA_ID IN (?) AND PAGAR_ID = 0 AND RECEBER_ID = 0 AND FATURA_ID = 0`, [pedidos]);
  for (const tabela of ['par_comp', 'pro_comp']) await u.sql(`DELETE FROM ${T('principal', tabela)} WHERE ORDEM IN (?)`, [pedidos]);
  await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [pedidos]);
}

async function codigo(tabela, nome) {
  const [x] = await u.sql(`SELECT CODIGO FROM ${u.T('principal', tabela)} WHERE NOME = ? ORDER BY CODIGO LIMIT 1`, [nome]);
  if (!x) throw new Error(`Não encontrado no demo: ${nome}.`);
  return x.CODIGO;
}

async function gerar(ctx = { contagem: {} }) {
  const T = u.T;
  await limpar();
  const total = r2(ITENS.reduce((s, [, q, v]) => s + q * v, 0));
  const { insertId: ordem } = await u.sql(`INSERT INTO ${T('principal', 'cad_comp')} SET FILIAL = ?, FORNECEDOR = ?, FORMA_PAGAMENTO = 3, QTDE_PGTO = 2, PRIMEIRO_PGTO = 28, INTERVALO_PGTO = 30,
      TOTAL_PRODUTOS = ?, DESC_PROD = 0, TOTAL_GERAL = ?, DATA_CADASTRO = ?, DATA_PEDIDO = ?, DATA_RECEB = ?, COMPRADOR = 3, SITUACAO = 'AI', SETOR = 2, SIT_SEPAR = 'N',
      FRETE = 'C', NUMERO_PEDIDO_FORNECEDOR = ?, OBSERVACOES = '', OBSERVACOES2 = '', IDENTIFICACAO_INTERNA = ?`,
  [EMPRESA, FORNECEDOR, total, total, u.dia(-6), u.dia(-6), u.dia(9), NUMERO, MARCA]);
  for (const [i, [descricao, quantidade, unitario, complemento]] of ITENS.entries()) {
    const [x] = await u.sql(`SELECT p.CODIGO, x.SIGLA FROM ${T('publico', 'cad_prod')} p JOIN ${T('publico', 'unid_prod')} x ON x.PRODUTO = p.CODIGO AND x.ITEM = 1 WHERE p.DESCRICAO = ? ORDER BY p.CODIGO LIMIT 1`, [descricao]);
    if (!x) throw new Error(`Produto não encontrado no demo: ${descricao}.`);
    await u.inserir('principal', 'pro_comp', [{ ORDEM: ordem, SEQUENCIA: i + 1, PRODUTO: x.CODIGO, UNIDADE: x.SIGLA, ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: quantidade, QTDE_MOV: 0, QTDE_SEPARADA: 0, UNITARIO: unitario, DESCONTO: 0, APROVADO: 'A', COMPLEMENTO: complemento }]);
  }
  const [tipo] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE CODIGO > 0 ORDER BY CODIGO LIMIT 1`);
  const partes = [];
  for (const [plano, centro, percentual] of RATEIO) partes.push({ plano: await codigo('plano_financeiro', plano), centro: await codigo('centro_custo', centro), percentual });
  for (let p = 1; p <= PARCELAS; p++) {
    const valor = p < PARCELAS ? r2(total / PARCELAS) : r2(total - r2(total / PARCELAS) * (PARCELAS - 1));
    await u.sql(`INSERT INTO ${T('principal', 'par_comp')} SET ORDEM = ?, PARCELA = ?, VENCIMENTO = ?, VALOR = ?, TIPO_RECEB = ?`, [ordem, p, u.dia(28 + 30 * (p - 1)), valor, tipo.CODIGO]);
    let resto = valor;
    for (const [i, x] of partes.entries()) {
      const parte = i === partes.length - 1 ? r2(resto) : r2((valor * x.percentual) / 100);
      resto -= parte;
      await u.sql(`INSERT INTO ${T('financeiro', 'ct_rateio')} SET ORDEM_COMPRA_ID = ?, PAGAR_ID = 0, RECEBER_ID = 0, FATURA_ID = 0, PARCELA_PAGAR = ?, PLANO_ID = ?, CENTROCUSTO_ID = ?, PROJETO_ID = 0, ATIVIDADE_ID = 0,
          VALOR = ?, BASE_CALCULO = ?, PERCENTUAL = ?, USUARIO_ID = 1`, [ordem, p, x.plano, x.centro, parte, valor, x.percentual]);
    }
  }
  if (ctx.contagem) ctx.contagem['pedido de compra rateado para a nota de entrada'] = 1;
  return { pedido: ordem };
}

module.exports = { gerar, limpar, MARCA };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    else console.log(JSON.stringify(await gerar(), null, 1));
    await u.fechar();
  })().catch(async (e) => {
    console.error('FALHOU: ' + (e.stack || e.message));
    await u.fechar();
    process.exit(1);
  });
}
