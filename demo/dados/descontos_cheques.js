// Descontos de cheques (Financeiro > Movimento de cheques > Descontos) e o cancelamento do desconto de um cheque
// (Cheques recebidos > Cancelar desconto / efetuar devolução), para os prints e os testes:
//   - cinco cheques recebidos de clientes fictícios em carteira (situação C), vencendo nas próximas semanas;
//   - desconto efetuado no Bradesco (conta 8), há dois dias, com dois cheques, juros, IOF, tarifas e um cheque de
//     entrada entregue pela factoring (pela API, Salvar e efetuar);
//   - um cheque desse desconto devolvido pelo banco: desconto cancelado com juros cobrados (alínea 11, sem substituto);
//   - desconto aberto no Banco do Brasil (conta 4), hoje, com outros dois cheques (pela API, Salvar), depois alterado;
//   - o quinto cheque fica em carteira para o "Novo desconto".
// Reexecutável: os cheques são reconhecidos pelo número e os descontos pelo histórico (sem marca, que sairia nos prints).
const u = require('./util');

const T = u.T;
const NUMEROS = ['410021', '410022', '520317', '520318', '630144'];
const HIST_EFETUADO = 'Desconto dos cheques pré-datados com a Factoring Exemplo';
const HIST_ABERTO = 'Antecipação de cheques no Banco do Brasil';
const PLANO_DINHEIRO = 42; // Transferências entre contas
const PLANO_JUROS = 37; // Juros pagos
const PLANO_TARIFAS = 36; // Tarifas bancárias
const CENTRO = 3; // Administrativo

async function gerar(ctx) {
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'cheques')} WHERE NUM_CHEQUE IN (?) AND DATA_CADASTRO = ?`, [NUMEROS, u.dia(-10)]);
  if (!ja.qtd) {
    const clientes = await u.sql(`SELECT CODIGO, NOME FROM ${T('publico', 'cad_clie')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO DESC LIMIT 5`);
    const linhas = [
      { numero: '410021', banco: '001', agencia: '2207', conta: '31045-8', valor: 1850, venc: 18 },
      { numero: '410022', banco: '001', agencia: '2207', conta: '31045-8', valor: 1850, venc: 48 },
      { numero: '520317', banco: '341', agencia: '0951', conta: '20877-1', valor: 2730.6, venc: 25 },
      { numero: '520318', banco: '237', agencia: '3310', conta: '04412-0', valor: 289.9, venc: 32 },
      { numero: '630144', banco: '104', agencia: '1650', conta: '00873-5', valor: 1120, venc: 40 },
    ];
    for (const [i, c] of linhas.entries()) {
      const cli = clientes[Math.min(i, 3) % (clientes.length || 1)] || { CODIGO: 0, NOME: 'Cliente de demonstração' };
      await u.inserir('financeiro', 'cheques', [{
        CONTA_ORIGEM: 5, CONTA_DESTINO: 0, CLIENTE: cli.CODIGO, NUM_CHEQUE: c.numero, BANCO: c.banco, AGENCIA: c.agencia, CONTA: c.conta, VALOR: c.valor,
        JUROS: 0, VENCIMENTO: u.dia(c.venc), EMITENTE: cli.NOME, HISTORICO: `Recebido de ${cli.NOME} na venda a prazo`, SITUACAO: 'C', COD_CAIXA: 0,
        ALINEA: 0, DATA_CADASTRO: u.dia(-10), FORNEC_PAGO: 0, CONTA_DEPOSITO: 0, CONTA_DESCONTO: 0, FILIAL_DEPOSITO: 0,
      }]);
    }
  }

  const [descs] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'desc_cheques')} WHERE CONVERT(HISTORICO USING utf8) LIKE ?`, [`${HIST_EFETUADO}%`]);
  if (!descs.qtd) {
    const cheques = await u.sql(`SELECT CODIGO, NUM_CHEQUE FROM ${T('financeiro', 'cheques')} WHERE NUM_CHEQUE IN (?) AND SITUACAO = 'C' ORDER BY NUM_CHEQUE`, [NUMEROS]);
    const cod = (numero) => (cheques.find((c) => String(c.NUM_CHEQUE).trim() === numero) || {}).CODIGO;
    const [forn] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE NOME_FANTASIA LIKE 'Banco Exemplo%' OR RAZAO_SOCIAL LIKE 'Banco Exemplo%' ORDER BY CODIGO LIMIT 1`);
    const [cli] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} WHERE IFNULL(ATIVO, 'S') = 'S' ORDER BY CODIGO LIMIT 1`);
    if (cheques.length >= 4 && forn) {
      const efetuado = await u.api('POST', '/desconto_cheque', {
        data_desconto: u.dia(-2), filial: 1, conta: 8, fornecedor: forn.CODIGO, cliente: cli ? cli.CODIGO : 0, centro: CENTRO, historico: HIST_EFETUADO,
        plano_dinheiro: PLANO_DINHEIRO, plano_juros: PLANO_JUROS, plano_iof: PLANO_TARIFAS, plano_tarifas: PLANO_TARIFAS, valor_iof: 9.37, valor_tarifas: 15,
        cheques: [{ codigo: cod('410021'), valor_juros: 46.25 }, { codigo: cod('520317'), valor_juros: 81.92 }],
        entradas: [{ banco: '033', agencia: '4410', conta: '13550-2', numero: '880417', valor: 1500, vencimento: u.dia(35), emitente: 'Comercial Horizonte Azul Ltda' }],
        efetuar: true,
      });
      // O banco devolveu um dos cheques (sem fundos): desconto cancelado com juros cobrados, sem substituto
      if (efetuado && efetuado.codigo) {
        await u.api('POST', `/cheque_recebido/${cod('520317')}/cancelar_desconto`, {
          data: u.dia(0), conta: 8, plano: PLANO_DINHEIRO, juros: 12.5, plano_juros: PLANO_JUROS, centro: CENTRO, alinea: 11,
          historico: `Cheque nº 520317 devolvido pelo banco no desconto ${efetuado.codigo}`,
        }, { tolerar: true });
      }
      const aberto = await u.api('POST', '/desconto_cheque', {
        data_desconto: u.dia(0), filial: 1, conta: 4, fornecedor: forn.CODIGO, centro: CENTRO, historico: HIST_ABERTO,
        plano_dinheiro: PLANO_DINHEIRO, plano_juros: PLANO_JUROS, valor_iof: 0, valor_tarifas: 0,
        cheques: [{ codigo: cod('410022'), valor_juros: 92.5 }],
      });
      // Alterado pela API: entra mais um cheque e as tarifas (histórico de alterações)
      if (aberto && aberto.codigo) {
        await u.api('PUT', `/desconto_cheque/${aberto.codigo}`, {
          data_desconto: u.dia(0), filial: 1, conta: 4, fornecedor: forn.CODIGO, centro: CENTRO, historico: HIST_ABERTO,
          plano_dinheiro: PLANO_DINHEIRO, plano_juros: PLANO_JUROS, plano_tarifas: PLANO_TARIFAS, valor_iof: 0, valor_tarifas: 8.9,
          cheques: [{ codigo: cod('410022'), valor_juros: 92.5 }, { codigo: cod('520318'), valor_juros: 9.86 }],
        });
      }
    }
  }
  const [qtd] = await u.sql(`SELECT SUM(SITUACAO = 'A') abertos, SUM(SITUACAO = 'D') descontados FROM ${T('financeiro', 'desc_cheques')}`);
  ctx.contagem.descontos_cheques = { abertos: Number(qtd.abertos) || 0, descontados: Number(qtd.descontados) || 0 };
}

module.exports = { gerar };
