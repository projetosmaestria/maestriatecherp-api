// Dados das ações do menu "Mais ações" da listagem de clientes: crédito, históricos (observações/cobrança),
// trocas de vendedor e movimentos de saldo/R.M.A. — tudo fictício, para os testes e os prints da wiki.
const u = require('./util');

async function gerar() {
  const T = u.T;
  const clientes = (await u.sql(`SELECT CODIGO, VENDEDOR FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO LIMIT 12`));
  if (!clientes.length) return;
  // Reexecutável: limpa só o que esta etapa grava (no demo essas tabelas não têm outra origem)
  await u.sql(`DELETE FROM ${T('publico', 'cad_clie_auditoria')}`);
  await u.sql(`DELETE FROM ${T('publico', 'historico_vendedor_cliente')}`);
  await u.sql(`DELETE FROM ${T('principal', 'mvto_saldos')} WHERE CLI_FOR = 'C' AND HISTORICO LIKE 'R.M.A.%'`);

  // Crédito de devoluções: parte liberada para uso nas vendas
  for (const [i, c] of clientes.slice(0, 4).entries()) {
    const credito = [850, 320.5, 1200, 95.9][i];
    await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET CREDITO = ?, CRED_LIBERADO = ? WHERE CODIGO = ?`, [credito, i % 2 ? 0 : Math.round(credito * 0.5 * 100) / 100, c.CODIGO]);
  }

  // Históricos do cliente (o desktop grava cobranças e observações em cad_clie_auditoria)
  const historicos = [];
  const mensagens = [
    ['COBRANÇA', 'Cliente informou que fará o pagamento do boleto na sexta-feira.'],
    ['COBRANÇA', 'Enviada segunda via do boleto por e-mail.'],
    ['OBSERVAÇÃO', 'Prefere receber as entregas no período da manhã.'],
    ['COBRANÇA', 'Contato sem sucesso; deixado recado com a recepção.'],
    ['OBSERVAÇÃO', 'Solicitou orçamento de revestimentos para a nova obra.'],
  ];
  for (const [i, c] of clientes.slice(0, 6).entries()) {
    for (let k = 0; k < 3 + (i % 3); k++) {
      const [tipo, mensagem] = mensagens[(i + k) % mensagens.length];
      historicos.push({ LIG_ID_CLIENTE: c.CODIGO, LIG_ID_USUARIO: [2, 4, 1][k % 3], REGISTRO: 'False', STATUS: tipo, MENSAGEM: mensagem,
        DATA_REGISTRO: u.dia(-(k * 23 + i * 5 + 2)), HORA_REGISTRO: `${String(8 + k * 2).padStart(2, '0')}:${String(10 + i * 7).padStart(2, '0')}:00`, EFETIVADO: 'N' });
    }
  }
  await u.inserir('publico', 'cad_clie_auditoria', historicos);

  // Trocas de vendedor (como o desktop registra em historico_vendedor_cliente)
  const trocas = [];
  for (const [i, c] of clientes.slice(0, 8).entries()) {
    const atual = Number(c.VENDEDOR) || 1;
    const anterior = [5, 3, 4, 2][i % 4] === atual ? 3 : [5, 3, 4, 2][i % 4];
    trocas.push({ CLIENTE_ID: c.CODIGO, VENDEDOR_ID: anterior, OBSERVACAO: `VENDEDOR 0 ALTERADO PARA O VENDEDOR ${anterior} MANUALMENTE NO CADASTRO DO CLIENTE ${c.CODIGO}`, DATA: `${u.dia(-(400 + i * 11))} 09:30:00`, USUARIO_ALTERACAO_ID: 1 });
    trocas.push({ CLIENTE_ID: c.CODIGO, VENDEDOR_ID: atual, OBSERVACAO: `VENDEDOR ${anterior} ALTERADO PARA O VENDEDOR ${atual} MANUALMENTE NO CADASTRO DO CLIENTE ${c.CODIGO}`, DATA: `${u.dia(-(120 + i * 9))} 14:05:00`, USUARIO_ALTERACAO_ID: 1 });
  }
  await u.inserir('publico', 'historico_vendedor_cliente', trocas);

  // Movimentos de saldo/R.M.A.: produtos recebidos do cliente para troca/garantia e parte devolvida
  const produtos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} ORDER BY CODIGO LIMIT 6`)).map((p) => p.CODIGO);
  const saldos = [];
  for (const [i, c] of clientes.slice(0, 3).entries()) {
    let item = 0;
    produtos.slice(i, i + 3).forEach((produto, k) => {
      const qtd = 2 + ((i + k) % 4);
      saldos.push({ COD_CLI_FOR: c.CODIGO, CLI_FOR: 'C', ITEM: ++item, CHAVE_MVTO: 0, PRODUTO: produto, ENT_SAI: 'E', QUANTIDADE: qtd, VALOR_UNITARIO: 35 + k * 12,
        UNIDADE: 'UN', FATOR_VAL: 1, FATOR_QTDE: 1, DATA_MVTO: u.dia(-(60 - k * 7)), HORA_MVTO: '10:00:00', RESPONSAVEL: 1, HISTORICO: 'R.M.A. - recebido para análise de garantia' });
      if (k !== 2) {
        saldos.push({ COD_CLI_FOR: c.CODIGO, CLI_FOR: 'C', ITEM: ++item, CHAVE_MVTO: 0, PRODUTO: produto, ENT_SAI: 'S', QUANTIDADE: k ? qtd : qtd - 1, VALOR_UNITARIO: 35 + k * 12,
          UNIDADE: 'UN', FATOR_VAL: 1, FATOR_QTDE: 1, DATA_MVTO: u.dia(-(30 - k * 5)), HORA_MVTO: '15:30:00', RESPONSAVEL: 1, HISTORICO: 'R.M.A. - devolvido ao cliente após análise' });
      }
    });
  }
  await u.inserir('principal', 'mvto_saldos', saldos);
}

module.exports = { gerar };
