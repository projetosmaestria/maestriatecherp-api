// Lote contábil da baixa de pagamentos (Financeiro > Pagamentos > Baixar), para os prints e os testes:
//   - módulo Contábil liberado e a estrutura contábil integrando a baixa do contas a pagar;
//   - plano de contas contábil fictício e enxuto (ativo, passivo e despesas), com as contas analíticas usadas no lote;
//   - competências do ano atual abertas na empresa 1 e dezembro do ano anterior encerrado (caso de bloqueio);
//   - Banco do Brasil (conta 4) e Caixa da loja (conta 1) ligados às contas contábeis de bancos e caixa;
//   - a criação do título também contabilizada (pagamentos e recebimentos) e um histórico padrão no Banco do Brasil.
// Reexecutável: só grava o que ainda não existe.
const u = require('./util');

const T = u.T;
const PLANO = [
  // [CODIGO, COD_CONTABIL, NOME, ANA_SIN, NIVEL, TIPO_CONTA, DEB_CRE]
  [9001, '1', 'Ativo', 'S', 1, 'A', 'D'],
  [9002, '1.1', 'Ativo circulante', 'S', 2, 'A', 'D'],
  [9003, '1.1.1', 'Disponível', 'S', 3, 'A', 'D'],
  [9004, '1.1.1.01', 'Caixa geral', 'A', 4, 'A', 'D'],
  [9005, '1.1.1.02', 'Banco do Brasil - conta movimento', 'A', 4, 'A', 'D'],
  [9010, '2', 'Passivo', 'S', 1, 'P', 'C'],
  [9011, '2.1', 'Passivo circulante', 'S', 2, 'P', 'C'],
  [9012, '2.1.1', 'Fornecedores', 'S', 3, 'P', 'C'],
  [9013, '2.1.1.01', 'Fornecedores nacionais', 'A', 4, 'P', 'C'],
  [9020, '3', 'Despesas', 'S', 1, 'R', 'D'],
  [9021, '3.1', 'Despesas operacionais', 'S', 2, 'R', 'D'],
  [9022, '3.1.1.01', 'Energia elétrica', 'A', 3, 'R', 'D'],
  [9023, '3.1.1.02', 'Aluguel', 'A', 3, 'R', 'D'],
  [9024, '3.1.1.03', 'Serviços contábeis', 'A', 3, 'R', 'D'],
  [9025, '3.1.1.04', 'Juros e multas pagos', 'A', 3, 'R', 'D'],
];

async function gerar(ctx) {
  await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET CONTABIL = 'True'`);
  const [est] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'contabil_estrutura')}`);
  if (!est.qtd) {
    await u.inserir('principal', 'contabil_estrutura', [{
      FILIAL: 1, NIVEL_MAXIMO: 4, NIVEL1: 1, NIVEL2: 1, NIVEL3: 1, NIVEL4: 2, NIVEL5: 0, NIVEL6: 0, MASCARA: '9.9.9.99', FORMA_LANCAMENTOS: 'L',
      INTEGRAR_CONTAS_RECEBER: 'N', INTEGRAR_COMPRAS: 'N', INTEGRAR_FATURAMENTO: 'N', INTEGRAR_IMOBILIARIA: 'N', TIPO_COMPETENCIA: 'M',
      INTEGRAR_CONTAS_PAGAR: 'S', CONTAB_CRIACAO_PAGAR: 'N', CONTAB_BAIXA_PAGAR: 'S', CONTAB_CRIACAO_RECEBER: 'N', CONTAB_BAIXA_RECEBER: 'N',
    }]);
  } else {
    await u.sql(`UPDATE ${T('principal', 'contabil_estrutura')} SET INTEGRAR_CONTAS_PAGAR = 'S', CONTAB_BAIXA_PAGAR = 'S'`);
  }
  // Lote na criação do título (pagamentos e recebimentos) e na baixa dos recebimentos: a tela pergunta depois de cadastrar o título
  await u.sql(`UPDATE ${T('principal', 'contabil_estrutura')} SET INTEGRAR_CONTAS_RECEBER = 'S', CONTAB_BAIXA_RECEBER = 'S', CONTAB_CRIACAO_PAGAR = 'S', CONTAB_CRIACAO_RECEBER = 'S'`);
  for (const [codigo, cod, nome, anaSin, nivel, tipo, dc] of PLANO) {
    const [x] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE CODIGO = ?`, [codigo]);
    if (!x.qtd) {
      await u.inserir('principal', 'plano_contabil', [{
        FILIAL: 1, CODIGO: codigo, NOME: nome, ANA_SIN: anaSin, NIVEL: nivel, COD_CONTABIL: cod, TIPO_CONTA: tipo, ATIVA: 'S', COD_RELACIONAL: String(codigo),
        DEB_CRE: dc, ID_CONTA_TITULAR: 0, DATA_CADASTRO: u.dia(-60), DATA_ALTERACAO: u.dia(-60),
      }]);
    }
  }
  const ano = new Date().getFullYear();
  const comps = [[ano - 1, 12, 'E'], ...Array.from({ length: 12 }, (_, i) => [ano, i + 1, 'A'])];
  for (const [exercicio, mes, status] of comps) {
    const [x] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = 1 AND EXERCICIO = ? AND COMPETENCIA = ?`, [exercicio, mes]);
    if (!x.qtd) {
      await u.inserir('principal', 'contabil_competencia', [{
        FILIAL: 1, EXERCICIO: exercicio, COMPETENCIA: mes, STATUS: status, DATA_APURACAO_RESULTADO: '0000-00-00',
        DATA_ENCERRAMENTO: status === 'E' ? `${ano}-01-10` : '0000-00-00', DATA_CADASTRO: u.dia(-60),
      }]);
    }
  }
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET LIG_ID_CONTA_CONTABIL = 9005 WHERE CODIGO = 4 AND IFNULL(LIG_ID_CONTA_CONTABIL, 0) = 0`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET LIG_ID_CONTA_CONTABIL = 9004 WHERE CODIGO = 1 AND IFNULL(LIG_ID_CONTA_CONTABIL, 0) = 0`);
  // Histórico padrão do Banco do Brasil (pagamento e recebimento): vem sugerido no primeiro lançamento do lote da baixa
  const [hist] = await u.sql(`SELECT MIN(ID_HISTORICO) id FROM ${T('principal', 'contabil_historico')}`);
  const [despesa] = await u.sql(`SELECT MIN(ID_HISTORICO) id FROM ${T('principal', 'contabil_historico')} WHERE DESCRICAO LIKE 'Despesas%'`);
  if (hist && hist.id) {
    await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET LIG_ID_HISTORICO_PAGAR = ? WHERE CODIGO = 4 AND IFNULL(LIG_ID_HISTORICO_PAGAR, 0) = 0`, [(despesa && despesa.id) || hist.id]);
    await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET LIG_ID_HISTORICO = ? WHERE CODIGO = 4 AND IFNULL(LIG_ID_HISTORICO, 0) = 0`, [hist.id]);
  }
  const [plano] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'plano_contabil')} WHERE ANA_SIN = 'A'`);
  ctx.contagem.baixa_pagar_contabil = { contas_analiticas: plano.qtd, competencias: comps.length };
}

module.exports = { gerar };
