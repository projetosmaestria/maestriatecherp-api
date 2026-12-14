// Recebimentos > títulos descontados no banco (chamado 52469; prints da wiki e testes de tela): quatro duplicatas
// fictícias da empresa 1 lançadas pela API e marcadas como descontadas como o desktop grava (DATA_DESCONTO e
// CONTA_DESCONTO = conta do banco): a vencer, vencida, vence hoje e uma já recebida (continua "Recebido").
// Reexecutável (apaga e recria o que gerou: documentos RDS-).
const u = require('./util');

async function gerar(ctx) {
  const T = u.T;
  const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'RDS-%'`)).map((x) => x.c);
  if (antigos.length) await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);

  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
  const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 4 OFFSET 3`)).map((x) => x.c);
  const [banco] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} ORDER BY NOME LIKE '%Bradesco%' DESC, NOME LIKE '%Banco%' DESC, CODIGO LIMIT 1`);
  const lista = [
    { documento: 'RDS-0301', valor: 4280, vencimento: u.dia(25), descontado: u.dia(-5), historico: 'Duplicata descontada - pedido 1187' },
    { documento: 'RDS-0302', valor: 1960.5, vencimento: u.dia(-4), descontado: u.dia(-20), historico: 'Duplicata descontada - pedido 1152' },
    { documento: 'RDS-0303', valor: 735.9, vencimento: u.dia(0), descontado: u.dia(-12), historico: 'Duplicata descontada - pedido 1169' },
    { documento: 'RDS-0304', valor: 2500, vencimento: u.dia(-10), descontado: u.dia(-30), historico: 'Duplicata descontada e já liquidada', recebido: u.dia(-10) },
  ];
  let criados = 0;
  for (const [i, m] of lista.entries()) {
    const r = await u.api('POST', '/contas_receber/', {
      filial: 1, cliente: clientes[i % clientes.length], documento: m.documento, parcela: 1, vendedor: 4, valor: m.valor, vencimento: m.vencimento,
      tipo_recebimento: 2, plano_financeiro: plano ? plano.c : 0, competencia: `${m.vencimento.slice(5, 7)}/${m.vencimento.slice(0, 4)}`, historico: m.historico,
    });
    const codigo = u.idDe(r);
    if (!codigo) continue;
    criados++;
    await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET DATA_DESCONTO = ?, CONTA_DESCONTO = ? WHERE CODIGO = ?`, [m.descontado, banco ? banco.c : 0, codigo]);
    if (m.recebido) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET DATA_PGTO = ?, VALOR_PAGO = VALOR WHERE CODIGO = ?`, [m.recebido, codigo]);
  }
  ctx.contagem.receber_descontados = `${criados} títulos descontados`;
}

module.exports = { gerar };
