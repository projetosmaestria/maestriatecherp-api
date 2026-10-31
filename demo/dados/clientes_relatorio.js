// Dados do Relatório de clientes (botão Imprimir do desktop): atividades/profissões dos clientes, formas de
// pagamento aceitas e contatos registrados no histórico (filtro "Último contato") — tudo fictício, para os
// testes e os prints da wiki. Roda depois de clientes_acoes.js, que limpa cad_clie_auditoria.
const u = require('./util');

// Atividades do catálogo (cad_ativ, copiado do CNAE) usadas nos clientes do demo
const ATIVIDADES = [327, 315, 213, 215, 245, 70];

async function gerar() {
  const T = u.T;
  const clientes = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO`);
  if (!clientes.length) return;
  const atividades = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_ativ')} WHERE CODIGO IN (${ATIVIDADES.join(',')})`)).map((a) => a.CODIGO);
  const formas = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_fpgt')} WHERE ATIVO <> 'N' ORDER BY CODIGO LIMIT 6`)).map((f) => f.CODIGO);

  // Reexecutável: no demo essas tabelas só recebem dados daqui
  await u.sql(`DELETE FROM ${T('publico', 'cli_ativ')}`);
  await u.sql(`DELETE FROM ${T('publico', 'cliente_formas_pagamento')}`);
  await u.sql(`DELETE FROM ${T('publico', 'cad_clie_auditoria')} WHERE STATUS IN ('TELEFONE', 'WHATSAPP', 'EMAIL')`);

  if (atividades.length) {
    await u.inserir('publico', 'cli_ativ', clientes.filter((c, i) => i % 4 !== 3).map((c, i) => ({
      CLIENTE: c.CODIGO, ATIVIDADE: atividades[i % atividades.length], SEQUENCIA: 1,
    })));
  }
  if (formas.length) {
    const linhas = [];
    clientes.forEach((c, i) => {
      linhas.push({ CLIENTE_ID: c.CODIGO, FORMA_PAGAMENTO_ID: formas[i % formas.length], SEQUENCIA: 1 });
      if (i % 3 === 0) linhas.push({ CLIENTE_ID: c.CODIGO, FORMA_PAGAMENTO_ID: formas[(i + 2) % formas.length], SEQUENCIA: 2 });
    });
    await u.inserir('publico', 'cliente_formas_pagamento', linhas);
  }

  // Contatos com o cliente registrados no histórico (como o CRM do desktop grava)
  const contatos = [
    ['TELEFONE', 'Ligação para apresentar a nova linha de revestimentos.'],
    ['WHATSAPP', 'Enviado catálogo digital e tabela de preços.'],
    ['EMAIL', 'Retorno sobre o orçamento enviado na semana passada.'],
  ];
  const historicos = [];
  clientes.slice(0, 18).forEach((c, i) => {
    const [status, mensagem] = contatos[i % contatos.length];
    historicos.push({ LIG_ID_CLIENTE: c.CODIGO, LIG_ID_USUARIO: [2, 4, 1][i % 3], REGISTRO: 'False', STATUS: status, MENSAGEM: mensagem,
      DATA_REGISTRO: u.dia(-(i * 9 + 3)), HORA_REGISTRO: `${String(9 + (i % 8)).padStart(2, '0')}:15:00`, EFETIVADO: 'S' });
  });
  await u.inserir('publico', 'cad_clie_auditoria', historicos);
}

module.exports = { gerar };
