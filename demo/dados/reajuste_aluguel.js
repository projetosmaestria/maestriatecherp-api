// Imobiliária > Reajuste anual de aluguel: índices, lojas e contratos fictícios com o aniversário (início da vigência)
// no mês atual e no anterior (gravados por SQL: o demo ainda não gera locações) e os reajustes, criados pela API (para
// o histórico ter inclusões e alterações reais). Cobre o que a tela mostra:
//   - índice "IGP-M (demo)" e "IPCA (demo)" com os 12 meses da variação (a tela soma a variação acumulada);
//   - empresa 1, aniversário neste mês e índice IGP-M: três contratos que entram no reajuste (um com duas lojas, um
//     desconto de 10% numa delas e faturamento mínimo), um que começou neste mês (fica de fora), um com outro índice e
//     um inativo (não aparecem);
//   - reajuste deste mês em prévia (parcelas calculadas), alterado depois de incluído;
//   - reajuste do mês passado da empresa 2, em aberto;
//   - reajuste definitivo do ano passado (histórico, gravado por SQL).
// Roda depois de imobiliaria.js e empresas.js. Reexecutável: as lojas "Loja Demo 5xx", os contratos, os índices demo e
// os reajustes "Demo - ..." são recriados.
const u = require('./util');

const IMOVEIS = ['Loja Demo 501', 'Loja Demo 502', 'Loja Demo 503', 'Loja Demo 504', 'Loja Demo 505', 'Loja Demo 506', 'Loja Demo 507', 'Loja Demo 508'];
// IGP-M e IPCA fictícios dos 12 meses anteriores (%)
const MESES_IGPM = [0.38, 0.27, 0.41, 0.52, 0.19, 0.33, 0.46, 0.28, 0.35, 0.22, 0.31, 0.4];
const MESES_IPCA = [0.31, 0.29, 0.36, 0.42, 0.27, 0.3, 0.38, 0.33, 0.28, 0.25, 0.32, 0.35];

/** AAAA-MM-DD de um mês relativo ao atual (0 = este mês), no dia indicado. */
function noMes(deslocamento, diaDoMes = 1) {
  const base = new Date(`${u.dia(0)}T12:00:00`);
  const d = new Date(base.getFullYear(), base.getMonth() + deslocamento, diaDoMes, 12);
  return d.toLocaleDateString('sv-SE');
}
const fimDoMes = (deslocamento) => noMes(deslocamento + 1, 0);

async function apagarReajustes(T, condicao) {
  const ids = (await u.sql(`SELECT ID_REAJUSTE id FROM ${T('principal', 'reajuste_aluguel')} WHERE ${condicao}`)).map((r) => r.id);
  if (!ids.length) return;
  for (const t of ['mvto_reajustesparcelas', 'mvto_reajustefaturloja', 'mvto_reajustes', 'reajuste_aluguel_filtro']) {
    await u.sql(`DELETE FROM ${T('principal', t)} WHERE LIG_ID_REAJUSTE IN (?)`, [ids]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'reajuste_aluguel')} WHERE ID_REAJUSTE IN (?)`, [ids]);
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'reajuste_aluguel')) || !(await u.existeTabela('financeiro', 'indice_financeiro'))) {
    ctx.avisos.push('Reajuste de aluguel: o banco demo não tem as tabelas do reajuste ou do índice financeiro.');
    return;
  }

  // ---- limpeza (reexecução)
  const antigos = (await u.sql(`SELECT ID_BOX id FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Loja Demo 5%'`)).map((b) => b.id);
  if (antigos.length) {
    const locs = (await u.sql(`SELECT DISTINCT LIG_ID_LOCACAO l FROM ${T('principal', 'locacao_imoveis')} WHERE TIPO_IMOVEL = 'B' AND LIG_ID_IMOVEL IN (?)`, [antigos])).map((r) => r.l);
    if (locs.length) {
      await apagarReajustes(T, `ID_REAJUSTE IN (SELECT LIG_ID_REAJUSTE FROM ${T('principal', 'mvto_reajustes')} WHERE LIG_ID_LOCACAO IN (${locs.map(Number).join(',')}))`);
      for (const t of ['locacao_parcelas', 'locacao_decimo', 'locacao_descontos', 'locacao_imoveis', 'locacao_auditoria']) {
        await u.sql(`DELETE FROM ${T('principal', t)} WHERE LIG_ID_LOCACAO IN (?)`, [locs]);
      }
      await u.sql(`DELETE FROM ${T('principal', 'locacoes')} WHERE ID_LOCACAO IN (?)`, [locs]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE ID_BOX IN (?)`, [antigos]);
  }
  await apagarReajustes(T, "OBSERVACAO LIKE 'Demo - %' AND OBSERVACAO <> 'Demo - reajuste anual'");
  const indicesAntigos = (await u.sql(`SELECT ID id FROM ${T('financeiro', 'indice_financeiro')} WHERE DESCRICAO IN ('IGP-M (demo)', 'IPCA (demo)')`)).map((i) => i.id);
  if (indicesAntigos.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'item_indice_financeiro')} WHERE INDICE_FINANCEIRO_ID IN (?)`, [indicesAntigos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'indice_financeiro')} WHERE ID IN (?)`, [indicesAntigos]);
  }

  // ---- índices com os 12 meses anteriores
  const indice = {};
  for (const [nome, meses] of [['IGP-M (demo)', MESES_IGPM], ['IPCA (demo)', MESES_IPCA]]) {
    indice[nome] = await u.inserir('financeiro', 'indice_financeiro', [{ DESCRICAO: nome, DATA_CADASTRO: u.dia(-800), ATIVO: -1 }]);
    await u.inserir('financeiro', 'item_indice_financeiro', meses.map((valor, i) => ({
      MES_REFERENCIA: noMes(i - 12, 1), VALOR: valor, INDICE_FINANCEIRO_ID: indice[nome],
    })));
  }
  const igpm = indice['IGP-M (demo)'];
  const ipca = indice['IPCA (demo)'];

  // ---- lojas
  const [tipo] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = 1 ORDER BY ID_TIPO LIMIT 1`);
  await u.inserir('principal', 'boxes', IMOVEIS.map((numero) => ({
    NUMERO: numero, LIG_ID_FILIAL: numero === 'Loja Demo 508' ? 2 : 1, LIG_ID_TIPOADMIN: tipo ? tipo.ID_TIPO : 0,
    ENDERECO_END: 'Rua das Palmeiras', NUMERO_END: '850', DATA_CADASTRO: u.dia(-1300),
  })));
  const idBox = Object.fromEntries((await u.sql(`SELECT ID_BOX id, NUMERO numero FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Loja Demo 5%'`)).map((b) => [b.numero, b.id]));

  // ---- locatários: clientes pessoa jurídica (o CNPJ fica na coluna CPF), do meio da lista para não repetir os outros geradores
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CHAR_LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(CPF, ''), '.', ''), '/', ''), '-', '')) = 14
    ORDER BY CODIGO LIMIT 7 OFFSET 3`)).map((c) => c.CODIGO);
  if (clientes.length < 7) clientes.push(...(await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO DESC LIMIT 7`)).map((c) => c.CODIGO));

  // [lojas e valores, empresa, início (meses atrás, no aniversário), índice, ativo, faturamento mínimo]
  const CONTRATOS = [
    { lojas: [['Loja Demo 501', 3200], ['Loja Demo 502', 2850]], filial: 1, inicio: -24, indice: igpm, ativo: true, minimo: 48000, desconto: 'Loja Demo 502' },
    { lojas: [['Loja Demo 503', 4500]], filial: 1, inicio: -12, indice: igpm, ativo: true, minimo: 0 },
    { lojas: [['Loja Demo 504', 6100]], filial: 1, inicio: -36, indice: igpm, ativo: true, minimo: 0 },
    { lojas: [['Loja Demo 505', 2700]], filial: 1, inicio: 0, indice: igpm, ativo: true, minimo: 0 }, // começou neste mês: fica de fora
    { lojas: [['Loja Demo 506', 3900]], filial: 1, inicio: -12, indice: ipca, ativo: true, minimo: 0 }, // outro índice
    { lojas: [['Loja Demo 507', 2400]], filial: 1, inicio: -24, indice: igpm, ativo: false, minimo: 0 }, // inativo
    { lojas: [['Loja Demo 508', 5200]], filial: 2, inicio: -13, indice: igpm, ativo: true, minimo: 0 }, // empresa 2, aniversário no mês passado
  ];
  const locacoes = [];
  for (const [i, c] of CONTRATOS.entries()) {
    const total = c.lojas.reduce((s, [, v]) => s + v, 0);
    const id = await u.inserir('principal', 'locacoes', [{
      LIG_ID_FILIAL: c.filial, LIG_ID_LOCATARIO: clientes[i % clientes.length], TOTAL_LOCACAO: total, ATIVO: c.ativo ? 'True' : 'False',
      DATA_VIGENCIA_INICIAL: noMes(c.inicio, 1), DATA_VIGENCIA_FINAL: fimDoMes(c.inicio + 47), DIA_VENCIMENTO: 10, QTDE_PARCELAS: 48, DURACAO_CONTRATO: 4,
      LIG_ID_INDICE_FINANCEIRO: c.indice, VALOR_MINIMO_FATUR: c.minimo, PERC_FATUR: c.minimo ? 5 : 0,
      DATA_APROVACAO: noMes(c.inicio, 1), DATA_CADASTRO: noMes(c.inicio - 1, 20), DATA_ALTERACAO: noMes(c.inicio - 1, 20),
    }]);
    await u.inserir('principal', 'locacao_imoveis', c.lojas.map(([n, v]) => ({
      LIG_ID_LOCACAO: id, LIG_ID_IMOVEL: idBox[n], TIPO_IMOVEL: 'B', VALOR_LOCACAO: v, MENSAL_ANUAL: 'M',
    })));
    // Parcelas: 3 meses já faturados e os 12 seguintes em aberto (as do período do reajuste)
    const parcelas = [];
    for (const [n, v] of c.lojas) {
      for (let m = -3; m <= 11; m += 1) {
        const desc = c.desconto === n ? Math.round(v * 10) / 100 : 0;
        parcelas.push({
          LIG_ID_LOCACAO: id, LIG_ID_IMOVEL: idBox[n], TIPO_IMOVEL: 'B', PARCELA: m + 4 + (c.inicio < 0 ? -c.inicio : 0), VALOR: v - desc, VALOR_BRUTO: v,
          VALOR_DESCONTO: desc, VENCIMENTO: noMes(m + 1, 10), DATA_INICIAL_CALCULO: noMes(m, 1), DATA_FINAL_CALCULO: fimDoMes(m),
          QTDE_DIAS_CALCULO: 30, SITUACAO: m < 0 ? 'F' : 'A',
        });
      }
    }
    await u.inserir('principal', 'locacao_parcelas', parcelas);
    if (c.desconto) {
      await u.inserir('principal', 'locacao_descontos', [{
        LIG_ID_LOCACAO: id, LIG_ID_IMOVEL: idBox[c.desconto], TIPO_IMOVEL: 'B', VIGENCIA_INICIAL: noMes(c.inicio, 1), VIGENCIA_FINAL: fimDoMes(c.inicio + 47),
        VALOR_DESCONTO: 0, PERC_DESCONTO: 10, SITUACAO: 'A', DATA_CADASTRO: noMes(c.inicio, 1), DATA_ALTERACAO: noMes(c.inicio, 1),
      }]);
    }
    locacoes.push({ ...c, id });
  }

  // ---- reajuste definitivo do ano passado (histórico; por SQL: o definitivo mexeria nos contratos)
  const anoPassado = noMes(-12, 1);
  const historico = await u.inserir('principal', 'reajuste_aluguel', [{
    ANO_REAJUSTE: Number(anoPassado.slice(0, 4)), MES_REAJUSTE: Number(anoPassado.slice(5, 7)), VALOR_INDICE: 4.18, ATIVO: 'True',
    OBSERVACAO: 'Demo - IGP-M acumulado de 12 meses', DATA_REAJUSTE_INICIAL: anoPassado, DATA_REAJUSTE_FINAL: fimDoMes(-1),
    SITUACAO: 'F', DATA_VARIACAO_INICIAL: noMes(-24, 1), DATA_VARIACAO_FINAL: fimDoMes(-13), DATA_CADASTRO: noMes(-12, 3), DATA_ALTERACAO: noMes(-12, 5),
    LIG_ID_INDICE_FINANCEIRO: igpm, LIG_ID_FILIAL: 1, DATA_FATURAMENTO: noMes(-12, 5),
  }]);
  const reajustadas = locacoes.filter((l) => l.filial === 1 && l.ativo && l.indice === igpm && l.inicio <= -24);
  for (const l of reajustadas) {
    for (const [n, v] of l.lojas) {
      const anterior = Math.round((v / 1.0418) * 100) / 100;
      await u.inserir('principal', 'mvto_reajustes', [{
        LIG_ID_REAJUSTE: historico, LIG_ID_LOCACAO: l.id, LIG_ID_IMOVEL: idBox[n], TIPO_IMOVEL: 'B', VALOR_ANTERIOR: anterior, VALOR_REAJUSTADO: v,
        DATA_CALCULO: noMes(-12, 5), DEFINITIVO: 'S',
      }]);
      await u.sql(`UPDATE ${T('principal', 'locacao_imoveis')} SET VALOR_ULTIMO_REAJUSTE = ?, DATA_ULTIMO_REAJUSTE = ?, LIG_ID_REAJUSTE = ?
        WHERE LIG_ID_LOCACAO = ? AND LIG_ID_IMOVEL = ?`, [anterior, noMes(-12, 5), historico, l.id, idBox[n]]);
    }
    await u.inserir('principal', 'mvto_reajustefaturloja', [{
      LIG_ID_REAJUSTE: historico, LIG_ID_LOCACAO: l.id, VALOR_ANTERIOR: Math.round((l.minimo / 1.0418) * 100) / 100, VALOR_REAJUSTADO: l.minimo,
    }]);
  }

  // ---- reajustes pela API
  const periodo = (desloc) => ({ ano: Number(noMes(desloc).slice(0, 4)), mes: Number(noMes(desloc).slice(5, 7)) });
  const atual = periodo(0);
  const p = await u.api('GET', `/reajuste_aluguel/periodos?ano=${atual.ano}&mes=${atual.mes}`);
  const variacao = await u.api('GET', `/reajuste_aluguel/variacao?indice=${igpm}&inicio=${p.data_variacao_inicial}&fim=${p.data_variacao_final}`);
  const deste = await u.api('POST', '/reajuste_aluguel/', {
    filial: 1, indice: igpm, ...atual, valor_indice: variacao.valor_indice, observacao: 'Demo - IGP-M de 12 meses',
  });
  await u.api('PUT', `/reajuste_aluguel/${deste.codigo}`, {
    filial: 1, indice: igpm, ...atual, valor_indice: variacao.valor_indice, observacao: 'Demo - IGP-M de 12 meses (conferido com o contador)',
  });
  await u.api('POST', `/reajuste_aluguel/${deste.codigo}/previa`, {});

  const passado = periodo(-1);
  await u.api('POST', '/reajuste_aluguel/', {
    filial: 2, indice: igpm, ...passado, valor_indice: 4.05, observacao: 'Demo - Londrina',
  });
  ctx.contagem['Reajustes de aluguel'] = 3;
}

module.exports = { gerar };
