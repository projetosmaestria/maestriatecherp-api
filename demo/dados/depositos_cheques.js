// Depósitos de cheques (Financeiro > Movimento de cheques > Depósitos), para os prints e os testes:
//   - seis cheques recebidos de clientes fictícios em carteira (situação C);
//   - depósito efetuado no Banco do Brasil (conta 4) com três deles, há três dias, pela API (Salvar e efetuar);
//   - depósito a efetuar no Bradesco (conta 8) com outros dois, hoje, pela API (Salvar), depois alterado (histórico);
//   - o sexto e os cheques de baixa_pagar_formas ficam em carteira para o "Novo depósito".
// Reexecutável: os cheques são reconhecidos pelo número e os depósitos pelo histórico (sem marca, que sairia nos prints).
const u = require('./util');

const T = u.T;
const NUMEROS = ['100231', '004518', '700045', '015602', '300778', '000912'];
const HIST_EFETUADO = 'Depósito dos cheques da semana no caixa do banco';
const HIST_ABERTO = 'Depósito no Bradesco';
const PLANO = 42; // Transferências entre contas

async function gerar(ctx) {
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'cheques')} WHERE NUM_CHEQUE IN (?) AND DATA_CADASTRO = ?`, [NUMEROS, u.dia(-15)]);
  if (!ja.qtd) {
    const clientes = await u.sql(`SELECT CODIGO, NOME FROM ${T('publico', 'cad_clie')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 6`);
    const linhas = [
      { numero: '100231', banco: '001', agencia: '3102', conta: '22014-5', valor: 1250, venc: -6 },
      { numero: '004518', banco: '104', agencia: '0612', conta: '00031-8', valor: 860.4, venc: -5 },
      { numero: '700045', banco: '237', agencia: '1408', conta: '78231-0', valor: 2100, venc: -4 },
      { numero: '015602', banco: '341', agencia: '0815', conta: '55012-3', valor: 395.9, venc: -1 },
      { numero: '300778', banco: '033', agencia: '2290', conta: '13007-1', valor: 1480, venc: 0 },
      { numero: '000912', banco: '756', agencia: '3071', conta: '40110-6', valor: 640, venc: 9 },
    ];
    for (const [i, c] of linhas.entries()) {
      const cli = clientes[i % (clientes.length || 1)] || { CODIGO: 0, NOME: 'Cliente de demonstração' };
      await u.inserir('financeiro', 'cheques', [{
        CONTA_ORIGEM: 5, CONTA_DESTINO: 0, CLIENTE: cli.CODIGO, NUM_CHEQUE: c.numero, BANCO: c.banco, AGENCIA: c.agencia, CONTA: c.conta, VALOR: c.valor,
        JUROS: 0, VENCIMENTO: u.dia(c.venc), EMITENTE: cli.NOME, HISTORICO: `Recebido de ${cli.NOME} na venda do balcão`, SITUACAO: 'C', COD_CAIXA: 0,
        ALINEA: 0, DATA_CADASTRO: u.dia(-15), FORNEC_PAGO: 0, CONTA_DEPOSITO: 0, CONTA_DESCONTO: 0, FILIAL_DEPOSITO: 0,
      }]);
    }
  }

  const [deps] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'depositos')} WHERE CONVERT(HISTORICO USING utf8) LIKE ?`, [`${HIST_ABERTO}%`]);
  if (!deps.qtd) {
    const cheques = (await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'cheques')} WHERE NUM_CHEQUE IN (?) AND SITUACAO = 'C' ORDER BY CODIGO`, [NUMEROS])).map((c) => c.CODIGO);
    if (cheques.length >= 5) {
      await u.api('POST', '/deposito_cheque', {
        data_deposito: u.dia(-3), filial: 1, conta: 4, plano: PLANO, historico: HIST_EFETUADO,
        cheques: cheques.slice(0, 3), efetuar: true,
      });
      const aberto = await u.api('POST', '/deposito_cheque', {
        data_deposito: u.dia(0), filial: 1, conta: 8, plano: PLANO, historico: HIST_ABERTO, cheques: cheques.slice(3, 4),
      });
      // Alterado pela API: entra mais um cheque e o histórico muda (histórico de alterações)
      if (aberto && aberto.codigo) {
        await u.api('PUT', `/deposito_cheque/${aberto.codigo}`, {
          data_deposito: u.dia(0), filial: 1, conta: 8, plano: PLANO, historico: `${HIST_ABERTO} pelo malote`, cheques: cheques.slice(3, 5),
        });
      }
    }
  }
  const [qtd] = await u.sql(`SELECT SUM(SITUACAO = 'A') a_efetuar, SUM(SITUACAO = 'D') efetuados FROM ${T('financeiro', 'depositos')}`);
  ctx.contagem.depositos_cheques = { a_efetuar: Number(qtd.a_efetuar) || 0, efetuados: Number(qtd.efetuados) || 0 };
}

module.exports = { gerar };
