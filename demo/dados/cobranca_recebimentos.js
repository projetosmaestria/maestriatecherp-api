// Cobrança em Recebimentos (Mais ações > Cobrança; prints da wiki e testes de tela): uma nota com quatro parcelas (uma
// vencida com boleto, duas a vencer com boleto e uma sem boleto gerado), um contrato com duas parcelas recebidas juntas no
// caixa das entregas (dinheiro com troco e Pix) e duas em aberto, para o comprovante de pagamento, e o modelo do recibo
// personalizado. Fictício e reexecutável (documentos CBR- e modelo "Exemplo - recibo de recebimento").
const u = require('./util');
const boleto = require('../../services/financeiro/remessa_pagamento/boleto');

const JULIANA = 4;
const MODELO = 'Exemplo - recibo de recebimento';

/** Linha digitável válida (Banco do Brasil) com o vencimento e o valor. */
function linhaDigitavel(vencimento, valor, numero) {
  const dias = Math.round((Date.parse(`${vencimento}T00:00:00Z`) - Date.UTC(2025, 1, 22)) / 86400000);
  const partes = ['0019', String(1000 + dias).padStart(4, '0') + String(Math.round(valor * 100)).padStart(10, '0') + `0000003128557${String(numero).padStart(10, '0')}17`];
  const semDv = partes[0] + partes[1];
  return boleto.codigoBarrasParaLinhaDigitavel(partes[0] + boleto.dvGeral(semDv) + partes[1]);
}

async function apiComo(usuario, metodo, rota, corpo) {
  const { gerar, tokenAplicacao } = require('../token');
  const r = await fetch(u.API + rota, {
    method: metodo, headers: { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(usuario) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) u.falhas.push(`${metodo} ${rota} (usuário ${usuario}) -> ${r.status}: ${JSON.stringify(json).slice(0, 300)}`);
  return r.ok ? json : null;
}

async function gerar(ctx) {
  const T = u.T;
  const receb = T('financeiro', 'ct_receb');
  // Os recebidos ficam (a baixa tem lançamentos no caixa); os em aberto são refeitos
  await u.sql(`DELETE FROM ${receb} WHERE DOCUMENTO LIKE 'CBR-%' AND IFNULL(VALOR_PAGO, 0) = 0`);
  const [venda] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
  const [nota] = await u.sql(`SELECT n.CODIGO c, n.CODIGO_CLI_FOR cliente FROM ${T('principal', 'cad_nf')} n JOIN ${T('publico', 'cad_clie')} c ON c.CODIGO = n.CODIGO_CLI_FOR
    WHERE n.CLI_FOR = 'C' AND n.FILIAL = 1 AND c.ATIVO = 'S' AND c.EMAIL <> '' AND NOT EXISTS (SELECT 1 FROM ${receb} r WHERE r.CHAVE_MVTO = n.CODIGO) ORDER BY n.CODIGO DESC LIMIT 1`);
  const [outro] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND CODIGO <> ? ORDER BY CODIGO LIMIT 1 OFFSET 14`, [nota ? nota.cliente : 0]);
  const criar = async (m) => u.idDe(await u.api('POST', '/contas_receber/', {
    filial: 1, cliente: m.cliente, documento: m.doc, parcela: m.parcela, vendedor: 4, valor: m.valor, vencimento: m.vencimento, tipo_recebimento: 2,
    plano_financeiro: venda ? venda.c : 0, competencia: `${m.vencimento.slice(5, 7)}/${m.vencimento.slice(0, 4)}`, historico: m.historico,
  }));
  let criados = 0;
  if (nota) {
    for (const [i, dias] of [-12, 18, 48, 78].entries()) {
      const vencimento = u.dia(dias);
      const codigo = await criar({ cliente: nota.cliente, doc: 'CBR-0001', parcela: i + 1, valor: 1250, vencimento, historico: 'Venda de mercadorias' });
      if (!codigo) continue;
      criados++;
      await u.sql(`UPDATE ${receb} SET CHAVE_MVTO = ?, LINHA_DIGITAVEL = ?, NUM_BLOQUETO = ? WHERE CODIGO = ?`, [nota.c, i < 3 ? linhaDigitavel(vencimento, 1250, 90100 + i) : '', i < 3 ? String(90100 + i) : '', codigo]);
    }
  } else ctx.avisos.push('Cobrança em Recebimentos: nenhuma nota de saída sem títulos no demo.');

  const [pago] = await u.sql(`SELECT COUNT(*) n FROM ${receb} WHERE DOCUMENTO LIKE 'CBR-0002%' AND VALOR_PAGO > 0`);
  const pagos = [];
  for (const [i, dias] of [-5, 0, 30, 60].entries()) {
    if (i < 2 && pago.n) continue;
    const codigo = await criar({ cliente: outro.c, doc: 'CBR-0002', parcela: i + 1, valor: 480, vencimento: u.dia(dias), historico: 'Contrato de manutenção' });
    if (!codigo) continue;
    criados++;
    if (i < 2) pagos.push(codigo);
  }
  if (pagos.length) {
    const p = await apiComo(JULIANA, 'GET', `/baixa_titulos/preparar?codigos=${pagos.join(',')}`);
    const devido = p ? Math.round(p.titulos.reduce((s, x) => s + x.devido, 0) * 100) / 100 : 0;
    const troco = Math.round((1000 - devido) * 100) / 100;
    if (p) await apiComo(JULIANA, 'POST', '/baixa_titulos', { tipo: 'R', data: u.dia(0), titulos: pagos.map((codigo) => ({ codigo })), troco, historico: 'Recebido na entrega', formas: { dinheiro: 600, pix: { valor: 400, conta: 4 } } });
  }

  const { blocos } = require('../../services/documentos/catalogo');
  const bloco = (chave) => (blocos('recibo_recebimento').find((b) => b.chave === chave) || {}).html || '';
  await u.sql(`DELETE FROM ${T('principal', 'documento_modelo')} WHERE DESCRICAO = ?`, [MODELO]);
  await u.api('POST', '/documento_modelo/', { descricao: MODELO, tipo: 'recibo_recebimento', filial: 1, todos: 'S', conteudo: bloco('cabecalho_empresa') + bloco('recibo_recebimento'), rodape: bloco('rodape_pagina'), pagina: { altura_rodape: 10 } }, { tolerar: true });
  ctx.contagem.cobranca_recebimentos = `${criados} títulos e 1 modelo de recibo`;
}

module.exports = { gerar };
