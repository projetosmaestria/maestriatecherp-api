// Baixa de pagamentos com cheques e crédito do fornecedor (Financeiro > Pagamentos > Baixar), para os prints e os testes:
//   - talão de cheques do Banco do Brasil (conta 4), folhas 000101 a 000120 em branco, pela API (POST /talao_cheque);
//   - crédito de R$ 300,00 da Energia Exemplo (fornecedor 22, títulos 25 e 35 em aberto), pela API (POST /credito_fornecedor);
//   - dois cheques recebidos de clientes fictícios em carteira (situação C), para repassar ao fornecedor.
// Reexecutável: o talão só é gravado se a conta ainda não tem folhas; o crédito e os cheques são marcados no histórico.
const u = require('./util');

const T = u.T;
const MARCA = '[demo pagar formas]';
const CONTA_TALAO = 4;
const FORNECEDOR_CREDITO = 22;

async function gerar(ctx) {
  const [talao] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'che_emit')} WHERE CONTA = ?`, [CONTA_TALAO]);
  if (!talao.qtd) await u.api('POST', '/talao_cheque', { conta: CONTA_TALAO, primeiro: 101, ultimo: 120, data: u.dia(-30) });

  const [cred] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'cred_forn')} WHERE FORNECEDOR = ? AND CONVERT(HISTORICO USING latin1) LIKE ?`, [FORNECEDOR_CREDITO, `%${MARCA}%`]);
  if (!cred.qtd) {
    await u.api('POST', '/credito_fornecedor', { fornecedor: FORNECEDOR_CREDITO, tipo: 'C', valor: 300, historico: `Devolução de cobrança em duplicidade da fatura de outubro ${MARCA}` });
  }

  const [cheques] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'cheques')} WHERE HISTORICO LIKE ?`, [`%${MARCA}%`]);
  if (!cheques.qtd) {
    const clientes = await u.sql(`SELECT CODIGO, NOME FROM ${T('publico', 'cad_clie')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 2`);
    const linhas = [
      { numero: '850412', banco: '001', agencia: '3102', conta: '45871-2', valor: 450, venc: 12 },
      { numero: '002377', banco: '341', agencia: '0815', conta: '10322-9', valor: 275.5, venc: 25 },
    ];
    for (const [i, c] of linhas.entries()) {
      const cli = clientes[i] || clientes[0] || { CODIGO: 0, NOME: 'Cliente de demonstração' };
      await u.inserir('financeiro', 'cheques', [{
        CONTA_ORIGEM: 5, CONTA_DESTINO: 0, CLIENTE: cli.CODIGO, NUM_CHEQUE: c.numero, BANCO: c.banco, AGENCIA: c.agencia, CONTA: c.conta, VALOR: c.valor,
        JUROS: 0, VENCIMENTO: u.dia(c.venc), EMITENTE: cli.NOME, HISTORICO: `Cheque recebido de ${cli.NOME} ${MARCA}`, SITUACAO: 'C', COD_CAIXA: 0,
        ALINEA: 0, DATA_CADASTRO: u.dia(-5), FORNEC_PAGO: 0, CONTA_DEPOSITO: 0, CONTA_DESCONTO: 0, FILIAL_DEPOSITO: 0,
      }]);
    }
  }
  const [folhas] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'che_emit')} WHERE CONTA = ? AND SITUACAO = 'A' AND VALOR = 0`, [CONTA_TALAO]);
  const [carteira] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'cheques')} WHERE SITUACAO = 'C'`);
  ctx.contagem.baixa_pagar_formas = { folhas_em_branco: folhas.qtd, cheques_em_carteira: carteira.qtd };
}

module.exports = { gerar };
