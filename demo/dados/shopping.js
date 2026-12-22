// Shopping: módulo liberado à empresa do demo (principal.empresas_liberacao, a mesma liberação que o desktop confere;
// sem ela o SAX Web não mostra o módulo) e os dados fictícios das telas dele:
//   - serviços do condomínio, da publicidade e da chamada de capital, e os quatro parâmetros do sistema do Shopping;
//   - dez boxes "Box A-01" a "Box B-05" da empresa 1, com proprietário e coeficientes que somam 1 entre os ativos;
//   - locações nas duas empresas, como nos clientes: a empresa 1 cobra o condomínio e a 2, a publicidade. Cobre box com
//     duas locações (mesmo locatário e locatários diferentes), locação de dois boxes, com o término vencido, inativa, e
//     box vago e box inativo;
//   - extras de débito e de crédito, à vista e em parcelas do mesmo lote; em aberto, um em ordem, um numa nota, um individual,
//     um de box vago e um antigo sem vencimento (os dois casos que a tela destaca);
//   - histórico dos boxes, com uma linha "Adicionado Box" gravada sem o box, como o desktop faz;
//   - transação "Cobrança do Shopping" nas empresas 1 e 2, com série própria, e, pela API, três ordens de faturamento: uma
//     faturada no mês passado (com extra na nota), uma com prévia para faturar e uma só cadastrada; e um extra individual faturado;
//   - pela API, três ordens de chamada de capital: uma definitiva no mês passado, uma com prévia e uma só cadastrada; o
//     primeiro proprietário recebe um título só (opção do cadastro do fornecedor) e o Box B-02 tem dois proprietários;
//   - a locação do Box A-04 numa ordem de faturamento (não pode ser excluída nem trocar de empresa) e com dois títulos em
//     aberto do locatário (inativar pede confirmação).
// Reexecutável: os boxes "Box A-"/"Box B-" e tudo o que é deles são recriados. Roda depois de clientes, fornecedores e imobiliaria.
const u = require('./util');
const { T } = u;

const DOCUMENTO = 'SHP-DEMO-';
const SERVICOS = { condominio: 'Condomínio do shopping', publicidade: 'Publicidade (fundo de promoção)', chamada: 'Chamada de capital', agua: 'Consumo de água da loja' };
// [identificação, área interna, área frontal, coef. condomínio, coef. publicidade, coef. chamada de capital, ativo]
const BOXES = [
  ['Box A-01', 42.5, 6, 0.12, 0.13, 0.12, true],
  ['Box A-02', 38, 5.5, 0.105, 0.11, 0.105, true],
  ['Box A-03', 38, 5.5, 0.105, 0.11, 0.105, true],
  ['Box A-04', 55, 8, 0.15, 0.16, 0.15, true],
  ['Box A-05', 30, 4.2, 0.085, 0.08, 0.085, true],
  ['Box B-01', 61.8, 9, 0.17, 0.17, 0.17, true],
  ['Box B-02', 33.4, 4.8, 0.09, 0.085, 0.09, true],
  ['Box B-03', 28.9, 4, 0.08, 0.075, 0.08, true],
  ['Box B-04', 35, 5, 0.095, 0.08, 0.095, true],
  ['Box B-05', 25, 3.5, 0.07, 0.06, 0.07, false],
];
// [empresa, posição do locatário na lista de clientes, boxes, início (dias), término (dias; null = sem término), ativa]
const LOCACOES = [
  [1, 0, ['Box A-01'], -700, 395, true],
  [2, 0, ['Box A-01'], -700, 395, true],
  [1, 1, ['Box A-02', 'Box A-03'], -420, 310, true],
  [2, 1, ['Box A-02', 'Box A-03'], -420, 310, true],
  [1, 2, ['Box A-04'], -1100, -35, true],
  [2, 2, ['Box A-04'], -1100, -35, true],
  // Locatários diferentes em cada empresa
  [1, 3, ['Box B-01'], -300, 430, true],
  [2, 4, ['Box B-01'], -300, 430, true],
  [1, 5, ['Box B-02'], -200, null, true],
  // Locação encerrada: o Box B-03 está vago
  [1, 6, ['Box B-03'], -900, -170, false],
  [2, 6, ['Box B-03'], -900, -170, false],
];

const SERIE = 'SH';
const TRANSACAO = 95;

/** Apaga as notas e os títulos da série do Shopping e todas as ordens, para gerar de novo. */
async function limparFaturamento() {
  const series = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'series')} WHERE TRIM(NOME) = ? AND FILIAL IN (1, 2)`, [SERIE])).map((x) => x.c);
  if (series.length) {
    const notas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_nf')} WHERE SERIE IN (?)`, [series])).map((x) => x.c);
    if (notas.length) {
      await u.sql(`DELETE FROM ${T('principal', 'mvto_servicos')} WHERE CHAVE_MVTO IN (?)`, [notas]);
      await u.sql(`DELETE FROM ${T('principal', 'vend_nf')} WHERE COD_NF IN (?)`, [notas]);
      await u.sql(`DELETE FROM ${T('principal', 'shp_fatur_box')} WHERE ID_FATUR IN (?)`, [notas]);
      await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CHAVE_MVTO IN (?)`, [notas]);
      await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO IN (?)`, [notas]);
    }
    await u.sql(`UPDATE ${T('principal', 'series')} SET ULT_NF = 1200 WHERE CODIGO IN (?)`, [series]);
  }
  for (const t of ['shp_previa_fatur', 'shp_previa_mvto_servicos', 'shp_previa_finalizado', 'shp_fatur_ordem', 'shp_ordens_fatur']) await u.sql(`DELETE FROM ${T('principal', t)}`);
}

/** Transação de venda de serviço e série do Shopping, copiadas da "Prestação de serviços" do demo. */
async function transacaoDoShopping(plano) {
  const [modelo] = await u.sql(`SELECT * FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND CODIGO = 19`);
  if (!modelo) return null;
  const [serieModelo] = await u.sql(`SELECT * FROM ${T('principal', 'series')} WHERE CODIGO = ?`, [modelo.SERIE1]);
  const series = {};
  for (const filial of [1, 2]) {
    const [existe] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'series')} WHERE FILIAL = ? AND TRIM(NOME) = ?`, [filial, SERIE]);
    const { CODIGO, ...serie } = serieModelo;
    series[filial] = existe ? existe.c : await u.inserir('principal', 'series', [{ ...serie, FILIAL: filial, NOME: SERIE, ULT_NF: 1200 }]);
    const { ID, ...transacao } = modelo;
    await u.sql(`DELETE FROM ${T('principal', 'transacoes')} WHERE FILIAL = ? AND CODIGO = ?`, [filial, TRANSACAO]);
    await u.inserir('principal', 'transacoes', [{ ...transacao, FILIAL: filial, CODIGO: TRANSACAO, NOME: 'Cobrança do Shopping', CENTRO_CUSTO: plano, SERIE1: series[filial], SERIE2: 0, SERIE3: 0, SERIE4: 0, SERIE5: 0, GERA_FINANCEIRO: 'S', TRIBUT: 'N' }]);
  }
  return series;
}

/** Mês de uma data, a "meses" de distância: { dia: 'AAAA-MM-DD', texto: 'MM/AAAA' }. */
function mes(meses, diaDoMes) {
  const [ano, m] = u.dia(0).split('-').map(Number);
  const d = new Date(Date.UTC(ano, m - 1 + meses, diaDoMes));
  return { dia: d.toISOString().slice(0, 10), texto: `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}` };
}

/** Ordens de faturamento e o extra individual, pela API (o histórico de alterações fica real). */
async function gerarOrdens(ctx, idBox) {
  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' ORDER BY CODIGO LIMIT 1`);
  const series = plano && await transacaoDoShopping(plano.c);
  if (!series) { ctx.avisos.push('Shopping: sem plano financeiro ou transação de serviço no demo; as ordens não foram geradas.'); return; }
  // Tipo de recebimento padrão das duas empresas (obrigatório nos títulos)
  const [recebimento] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET REC_PADRAO = ? WHERE FILIAL IN (1, 2) AND COALESCE(REC_PADRAO, 0) = 0`, [recebimento.c]);
  const nova = async (filial, servico, vencimento, faturamento, valor) => (await u.api('POST', '/shp_ordem_fatur', {
    descricao: `${servico === 'C' ? 'Condomínio' : 'Publicidade'} ${vencimento.texto}`, filial, servico, data_fatur: faturamento, vencimento: vencimento.dia, valor, transacao: TRANSACAO, serie: series[filial], plano_financeiro: plano.c,
  })).codigo;
  const passado = await nova(1, 'C', mes(0, 10), mes(-1, 25).dia, 48500);
  await u.api('POST', `/shp_ordem_fatur/${passado}/previa`, {});
  await u.api('POST', `/shp_ordem_fatur/${passado}/faturar`, {});
  const aFaturar = await nova(1, 'C', mes(1, 28), mes(0, 25).dia, 49000);
  await u.api('PUT', `/shp_ordem_fatur/${aFaturar}`, { ...await u.api('GET', `/shp_ordem_fatur/${aFaturar}`), valor: 49800 });
  await u.api('POST', `/shp_ordem_fatur/${aFaturar}/previa`, {});
  await nova(2, 'P', mes(1, 28), mes(0, 25).dia, 12600);
  const individual = await u.api('GET', `/shp_extra/faturar?box=${idBox['Box B-01']}`);
  await u.api('POST', '/shp_extra/faturar', { extras: individual.empresas[0].extras.map((e) => e.id), transacao: TRANSACAO, serie: series[1], plano_financeiro: plano.c, vencimento: u.dia(10) });
  ctx.contagem['Ordens de faturamento do Shopping'] = 3;
}

/** Apaga as ordens de chamada de capital e os títulos delas, para gerar de novo. */
async function limparChamadas() {
  const titulos = (await u.sql(`SELECT DISTINCT ID_CT_RECEB c FROM ${T('principal', 'shp_chamadacap_box')} WHERE ID_CT_RECEB > 0`)).map((x) => x.c);
  if (titulos.length) await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?) AND DOCUMENTO LIKE 'CAP%'`, [titulos]);
  for (const t of ['shp_chamadacap_previa', 'shp_chamadacap_definitivo', 'shp_chamadacap_box', 'shp_ordens_chamadacap']) await u.sql(`DELETE FROM ${T('principal', t)}`);
}

/** Ordens de chamada de capital, pela API (o histórico de alterações fica real). */
async function gerarChamadas(ctx) {
  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' ORDER BY CODIGO LIMIT 1`);
  const [recebimento] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE COALESCE(ATIVO, 'S') <> 'N' AND COALESCE(FILIAL, 0) IN (0, 1) ORDER BY CODIGO LIMIT 1`);
  if (!plano || !recebimento) { ctx.avisos.push('Shopping: sem plano financeiro ou tipo de recebimento no demo; as chamadas de capital não foram geradas.'); return; }
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET RECEB_CHAMADACAP_ID = ?, PLANO_CHAMADACAP_ID = ? WHERE FILIAL = 1`, [recebimento.c, plano.c]);
  const nova = async (descricao, vencimento, faturamento, valor, observacao = '') => (await u.api('POST', '/shp_chamada_capital', {
    descricao, filial: 1, data_fatur: faturamento, vencimento: vencimento.dia, valor, tipo_recebimento: recebimento.c, plano_financeiro: plano.c, centro_custo: 0, observacao,
  })).codigo;
  const passada = await nova('Reforma da fachada - 1ª parcela', mes(0, 20), mes(-1, 20).dia, 60000, 'Aprovada na assembleia dos proprietários');
  await u.api('POST', `/shp_chamada_capital/${passada}/previa`, {});
  await u.api('POST', `/shp_chamada_capital/${passada}/definitivo`, {});
  const aGerar = await nova('Reforma da fachada - 2ª parcela', mes(1, 28), mes(0, 20).dia, 60000);
  await u.api('PUT', `/shp_chamada_capital/${aGerar}`, { ...await u.api('GET', `/shp_chamada_capital/${aGerar}`), valor: 62500.05 });
  await u.api('POST', `/shp_chamada_capital/${aGerar}/previa`, {});
  await nova('Troca do gerador', mes(2, 20), mes(1, 20).dia, 38000);
  ctx.contagem['Ordens de chamada de capital'] = 3;
}

async function gerar(ctx) {
  if (!await u.existeTabela('principal', 'empresas_liberacao')) {
    ctx.avisos.push('Shopping: tabela empresas_liberacao não encontrada; o módulo fica sem liberação.');
    return;
  }
  await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET SHOPPING = 'True'`);
  if (!(await u.existeTabela('principal', 'shp_locacoes')) || !(await u.existeTabela('principal', 'box_historico'))) {
    ctx.avisos.push('Shopping: faltam tabelas (rode scripts_banco/script_shopping.sql); os boxes e as locações não foram gerados.');
    return;
  }

  // Recria só o que é destes boxes
  const antigos = (await u.sql(`SELECT ID_BOX id FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Box A-%' OR NUMERO LIKE 'Box B-%'`)).map((b) => b.id);
  if (antigos.length) {
    const locs = (await u.sql(`SELECT DISTINCT ID_LOCACAO l FROM ${T('principal', 'shp_locacoes_box')} WHERE ID_BOX IN (?)`, [antigos])).map((r) => r.l);
    if (locs.length) {
      await u.sql(`DELETE FROM ${T('principal', 'shp_fatur_ordem')} WHERE ID_LOCACAO IN (?)`, [locs]);
      await u.sql(`DELETE FROM ${T('principal', 'shp_locacoes_box')} WHERE ID_LOCACAO IN (?)`, [locs]);
      await u.sql(`DELETE FROM ${T('principal', 'shp_locacoes')} WHERE ID_LOCACAO IN (?)`, [locs]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'shp_extras')} WHERE LIG_ID_IMOVEL IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('principal', 'shp_box_ct_receb')} WHERE ID_CODIGO_IMOVEL IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE '${DOCUMENTO}%'`);
    await u.sql(`DELETE FROM ${T('principal', 'box_historico')} WHERE ID_BOX IN (?) OR (ID_BOX = 0 AND HISTORICO LIKE 'Adicionado Box: %')`, [antigos]);
    await u.sql(`DELETE FROM ${T('principal', 'box_socios')} WHERE LIG_ID_BOX IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE ID_BOX IN (?)`, [antigos]);
  }

  // Ordens de faturamento do demo, com as notas e os títulos delas
  await limparFaturamento();
  await limparChamadas();
  // Serviços e parâmetros do sistema
  const servico = {};
  for (const [chave, nome] of Object.entries(SERVICOS)) {
    const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} WHERE APLICACAO = ? LIMIT 1`, [nome]);
    servico[chave] = existe ? existe.CODIGO : await u.inserir('publico', 'cad_serv', [{ APLICACAO: nome, ATIVO: 'S' }]);
  }
  const clientes = (await u.sql(`SELECT CODIGO c, TRIM(NOME) n FROM ${T('publico', 'cad_clie')} WHERE CHAR_LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(CPF, ''), '.', ''), '/', ''), '-', '')) = 14
    AND COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 8`));
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 4 OFFSET 5`)).map((f) => f.c);
  if (clientes.length < 7 || !fornecedores.length) { ctx.avisos.push('Shopping: faltam clientes ou fornecedores no demo.'); return; }
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET SERV_CONDOMINIO = ?, SERV_PUBLICIDADE = ?, SERV_CHAMADACAPITAL = ?, CLIENTE_DIFER_CHAMADACAPITAL = ?`,
    [servico.condominio, servico.publicidade, servico.chamada, clientes[0].c]);

  // Cada proprietário dos boxes tem o cliente dele (o box vago é cobrado do proprietário)
  for (const [i, f] of fornecedores.entries()) {
    const [ja] = await u.sql(`SELECT c.CODIGO c FROM ${T('publico', 'cad_forn')} f JOIN ${T('publico', 'cad_clie')} c ON c.CODIGO = f.CLIENTE_COPIA_ID WHERE f.CODIGO = ?`, [f]);
    if (!ja) await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET CLIENTE_COPIA_ID = ? WHERE CODIGO = ?`, [clientes[i % clientes.length].c, f]);
  }

  // A diferença de centavos da chamada de capital vai para o cliente do primeiro proprietário, que recebe um título só.
  // O endereço completo é exigido para gerar os títulos
  const [primeiro] = await u.sql(`SELECT CLIENTE_COPIA_ID c FROM ${T('publico', 'cad_forn')} WHERE CODIGO = ?`, [fornecedores[0]]);
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET CLIENTE_DIFER_CHAMADACAPITAL = ?`, [primeiro.c]);
  await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET AGRUP_CHAMADACAP = IF(CODIGO = ?, 'S', 'N') WHERE CODIGO IN (?)`, [fornecedores[0], fornecedores]);
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} c JOIN ${T('publico', 'cad_forn')} f ON f.CLIENTE_COPIA_ID = c.CODIGO SET c.ENDERECO = IF(TRIM(COALESCE(c.ENDERECO, '')) = '', 'Rua das Palmeiras', c.ENDERECO),
    c.NUMERO = IF(TRIM(COALESCE(c.NUMERO, '')) = '', '100', c.NUMERO), c.CIDADE = IF(TRIM(COALESCE(c.CIDADE, '')) = '', 'Curitiba', c.CIDADE) WHERE f.CODIGO IN (?)`, [fornecedores]);

  // Boxes e proprietários
  const [tipo] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = 1 ORDER BY ID_TIPO LIMIT 1`);
  const idBox = {};
  for (const [i, [numero, interna, frontal, cond, publ, chamada, ativo]] of BOXES.entries()) {
    idBox[numero] = await u.inserir('principal', 'boxes', [{
      NUMERO: numero, LIG_ID_FILIAL: 1, LIG_ID_TIPOADMIN: tipo ? tipo.ID_TIPO : 0, AREA_INTERNA: interna, AREA_FRONTAL: frontal,
      COEF_CONDOMINIO: cond, COEF_PUBLICIDADE: publ, COEF_CHAMADACAPITAL: chamada, ATIVO: ativo ? 'True' : 'False', DATA_CADASTRO: u.dia(-1200),
    }]);
    // O Box B-02 é de dois proprietários
    const dois = numero === 'Box B-02' && fornecedores.length > 1;
    const socio = (posicao, quota, principal) => ({ LIG_ID_BOX: idBox[numero], LIG_CODIGO_SOCIO: fornecedores[posicao % fornecedores.length], QUOTA_SOCIO: quota, PRINCIPAL: principal, DATA_CADASTRO: u.dia(-1200) });
    await u.inserir('principal', 'box_socios', dois ? [socio(i, 60, 'True'), socio(i + 1, 40, 'False')] : [socio(i, 100, 'True')]);
  }

  // Locações e histórico (os textos seguem os do desktop)
  const historico = Object.entries(idBox).map(([numero, id]) => ({ ID_BOX: id, TIPO_IMOVEL: 'B', TIPO_MVTO: 'C', HISTORICO: `Cadastro do Box: ${numero}`, DATA_MVTO: u.dia(-1200), HORA_MVTO: '09:15:00', ID_USUARIO: 1 }));
  const locacaoDe = {};
  for (const [filial, cliente, boxes, inicio, termino, ativa] of LOCACOES) {
    const c = clientes[cliente];
    const id = await u.inserir('principal', 'shp_locacoes', [{
      ID_FILIAL: filial, ID_LOCATARIO: c.c, STATUS_LOCACAO: 0, ATIVO: ativa ? 'S' : 'N', DATA_CADASTRO: u.dia(inicio), DATA_ALTERACAO: ativa ? null : u.dia(termino),
      DATA_INICIO: u.dia(inicio), DATA_TERMINO: termino === null ? '0000-00-00' : u.dia(termino), AGRUPAR_BOLETO: boxes.length > 1 ? 'S' : 'N',
      OBSERVACAO: filial === 1 ? 'Demo - condomínio' : 'Demo - publicidade',
    }]);
    locacaoDe[`${filial}|${boxes[0]}`] = { id, cliente: c.c };
    for (const n of boxes) {
      const socio = fornecedores[BOXES.findIndex((b) => b[0] === n) % fornecedores.length];
      await u.inserir('principal', 'shp_locacoes_box', [{ ID_LOCACAO: id, ID_BOX: idBox[n], ID_SOCIO_PRINC: socio }]);
      historico.push({ ID_BOX: idBox[n], TIPO_IMOVEL: 'B', TIPO_MVTO: 'L', HISTORICO: `Cadastro da Locação: ${id} - Locatário: ${c.n}`, DATA_MVTO: u.dia(inicio), HORA_MVTO: '10:30:00', ID_USUARIO: 1 });
      if (!ativa) historico.push({ ID_BOX: idBox[n], TIPO_IMOVEL: 'B', TIPO_MVTO: 'L', HISTORICO: `INATIVAÇÃO da Locação: ${id} - Locatário: ${c.n}`, DATA_MVTO: u.dia(termino), HORA_MVTO: '16:40:00', ID_USUARIO: 1 });
    }
  }
  const dupla = locacaoDe['1|Box A-02'].id;
  historico.push({ ID_BOX: 0, TIPO_IMOVEL: 'B', TIPO_MVTO: 'L', HISTORICO: `Adicionado Box: ${idBox['Box A-03']}/Box A-03 da locação: ${dupla}`, DATA_MVTO: u.dia(-60), HORA_MVTO: '14:20:00', ID_USUARIO: 1 });
  historico.push({ ID_BOX: idBox['Box A-01'], TIPO_IMOVEL: 'B', TIPO_MVTO: 'C', HISTORICO: 'Alteração do Coeficiente do Condomínio. De: 0.115000 para: 0.120000', DATA_MVTO: u.dia(-45), HORA_MVTO: '11:05:00', ID_USUARIO: 1 });
  await u.inserir('principal', 'box_historico', historico);

  // Locação já faturada (ordem fictícia) e com títulos em aberto
  const faturada = locacaoDe['1|Box A-04'];
  await u.inserir('principal', 'shp_fatur_ordem', [{ ID_ORDEM: 9001, ID_FATUR: 0, ID_LOCACAO: faturada.id }]);
  const [modelo] = await u.sql(`SELECT TIPO_RECEBIMENTO t, CENTRO_CUSTO c, DEPART d, VENDEDOR v FROM ${T('financeiro', 'ct_receb')} WHERE FILIAL = 1 AND TIPO_RECEBIMENTO > 0 AND CENTRO_CUSTO > 0 ORDER BY CODIGO LIMIT 1`);
  for (const [i, vencimento] of [-20, 10].entries()) {
    const titulo = await u.inserir('financeiro', 'ct_receb', [{
      FILIAL: 1, DOCUMENTO: `${DOCUMENTO}${i + 1}`, CLIENTE: faturada.cliente, VALOR: 1875.4, VENCIMENTO: u.dia(vencimento), HISTORICO: 'Condomínio do shopping (demonstração)',
      DATA_LANCAMENTO: u.dia(-35), CHAVE_MVTO: 0, PARCELA: 1, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', PROVISAO: 'N', DESCONTO: 0, JUROS: 0, ACRESCIMO: 0, AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0,
      TIPO_RECEBIMENTO: modelo.t, CENTRO_CUSTO: modelo.c, DEPART: modelo.d, VENDEDOR: modelo.v,
      COMPETENCIA: `${u.dia(vencimento).slice(5, 7)}/${u.dia(vencimento).slice(0, 4)}`,
    }]);
    await u.inserir('principal', 'shp_box_ct_receb', [{ ID_CODIGO_IMOVEL: idBox['Box A-04'], TIPO_IMOVEL: 'B', ID_CT_RECEB: titulo, LIG_ID_ORDEM: 9001, LIG_ID_LOCATARIO: faturada.cliente }]);
  }

  // Extras (débito e crédito); as três parcelas da água são do mesmo lote. O lote 5 está na ordem fictícia e o 6, numa nota do demo
  const [nota] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE NUMERO_NF > 0 AND FILIAL = 1 ORDER BY CODIGO DESC LIMIT 1`);
  const extra = (box, serv, valor, tipoFat, dc, vencimento, parcela, lote, obs) => ({
    LIG_ID_IMOVEL: idBox[box], LIG_ID_SERVICO: serv, VALOR: valor, TIPO_FATURAMENTO: tipoFat, DEB_CRE: dc, TIPO_IMOVEL: 'B', PARCELA: parcela, VENCIMENTO: vencimento === null ? '0000-00-00' : u.dia(vencimento), ID_FATUR: 0, ID_ORDEMFATUR: 0,
    OBSERVACAO: obs, DATA_CADASTRO: u.dia(-5), ID_LOTE: lote, ID_USUARIO: 1, ID_FILIAL: tipoFat === 'P' ? 2 : 1,
  });
  await u.inserir('principal', 'shp_extras', [
    extra('Box A-01', servico.agua, 86.4, 'C', 'D', 15, 1, 1, 'Demo - consumo de água'),
    extra('Box A-01', servico.agua, 86.4, 'C', 'D', 45, 2, 1, 'Demo - consumo de água'),
    extra('Box A-01', servico.agua, 86.4, 'C', 'D', 75, 3, 1, 'Demo - consumo de água'),
    extra('Box A-02', servico.condominio, 120, 'C', 'C', 15, 1, 2, 'Demo - desconto combinado no condomínio'),
    extra('Box A-04', servico.condominio, 95.3, 'C', 'D', 15, 1, 3, 'Demo - segunda chave do depósito'),
    extra('Box B-01', servico.publicidade, 250, 'P', 'D', 15, 1, 4, 'Demo - campanha de fim de ano'),
    { ...extra('Box A-04', servico.agua, 132.75, 'C', 'D', -15, 1, 5, 'Demo - consumo de água do mês anterior'), ID_ORDEMFATUR: 9001 },
    { ...extra('Box A-01', servico.agua, 74.9, 'C', 'D', -45, 1, 6, 'Demo - consumo de água já cobrado'), ID_FATUR: nota ? nota.CODIGO : 0, ID_ORDEMFATUR: nota ? 9000 : 0 },
    extra('Box B-02', servico.agua, 180, 'M', 'D', 20, 1, 7, 'Demo - reparo no hidrômetro da loja'),
    extra('Box B-03', servico.condominio, 60, 'C', 'D', 25, 1, 8, 'Demo - limpeza do box vago'),
    extra('Box B-01', servico.agua, 210, 'M', 'D', 10, 1, 9, 'Demo - conserto da porta da loja'),
    extra('Box B-01', servico.agua, 30, 'M', 'C', 10, 1, 10, 'Demo - abatimento combinado do conserto'),
    extra('Box A-01', servico.agua, 91.2, 'C', 'D', -20, 1, 11, 'Demo - consumo de água do mês passado'),
    extra('Box A-05', servico.publicidade, 45, 'P', 'D', null, 1, 0, 'Demo - lançamento antigo sem vencimento'),
  ]);
  await gerarOrdens(ctx, idBox);
  await gerarChamadas(ctx);
  Object.assign(ctx.contagem, { 'Boxes do Shopping': BOXES.length, 'Locações do Shopping': LOCACOES.length });
}

module.exports = { gerar };

if (require.main === module) {
  const ctx = { avisos: [], contagem: {} };
  u.prepararApi().then(() => gerar(ctx)).then(() => { console.log('Módulo Shopping no demo:', JSON.stringify(ctx.contagem), ctx.avisos.join(' ')); return u.fechar(); })
    .catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
