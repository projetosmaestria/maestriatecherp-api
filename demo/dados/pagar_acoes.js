// Dados das ações do menu "Mais ações" e da prévia de Contas a pagar: rateio por plano/centro de custo,
// históricos do título e um agrupamento (dois títulos agrupados em um). Tudo fictício. Reexecutável.
const u = require('./util');

async function gerar() {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_rateio')} WHERE PAGAR_ID > 0`);
  await u.sql(`DELETE FROM ${T('financeiro', 'historico_pagar')}`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO = 'AGRUP-DEMO'`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET AGRUP_DESTINO = 0 WHERE AGRUP_DESTINO = 900`);

  const titulos = await u.sql(`SELECT CODIGO, VALOR, CENTRO_CUSTO, DEPART FROM ${T('financeiro', 'ct_pagar')} WHERE VALOR > 0 ORDER BY CODIGO LIMIT 12`);
  const planos = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} ORDER BY CODIGO LIMIT 6`)).map((p) => p.CODIGO);
  const centros = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'centro_custo')} ORDER BY CODIGO LIMIT 4`)).map((c) => c.CODIGO);

  // Rateio: 60% / 40% em dois planos e centros de custo
  const rateios = [];
  for (const [i, t] of titulos.slice(0, 4).entries()) {
    const v = Number(t.VALOR);
    rateios.push({ PAGAR_ID: t.CODIGO, PLANO_ID: planos[i % planos.length] || 0, CENTROCUSTO_ID: centros[i % centros.length] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: Math.round(v * 0.6 * 100) / 100, PERCENTUAL: 60, RECEBER_ID: 0, USUARIO_ID: 1 });
    rateios.push({ PAGAR_ID: t.CODIGO, PLANO_ID: planos[(i + 1) % planos.length] || 0, CENTROCUSTO_ID: centros[(i + 1) % centros.length] || 0, PROJETO_ID: 0, ATIVIDADE_ID: 0, VALOR: Math.round(v * 0.4 * 100) / 100, PERCENTUAL: 40, RECEBER_ID: 0, USUARIO_ID: 1 });
  }
  if (rateios.length) await u.inserir('financeiro', 'ct_rateio', rateios);

  // Históricos do título
  const textos = ['APROVAÇÃO DE PAGAMENTO, Usuário : 1', 'Fornecedor pediu para pagar por PIX; chave conferida no cadastro.', 'Boleto reemitido com o novo vencimento.'];
  const hist = [];
  for (const [i, t] of titulos.slice(0, 5).entries()) {
    textos.slice(0, 2 + (i % 2)).forEach((h, k) => hist.push({ PAGAR_ID: t.CODIGO, VENDEDOR_ID: [1, 4, 2][k], DATA: u.dia(-(20 - k * 4 - i)), HORA: `${String(9 + k).padStart(2, '0')}:20:00`, HISTORICO: h }));
  }
  if (hist.length) await u.inserir('financeiro', 'historico_pagar', hist);

  // Agrupamento: dois títulos em aberto agrupados em um (os originais ficam com AGRUP_DESTINO, o novo com AGRUP_ORIGEM)
  const livre = `(VALOR_PAGO IS NULL OR VALOR_PAGO = 0) AND IFNULL(AGRUP_DESTINO, 0) = 0 AND IFNULL(AGRUP_ORIGEM, 0) = 0`;
  const [dono] = await u.sql(`SELECT FORNECEDOR f FROM ${T('financeiro', 'ct_pagar')} WHERE ${livre} GROUP BY FORNECEDOR HAVING COUNT(*) >= 2 ORDER BY FORNECEDOR LIMIT 1`);
  const abertos = dono ? await u.sql(`SELECT * FROM ${T('financeiro', 'ct_pagar')} WHERE ${livre} AND FORNECEDOR = ? ORDER BY VENCIMENTO, CODIGO LIMIT 2`, [dono.f]) : [];
  if (abertos.length === 2) {
    const total = Number(abertos[0].VALOR) + Number(abertos[1].VALOR);
    await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET AGRUP_DESTINO = 900 WHERE CODIGO IN (?, ?)`, [abertos[0].CODIGO, abertos[1].CODIGO]);
    const a = abertos[0];
    await u.sql(`INSERT INTO ${T('financeiro', 'ct_pagar')} (FILIAL, DOCUMENTO, FORNECEDOR, COMPRADOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, PARCIAL,
      DATA_LANCAMENTO, CHAVE_MVTO, PARCELA, TIPO_PAGAMENTO, COMPETENCIA, AGRUP_ORIGEM, AGRUP_DESTINO, LIBERADO_PAGAMENTO)
      VALUES (?, 'AGRUP-DEMO', ?, 0, ?, ?, ?, ?, 0, ?, 0, 'N', ?, 0, 1, ?, ?, 900, 0, 'N')`,
    [a.FILIAL, a.FORNECEDOR, total, u.dia(15), `Duplicata gerada a partir de agrupamento (origem: ${abertos[0].CODIGO}, ${abertos[1].CODIGO})`, a.CENTRO_CUSTO, a.DEPART, u.dia(0), a.TIPO_PAGAMENTO, a.COMPETENCIA || '']);
  }
}

module.exports = { gerar };
