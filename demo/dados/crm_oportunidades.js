// CRM e BI > Oportunidades (190). Tudo fictício:
//   - tipos de nota (Status marcados como "CRM: tipo de nota");
//   - as oportunidades antigas da "Venda consultiva" (crm_estrategias.js) ganham produtos, serviços e evento pela API
//     (histórico com alterações reais e os registros automáticos do desktop);
//   - oportunidades novas pela API em outras estratégias e colaboradores (uma da empresa 2, uma sem responsável, uma
//     com o término vencido), com notas e uma mudança de fase pela prévia;
//   - um orçamento demo ligado à "Reforma do banheiro social" (bloqueia a exclusão: 409);
//   - a "Obras e construtoras" com oportunidades em todas as fases (funil de vendas, uma com a previsão vencida);
//   - duas tarefas na "Louças e metais do condomínio" (uma atrasada) e um orçamento gerado pela oportunidade.
// Depois de crm_estrategias.js e crm_concorrentes.js. Sozinho: node demo/dados/crm_oportunidades.js [--limpar]
const u = require('./util');

const TIPOS_NOTA = ['Ligação', 'Visita', 'E-mail', 'Reunião'];

// Itens das oportunidades antigas: [descrição, [[produto, quantidade, desconto R$]], [[serviço, desconto R$]], evento (posição entre os ativos)]
const ITENS_ANTIGAS = [
  ['Revestimento da área gourmet', [[3, 40, 0], [4, 25, 10]], [[1, 0]], 0],
  ['Louças e metais do condomínio', [[2, 120, 50], [5, 60, 0]], [[2, 20], [3, 0]], 1],
  ['Piso vinílico das salas comerciais', [[1, 80, 0]], [], 2],
  ['Reforma do banheiro social', [[3, 12, 0]], [[1, 0]], 0],
];

// Novas: [descrição, cliente, estratégia, fase (índice), colaborador, responsável, probabilidade, início (dias atrás), término (dias), produtos, serviços]
const NOVAS = [
  ['Materiais para a obra do Residencial Aurora', 2, 'Obras e construtoras', 2, 3, 4, 'QUENTE', 18, 25, [[1, 300, 450], [2, 150, 0]], [[3, 0]]],
  ['Cimento e argamassa para o galpão logístico', 6, 'Obras e construtoras', 1, 3, null, 'MEDIA', 9, 40, [[1, 200, 0], [3, 60, 0]], []],
  ['Troca do piso da recepção', 7, 'Venda rápida no balcão', 1, 2, 3, 'QUENTE', 4, 10, [[4, 30, 0]], [[1, 0]]],
  ['Reforma da fachada da loja', 8, 'Venda consultiva', 1, 4, 2, 'FRIA', 35, -5, [[5, 15, 0]], [[3, 30]]],
  ['Orçamento de rejunte para o condomínio', 12, 'Venda consultiva', 0, 5, null, 'MEDIA', 2, 20, [[4, 50, 0]], []],
  // Mais oportunidades da "Obras e construtoras" (a primeira estratégia do funil de vendas): todas as fases com cartões
  ['Telhas e calhas do centro comercial', 3, 'Obras e construtoras', 0, 3, 4, 'QUENTE', 3, 30, [[2, 80, 0]], [[2, 0]]],
  ['Hidráulica do posto de saúde', 11, 'Obras e construtoras', 0, 2, null, 'FRIA', 20, -3, [[5, 40, 0]], []],
  ['Blocos estruturais do condomínio Jardins', 5, 'Obras e construtoras', 2, 4, 3, 'MEDIA', 12, 18, [[1, 500, 0], [3, 120, 30]], []],
  ['Acabamentos do edifício Mirante', 10, 'Obras e construtoras', 4, 3, 2, 'QUENTE', 40, -2, [[4, 90, 0], [5, 30, 0]], [[1, 0]]],
];

// [descrição da oportunidade, tipo, texto, contato telefônico]
const NOTAS = [
  ['Revestimento da área gourmet', 'Ligação', 'Cliente pediu amostras do porcelanato acetinado antes de fechar.', 'S'],
  ['Revestimento da área gourmet', 'Visita', 'Medição feita no local: 38 m² de área útil, mais 10% de perda.', 'N'],
  ['Louças e metais do condomínio', 'E-mail', 'Síndica confirmou a assembleia para a próxima semana.', 'N'],
  ['Materiais para a obra do Residencial Aurora', 'Reunião', 'Engenheiro da obra quer entrega em três etapas, conforme o cronograma.', 'N'],
  ['Materiais para a obra do Residencial Aurora', 'Ligação', 'Compras pediu o prazo de pagamento em 28/56/84 dias.', 'S'],
  ['Troca do piso da recepção', 'Visita', 'Vai decidir entre o vinílico e o porcelanato até sexta.', 'N'],
];

const T = (b, t) => u.T(b, t);

async function limpar() {
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET CRM = 0 WHERE CRM > 0`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_oportunidade_auditoria')}`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_oportunidade_produto')}`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_oportunidade_servico')}`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_oportunidade')} WHERE DESCRICAO IN (?)`, [NOVAS.map((n) => n[0])]);
  await u.sql(`DELETE FROM ${T('publico', 'cad_status')} WHERE DESCRICAO IN (?) AND MOSTRAR_HISTORICO_OBS = 'True'`, [TIPOS_NOTA]);
}

const idOportunidade = async (descricao) => {
  const [op] = await u.sql(`SELECT ID_OPORTUNIDADE id FROM ${T('principal', 'crm_oportunidade')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]);
  return op ? op.id : null;
};

/** Produtos com a tabela padrão do cliente, a unidade de saída e o preço calculado pela API (como a tela faz). */
async function itens(cliente, colaborador, produtos, servicos) {
  const { padrao } = await u.api('GET', `/crm_oportunidade/tabelas?cliente=${cliente}&colaborador=${colaborador}`);
  const precos = await u.api('POST', '/crm_oportunidade/precos', {
    cliente, produtos: produtos.map(([produto]) => ({ produto, tabela: padrao })), servicos: servicos.map(([servico]) => ({ servico })),
  });
  return {
    produtos: produtos.map(([produto, quantidade, desconto], i) => ({
      produto, tabela: padrao, unidade: precos.produtos[i].unidade, quantidade,
      valor_unitario: precos.produtos[i].valor_unitario || 10, valor_desconto: desconto,
    })),
    servicos: servicos.map(([servico, desconto], i) => ({ servico, valor_unitario: precos.servicos[i].valor_unitario || 100, valor_desconto: desconto })),
  };
}

async function gerar(ctx) {
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'crm_oportunidade')} WHERE DESCRICAO IN (?)`, [NOVAS.map((n) => n[0])]);
  if (existentes.qtd > 0) {
    const aviso = 'CRM (oportunidades): já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const tipos = {};
  for (const descricao of TIPOS_NOTA) {
    tipos[descricao] = (await u.sql(`INSERT INTO ${T('publico', 'cad_status')} SET DESCRICAO = ?, COR = 0, SITUACAO = 'True', MOSTRAR_HISTORICO_OBS = 'True'`, [descricao])).insertId;
  }
  const estrategias = {};
  for (const e of await u.sql(`SELECT ID_ESTRATEGIA id, DESCRICAO d FROM ${T('principal', 'crm_estrategia')}`)) estrategias[e.d] = e.id;
  const fasesDe = async (estrategia) => (await u.sql(`SELECT LIG_ID_FASE fase FROM ${T('principal', 'crm_estrategia_fase')} WHERE LIG_ID_ESTRATEGIA = ? ORDER BY PRIORIDADE`, [estrategia])).map((f) => f.fase);

  // Antigas: produtos, serviços e evento pela API
  const eventos = (await u.sql(`SELECT id FROM ${T('principal', 'crm_eventos')} WHERE COALESCE(ativo, 1) = 1 ORDER BY id`)).map((e) => e.id);
  for (const [descricao, produtos, servicos, posicao] of ITENS_ANTIGAS) {
    const id = await idOportunidade(descricao);
    if (!id) continue;
    const op = await u.api('GET', `/crm_oportunidade/${id}`);
    await u.api('PUT', `/crm_oportunidade/${id}`, { evento: eventos[posicao % eventos.length], ...(await itens(op.cliente, op.colaborador, produtos, servicos)) });
  }

  // Novas
  for (const [descricao, cliente, estrategia, fase, colaborador, responsavel, probabilidade, inicio, termino, produtos, servicos] of NOVAS) {
    const fases = await fasesDe(estrategias[estrategia]);
    await u.api('POST', '/crm_oportunidade', {
      descricao, cliente, estrategia: estrategias[estrategia], fase: fases[fase], colaborador, responsavel, probabilidade,
      data_inicio: u.dia(-inicio), data_termino: u.dia(termino), evento: eventos[cliente % eventos.length],
      observacao: probabilidade === 'QUENTE' ? 'Cliente com obra em andamento: priorizar o retorno.' : '',
      ...(await itens(cliente, colaborador, produtos, servicos)),
    });
  }

  // Notas
  for (const [descricao, tipo, texto, contato] of NOTAS) {
    const id = await idOportunidade(descricao);
    if (id) await u.api('POST', `/crm_oportunidade/${id}/notas`, { tipo: tipos[tipo], texto, contato_telefonico: contato });
  }

  // Mudança de fase pela prévia (registro automático "Alterou a fase de...") e alteração da probabilidade
  const aurora = await idOportunidade('Materiais para a obra do Residencial Aurora');
  if (aurora) {
    const fases = await fasesDe(estrategias['Obras e construtoras']);
    await u.api('PUT', `/crm_oportunidade/${aurora}/fase`, { fase: fases[3] });
    // Concorrentes com proposta (um mais barato e um mais caro que a oportunidade), para a aba e a prévia
    const ids = {};
    for (const c of await u.sql(`SELECT ID_CONCORRENTE id, DESCRICAO d FROM ${T('principal', 'crm_concorrente')}`)) ids[c.d] = c.id;
    const propostas = [['Casa & Obra Materiais', 12890], ['Pisos do Vale Distribuidora', 14200]].filter(([nome]) => ids[nome]);
    if (propostas.length) {
      await u.api('PUT', `/crm_oportunidade/${aurora}/concorrentes`, { concorrentes: propostas.map(([nome, valor]) => ({ concorrente: ids[nome], valor_proposta: valor })) });
    }
  }
  const piso = await idOportunidade('Troca do piso da recepção');
  if (piso) await u.api('PUT', `/crm_oportunidade/${piso}`, { probabilidade: 'MEDIA', data_termino: u.dia(15) });

  // Orçamento ligado (o "Gerar orçamento" do desktop grava cad_orca.CRM): a oportunidade não pode ser excluída
  const banheiro = await idOportunidade('Reforma do banheiro social');
  const [orc] = await u.sql(`SELECT o.CODIGO codigo FROM ${T('principal', 'cad_orca')} o JOIN ${T('principal', 'crm_oportunidade')} op ON op.LIG_ID_PESSOA = o.CLIENTE
    WHERE op.ID_OPORTUNIDADE = ? ORDER BY o.CODIGO LIMIT 1`, [banheiro || 0]);
  const [qualquer] = orc ? [orc] : await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'cad_orca')} WHERE CRM = 0 ORDER BY CODIGO LIMIT 1`);
  if (banheiro && qualquer) await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET CRM = ? WHERE CODIGO = ?`, [banheiro, qualquer.codigo]);

  // Tarefas da oportunidade (Minhas tarefas): uma no prazo e uma atrasada, para a seção Tarefas, a prévia e o funil
  const loucas = await idOportunidade('Louças e metais do condomínio');
  if (loucas) {
    await u.api('POST', '/projeto_tarefa', { oportunidade: loucas, titulo: 'Retornar a ligação da síndica', fim_previsto: u.dia(8) });
    await u.api('POST', '/projeto_tarefa', { oportunidade: loucas, titulo: 'Enviar a proposta revisada', responsavel: 1, fim_previsto: u.dia(-7) });
  }

  // Orçamento gerado pela própria oportunidade (Mais ações > Gerar orçamento): vínculo, nota automática e "Oportunidade nº" no orçamento
  const telhas = await idOportunidade('Telhas e calhas do centro comercial');
  if (telhas) await u.api('POST', `/crm_oportunidade/${telhas}/gerar`, { tipo: 1 });

  if (ctx && ctx.contagem) ctx.contagem['CRM: oportunidades'] = `${NOVAS.length} novas, ${ITENS_ANTIGAS.length} com itens, ${NOTAS.length} notas`;
  return NOVAS.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`CRM: ${qtd} oportunidades novas`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); u.fechar(); process.exit(1); });
}
