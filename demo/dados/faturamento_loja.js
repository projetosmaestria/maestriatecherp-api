// Imobiliária > Faturamento de loja: locações fictícias com faturamento mínimo e % sobre o faturamento (gravadas por
// SQL: o demo ainda não gera locações) e o faturamento informado pelas lojas, lançado pela API (para o histórico ter
// inclusões e alterações reais). Cobre os casos que a tela mostra:
//   - locação 1 (duas lojas, 13º dobrado no contrato): meses faturados (ordem fechada), um mês em prévia, o mês atual
//     em aberto, janeiro com o 13º dobrado, um lançamento alterado e um que soma na base do IR;
//   - locação 2 (uma loja, 13º simples): um mês acima do mínimo e um abaixo (valor calculado zero);
//   - locação 3: inativa (não recebe lançamentos novos).
// Roda depois de imobiliaria.js (imóveis "Loja Demo"/"Sala Demo" da empresa 1). Reexecutável: as locações e os
// faturamentos das lojas demo são recriados.
const u = require('./util');

const LOCACOES = [
  { imoveis: ['Loja Demo 101', 'Loja Demo 102'], minimo: 60000, perc: 6, decimo: 'D', ativa: true, total: 9800 },
  { imoveis: ['Loja Demo 103'], minimo: 40000, perc: 5, decimo: 'S', ativa: true, total: 4200 },
  { imoveis: ['Sala Demo 201'], minimo: 25000, perc: 4, decimo: 'S', ativa: false, total: 2100 },
];

/** Primeiro dia de um mês relativo ao atual (0 = este mês), no formato AAAA-MM-DD, no dia indicado. */
function noMes(deslocamento, diaDoMes = 5) {
  const base = new Date(`${u.dia(0)}T12:00:00`);
  const d = new Date(base.getFullYear(), base.getMonth() + deslocamento, diaDoMes, 12);
  return d.toLocaleDateString('sv-SE');
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'locacao_faturloja')) || !(await u.existeTabela('principal', 'locacoes'))) {
    ctx.avisos.push('Faturamento de loja: o banco demo não tem as tabelas de locação.');
    return;
  }
  const boxes = await u.sql(`SELECT ID_BOX id, NUMERO numero FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Loja Demo %' OR NUMERO LIKE 'Sala Demo %'`);
  const idBox = Object.fromEntries(boxes.map((b) => [b.numero, b.id]));
  // Locatários: clientes pessoa jurídica da base (lojas; o CNPJ fica na coluna CPF)
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CHAR_LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(CPF, ''), '.', ''), '/', ''), '-', '')) = 14
    ORDER BY CODIGO LIMIT 3`)).map((c) => c.CODIGO);
  if (clientes.length < 3) clientes.push(...(await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 3`)).map((c) => c.CODIGO));

  // Recria as locações das lojas demo (com os faturamentos, ordens e imóveis delas)
  const antigas = (await u.sql(`SELECT DISTINCT li.LIG_ID_LOCACAO l FROM ${T('principal', 'locacao_imoveis')} li WHERE li.TIPO_IMOVEL = 'B' AND li.LIG_ID_IMOVEL IN (?)`,
    [Object.values(idBox).length ? Object.values(idBox) : [0]])).map((r) => r.l);
  if (antigas.length) {
    await u.sql(`DELETE FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE DESCRICAO LIKE 'Demo - %'`);
    await u.sql(`DELETE FROM ${T('principal', 'locacao_faturloja')} WHERE LIG_ID_LOCACAO IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'locacao_imoveis')} WHERE LIG_ID_LOCACAO IN (?)`, [antigas]);
    await u.sql(`DELETE FROM ${T('principal', 'locacoes')} WHERE ID_LOCACAO IN (?)`, [antigas]);
  }

  const locacoes = [];
  for (const [i, l] of LOCACOES.entries()) {
    const id = await u.inserir('principal', 'locacoes', [{
      LIG_ID_FILIAL: 1, LIG_ID_LOCATARIO: clientes[i % clientes.length], TOTAL_LOCACAO: l.total, ATIVO: l.ativa ? 'True' : 'False',
      DATA_VIGENCIA_INICIAL: noMes(-14, 1), DATA_VIGENCIA_FINAL: noMes(22, 28), DIA_VENCIMENTO: 10, QTDE_PARCELAS: 36,
      VALOR_MINIMO_FATUR: l.minimo, PERC_FATUR: l.perc, FATUR_LOJA_DECIMO: l.decimo, DATA_APROVACAO: noMes(-14, 1),
      DATA_CADASTRO: noMes(-15, 20), DATA_ALTERACAO: noMes(-15, 20),
    }]);
    await u.inserir('principal', 'locacao_imoveis', l.imoveis.filter((n) => idBox[n]).map((n) => ({
      LIG_ID_LOCACAO: id, LIG_ID_IMOVEL: idBox[n], TIPO_IMOVEL: 'B', VALOR_LOCACAO: Math.round(l.total / l.imoveis.length), MENSAL_ANUAL: 'M',
    })));
    locacoes.push({ ...l, id });
  }
  const [l1, l2] = locacoes;
  const imovel = (n) => ({ imovel: idBox[n], tipo_imovel: 'B' });

  // Faturamento informado pelas lojas, pela API (cálculo do excedente feito por ela)
  const lancar = async (locacao, data, itens, dobrado = 'N') => {
    const r = await u.api('POST', '/locacao_faturloja/', { locacao: locacao.id, data_refer: data, calcular_dobrado: dobrado, itens, confirmar_duplicidade: 'S' });
    return r.registros || [];
  };
  const meses = [];
  // Locação 1: quatro meses anteriores, o atual e janeiro (13º dobrado)
  for (const [mes, v101, v102] of [[-4, 98500.4, 71230], [-3, 104320.15, 69800.5], [-2, 87650, 58400], [-1, 112480.9, 76315.25], [0, 95210.6, 64980]]) {
    meses.push({ mes, codigos: await lancar(l1, noMes(mes), [
      { ...imovel('Loja Demo 101'), valor_fatur: v101, repassar: 'S' },
      { ...imovel('Loja Demo 102'), valor_fatur: v102, repassar: 'N' },
    ]) });
  }
  const janeiro = `${noMes(0).slice(0, 4)}-01-08`;
  if (janeiro < noMes(0)) {
    await lancar(l1, janeiro, [{ ...imovel('Loja Demo 101'), valor_fatur: 186940.3, repassar: 'S' }, { ...imovel('Loja Demo 102'), valor_fatur: 121780, repassar: 'N' }], 'S');
  }
  // Locação 2: um mês acima do mínimo e o atual abaixo (valor calculado zero)
  await lancar(l2, noMes(-1, 6), [{ ...imovel('Loja Demo 103'), valor_fatur: 52340.8, repassar: 'N' }]);
  const abaixo = await lancar(l2, noMes(0, 6), [{ ...imovel('Loja Demo 103'), valor_fatur: 36120, repassar: 'N' }]);

  // Alteração (histórico): o faturamento do mês atual da loja 102 foi corrigido
  const atual = meses.find((m) => m.mes === 0);
  if (atual && atual.codigos[1]) {
    await u.api('PUT', `/locacao_faturloja/${atual.codigos[1]}`, {
      locacao: l1.id, ...imovel('Loja Demo 102'), data_refer: noMes(0), valor_fatur: 66480, calcular_dobrado: 'N', repassar: 'S', soma_base_ir: 'N',
    });
  }
  // Somar na base do IR (Mais ações) no mês anterior da loja 101
  const anterior = meses.find((m) => m.mes === -1);
  if (anterior && anterior.codigos[0]) await u.api('POST', `/locacao_faturloja/${anterior.codigos[0]}/somar_base_ir`, {});

  // Ordens de aluguel (pelo desktop): meses -4 a -2 faturados e o mês -1 em prévia
  for (const m of meses.filter((x) => x.mes < 0)) {
    const previa = m.mes === -1;
    const idOrdem = await u.inserir('principal', 'ordens_locacao_parcelas', [{
      DESCRICAO: `Demo - Aluguéis ${noMes(m.mes).slice(5, 7)}/${noMes(m.mes).slice(0, 4)}`, LIG_ID_FILIAL: 1, SITUACAO: previa ? 'P' : 'F',
      VENCIMENTO_INICIAL: noMes(m.mes + 1, 1), VENCIMENTO_FINAL: noMes(m.mes + 1, 28), CONSIDERAR_FATURLOJA: 'S', CONSIDERAR_PARCELAS: 'S',
      DATA_REFER_FATUR: noMes(m.mes, 28), DATA_FATURAMENTO: previa ? null : noMes(m.mes + 1, 2), DATA_CADASTRO: noMes(m.mes + 1, 1), DATA_ALTERACAO: noMes(m.mes + 1, 2),
    }]);
    if (m.codigos.length) {
      await u.sql(`UPDATE ${T('principal', 'locacao_faturloja')} SET SITUACAO = ?, SITUACAO_REPASSE = ?, LIG_ID_ORDEM = ? WHERE ID_CONTROLE IN (?)`,
        [previa ? 'P' : 'F', previa ? 'A' : 'F', idOrdem, m.codigos]);
    }
  }

  const [qtd] = await u.sql(`SELECT COUNT(*) n FROM ${T('principal', 'locacao_faturloja')} WHERE LIG_ID_LOCACAO IN (?)`, [locacoes.map((l) => l.id)]);
  ctx.contagem['Faturamento de loja'] = qtd.n;
  if (!abaixo.length) ctx.avisos.push('Faturamento de loja: o lançamento abaixo do mínimo não foi gravado.');
}

module.exports = { gerar };
