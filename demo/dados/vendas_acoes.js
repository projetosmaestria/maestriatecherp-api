// Dados das ações do menu "Mais ações" e da prévia de Vendas (orçamentos, OS e pedidos): observações (obs_orc),
// históricos (hist_orc) e trocas de status (cad_orca_status e log_status do banco xlog).
// Tudo fictício, para os testes e os prints da wiki. Reexecutável (limpa o que esta etapa grava).
const u = require('./util');

const OBSERVACOES = [
  'Cliente pediu para confirmar o prazo de entrega antes de faturar.',
  'Enviado por e-mail ao comprador; aguardando retorno até sexta-feira.',
  'Cliente aceitou o frete CIF; conferir endereço de entrega no portão 2.',
  'Negociado desconto de 5% para pagamento à vista.',
];
const HISTORICOS = [
  'LIBERAÇÃO DE ORÇAMENTO - Finalizar (converter em Pedido)',
  'Previsão de entrega alterada a pedido do cliente.',
];

async function gerar() {
  const T = u.T;
  const vendas = await u.sql(`SELECT CODIGO, VENDEDOR, SITUACAO FROM ${T('principal', 'cad_orca')} ORDER BY CODIGO LIMIT 12`);
  if (!vendas.length) return;
  const codigos = vendas.map((v) => v.CODIGO);
  await u.sql(`DELETE FROM ${T('principal', 'obs_orc')} WHERE ORCAMENTO IN (?) AND OBSERVACAO IN (?)`, [codigos, OBSERVACOES]);
  await u.sql(`DELETE FROM ${T('principal', 'hist_orc')} WHERE ORCAMENTO IN (?)`, [codigos]);
  await u.sql(`DELETE FROM ${T('principal', 'cad_orca_status')} WHERE LIG_ID_MOVIMENTACAO IN (?)`, [codigos]);
  await u.sql(`DELETE FROM ${T('xlog', 'log_status')} WHERE COMPUTADOR = 'DEMO-VENDAS'`);

  const status = (await u.sql(`SELECT CODIGO, DESCRICAO FROM ${T('publico', 'cad_status')} ORDER BY CODIGO LIMIT 4`));
  const usuarios = (await u.sql(`SELECT CODIGO, APELIDO FROM ${T('publico', 'cad_vend')} ORDER BY CODIGO LIMIT 5`));
  const apelido = (c) => (usuarios.find((x) => x.CODIGO === c) || usuarios[0]).APELIDO;

  const obs = [];
  const hist = [];
  for (const [i, v] of vendas.entries()) {
    const quantas = i % 3 === 0 ? 3 : i % 3 === 1 ? 1 : 0;
    for (let k = 0; k < quantas; k++) {
      obs.push({ ORCAMENTO: v.CODIGO, USUARIO: v.VENDEDOR || 1, DATA_CADASTRO: u.dia(-(20 - i - k * 3)), HORA_CADASTRO: `${String(9 + k).padStart(2, '0')}:${String(10 + i).padStart(2, '0')}:00`,
        OBSERVACAO: OBSERVACOES[(i + k) % OBSERVACOES.length], TIPO: 'VENDAS' });
    }
    if (['AI', 'AP', 'FP', 'FI'].includes(v.SITUACAO)) {
      hist.push({ ORCAMENTO: v.CODIGO, USUARIO: v.VENDEDOR || 1, DATA_ORCAMENTO: u.dia(-(10 - (i % 5))), HORA_ORCAMENTO: '14:20:00', OBSERVACAO: HISTORICOS[0] });
      if (i % 2) hist.push({ ORCAMENTO: v.CODIGO, USUARIO: 1, DATA_ORCAMENTO: u.dia(-(5 - (i % 3))), HORA_ORCAMENTO: '10:05:00', OBSERVACAO: HISTORICOS[1] });
    }
  }
  await u.inserir('principal', 'obs_orc', obs);
  await u.inserir('principal', 'hist_orc', hist);

  if (!status.length) return;
  const trocas = [];
  const logs = [];
  for (const [i, v] of vendas.slice(0, 8).entries()) {
    for (let k = 0; k < 2; k++) {
      const st = status[(i + k) % status.length];
      const quem = v.VENDEDOR || 1;
      const data = u.dia(-(15 - i - k * 4));
      const hora = `${String(8 + k * 3).padStart(2, '0')}:${String(15 + i).padStart(2, '0')}:00`;
      trocas.push({ LIG_ID_USUARIO: quem, LIG_ID_MOVIMENTACAO: v.CODIGO, LIG_ID_STATUS: st.CODIGO, DATA_CADASTRO: data, HORA_CADASTRO: hora });
      logs.push({ APELIDO: apelido(quem), COMPUTADOR: 'DEMO-VENDAS', DATA: data, HORA: hora, STATUS: st.CODIGO, ORC_OS_PED: v.CODIGO,
        HISTORICO: `Alteração de status do Orçamento: ${v.CODIGO}(${st.CODIGO}/${st.DESCRICAO})` });
    }
    await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET STATUS = ? WHERE CODIGO = ?`, [trocas[trocas.length - 1].LIG_ID_STATUS, v.CODIGO]);
  }
  await u.inserir('principal', 'cad_orca_status', trocas);
  await u.inserir('xlog', 'log_status', logs);
}

module.exports = { gerar };
