// Recebimentos e Pagamentos > Mais ações: gerar contabilidade, gerar faturamento do recebimento e recalcular rateio.
// Depois de baixa_pagar_contabil.js (módulo e plano contábil), relatorio_rateios.js e pedagogia_contratos.js:
//   - estrutura contábil integrando também a baixa do contas a receber;
//   - empresa 1 faturando ao receber a parcela;
//   - no contrato de matrícula com a matrícula paga, a 3ª mensalidade recebida no Banco do Brasil (sem lote e sem nota);
//   - dois rateios de pagamento que não fecham com o título: RAT-7201 (R$ 24,00 a mais) e RAT-7202, já pago (R$ 100,00 a menos).
// O RAT-7203 já sai divergente do relatorio_rateios.js. Reexecutável.
// Sozinho: node demo/dados/contabil_rateios.js
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  if (!ctx) await u.prepararApi();
  await u.sql(`UPDATE ${T('principal', 'contabil_estrutura')} SET INTEGRAR_CONTAS_RECEBER = 'S', CONTAB_BAIXA_RECEBER = 'S'`);
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET FATURAR_AO_RECEBER_PARCELA = 'S' WHERE FILIAL = 1`);
  const [parcela] = await u.sql(`SELECT t.CODIGO codigo, t.VALOR valor, IFNULL(t.VALOR_PAGO, 0) pago FROM ${T('financeiro', 'ct_receb')} t
    JOIN ${T('principal', 'par_orca')} p ON p.CODIGO = t.PARCELA_ID
    WHERE p.PARCELA = 3 AND p.ORCAMENTO = (SELECT MAX(p2.ORCAMENTO) FROM ${T('financeiro', 'ct_receb')} t2 JOIN ${T('principal', 'par_orca')} p2 ON p2.CODIGO = t2.PARCELA_ID
      JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p2.ORCAMENTO WHERE o.TIPO = '4' AND o.OBSERVACOES LIKE 'Matrícula demo%' AND t2.VALOR_PAGO > 0)
    ORDER BY t.CODIGO LIMIT 1`);
  if (parcela && !Number(parcela.pago)) {
    await u.api('POST', '/baixa_titulos', {
      tipo: 'R', data: u.dia(0), titulos: [{ codigo: String(parcela.codigo), desconto: 0, juros: 0, multa: 0 }], conta: 4,
      formas: { dinheiro: Number(parcela.valor), cheques: [], cartoes: [] },
    }, { tolerar: true });
  }
  // Divergência gravada direto: pela tela o rateio sempre fecha com o título
  for (const [documento, valor, diferenca] of [['RAT-7201', 476, 24], ['RAT-7202', 2600, -100]]) {
    await u.sql(`UPDATE ${T('financeiro', 'ct_rateio')} r JOIN ${T('financeiro', 'ct_pagar')} t ON t.CODIGO = r.PAGAR_ID
      SET r.VALOR = ? WHERE t.DOCUMENTO = ? AND r.VALOR = ?`, [valor + diferenca, documento, valor]);
  }
  if (ctx && ctx.contagem) ctx.contagem.contabil_rateios = { recebimento: parcela ? parcela.codigo : null, rateios_divergentes: 3 };
}

module.exports = { gerar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  gerar().then(() => u.falhas.forEach((f) => console.log('  ! ' + f))).then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
