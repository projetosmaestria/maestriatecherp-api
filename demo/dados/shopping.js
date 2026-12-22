// Shopping: módulo liberado à empresa do demo (principal.empresas_liberacao, a mesma liberação que o desktop confere;
// sem ela o SAX Web não mostra o módulo) e os dados fictícios das telas dele:
//   - serviços do condomínio, da publicidade e da chamada de capital, e os quatro parâmetros do sistema do Shopping;
//   - dez boxes "Box A-01" a "Box B-05" da empresa 1, com proprietário e coeficientes que somam 1 entre os ativos;
//   - locações nas duas empresas, como nos clientes: a empresa 1 cobra o condomínio e a 2, a publicidade. Cobre box com
//     duas locações (mesmo locatário e locatários diferentes), locação de dois boxes, com o término vencido, inativa, e
//     box vago e box inativo;
//   - extras de débito e de crédito, à vista e em parcelas do mesmo lote, ainda não faturados;
//   - histórico dos boxes.
// Reexecutável: os boxes "Box A-"/"Box B-" e tudo o que é deles são recriados. Roda depois de clientes, fornecedores e imobiliaria.
const u = require('./util');
const { T } = u;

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
      await u.sql(`DELETE FROM ${T('principal', 'shp_locacoes_box')} WHERE ID_LOCACAO IN (?)`, [locs]);
      await u.sql(`DELETE FROM ${T('principal', 'shp_locacoes')} WHERE ID_LOCACAO IN (?)`, [locs]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'shp_extras')} WHERE LIG_ID_IMOVEL IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('principal', 'box_historico')} WHERE ID_BOX IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('principal', 'box_socios')} WHERE LIG_ID_BOX IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE ID_BOX IN (?)`, [antigos]);
  }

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
    [servico.condominio, servico.publicidade, servico.chamada, clientes[7 % clientes.length].c]);

  // Boxes e proprietários
  const [tipo] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = 1 ORDER BY ID_TIPO LIMIT 1`);
  const idBox = {};
  for (const [i, [numero, interna, frontal, cond, publ, chamada, ativo]] of BOXES.entries()) {
    idBox[numero] = await u.inserir('principal', 'boxes', [{
      NUMERO: numero, LIG_ID_FILIAL: 1, LIG_ID_TIPOADMIN: tipo ? tipo.ID_TIPO : 0, AREA_INTERNA: interna, AREA_FRONTAL: frontal,
      COEF_CONDOMINIO: cond, COEF_PUBLICIDADE: publ, COEF_CHAMADACAPITAL: chamada, ATIVO: ativo ? 'True' : 'False', DATA_CADASTRO: u.dia(-1200),
    }]);
    await u.inserir('principal', 'box_socios', [{
      LIG_ID_BOX: idBox[numero], LIG_CODIGO_SOCIO: fornecedores[i % fornecedores.length], QUOTA_SOCIO: 100, PRINCIPAL: 'True', DATA_CADASTRO: u.dia(-1200),
    }]);
  }

  // Locações e histórico (os textos seguem os do desktop)
  const historico = Object.entries(idBox).map(([numero, id]) => ({ ID_BOX: id, TIPO_IMOVEL: 'B', TIPO_MVTO: 'C', HISTORICO: `Cadastro do Box: ${numero}`, DATA_MVTO: u.dia(-1200), HORA_MVTO: '09:15:00', ID_USUARIO: 1 }));
  for (const [filial, cliente, boxes, inicio, termino, ativa] of LOCACOES) {
    const c = clientes[cliente];
    const id = await u.inserir('principal', 'shp_locacoes', [{
      ID_FILIAL: filial, ID_LOCATARIO: c.c, STATUS_LOCACAO: 0, ATIVO: ativa ? 'S' : 'N', DATA_CADASTRO: u.dia(inicio), DATA_ALTERACAO: ativa ? null : u.dia(termino),
      DATA_INICIO: u.dia(inicio), DATA_TERMINO: termino === null ? '0000-00-00' : u.dia(termino), AGRUPAR_BOLETO: boxes.length > 1 ? 'S' : 'N',
      OBSERVACAO: filial === 1 ? 'Demo - condomínio' : 'Demo - publicidade',
    }]);
    for (const n of boxes) {
      const socio = fornecedores[BOXES.findIndex((b) => b[0] === n) % fornecedores.length];
      await u.inserir('principal', 'shp_locacoes_box', [{ ID_LOCACAO: id, ID_BOX: idBox[n], ID_SOCIO_PRINC: socio }]);
      historico.push({ ID_BOX: idBox[n], TIPO_IMOVEL: 'B', TIPO_MVTO: 'L', HISTORICO: `Cadastro da Locação: ${id} - Locatário: ${c.n}`, DATA_MVTO: u.dia(inicio), HORA_MVTO: '10:30:00', ID_USUARIO: 1 });
      if (!ativa) historico.push({ ID_BOX: idBox[n], TIPO_IMOVEL: 'B', TIPO_MVTO: 'L', HISTORICO: `INATIVAÇÃO da Locação: ${id} - Locatário: ${c.n}`, DATA_MVTO: u.dia(termino), HORA_MVTO: '16:40:00', ID_USUARIO: 1 });
    }
  }
  await u.inserir('principal', 'box_historico', historico);

  // Extras (débito e crédito) ainda não faturados; as três parcelas da água são do mesmo lote
  const extra = (box, serv, valor, tipoFat, dc, vencimento, parcela, lote, obs) => ({
    LIG_ID_IMOVEL: idBox[box], LIG_ID_SERVICO: serv, VALOR: valor, TIPO_FATURAMENTO: tipoFat, DEB_CRE: dc, TIPO_IMOVEL: 'B', PARCELA: parcela, VENCIMENTO: u.dia(vencimento),
    OBSERVACAO: obs, DATA_CADASTRO: u.dia(-5), ID_LOTE: lote, ID_USUARIO: 1, ID_FILIAL: tipoFat === 'P' ? 2 : 1,
  });
  await u.inserir('principal', 'shp_extras', [
    extra('Box A-01', servico.agua, 86.4, 'C', 'D', 15, 1, 1, 'Demo - consumo de água'),
    extra('Box A-01', servico.agua, 86.4, 'C', 'D', 45, 2, 1, 'Demo - consumo de água'),
    extra('Box A-01', servico.agua, 86.4, 'C', 'D', 75, 3, 1, 'Demo - consumo de água'),
    extra('Box A-02', servico.condominio, 120, 'C', 'C', 15, 1, 2, 'Demo - desconto combinado no condomínio'),
    extra('Box A-04', servico.condominio, 95.3, 'C', 'D', 15, 1, 3, 'Demo - segunda chave do depósito'),
    extra('Box B-01', servico.publicidade, 250, 'P', 'D', 15, 1, 4, 'Demo - campanha de fim de ano'),
  ]);
  Object.assign(ctx.contagem, { 'Boxes do Shopping': BOXES.length, 'Locações do Shopping': LOCACOES.length });
}

module.exports = { gerar };

if (require.main === module) {
  const ctx = { avisos: [], contagem: {} };
  gerar(ctx).then(() => { console.log('Módulo Shopping no demo:', JSON.stringify(ctx.contagem), ctx.avisos.join(' ')); return u.fechar(); })
    .catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
