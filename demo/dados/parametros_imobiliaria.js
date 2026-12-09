// Imobiliária > Parâmetros gerais: contabilidade fictícia para a tela (o banco demo não tem plano de contas):
//   - plano de contas contábil "Demo" (contas analíticas com código contábil e código relacional) e históricos
//     contábeis "Demo";
//   - os serviços padrão que faltavam (repasse líquido e bruto, I.R. do proprietário) nas empresas 1 e 2;
//   - empresa 1 completa: contas de todos os grupos, repasse com juros e multa, históricos por serviço (baixa e
//     provisão) e serviços extras (res sperata e IPTU) com as contas;
//   - empresa 2 só com os serviços (sem contas nem listas) e empresa 4 sem parâmetros (a tela inclui na gravação; a 3 do demo é inativa).
// Reexecutável: contas e históricos "Demo" com o mesmo código não são criados de novo; as listas da empresa 1 são
// regravadas. Roda depois de ordens_aluguel.js (serviços e parâmetros das empresas 1 e 2).
const u = require('./util');

const CONTAS = [
  [9101, '1.1.01.001', 'Caixa geral (demo)', '51'],
  [9102, '1.1.01.002', 'Banco conta movimento (demo)', '52'],
  [9103, '1.1.03.001', 'Aluguéis a receber (demo)', '120'],
  [9104, '2.1.04.001', 'Repasses a pagar a proprietários (demo)', '410'],
  [9105, '2.1.04.002', 'Proprietários - conta corrente (demo)', '411'],
  [9106, '3.1.01.001', 'Receita de aluguéis (demo)', '701'],
  [9107, '3.1.01.002', 'Receita de taxa de administração (demo)', '702'],
  [9108, '3.1.01.003', 'Receita de faturamento de loja (demo)', '703'],
  [9109, '3.1.01.004', 'Receita de res sperata (demo)', '704'],
  [9110, '2.1.05.001', 'IPTU a repassar (demo)', '450'],
];
const HISTORICOS = [
  [9201, 'Recebimento de aluguel (demo)', '191'],
  [9202, 'Provisão de aluguel a receber (demo)', '192'],
  [9203, 'Recebimento da taxa de administração (demo)', '193'],
  [9204, 'Repasse ao proprietário (demo)', '194'],
  [9205, 'Recebimento de faturamento de loja (demo)', '195'],
  [9206, 'Recebimento de res sperata (demo)', '196'],
];

async function servico(T, nome) {
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} WHERE APLICACAO = ?`, [nome]);
  if (existe) return existe.CODIGO;
  const [maior] = await u.sql(`SELECT COALESCE(MAX(CODIGO), 0) + 1 AS PROXIMO FROM ${T('publico', 'cad_serv')}`);
  await u.inserir('publico', 'cad_serv', [{ CODIGO: maior.PROXIMO, APLICACAO: nome, DATA_CADASTRO: u.dia(-90), ATIVO: 'S' }]);
  return maior.PROXIMO;
}

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'plano_contabil'], ['principal', 'contabil_historico'], ['principal', 'contabil_param_imobiliaria'],
    ['principal', 'contabil_param_imobiliaria_historico'], ['principal', 'contabil_param_imobiliaria_extras']]) {
    if (!(await u.existeTabela(banco, tabela))) { ctx.avisos.push(`Parâmetros da Imobiliária: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  for (const [codigo, contabil, nome, relacional] of CONTAS) {
    const [existe] = await u.sql(`SELECT ID_PLANO FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [codigo]);
    if (!existe) {
      await u.inserir('principal', 'plano_contabil', [{ FILIAL: 1, CODIGO: codigo, NOME: nome, ANA_SIN: 'A', NIVEL: 5, COD_CONTABIL: contabil,
        TIPO_CONTA: contabil.startsWith('1') ? 'A' : contabil.startsWith('2') ? 'P' : 'R', ATIVA: 'S', COD_RELACIONAL: relacional, DATA_CADASTRO: u.dia(-120) }]);
    }
  }
  for (const [codigo, descricao, relacional] of HISTORICOS) {
    const [existe] = await u.sql(`SELECT ID_HISTORICO FROM ${T('principal', 'contabil_historico')} WHERE ID_HISTORICO = ?`, [codigo]);
    if (!existe) await u.inserir('principal', 'contabil_historico', [{ ID_HISTORICO: codigo, DESCRICAO: descricao, PADRAO: 'S', COD_RELACIONAL: relacional, DATA_CADASTRO: u.dia(-120) }]);
  }
  const s = {
    locacao: await servico(T, 'Aluguel'), taxa: await servico(T, 'Taxa de administração'), faturloja: await servico(T, 'Faturamento de loja'),
    irrf: await servico(T, 'IRRF sobre aluguel'), repasse: await servico(T, 'Repasse de aluguel'), bruto: await servico(T, 'Repasse bruto de aluguel'),
    irProp: await servico(T, 'IR do proprietário'), res: await servico(T, 'Res sperata'), iptu: await servico(T, 'IPTU (demo)'),
  };
  const servicos = {
    IMOBILIARIA_COD_LOCACAO: s.locacao, IMOBILIARIA_COD_TAXAADM: s.taxa, IMOBILIARIA_COD_REPASSE: s.repasse, IMOBILIARIA_REPASSE_BRUTO: s.bruto,
    IMOBILIARIA_COD_IRRF: s.irrf, IMOBILIARIA_COD_IR_PROPRIETARIO: s.irProp, IMOBILIARIA_COD_FATURLOJA: s.faturloja, IMOBILIARIA_RES_SPERATA: s.res,
  };
  const contas = {
    ID_RECEB_ALUGUEL_LOJA_PROP_DEBITO: 9102, ID_RECEB_ALUGUEL_LOJA_PROP_CREDITO: 9106,
    ID_RECEB_ALUGUEL_LOJA_ADM_DEBITO: 9102, ID_RECEB_ALUGUEL_LOJA_ADM_CREDITO: 9105,
    ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_DEBITO: 9105, ID_TAXA_GERAR_CONTAB_BAIXA_PAGAR_CREDITO: 9107,
    ID_REPASSE_ALUGUEL_LOJA_ADM_DEBITO: 9105, ID_REPASSE_ALUGUEL_LOJA_ADM_CREDITO: 9102,
    ID_REPASSE_BRUTO_DEBITO: 9104, ID_REPASSE_BRUTO_CREDITO: 9105,
    ID_FATURLOJA_DEBITO: 9102, ID_FATLOJA_CREDITO_REPASSAR_NAO: 9108,
    ID_RESSPERATA_DEBITO_PROPRIA: 9102, ID_RESSPERATA_CREDITO_PROPRIA: 9109,
    ID_RESSPERATA_DEBITO_ADM: 9102, ID_RESSPERATA_CREDITO_ADM: 9105,
  };
  const colunas = { ...servicos, ...contas, REPASSE_COM_JUROS: 'S', REPASSE_COM_MULTA: 'S', REPASSE_SEM_TAXA: 'N', CONSIDERAR_TIPRECE_PARCELAS: 'N' };
  for (const filial of [1, 2]) {
    const valores = filial === 1 ? colunas : servicos;
    const [existe] = await u.sql(`SELECT ID FROM ${T('principal', 'contabil_param_imobiliaria')} WHERE LIG_ID_FILIAL = ? ORDER BY ID LIMIT 1`, [filial]);
    if (existe) {
      await u.sql(`UPDATE ${T('principal', 'contabil_param_imobiliaria')} SET ${Object.keys(valores).map((c) => `\`${c}\` = ?`).join(', ')} WHERE ID = ?`,
        [...Object.values(valores), existe.ID]);
    } else {
      await u.inserir('principal', 'contabil_param_imobiliaria', [{ LIG_ID_FILIAL: filial, DATA_CADASTRO: u.dia(-90), ...valores }]);
    }
  }
  // Empresa 4 sem parâmetros: a tela mostra a inclusão
  await u.sql(`DELETE FROM ${T('principal', 'contabil_param_imobiliaria_historico')} WHERE LIG_ID_FILIAL IN (1, 4)`);
  await u.sql(`DELETE FROM ${T('principal', 'contabil_param_imobiliaria_extras')} WHERE LIG_ID_FILIAL IN (1, 4)`);
  await u.sql(`DELETE FROM ${T('principal', 'contabil_param_imobiliaria')} WHERE LIG_ID_FILIAL = 4`);
  await u.inserir('principal', 'contabil_param_imobiliaria_historico', [
    [s.locacao, 9201, 'B'], [s.locacao, 9202, 'P'], [s.taxa, 9203, 'B'], [s.repasse, 9204, 'B'], [s.faturloja, 9205, 'B'], [s.res, 9206, 'B'],
  ].map(([servicoId, historico, operacao]) => ({ LIG_ID_FILIAL: 1, LIG_ID_SERVICO: servicoId, LIG_ID_HISTORICO: historico, PROVISAO_BAIXA: operacao })));
  await u.inserir('principal', 'contabil_param_imobiliaria_extras', [
    [s.res, 9102, 9109], [s.iptu, 9102, 9110],
  ].map(([servicoId, debito, credito]) => ({ LIG_ID_FILIAL: 1, LIG_ID_SERVICO: servicoId, LIG_ID_CONTA_DEBITO: debito, LIG_ID_CONTA_CREDITO: credito })));
  ctx.contagem['Parâmetros da Imobiliária: contas contábeis demo'] = CONTAS.length;
  ctx.contagem['Parâmetros da Imobiliária: históricos contábeis demo'] = HISTORICOS.length;
}

module.exports = { gerar };
