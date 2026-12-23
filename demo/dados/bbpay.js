// BB Pay (link de pagamento do Banco do Brasil): integração da empresa 1 ligada ao simulador (demo/bbpay_simulado.js, porta
// 3078 — nada sai da máquina), com um certificado fictício gerado aqui, e o tipo de recebimento "BB Pay" com PIX e boleto na
// conta do Banco do Brasil. Gravado pela API (desligada e depois ligada), para o histórico ter alterações reais.
// Pré-requisito: scripts_banco/script_bbpay.sql aplicado no demo.
// Sozinho: node demo/dados/bbpay.js [--limpar]   (com a API demo e o simulador no ar: demo/subir.sh)
const u = require('./util');
const { certificado } = require('./cobranca_itau_inter');
const { CLIENT_ID, CLIENT_SECRET, APP_KEY, CONVENIO } = require('../bbpay_simulado');

const SIM = `http://127.0.0.1:${process.env.PORTA_BBPAY || 3078}`;
const NOME = 'BB Pay (PIX e boleto)';
const ESCOPOS = ['checkout.solicitacoes-requisicao', 'checkout.solicitacoes-info', 'checkout.pagamentos-info'];

async function limpar() {
  await u.sql(`DELETE FROM ${u.T('financeiro', 'ct_receb_linkpagamento')} WHERE TIPO = 'BBPAY'`);
  await u.sql(`DELETE FROM ${u.T('principal', 'integracao_bbpay')}`);
  await u.sql(`UPDATE ${u.T('financeiro', 'tip_rece')} SET BBPAY = 'N'`);
}

async function gerar(ctx) {
  const avisar = (aviso) => { if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso); };
  if (!(await u.existeTabela('principal', 'integracao_bbpay'))) { avisar('BB Pay: a tabela integracao_bbpay não existe no demo'); return 0; }
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'integracao_bbpay')}`);
  if (existe.qtd > 0) { avisar('BB Pay: a integração já existe no banco demo; use --limpar para gerar de novo'); return 0; }
  if (!ctx || !ctx.avisos) await u.prepararApi();

  const cert = certificado('COMERCIAL EXEMPLO LTDA:11222333000181');
  await u.api('PUT', '/empresa/1/integracao_bbpay', {
    ativo: 'N', url_token: `${SIM}/oauth/token`, url: `${SIM}/checkout`, app_key: APP_KEY, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, escopos: ESCOPOS,
    certificado_crt: Buffer.from(cert.crt).toString('base64'), certificado_key: Buffer.from(cert.key).toString('base64'),
  });
  await u.api('PUT', '/empresa/1/integracao_bbpay', { ativo: 'S' });
  const [conta] = await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', 'ct_mvto')} WHERE TIPO_CONTA = 'B' AND NOME LIKE 'Banco do Brasil%' ORDER BY CODIGO LIMIT 1`);
  const bbpay = { ativo: 'S', pix: 'S', boleto: 'S', convenio: CONVENIO, validade: 3, unidade: 'DIA', conta: conta.c };
  const [tipo] = await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', 'tip_rece')} WHERE NOME = ? LIMIT 1`, [NOME]);
  if (tipo) await u.api('PUT', `/tipo_recebimento/${tipo.c}`, { ...(await u.api('GET', `/tipo_recebimento/${tipo.c}`)), bbpay });
  else await u.api('POST', '/tipo_recebimento/', { nome: NOME, filial: 1, tipo_recebimento_xml: '17', conta: conta.c, movimento_conta: 'S', ativo: 'S', tipo_juros: 'S', bbpay });
  if (ctx && ctx.contagem) ctx.contagem['BB Pay (tipo de recebimento)'] = 1;
  else console.log('BB Pay: integração da empresa 1 ligada ao simulador');
  return 1;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('BB Pay: dados do demo apagados'); }
      await gerar(null);
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
