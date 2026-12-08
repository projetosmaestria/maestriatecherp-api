// Títulos a pagar dados como perdidos (data de inadimplência preenchida), para a situação "Perdidos" da listagem de
// Pagamentos e o selo "Perdido" da grade e da prévia. Tudo fictício. Reexecutável.
const u = require('./util');

async function gerar() {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'PERDIDO-DEMO%'`);
  const base = await u.sql(`SELECT FILIAL, FORNECEDOR, CENTRO_CUSTO, DEPART, TIPO_PAGAMENTO FROM ${T('financeiro', 'ct_pagar')}
    WHERE VALOR > 0 AND FORNECEDOR > 0 GROUP BY FORNECEDOR ORDER BY FORNECEDOR LIMIT 2`);
  const linhas = base.map((b, i) => ({
    FILIAL: b.FILIAL, DOCUMENTO: `PERDIDO-DEMO-${i + 1}`, FORNECEDOR: b.FORNECEDOR, COMPRADOR: 0, VALOR: [1850, 640.5][i],
    VENCIMENTO: u.dia(-(220 + i * 40)), HISTORICO: Buffer.from('Cobrança encerrada sem pagamento; título dado como perdido.', 'latin1'), // campo binário em latin1, como o desktop grava
    CENTRO_CUSTO: b.CENTRO_CUSTO, SERIE: 0, DEPART: b.DEPART, VALOR_PAGO: 0, PARCIAL: 'N', DATA_LANCAMENTO: u.dia(-(250 + i * 40)),
    CHAVE_MVTO: 0, PARCELA: 1, TIPO_PAGAMENTO: b.TIPO_PAGAMENTO, AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, LIBERADO_PAGAMENTO: 'N',
    INADIMPLENCIA: u.dia(-(30 + i * 10)),
  }));
  if (linhas.length) await u.inserir('financeiro', 'ct_pagar', linhas);
}

module.exports = { gerar };
