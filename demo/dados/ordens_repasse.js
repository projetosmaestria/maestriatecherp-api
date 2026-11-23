// Imobiliária > Ordens de faturamento > Repasse: cenário fictício para os prints e os testes da tela.
//   - cinco salas administradas ("Sala Demo 60x", tipo de administração "A" da empresa 1, que gera repasse), com
//     proprietários fictícios (fornecedores do demo): 603 dividida entre dois proprietários (50% / 50%);
//   - contratos de administração: 601 a 603 comuns (taxa de 10%), 604 e 605 com aluguel garantido (taxa de 12%);
//   - uma locação por sala e dois meses de aluguel (mês passado e este mês), com o título do locatário no contas a
//     receber e a ligação título x movimento de cada proprietário. Os títulos dos não garantidos estão pagos; o da
//     605 deste mês está em aberto (o aluguel garantido é repassado mesmo sem o recebimento);
//   - lançamentos extras do proprietário (débito da 601, crédito da 602) e faturamento de loja da 604 (no mesmo
//     título do aluguel garantido) e da 601 (título próprio, pago);
//   - ordens pela API (histórico real): a do mês passado, gravada, alterada e depois marcada como faturada por SQL
//     (movimento definitivo e pré-nota, para mostrar a exclusão bloqueada e o Mais ações); a deste mês em aberto,
//     só com parte dos itens (os demais ficam livres para o print da ordem nova).
// Reexecutável: as "Sala Demo 60x", as locações, os títulos (documento "DEMO-REP-...") e as ordens "Demo - ..." são recriados.
// Roda depois de imobiliaria.js, faturamento_loja.js e ordens_aluguel.js.
const u = require('./util');

const SALAS = [
  // [número, garantido, valor do aluguel, proprietários [índice do fornecedor, quota]]
  ['Sala Demo 601', false, 2400, [[0, 100]]],
  ['Sala Demo 602', false, 1850, [[1, 100]]],
  ['Sala Demo 603', false, 3200, [[0, 50], [1, 50]]],
  ['Sala Demo 604', true, 4100, [[2, 100]]],
  ['Sala Demo 605', true, 2750, [[0, 100]]],
];

async function limpar(T) {
  const caixas = (await u.sql(`SELECT ID_BOX id FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Sala Demo 60%'`)).map((b) => b.id);
  const ordens = (await u.sql(`SELECT ID_ORDEM id FROM ${T('principal', 'ordens_contrato_adm')} WHERE DESCRICAO LIKE 'Demo - %'`)).map((o) => o.id);
  if (ordens.length) {
    for (const t of ['mvto_contrato_adm', 'prenota_servico']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE LIG_ID_ORDEM_ADM IN (?)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'ordens_contrato_adm_filtro')} WHERE LIG_ID_ORDEM IN (?)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'ordens_contrato_adm')} WHERE ID_ORDEM IN (?)`, [ordens]);
  }
  if (caixas.length) {
    const mvtos = (await u.sql(`SELECT ID_CONTROLE id FROM ${T('principal', 'mvto_locacoes')} WHERE LIG_ID_IMOVEL IN (?) AND TIPO_IMOVEL = 'B'`, [caixas])).map((m) => m.id);
    if (mvtos.length) {
      await u.sql(`DELETE FROM ${T('principal', 'locacao_ct_receb')} WHERE LIG_ID_MVTO_LOCA IN (?)`, [mvtos]);
      await u.sql(`DELETE FROM ${T('principal', 'mvto_locacoes')} WHERE ID_CONTROLE IN (?)`, [mvtos]);
    }
    const contratos = (await u.sql(`SELECT ID_CONTRATO id FROM ${T('principal', 'contrato_adm')} WHERE LIG_ID_IMOVEL IN (?) AND TIPO_IMOVEL = 'B'`, [caixas])).map((c) => c.id);
    if (contratos.length) {
      await u.sql(`DELETE FROM ${T('principal', 'contrato_adm_extras')} WHERE LIG_ID_CONTRATO IN (?)`, [contratos]);
      await u.sql(`DELETE FROM ${T('principal', 'contrato_adm_repasse')} WHERE LIG_ID_CONTRATO IN (?)`, [contratos]);
      await u.sql(`DELETE FROM ${T('principal', 'contrato_adm')} WHERE ID_CONTRATO IN (?)`, [contratos]);
    }
    const locs = (await u.sql(`SELECT DISTINCT LIG_ID_LOCACAO l FROM ${T('principal', 'locacao_imoveis')} WHERE TIPO_IMOVEL = 'B' AND LIG_ID_IMOVEL IN (?)`, [caixas])).map((r) => r.l);
    if (locs.length) {
      await u.sql(`DELETE FROM ${T('principal', 'locacao_imoveis')} WHERE LIG_ID_LOCACAO IN (?)`, [locs]);
      await u.sql(`DELETE FROM ${T('principal', 'locacoes')} WHERE ID_LOCACAO IN (?)`, [locs]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'box_socios')} WHERE LIG_ID_BOX IN (?)`, [caixas]);
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE ID_BOX IN (?)`, [caixas]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE DESCRICAO = 'Demo - aluguéis das salas'`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'DEMO-REP-%'`);
}

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'ordens_contrato_adm'], ['principal', 'contrato_adm'], ['principal', 'contrato_adm_repasse'], ['principal', 'contrato_adm_extras']]) {
    if (!(await u.existeTabela(banco, tabela))) { ctx.avisos.push(`Ordens de repasse: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  await limpar(T);
  const [tipo] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = 1 AND TIPOADM = 'A' AND REPASSE_GERAR_REPASSE = 'S' LIMIT 1`);
  if (!tipo) { ctx.avisos.push('Ordens de repasse: o demo não tem o tipo de administração "Administrada" com repasse (imobiliaria.js).'); return; }
  const fornecedores = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 3`)).map((f) => f.CODIGO);
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE CHAR_LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(CPF, ''), '.', ''), '/', ''), '-', '')) = 14
    ORDER BY CODIGO LIMIT 5 OFFSET 10`)).map((c) => c.CODIGO);
  const [servico] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} ORDER BY CODIGO LIMIT 1`);
  const [tipoRec] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL = 1 AND COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} ORDER BY CODIGO LIMIT 1`);
  if (fornecedores.length < 3 || clientes.length < 5 || !tipoRec || !plano) { ctx.avisos.push('Ordens de repasse: faltam fornecedores, clientes, tipo de recebimento ou plano financeiro no demo.'); return; }

  // Salas, proprietários e contratos de administração
  await u.inserir('principal', 'boxes', SALAS.map(([numero]) => ({
    NUMERO: numero, LIG_ID_FILIAL: 1, LIG_ID_TIPOADMIN: tipo.ID_TIPO, ENDERECO_END: 'Avenida das Indústrias', NUMERO_END: '600', DATA_CADASTRO: u.dia(-400),
  })));
  const idBox = Object.fromEntries((await u.sql(`SELECT ID_BOX id, NUMERO n FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Sala Demo 60%'`)).map((b) => [b.n, b.id]));
  const socios = [];
  for (const [numero, , , donos] of SALAS) {
    donos.forEach(([f, quota], i) => socios.push({ LIG_ID_BOX: idBox[numero], LIG_CODIGO_SOCIO: fornecedores[f], QUOTA_SOCIO: quota, PRINCIPAL: i ? 'False' : 'True', TAXA_DECIMO_PERC: 10, DATA_CADASTRO: u.dia(-400) }));
  }
  await u.inserir('principal', 'box_socios', socios);
  const contrato = {};
  for (const [numero, garantido, valor, donos] of SALAS) {
    contrato[numero] = await u.inserir('principal', 'contrato_adm', [{
      LIG_ID_FILIAL: 1, LIG_ID_IMOVEL: idBox[numero], TIPO_IMOVEL: 'B', LIG_ID_PROPRIETARIO: fornecedores[donos[0][0]], DATA_VIGENCIA_INICIAL: u.dia(-400),
      DATA_VIGENCIA_FINAL: u.dia(700), ATIVO: 'True', ALUGUEL_GARANTIDO: garantido ? 'S' : 'N', VALOR_ALUGUEL: valor, DURACAO_CONTRATO: 36,
      DATA_CADASTRO: u.dia(-400), DATA_ALTERACAO: u.dia(-400),
    }]);
    await u.inserir('principal', 'contrato_adm_repasse', donos.map(([f, quota], i) => ({
      LIG_ID_CONTRATO: contrato[numero], LIG_ID_PROPRIETARIO: fornecedores[f], QUOTA: quota, PRINCIPAL: i ? 'False' : 'True', REPASSAR: 'S',
      PERC_TAXA_ADM: garantido ? 12 : 10, DATA_CADASTRO: u.dia(-400),
    })));
  }

  // Ordem de aluguel fictícia que "gerou" o movimento das salas (só para a ligação título x movimento)
  const ordemLocacao = await u.inserir('principal', 'ordens_locacao_parcelas', [{
    DESCRICAO: 'Demo - aluguéis das salas', TOTAL_VALOR: 0, LIG_ID_FILIAL: 1, VENCIMENTO_INICIAL: u.dia(-45), VENCIMENTO_FINAL: u.dia(5), SITUACAO: 'F',
    DATA_REFER_FATUR: u.dia(0), DATA_CADASTRO: u.dia(-50), DATA_ALTERACAO: u.dia(-50), CONSIDERAR_PARCELAS: 'S', DATA_FATURAMENTO: u.dia(-50),
  }]);

  // Locações, títulos e movimento de dois meses
  const meses = [{ venc: u.dia(-35), pgto: u.dia(-33), comp: u.dia(-35) }, { venc: u.dia(-5), pgto: u.dia(-3), comp: u.dia(-5) }];
  const mvto = {};
  let doc = 1;
  for (const [i, [numero, garantido, valor, donos]] of SALAS.entries()) {
    const locacao = await u.inserir('principal', 'locacoes', [{
      LIG_ID_FILIAL: 1, LIG_ID_LOCATARIO: clientes[i], TOTAL_LOCACAO: valor, ATIVO: 'True', DATA_VIGENCIA_INICIAL: u.dia(-400), DATA_VIGENCIA_FINAL: u.dia(700),
      DIA_VENCIMENTO: 10, QTDE_PARCELAS: 36, DURACAO_CONTRATO: 3, DATA_APROVACAO: u.dia(-400), DATA_CADASTRO: u.dia(-410), DATA_ALTERACAO: u.dia(-410),
    }]);
    await u.inserir('principal', 'locacao_imoveis', [{ LIG_ID_LOCACAO: locacao, LIG_ID_IMOVEL: idBox[numero], TIPO_IMOVEL: 'B', VALOR_LOCACAO: valor, MENSAL_ANUAL: 'M' }]);
    for (const [m, mes] of meses.entries()) {
      // Garantido: o título deste mês da 605 ainda não foi pago
      const pago = !(garantido && numero === 'Sala Demo 605' && m === 1);
      const titulo = await u.inserir('financeiro', 'ct_receb', [{
        FILIAL: 1, DOCUMENTO: `DEMO-REP-${String(doc++).padStart(3, '0')}`, CLIENTE: clientes[i], VALOR: valor, VENCIMENTO: mes.venc,
        VALOR_PAGO: pago ? valor : 0, DATA_PGTO: pago ? mes.pgto : '0000-00-00', TIPO_RECEBIMENTO: tipoRec.CODIGO, PARCIAL: 'N', DATA_LANCAMENTO: u.dia(-50),
        HISTORICO: `Aluguel ${numero}`, AGRUP_DESTINO: 0,
      }]);
      for (const [f, quota] of donos) {
        const parte = Math.round(valor * quota) / 100;
        const id = await u.inserir('principal', 'mvto_locacoes', [{
          EXERCICIO: Number(mes.comp.slice(0, 4)), COMPETENCIA: Number(mes.comp.slice(5, 7)), LIG_ID_LOCACAO: locacao, LIG_ID_IMOVEL: idBox[numero], TIPO_IMOVEL: 'B',
          LIG_ID_PROPRIETARIO: fornecedores[f], TIPO_LANCAMENTO: 'P', VALOR: parte, VALOR_ALUGUEL: parte, DEB_CRE: 'C', REPASSAR: 'S', DECIMO: 'N', PARCELA: m + 1,
          LIG_ID_ORDEM: ordemLocacao, LIG_CODIGO_CT_RECEB: titulo, DEFINITIVO: 'S', SITUACAO_REPASSE: 'A', OBSERVACAO: `${numero} aluguel`, DATA_LANCAMENTO: u.dia(-50),
        }]);
        await u.inserir('principal', 'locacao_ct_receb', [{
          LIG_ID_ORDEM_LOCACAO: ordemLocacao, LIG_CODIGO_CT_RECEB: titulo, LIG_ID_MVTO_LOCA: id, LIG_ID_PROPRIETARIO: fornecedores[f], SITUACAO_REPASSE: 'A',
          BAIXA_PARCIAL: 'N', DECIMO: 'N', LIG_ID_ORDEM_CONTRATO_ADM: 0,
        }]);
        mvto[`${numero}|${m}|${f}`] = { id, titulo, locacao, valor: parte };
      }
      // Faturamento de loja: 604 no mesmo título do aluguel garantido (este mês); 601 com título próprio, pago
      if (m === 1 && (numero === 'Sala Demo 604' || numero === 'Sala Demo 601')) {
        const [f] = donos[0];
        const tituloF = numero === 'Sala Demo 601' ? await u.inserir('financeiro', 'ct_receb', [{
          FILIAL: 1, DOCUMENTO: `DEMO-REP-${String(doc++).padStart(3, '0')}`, CLIENTE: clientes[i], VALOR: 680, VENCIMENTO: mes.venc, VALOR_PAGO: 680,
          DATA_PGTO: mes.pgto, TIPO_RECEBIMENTO: tipoRec.CODIGO, PARCIAL: 'N', DATA_LANCAMENTO: u.dia(-50), HISTORICO: `Faturamento de loja ${numero}`, AGRUP_DESTINO: 0,
        }]) : 0;
        const idF = await u.inserir('principal', 'mvto_locacoes', [{
          EXERCICIO: Number(mes.comp.slice(0, 4)), COMPETENCIA: Number(mes.comp.slice(5, 7)), LIG_ID_LOCACAO: locacao, LIG_ID_IMOVEL: idBox[numero], TIPO_IMOVEL: 'B',
          LIG_ID_PROPRIETARIO: fornecedores[f], TIPO_LANCAMENTO: numero === 'Sala Demo 601' ? 'FT' : 'F', VALOR: numero === 'Sala Demo 601' ? 680 : 925,
          VALOR_ALUGUEL: valor, BASE_CALCULO_IR: numero === 'Sala Demo 601' ? 680 : 925, DEB_CRE: 'C', REPASSAR: 'S', DECIMO: 'N', LIG_ID_ORDEM: ordemLocacao,
          LIG_CODIGO_CT_RECEB: tituloF, DEFINITIVO: 'S', SITUACAO_REPASSE: 'A', OBSERVACAO: `${numero} faturamento de loja`, DATA_LANCAMENTO: u.dia(-50),
        }]);
        if (tituloF) {
          await u.inserir('principal', 'locacao_ct_receb', [{
            LIG_ID_ORDEM_LOCACAO: ordemLocacao, LIG_CODIGO_CT_RECEB: tituloF, LIG_ID_MVTO_LOCA: idF, LIG_ID_PROPRIETARIO: fornecedores[f], SITUACAO_REPASSE: 'A',
            BAIXA_PARCIAL: 'N', DECIMO: 'N', LIG_ID_ORDEM_CONTRATO_ADM: 0,
          }]);
        }
      }
    }
  }

  // Lançamentos extras do proprietário (deste mês): débito da 601 e crédito da 602
  await u.inserir('principal', 'contrato_adm_extras', [
    { LIG_ID_CONTRATO: contrato['Sala Demo 601'], LIG_ID_PROPRIETARIO: fornecedores[0], LIG_ID_SERVICO: servico ? servico.CODIGO : 0, DATA_REFER: meses[1].venc,
      VALOR_EXTRA: 180, DEB_CRE: 'D', OBSERVACAO: 'Manutenção do ar-condicionado', SITUACAO: 'A', LIG_ID_ORDEM_ADM: 0, LIG_ID_IMOVEL: idBox['Sala Demo 601'], TIPO_IMOVEL: 'B',
      DATA_CADASTRO: u.dia(-6), SOMA_BASE_IR: 'N' },
    { LIG_ID_CONTRATO: contrato['Sala Demo 602'], LIG_ID_PROPRIETARIO: fornecedores[1], LIG_ID_SERVICO: servico ? servico.CODIGO : 0, DATA_REFER: meses[1].venc,
      VALOR_EXTRA: 95, DEB_CRE: 'C', OBSERVACAO: 'Devolução de taxa de condomínio', SITUACAO: 'A', LIG_ID_ORDEM_ADM: 0, LIG_ID_IMOVEL: idBox['Sala Demo 602'], TIPO_IMOVEL: 'B',
      DATA_CADASTRO: u.dia(-6), SOMA_BASE_IR: 'N' },
  ]);

  // Ordens pela API: mês passado (recebidos + garantidos), depois alterada e marcada como faturada
  const comum = { filial: 1, data_lancamento: u.dia(0), data_vencimento: u.dia(5), plano_financeiro: plano.CODIGO, tipo_recebimento: tipoRec.CODIGO, proprietarios: [] };
  const mesDe = (d) => `${d.slice(0, 7)}-01`;
  const filtroAnterior = { ...comum, data_pgto_inicial: u.dia(-45), data_pgto_final: u.dia(-25), considerar_titulos: 'S' };
  const recebidosAnteriores = await u.api('POST', '/ordem_repasse/filtrar', filtroAnterior);
  const anterior = u.idDe(await u.api('POST', '/ordem_repasse/', {
    ...filtroAnterior, descricao: 'Demo - repasse do mês passado', data_refer_fatur: mesDe(u.dia(-35)),
    itens: { recebidos: (recebidosAnteriores.recebidos || []).map((x) => x.id) },
  }));
  await u.api('PUT', `/ordem_repasse/${anterior}`, {
    ...filtroAnterior, data_lancamento: u.dia(-20), data_vencimento: u.dia(-15), descricao: 'Demo - repasse do mês passado', data_refer_fatur: mesDe(u.dia(-35)),
    itens: { recebidos: (recebidosAnteriores.recebidos || []).map((x) => x.id) },
  });
  // Faturada no "desktop": movimento definitivo e pré-nota por proprietário, itens repassados
  const linhas = (recebidosAnteriores.recebidos || []);
  for (const x of linhas) {
    const taxa = Math.round(x.valor * 10) / 100;
    for (const [tipoL, valorL, dc] of [['RA', x.valor - taxa, 'C'], ['TA', taxa, 'D']]) {
      await u.inserir('principal', 'mvto_contrato_adm', [{
        EXERCICIO: Number(u.dia(-35).slice(0, 4)), COMPETENCIA: Number(u.dia(-35).slice(5, 7)), LIG_ID_PROPRIETARIO: x.proprietario, VALOR: valorL, DEB_CRE: dc,
        OBSERVACAO: `${x.imovel_nome} REF: ${u.dia(-35).slice(5, 7)}/${u.dia(-35).slice(0, 4)} Ordem Repasse ${anterior}`, DATA_LANCAMENTO: u.dia(-20), VENCIMENTO: u.dia(-15),
        DEFINITIVO: 'S', LIG_ID_ORDEM_ADM: anterior, TIPO_LANCAMENTO: tipoL, LIG_ID_IMOVEL: x.imovel, TIPO_IMOVEL: 'B', LIG_CODIGO_CT_RECEB_GERADOR: x.titulo,
        VALOR_ALUGUEL: x.valor, BASE_CALCULO_IR: x.valor - taxa, LIG_ID_LOCACAO: x.locacao, PERC_TAXA_ADM: tipoL === 'TA' ? 10 : 0,
      }]);
    }
  }
  const porProprietario = {};
  linhas.forEach((x) => { porProprietario[x.proprietario] = (porProprietario[x.proprietario] || 0) + x.valor; });
  for (const [proprietario, total] of Object.entries(porProprietario)) {
    await u.inserir('principal', 'prenota_servico', [{
      LIG_ID_FILIAL: 1, LIG_ID_PROPRIETARIO: proprietario, LIG_ID_ORDEM_ADM: anterior, TOTAL_SERVICO: Math.round(total * 10) / 100, TOTAL_ALUGUEL: total,
      TOTAL_REPASSE: Math.round(total * 90) / 100, DEFINITIVO: 'S', DATA_CADASTRO: u.dia(-20), HISTORICO: `Repasse demo ordem ${anterior}`,
    }]);
  }
  await u.sql(`UPDATE ${T('principal', 'locacao_ct_receb')} SET SITUACAO_REPASSE = 'F' WHERE LIG_ID_ORDEM_CONTRATO_ADM = ?`, [anterior]);
  await u.sql(`UPDATE ${T('principal', 'mvto_locacoes')} SET SITUACAO_REPASSE = 'F' WHERE LIG_ID_ORDEM_ADM = ?`, [anterior]);
  const total = Math.round(linhas.reduce((s, x) => s + x.valor * 0.9, 0) * 100) / 100;
  await u.sql(`UPDATE ${T('principal', 'ordens_contrato_adm')} SET SITUACAO = 'F', DATA_FATURAMENTO = ?, TOTAL_VALOR = ? WHERE ID_ORDEM = ?`, [u.dia(-20), total, anterior]);

  // Este mês, em aberto: aluguel garantido (com o faturamento de loja no título dele) e o crédito extra da 602
  const filtroAtual = { ...comum, data_pgto_inicial: u.dia(-15), data_pgto_final: u.dia(10), considerar_aluguel_garantido: 'S', repassar_faturloja: 'S', considerar_extras: 'S' };
  const atuais = await u.api('POST', '/ordem_repasse/filtrar', filtroAtual);
  const atual = u.idDe(await u.api('POST', '/ordem_repasse/', {
    ...filtroAtual, descricao: 'Demo - repasse deste mês (garantidos)', data_refer_fatur: mesDe(u.dia(-5)),
    itens: {
      garantidos: (atuais.garantidos || []).map((x) => x.id),
      faturloja: (atuais.faturloja || []).filter((x) => x.do_garantido === 'S').map((x) => x.id),
      extras: (atuais.extras || []).filter((x) => x.deb_cre === 'C').map((x) => x.id),
    },
  }));

  ctx.contagem['Ordens de repasse'] = [anterior, atual].filter(Boolean).length;
  ctx.contagem['Ordens de repasse (títulos)'] = doc - 1;
}

module.exports = { gerar };
