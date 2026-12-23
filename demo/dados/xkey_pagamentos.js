// XKEY Pagamentos (link de pagamento): integração da empresa 1 ligada ao simulador (demo/xkey_pagamentos_simulado.js, porta
// 3082 — nada sai da máquina), o link no tipo de recebimento 2 (Boleto bancário, o dos títulos do demo) e o tipo "Crédito de
// orçamento", usado nos links de orçamentos e pedidos. Tudo gravado pela API (a configuração duas vezes: desligada e depois
// ligada), para o histórico ter alterações reais.
// Sozinho: node demo/dados/xkey_pagamentos.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');
const { TOKEN, HASH } = require('../xkey_pagamentos_simulado');

const SIM = `http://127.0.0.1:${process.env.PORTA_XKEY_PAGAMENTOS || 3082}`;
const NOME_CREDITO = 'Crédito de orçamento (link)';
const LINK = { ativo: 'S', pix: 'S', boleto: 'S', debito: 'N', credito: 'S', parcelas: 6, validade: 3, unidade: 'DIA', conta_cartao: 4, conta_pix: 5 };

async function limpar() {
  await u.sql(`DELETE FROM ${u.T('financeiro', 'ct_receb_linkpagamento')} WHERE APP = 'loja-demonstracao'`);
  await u.sql(`DELETE FROM ${u.T('principal', 'integracao_increazy')}`);
  await u.sql(`UPDATE ${u.T('financeiro', 'tip_rece')} SET INCREAZY = 'N'`);
}

async function gerar(ctx) {
  const avisar = (aviso) => { if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso); };
  if (!(await u.existeTabela('principal', 'integracao_increazy'))) { avisar('XKEY Pagamentos: a tabela integracao_increazy não existe no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'integracao_increazy')}`);
  if (existe.qtd > 0) { avisar('XKEY Pagamentos: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();

  await u.api('PUT', '/empresa/1/integracao_xkey_pagamentos', { ativo: 'N', url: SIM, token: TOKEN, hash: HASH });
  await u.api('PUT', '/tipo_recebimento/2', { ...(await u.api('GET', '/tipo_recebimento/2')), link_pagamento: LINK });
  let [credito] = await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', 'tip_rece')} WHERE NOME = ? LIMIT 1`, [NOME_CREDITO]);
  if (!credito) {
    const r = await u.api('POST', '/tipo_recebimento/', {
      nome: NOME_CREDITO, filial: 1, tipo_recebimento_xml: '99', conta: 5, movimento_conta: 'S', usa_pag_rec_antecipado: 'S', ativo: 'S', tipo_juros: 'S', link_pagamento: LINK,
    });
    credito = { c: r.codigo };
  }
  await u.api('PUT', '/empresa/1/integracao_xkey_pagamentos', { ativo: 'S', tipo: credito.c });
  if (ctx && ctx.contagem) ctx.contagem['XKEY Pagamentos (tipos com link)'] = 2;
  else console.log('XKEY Pagamentos: integração da empresa 1 ligada ao simulador');
  return 1;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('XKEY Pagamentos: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
