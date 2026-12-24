// Contábil > Balanço patrimonial: dados fictícios da empresa 31 (prints da wiki e da novidade). O exercício anterior
// está encerrado, com o lucro transferido e os saldos gravados; o atual está em aberto, com lançamentos todo mês. A
// conta "Reserva legal" fica de propósito com o tipo Passivo, para aparecer em "Conferir o plano".
// Reexecutável: competências, lotes e saldos da empresa 31 são recriados.
const u = require('./util');

const FILIAL = 31;
const CONTAS = [
  // código, código contábil, nome, analítica/sintética, tipo, natureza
  [9151, '2.4', 'Patrimônio líquido', 'S', 'L', 'C'],
  [9152, '2.4.01', 'Capital social', 'A', 'L', 'C'],
  [9153, '2.4.02', 'Lucros ou prejuízos acumulados', 'A', 'L', 'C'],
  [9161, '1.1.50', 'Clientes', 'S', 'A', 'D'],
  [9162, '1.1.50.01', 'Clientes nacionais', 'A', 'A', 'D'],
  [9163, '1.1.50.02', '(-) Perdas estimadas com clientes', 'A', 'A', 'C'],
  [9164, '1.1.60', 'Estoques', 'S', 'A', 'D'],
  [9165, '1.1.60.01', 'Mercadorias para revenda', 'A', 'A', 'D'],
  [9166, '1.2', 'Ativo não circulante', 'S', 'A', 'D'],
  [9167, '1.2.4', 'Imobilizado', 'S', 'A', 'D'],
  [9168, '1.2.4.01', 'Veículos e equipamentos', 'A', 'A', 'D'],
  [9169, '1.2.4.02', '(-) Depreciação acumulada', 'A', 'A', 'C'],
  [9170, '2.2', 'Passivo não circulante', 'S', 'P', 'C'],
  [9171, '2.2.1', 'Empréstimos e financiamentos', 'S', 'P', 'C'],
  [9172, '2.2.1.01', 'Financiamento bancário', 'A', 'P', 'C'],
  [9173, '2.2.9.01', 'Reserva legal', 'A', 'P', 'C'],
  [9174, '3.1.90', 'Depreciação', 'A', 'R', 'D'],
  [9175, '3.1.91', 'Perdas estimadas com clientes', 'A', 'R', 'D'],
  // Usadas também pelo DRE contábil (dados/dre_contabil.js)
  [9176, '3.1.92', 'Comissões sobre vendas', 'A', 'R', 'D'],
  [9177, '3.1.93', 'Juros de financiamento', 'A', 'R', 'D'],
  [9178, '7.1.50', 'Impostos sobre vendas', 'A', 'R', 'D'],
  [9179, '7.1.60', 'Rendimentos de aplicações', 'A', 'R', 'C'],
];
const [BANCO, FORNECEDORES, CAPITAL, LUCROS] = [9005, 9013, 9152, 9153];
const [CLIENTES, PERDAS, ESTOQUE, IMOBILIZADO, DEPRECIACAO, FINANCIAMENTO] = [9162, 9163, 9165, 9168, 9169, 9172];
const [VENDAS, CUSTO, ALUGUEL, DESP_DEPRECIACAO, DESP_PERDAS] = [9145, 9146, 9023, 9174, 9175];
const [COMISSOES, JUROS, IMPOSTOS, RENDIMENTOS] = [9176, 9177, 9178, 9179];
const RESULTADO = [VENDAS, CUSTO, ALUGUEL, DESP_DEPRECIACAO, DESP_PERDAS, COMISSOES, JUROS, IMPOSTOS, RENDIMENTOS];

async function gerar(ctx) {
  const T = (t) => u.T('principal', t);
  const existentes = new Set((await u.sql(`SELECT CODIGO c FROM ${T('plano_contabil')}`)).map((c) => Number(c.c)));
  if ([BANCO, FORNECEDORES, VENDAS, CUSTO, ALUGUEL].some((c) => !existentes.has(c))) {
    ctx.avisos.push('Balanço patrimonial: faltam contas no plano contábil demo.');
    return;
  }
  const hoje = u.dia(0);
  for (const [CODIGO, COD_CONTABIL, NOME, ANA_SIN, TIPO_CONTA, DEB_CRE] of CONTAS.filter((c) => !existentes.has(c[0]))) {
    await u.inserir('principal', 'plano_contabil', [{ CODIGO, COD_CONTABIL, NOME, ANA_SIN, TIPO_CONTA, DEB_CRE, NIVEL: COD_CONTABIL.split('.').length, DATA_CADASTRO: hoje }]);
  }
  await u.sql(`DELETE FROM ${T('contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (SELECT ID_LOTE FROM ${T('contabil_lote')} WHERE FILIAL = ?)`, [FILIAL]);
  for (const t of ['contabil_lote', 'contabil_saldos', 'contabil_competencia']) await u.sql(`DELETE FROM ${T(t)} WHERE FILIAL = ?`, [FILIAL]);

  const saldos = new Map(); // conta -> centavos, crédito positivo
  const lote = async (ano, mes, status, historico, tipo, linhas) => {
    const [c] = await u.sql(`SELECT CODIGO id FROM ${T('contabil_competencia')} WHERE FILIAL = ? AND EXERCICIO = ? AND COMPETENCIA = ?`, [FILIAL, ano, mes]);
    const id = c ? c.id : await u.inserir('principal', 'contabil_competencia', [{ FILIAL, EXERCICIO: ano, COMPETENCIA: mes, STATUS: status, DATA_CADASTRO: hoje }]);
    const data = `${ano}-${String(mes).padStart(2, '0')}-20`;
    const l = await u.inserir('principal', 'contabil_lote', [{
      FILIAL, EXERCICIO: ano, COMPETENCIA: mes, DATA_LANCAMENTO: data, DATA_CADASTRO: data, DATA_ALTERACAO: data, LIG_ID_COMPETENCIA: id,
      TOTAL_LOTE: linhas.reduce((s, x) => s + x[2], 0), STATUS: status, HISTORICO: historico, MODULO: 'M',
    }]);
    await u.inserir('principal', 'contabil_lote_mvto', linhas.map(([debito, credito, valor, texto]) => ({
      LIG_ID_LOTE: l, EXERCICIO: ano, COMPETENCIA: mes, DEB_CRE: 'D', LIG_ID_DEBITO: debito, LIG_ID_CREDITO: credito, VALOR: valor, HISTORICO: texto || historico, STATUS: status, TIPO_LANCAMENTO: tipo,
    })));
    for (const [d, cr, v] of linhas) for (const [conta, x] of [[d, -v], [cr, v]]) saldos.set(conta, (saldos.get(conta) || 0) + Math.round(x * 100));
  };

  const [ano, mes] = hoje.split('-').map(Number);
  await lote(ano - 1, 12, 'E', 'Movimento do exercício', 'D', [
    [BANCO, CAPITAL, 200000, 'Capital social integralizado'], [BANCO, FINANCIAMENTO, 90000, 'Financiamento de veículos'],
    [IMOBILIZADO, BANCO, 120000, 'Compra de veículos e equipamentos'], [ESTOQUE, FORNECEDORES, 210000, 'Compra de mercadorias'],
    [CLIENTES, VENDAS, 264500, 'Vendas a prazo'], [BANCO, CLIENTES, 198300, 'Recebimento de clientes'], [CUSTO, ESTOQUE, 138700, 'Custo das vendas'],
    [FORNECEDORES, BANCO, 156000, 'Pagamento a fornecedores'], [ALUGUEL, BANCO, 42000, 'Aluguel do exercício'],
    [DESP_DEPRECIACAO, DEPRECIACAO, 12000, 'Depreciação do exercício'],
    [IMPOSTOS, BANCO, 23800, 'Impostos sobre as vendas'], [COMISSOES, BANCO, 7900, 'Comissões do exercício'],
    [JUROS, BANCO, 9600, 'Juros do financiamento'], [BANCO, RENDIMENTOS, 1450, 'Rendimento de aplicação'],
  ]);
  await lote(ano - 1, 12, 'E', 'Encerramento do exercício', 'E', RESULTADO.filter((c) => saldos.get(c)).map((c) => {
    const v = saldos.get(c) / 100;
    return v > 0 ? [c, LUCROS, v] : [LUCROS, c, -v];
  }));
  await u.inserir('principal', 'contabil_saldos', [...saldos].filter(([c]) => !RESULTADO.includes(c)).map(([conta, v]) => ({
    FILIAL, LIG_ID_CONTA: conta, EXERCICIO: ano - 1, COMPETENCIA: 12, SALDO: Math.abs(v) / 100, DEBCRE: v >= 0 ? 'C' : 'D', STATUS: 'E',
  })));

  for (let m = 1; m <= mes; m += 1) {
    await lote(ano, m, 'A', 'Movimento do mês', 'D', [
      [CLIENTES, VENDAS, 31200 + m * 640.35, 'Vendas a prazo'], [BANCO, CLIENTES, 29800 + m * 410.2, 'Recebimento de clientes'],
      [CUSTO, ESTOQUE, 16900 + m * 280, 'Custo das vendas'], [ESTOQUE, FORNECEDORES, 17800 + m * 150, 'Compra de mercadorias'],
      [FORNECEDORES, BANCO, 18400, 'Pagamento a fornecedores'], [ALUGUEL, BANCO, 3800, 'Aluguel do mês'],
      [FINANCIAMENTO, BANCO, 2500, 'Parcela do financiamento'], [DESP_DEPRECIACAO, DEPRECIACAO, 1000, 'Depreciação do mês'],
      [IMPOSTOS, BANCO, 2800 + m * 57.6, 'Impostos sobre as vendas'], [COMISSOES, BANCO, 930 + m * 19.2, 'Comissões do mês'],
      [JUROS, BANCO, 760 - m * 15, 'Juros do financiamento'], [BANCO, RENDIMENTOS, 140 + m * 8.5, 'Rendimento de aplicação'],
      ...(m === mes ? [[DESP_PERDAS, PERDAS, 1850, 'Perdas estimadas com clientes']] : []),
    ]);
  }
  ctx.contagem['Balanço patrimonial: competências'] = mes + 1;
}

module.exports = { gerar };
