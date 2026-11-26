// Imobiliária > Relatórios gerenciais > Repasse personalizado: cenário fictício para os prints e os testes da tela.
//   - quatro imóveis "Demo 80x" com movimento de repasse definitivo (faturado "no desktop", por SQL) em três ordens de
//     repasse "Demo - repasse personalizado ...", com o título a pagar de cada proprietário PAGO e ligado à ordem:
//       * Loja Demo 801 com DUAS locações no mesmo mês (troca de locatário): um item por locação;
//       * Loja Demo 802 com aluguel (RA), faturamento de loja (RF, referência pela locacao_faturloja) e I.R.;
//       * Sala Demo 803 com Res Sperata (RRR, valor em VALOR), repasse de extra (RE) e extras (EX débito e crédito)
//         — os "detalhes dos extras" do relatório;
//       * Sala Demo 804 da empresa 2 (Londrina), que o Rafael (só a empresa 1) não vê;
//     a pré-nota de cada proprietário tem IRRF, PIS, COFINS e CSLL (o "Total de tributos s/NFSe" do relatório);
//   - três relatórios apurados PELA API demo (POST /repasse_personalizado/apurar, com auditoria real): empresa 1 no
//     período do mês passado, um proprietário pela ordem de repasse deste mês e todas as empresas no mês passado;
//   - Rafael Tavares (3) sem a 457.01 (recibos_proprietario.js já tira): a tela mostra o aviso.
// Reexecutável: os imóveis "Demo 80x", as ordens "Demo - repasse personalizado ..." e o que foi ligado a eles, e todos
// os relatórios de repasse personalizado do demo são recriados. Roda depois de ordens_repasse.js e recibos_proprietario.js.
const u = require('./util');

const PREFIXO_ORDEM = 'Demo - repasse personalizado';

async function limpar(T) {
  // Só este módulo cria relatórios de repasse personalizado no demo
  await u.sql(`DELETE FROM ${T('principal', 'repasse_personalizado')}`);
  await u.sql(`DELETE FROM ${T('principal', 'ordem_repasse_personalizado')}`);
  const ordens = (await u.sql(`SELECT ID_ORDEM id FROM ${T('principal', 'ordens_contrato_adm')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO_ORDEM}%`])).map((o) => o.id);
  if (ordens.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (SELECT LIG_CODIGO_CT_PAGAR FROM ${T('principal', 'contrato_adm_ct_pagar')}
      WHERE LIG_ID_ORDEM_ADM IN (?) AND LIG_CODIGO_CT_PAGAR > 0)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'contrato_adm_ct_pagar')} WHERE LIG_ID_ORDEM_ADM IN (?)`, [ordens]);
    for (const t of ['mvto_contrato_adm', 'prenota_servico']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE LIG_ID_ORDEM_ADM IN (?)`, [ordens]);
    await u.sql(`DELETE FROM ${T('principal', 'ordens_contrato_adm')} WHERE ID_ORDEM IN (?)`, [ordens]);
  }
  const ordensLoc = (await u.sql(`SELECT ID_ORDEM id FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO_ORDEM}%`])).map((o) => o.id);
  if (ordensLoc.length) {
    for (const t of ['locacao_parcelas', 'locacao_faturloja', 'mvto_locacoes']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE LIG_ID_ORDEM IN (?)`, [ordensLoc]);
    await u.sql(`DELETE FROM ${T('principal', 'ordens_locacao_parcelas')} WHERE ID_ORDEM IN (?)`, [ordensLoc]);
  }
  const caixas = (await u.sql(`SELECT ID_BOX id FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE '% Demo 80%'`)).map((b) => b.id);
  if (caixas.length) {
    const locs = (await u.sql(`SELECT DISTINCT LIG_ID_LOCACAO id FROM ${T('principal', 'locacao_imoveis')} WHERE LIG_ID_IMOVEL IN (?) AND TIPO_IMOVEL = 'B'`, [caixas])).map((l) => l.id);
    await u.sql(`DELETE FROM ${T('principal', 'locacao_imoveis')} WHERE LIG_ID_IMOVEL IN (?) AND TIPO_IMOVEL = 'B'`, [caixas]);
    if (locs.length) await u.sql(`DELETE FROM ${T('principal', 'locacoes')} WHERE ID_LOCACAO IN (?)`, [locs]);
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE ID_BOX IN (?)`, [caixas]);
  }
}

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mesAno = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'ordem_repasse_personalizado'], ['principal', 'repasse_personalizado'], ['principal', 'ordens_contrato_adm']]) {
    if (!(await u.existeTabela(banco, tabela))) { ctx.avisos.push(`Repasse personalizado: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  await limpar(T);
  const fornecedores = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 3`)).map((f) => f.CODIGO);
  const clientes = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 5 OFFSET 15`)).map((c) => c.CODIGO);
  const [tipoAdm] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = 1 AND TIPOADM = 'A' LIMIT 1`);
  const [tipoRec] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL = 1 AND COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} ORDER BY CODIGO LIMIT 1`);
  const servicos = await u.sql(`SELECT CODIGO c, APLICACAO a FROM ${T('publico', 'cad_serv')} ORDER BY CODIGO LIMIT 3`);
  const [filial2] = await u.sql(`SELECT FILIAL f FROM ${T('principal', 'empresas')} WHERE FILIAL = 2`);
  if (fornecedores.length < 3 || clientes.length < 5 || !tipoRec || !plano || !servicos.length) {
    ctx.avisos.push('Repasse personalizado: faltam fornecedores, clientes, tipo de recebimento, plano financeiro ou serviços no demo.');
    return;
  }
  const servico = (i) => servicos[Math.min(i, servicos.length - 1)].c;

  // Mês passado e este mês (datas relativas a hoje)
  const base = new Date(`${u.dia(0)}T12:00:00`);
  const iniAnt = iso(new Date(base.getFullYear(), base.getMonth() - 1, 1));
  const fimAnt = iso(new Date(base.getFullYear(), base.getMonth(), 0));
  const iniAtual = iso(new Date(base.getFullYear(), base.getMonth(), 1));
  const fimAtual = iso(new Date(base.getFullYear(), base.getMonth() + 1, 0));
  const pgtoAnt = `${iniAnt.slice(0, 8)}20`;
  const pgtoAtual = u.dia(0) > `${iniAtual.slice(0, 8)}05` ? `${iniAtual.slice(0, 8)}05` : u.dia(0);

  // Imóveis e locações (a Loja 801 trocou de locatário no mês: duas locações)
  const imoveis = {};
  for (const [numero, filial] of [['Loja Demo 801', 1], ['Loja Demo 802', 1], ['Sala Demo 803', 1], ['Sala Demo 804', filial2 ? 2 : 1]]) {
    imoveis[numero] = await u.inserir('principal', 'boxes', [{
      NUMERO: numero, LIG_ID_FILIAL: filial, LIG_ID_TIPOADMIN: tipoAdm ? tipoAdm.ID_TIPO : 0, ENDERECO_END: 'Rua das Flores', NUMERO_END: '800', DATA_CADASTRO: u.dia(-400),
    }]);
  }
  const locacao = async (numero, cliente, valor, filial = 1) => {
    const id = await u.inserir('principal', 'locacoes', [{
      LIG_ID_FILIAL: filial, LIG_ID_LOCATARIO: cliente, TOTAL_LOCACAO: valor, ATIVO: 'True', DATA_VIGENCIA_INICIAL: u.dia(-400), DATA_VIGENCIA_FINAL: u.dia(700),
      DIA_VENCIMENTO: 10, QTDE_PARCELAS: 36, DURACAO_CONTRATO: 3, DATA_APROVACAO: u.dia(-400), DATA_CADASTRO: u.dia(-410), DATA_ALTERACAO: u.dia(-410),
    }]);
    await u.inserir('principal', 'locacao_imoveis', [{ LIG_ID_LOCACAO: id, LIG_ID_IMOVEL: imoveis[numero], TIPO_IMOVEL: 'B', VALOR_LOCACAO: valor, MENSAL_ANUAL: 'M' }]);
    return id;
  };
  const loc = {
    l801a: await locacao('Loja Demo 801', clientes[0], 3000),
    l801b: await locacao('Loja Demo 801', clientes[1], 3200),
    l802: await locacao('Loja Demo 802', clientes[2], 3000),
    l803: await locacao('Sala Demo 803', clientes[3], 2600),
    l804: await locacao('Sala Demo 804', clientes[4], 2200, filial2 ? 2 : 1),
  };

  // Ordens de aluguel que "geraram" o movimento: referência pelas parcelas, pelo faturamento de loja e pela res sperata
  const ordemAluguel = async (sufixo, inicio, fim, filial = 1) => u.inserir('principal', 'ordens_locacao_parcelas', [{
    DESCRICAO: `${PREFIXO_ORDEM} - aluguéis ${sufixo}`, TOTAL_VALOR: 0, LIG_ID_FILIAL: filial, VENCIMENTO_INICIAL: inicio, VENCIMENTO_FINAL: fim, SITUACAO: 'F',
    DATA_REFER_FATUR: fim, DATA_CADASTRO: inicio, DATA_ALTERACAO: inicio, CONSIDERAR_PARCELAS: 'S', DATA_FATURAMENTO: inicio,
  }]);
  const oaAnt = await ordemAluguel('do mês passado', iniAnt, fimAnt);
  const oaAtual = await ordemAluguel('deste mês', iniAtual, fimAtual);
  for (const [parcela, oa, ini] of [[1, oaAnt, iniAnt], [2, oaAtual, iniAtual]]) {
    await u.inserir('principal', 'locacao_parcelas', Object.entries(loc).map(([k, l]) => ({
      LIG_ID_LOCACAO: l, LIG_ID_IMOVEL: imoveis[{ l801a: 'Loja Demo 801', l801b: 'Loja Demo 801', l802: 'Loja Demo 802', l803: 'Sala Demo 803', l804: 'Sala Demo 804' }[k]],
      TIPO_IMOVEL: 'B', PARCELA: parcela, VALOR: 1000, VENCIMENTO: `${ini.slice(0, 8)}10`, LIG_ID_ORDEM: oa, DATA_INICIAL_CALCULO: ini, DATA_FINAL_CALCULO: ini, SITUACAO: 'F',
    })));
  }
  await u.inserir('principal', 'locacao_faturloja', [{
    LIG_ID_LOCACAO: loc.l802, LIG_ID_IMOVEL: imoveis['Loja Demo 802'], TIPO_IMOVEL: 'B', DATA_REFER: iniAnt, VALOR_FATUR: 85000, SITUACAO: 'F', LIG_ID_ORDEM: oaAnt,
    REPASSAR: 'S', DATA_CADASTRO: iniAnt, MES_REF: Number(iniAnt.slice(5, 7)), ANO_REF: Number(iniAnt.slice(0, 4)), PERC_FATUR: 1,
  }]);
  await u.inserir('principal', 'mvto_locacoes', [{
    EXERCICIO: Number(iniAnt.slice(0, 4)), COMPETENCIA: Number(iniAnt.slice(5, 7)), LIG_ID_LOCACAO: loc.l803, LIG_ID_IMOVEL: imoveis['Sala Demo 803'], TIPO_IMOVEL: 'B',
    VALOR: 5000, DEB_CRE: 'C', DATA_LANCAMENTO: iniAnt, VENCIMENTO: `${iniAnt.slice(0, 8)}10`, DEFINITIVO: 'S', LIG_ID_ORDEM: oaAnt, TIPO_LANCAMENTO: 'R',
    OBSERVACAO: 'Res sperata - parcela 3/12', DATA_REFER: mesAno(iniAnt), LIG_CODIGO_CT_RECEB: 0,
  }]);

  // Ordens de repasse faturadas com o movimento definitivo, a pré-nota (tributos) e o título pago de cada proprietário
  const ordemRepasse = async ({ descricao, filial, inicio, fim, pgto, oa, proprietarios }) => {
    const ordem = await u.inserir('principal', 'ordens_contrato_adm', [{
      DESCRICAO: descricao, LIG_ID_FILIAL: filial, SITUACAO: 'F', DATA_REFER_FATUR: fim, DATA_PGTO_INICIAL: inicio, DATA_PGTO_FINAL: fim, DATA_CADASTRO: inicio,
      DATA_ALTERACAO: inicio, DATA_FATURAMENTO: inicio, DATA_LANCAMENTO: inicio, DATA_VENCIMENTO: pgto, TOTAL_VALOR: 0, LIG_ID_PLANO_FINANCEIRO: plano.CODIGO,
      LIG_ID_TIPO_RECEBIMENTO: tipoRec.CODIGO, CONSIDERAR_TITULOS: 'S',
    }]);
    let totalOrdem = 0;
    for (const p of proprietarios) {
      let liquido = 0;
      let taxaTotal = 0;
      for (const m of p.mvto) {
        const valor = m.valor || 0;
        await u.inserir('principal', 'mvto_contrato_adm', [{
          EXERCICIO: Number(inicio.slice(0, 4)), COMPETENCIA: Number(inicio.slice(5, 7)), LIG_ID_PROPRIETARIO: p.codigo, VALOR: valor, DEB_CRE: m.dc || 'C',
          OBSERVACAO: `${m.imovel} REF: ${mesAno(inicio)} Ordem Repasse ${ordem}`, DATA_LANCAMENTO: inicio, VENCIMENTO: m.vencimento || pgto, DEFINITIVO: 'S',
          LIG_ID_ORDEM_ADM: ordem, TIPO_LANCAMENTO: m.tipo, LIG_ID_IMOVEL: imoveis[m.imovel], TIPO_IMOVEL: 'B', LIG_CODIGO_CT_RECEB_GERADOR: 0,
          VALOR_ALUGUEL: m.aluguel || 0, VALOR_DESCONTO: m.desconto || 0, BASE_CALCULO_IR: valor, LIG_ID_LOCACAO: m.locacao, LIG_ID_ORDEM_LOCACAO: oa,
          PERC_TAXA_ADM: m.tipo === 'TA' ? 10 : 0, LIG_ID_SERVICO: m.servico || servico(0), DECIMO: 'N',
        }]);
        const sinal = m.dc === 'D' ? -1 : 1;
        if (m.tipo === 'TA') taxaTotal += valor;
        liquido += m.tipo === 'RA' ? (m.aluguel - (m.desconto || 0)) : sinal * valor;
      }
      liquido = Math.round(liquido * 100) / 100;
      totalOrdem += liquido;
      const prenota = await u.inserir('principal', 'prenota_servico', [{
        LIG_ID_FILIAL: filial, LIG_ID_PROPRIETARIO: p.codigo, LIG_ID_ORDEM_ADM: ordem, TOTAL_SERVICO: taxaTotal, TOTAL_REPASSE: liquido, DEFINITIVO: 'S',
        DATA_CADASTRO: inicio, HISTORICO: `Repasse demo ordem ${ordem}`, LIG_ID_SERVICO: servico(0), LIG_ID_PLANOFINANCEIRO: plano.CODIGO, CFOP: '5.933',
        RETER_PIS_COFINS: 'S', RETER_ISS: 'N', CST_COFINS: '01', CST_PIS: '01',
        VALOR_IRRF: Math.round(taxaTotal * 1.5) / 100, VALOR_PIS: Math.round(taxaTotal * 0.65) / 100, VALOR_COFINS: Math.round(taxaTotal * 3) / 100,
        VALOR_CSLL: Math.round(taxaTotal * 1) / 100,
      }]);
      await u.sql(`UPDATE ${T('principal', 'mvto_contrato_adm')} SET LIG_ID_PRENOTA = ? WHERE LIG_ID_ORDEM_ADM = ? AND LIG_ID_PROPRIETARIO = ?`, [prenota, ordem, p.codigo]);
      const pagar = await u.inserir('financeiro', 'ct_pagar', [{
        FILIAL: filial, DOCUMENTO: `REPP${String(p.codigo).padStart(3, '0')}/${ordem}`, FORNECEDOR: p.codigo, VALOR: liquido, VENCIMENTO: pgto,
        HISTORICO: `Repasse demo ordem ${ordem}`, CENTRO_CUSTO: plano.CODIGO, SERIE: 0, DEPART: 0, VALOR_PAGO: liquido, DATA_PGTO: pgto, PARCIAL: 'N',
        DATA_LANCAMENTO: inicio, PARCELA: 1, ACEITE: ' ', TIPO_PAGAMENTO: tipoRec.CODIGO, COMPETENCIA: mesAno(inicio), IMPRESSO: 'N', AGRUP_ORIGEM: 0,
        AGRUP_DESTINO: 0, COMPRADOR: 1,
      }]);
      await u.inserir('principal', 'contrato_adm_ct_pagar', [{
        LIG_CODIGO_CT_PAGAR: pagar, LIG_CODIGO_CT_RECEB_GERADOR: 0, LIG_ID_ORDEM_ADM: ordem, LIG_ID_PRENOTA: prenota,
      }]);
    }
    await u.sql(`UPDATE ${T('principal', 'ordens_contrato_adm')} SET TOTAL_VALOR = ? WHERE ID_ORDEM = ?`, [Math.round(totalOrdem * 100) / 100, ordem]);
    return ordem;
  };

  const [a, b, c] = fornecedores;
  const venc = (dia) => `${iniAnt.slice(0, 8)}${dia}`;
  await ordemRepasse({
    descricao: `${PREFIXO_ORDEM} - mês passado`, filial: 1, inicio: iniAnt, fim: fimAnt, pgto: pgtoAnt, oa: oaAnt,
    proprietarios: [
      { codigo: a, mvto: [
        // Loja 801: locatário até o dia 15 e o novo a partir do dia 16
        { imovel: 'Loja Demo 801', locacao: loc.l801a, tipo: 'RA', valor: 1350, aluguel: 1500, desconto: 50, vencimento: venc('10') },
        { imovel: 'Loja Demo 801', locacao: loc.l801a, tipo: 'TA', valor: 145, dc: 'D', vencimento: venc('10') },
        { imovel: 'Loja Demo 801', locacao: loc.l801b, tipo: 'RA', valor: 1440, aluguel: 1600, vencimento: venc('16') },
        { imovel: 'Loja Demo 801', locacao: loc.l801b, tipo: 'TA', valor: 160, dc: 'D', vencimento: venc('16') },
        // Loja 802: aluguel, faturamento de loja (1% de R$ 85.000,00) e I.R.
        { imovel: 'Loja Demo 802', locacao: loc.l802, tipo: 'RA', valor: 2700, aluguel: 3000, vencimento: venc('10') },
        { imovel: 'Loja Demo 802', locacao: loc.l802, tipo: 'TA', valor: 300, dc: 'D', vencimento: venc('10') },
        { imovel: 'Loja Demo 802', locacao: loc.l802, tipo: 'RF', valor: 850, vencimento: venc('12') },
        { imovel: 'Loja Demo 802', locacao: loc.l802, tipo: 'TA', valor: 85, dc: 'D', vencimento: venc('12') },
        { imovel: 'Loja Demo 802', locacao: loc.l802, tipo: 'IR', valor: 112.4, dc: 'D', vencimento: venc('12') },
      ] },
      { codigo: b, mvto: [
        // Sala 803: res sperata (valor em VALOR), repasse de extra e extras do proprietário
        { imovel: 'Sala Demo 803', locacao: loc.l803, tipo: 'RRR', valor: 5000, vencimento: venc('10') },
        { imovel: 'Sala Demo 803', locacao: loc.l803, tipo: 'TA', valor: 500, dc: 'D', vencimento: venc('10') },
        { imovel: 'Sala Demo 803', locacao: loc.l803, tipo: 'RE', valor: 180, dc: 'C', vencimento: venc('10') },
        { imovel: 'Sala Demo 803', locacao: loc.l803, tipo: 'EX', valor: 230, dc: 'D', servico: servico(1), vencimento: venc('10') },
        { imovel: 'Sala Demo 803', locacao: loc.l803, tipo: 'EX', valor: 60, dc: 'C', servico: servico(2), vencimento: venc('10') },
      ] },
    ],
  });
  const ordemAtual = await ordemRepasse({
    descricao: `${PREFIXO_ORDEM} - este mês`, filial: 1, inicio: iniAtual, fim: fimAtual, pgto: pgtoAtual, oa: oaAtual,
    proprietarios: [
      { codigo: a, mvto: [
        { imovel: 'Loja Demo 801', locacao: loc.l801b, tipo: 'RA', valor: 2880, aluguel: 3200, vencimento: `${iniAtual.slice(0, 8)}10` },
        { imovel: 'Loja Demo 801', locacao: loc.l801b, tipo: 'TA', valor: 320, dc: 'D', vencimento: `${iniAtual.slice(0, 8)}10` },
        { imovel: 'Loja Demo 802', locacao: loc.l802, tipo: 'RA', valor: 2700, aluguel: 3000, vencimento: `${iniAtual.slice(0, 8)}10` },
        { imovel: 'Loja Demo 802', locacao: loc.l802, tipo: 'TA', valor: 300, dc: 'D', vencimento: `${iniAtual.slice(0, 8)}10` },
      ] },
    ],
  });
  if (filial2) {
    await ordemRepasse({
      descricao: `${PREFIXO_ORDEM} - Londrina`, filial: 2, inicio: iniAnt, fim: fimAnt, pgto: pgtoAnt, oa: oaAnt,
      proprietarios: [{ codigo: c, mvto: [
        { imovel: 'Sala Demo 804', locacao: loc.l804, tipo: 'RA', valor: 1980, aluguel: 2200, vencimento: venc('10') },
        { imovel: 'Sala Demo 804', locacao: loc.l804, tipo: 'TA', valor: 220, dc: 'D', vencimento: venc('10') },
      ] }],
    });
  }

  // Relatórios apurados pela API demo (auditoria real)
  await u.prepararApi();
  const apurados = [];
  for (const corpo of [
    { filial: 1, data_pag_inicial: iniAnt, data_pag_final: fimAnt, exibir_extras: 'S' },
    { proprietario: a, ordem_repasse: ordemAtual, exibir_extras: 'N' },
    { filial: 0, data_pag_inicial: iniAnt, data_pag_final: fimAnt, exibir_extras: 'S' },
  ]) {
    const r = await u.api('POST', '/repasse_personalizado/apurar', corpo, { tolerar: true });
    if (r && r.id) apurados.push(r.id);
  }
  // Rafael (3) sem a 457: a tela e o menu mostram o aviso
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 3 AND OPCOES LIKE '457.%'`);
  ctx.contagem['Repasse personalizado (relatórios apurados)'] = apurados.length;
}

module.exports = { gerar };
