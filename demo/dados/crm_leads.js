// CRM e BI > Leads (191). Tudo fictício, gravado pela API (histórico com alterações reais e as linhas automáticas do
// histórico do lead que o desktop também lê):
//   - a situação "Lead qualificado" (Status marcado como "CRM: situação do lead") e o parâmetro "Situação do lead ao
//     encerrar a estratégia" da empresa 1;
//   - leads em várias fases, eventos e probabilidades, com contatos e endereço, alguns vencidos e um sem vendedor;
//   - um possível duplicado (mesmo e-mail de outro lead), um indicado por outro (o que indicou não pode ser excluído);
//   - notas (uma muda a situação), troca de fase (uma encerra a estratégia), atribuição de vendedor e de operador;
//   - retorno agendado para hoje e um atrasado; tarefas em dois leads (uma atrasada);
//   - um lead convertido num cliente demo, com a oportunidade criada a partir dele (lead de origem).
// Depois de crm_estrategias.js e crm_oportunidades.js. Sozinho: node demo/dados/crm_leads.js [--limpar]
const u = require('./util');

const SITUACAO_QUALIFICADO = 'Lead qualificado';

// [nome, tipo, e-mail, telefone, evento (posição entre os ativos), estratégia, fase (índice), probabilidade,
//  vencimento (dias a partir de hoje), vendedor, operador, captador, cidade, UF, observação]
const LEADS = [
  ['Construtora Horizonte Azul', 'JURIDICA', 'compras@horizonteazul.exemplo.com.br', '(44) 3025-4410', 0, 'Venda consultiva', 1, 'QUENTE', 20, 3, 2, 5, 'Maringá', 'PR', 'Conheceu o estande na feira: obra de 12 pavimentos começando em março.'],
  ['Patrícia Fernandes Rocha', 'FISICA', 'patricia.rocha@exemplo.com.br', '(44) 99812-3307', 4, 'Venda consultiva', 0, 'MEDIA', 15, 4, 2, null, 'Sarandi', 'PR', 'Reforma da cozinha; pediu catálogo de revestimentos.'],
  ['Eduardo Lins Cavalcanti', 'FISICA', 'eduardo.lins@exemplo.com.br', '(44) 99731-0442', 2, 'Venda consultiva', 2, 'QUENTE', 10, 3, null, null, 'Maringá', 'PR', ''],
  ['Arquitetura Traço Livre', 'JURIDICA', 'contato@tracolivre.exemplo.com.br', '(44) 3262-1188', 1, 'Venda consultiva', 0, 'FRIA', 30, null, 2, 5, 'Paiçandu', 'PR', 'Escritório especifica porcelanato para clientes de alto padrão.'],
  ['Helena Duarte Siqueira', 'FISICA', 'helena.siqueira@exemplo.com.br', '(44) 99655-2019', 3, 'Venda rápida no balcão', 0, 'FRIA', -6, 4, null, null, 'Maringá', 'PR', 'Ouviu o anúncio no rádio; quer orçamento de piso para a varanda.'],
  ['Gustavo Pereira Mattos', 'FISICA', 'gustavo.mattos@exemplo.com.br', '(44) 99920-7713', 4, 'Venda rápida no balcão', 1, 'MEDIA', -2, 5, 2, null, 'Marialva', 'PR', ''],
  ['Condomínio Residencial Ipê Roxo', 'JURIDICA', 'sindico@iperoxo.exemplo.com.br', '(44) 3031-5520', 0, 'Venda consultiva', 3, 'QUENTE', 12, 3, 2, 5, 'Maringá', 'PR', 'Troca das louças das áreas comuns (14 banheiros).'],
  ['Larissa Monteiro Alves', 'FISICA', 'larissa.alves@exemplo.com.br', '(44) 99843-6605', 2, 'Venda consultiva', 0, 'MEDIA', 25, null, null, null, 'Maringá', 'PR', ''],
  ['Rodrigo Saldanha Freitas', 'FISICA', 'rodrigo.freitas@exemplo.com.br', '(44) 99778-1294', 1, 'Venda rápida no balcão', 2, 'QUENTE', 8, 4, 2, null, 'Sarandi', 'PR', 'Fechando o material da edícula.'],
  ['Clínica Vida Plena', 'JURIDICA', 'adm@vidaplena.exemplo.com.br', '(44) 3224-9031', 3, 'Venda consultiva', 1, 'MEDIA', 18, 5, null, 5, 'Maringá', 'PR', 'Ampliação da recepção e de dois consultórios.'],
  ['Beatriz Nogueira Campos', 'FISICA', 'beatriz.campos@exemplo.com.br', '(44) 99602-4478', 4, 'Venda consultiva', 0, 'FRIA', 40, 3, null, null, 'Mandaguari', 'PR', ''],
  ['Thiago Barros Quintela', 'FISICA', 'thiago.quintela@exemplo.com.br', '(44) 99881-5536', 0, 'Venda consultiva', 4, 'QUENTE', 5, 4, 2, 5, 'Maringá', 'PR', 'Comprou todo o piso do apartamento.'],
];

const nomes = () => [...LEADS.map((l) => l[0]), 'Patrícia F. Rocha', 'Fernanda Rocha (indicada)'];
const T = (b, t) => u.T(b, t);

async function limpar() {
  const ids = (await u.sql(`SELECT ID_LEAD id FROM ${T('principal', 'crm_lead')}`)).map((l) => l.id);
  if (!ids.length) return;
  await u.sql(`UPDATE ${T('principal', 'crm_oportunidade')} SET LEAD_ORIGEM_ID = NULL WHERE LEAD_ORIGEM_ID IN (?)`, [ids]);
  await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET LIG_ID_LEAD = NULL WHERE LIG_ID_LEAD IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('publico', 'projeto_tarefa')} WHERE CRM_TIPO = 'L'`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_lead_auditoria')} WHERE LIG_ID_LEAD IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('principal', 'crm_lead_eventos')} WHERE LIG_ID_LEAD IN (?)`, [ids]);
  await u.sql(`UPDATE ${T('principal', 'crm_lead')} SET LIG_ID_LEAD = NULL, LEAD_DUPLICIDADE_ORIGEM_ID = NULL`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_lead')}`);
}

const idLead = async (nome) => {
  const [l] = await u.sql(`SELECT ID_LEAD id FROM ${T('principal', 'crm_lead')} WHERE DESCRICAO = ? ORDER BY ID_LEAD LIMIT 1`, [nome]);
  return l ? l.id : null;
};

async function gerar(ctx) {
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'crm_lead')} WHERE DESCRICAO IN (?)`, [nomes()]);
  if (existentes.qtd > 0) {
    const aviso = 'CRM (leads): já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }

  // Situação "Lead qualificado" (usada ao encerrar a estratégia) e o parâmetro da empresa 1
  let [qualificado] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ?`, [SITUACAO_QUALIFICADO]);
  if (!qualificado) {
    qualificado = { codigo: (await u.sql(`INSERT INTO ${T('publico', 'cad_status')} SET DESCRICAO = ?, COR = ?, SITUACAO = 'True', mostrar_lead = 'True'`, [SITUACAO_QUALIFICADO, 0x2E7D32])).insertId };
  }
  await u.sql(`UPDATE ${T('principal', 'crm_parametros')} SET SITUACAO_ENCERRA_LEAD = ? WHERE EMPRESA_ID = 1`, [qualificado.codigo]);
  const situacoes = {};
  for (const s of await u.sql(`SELECT CODIGO c, DESCRICAO d FROM ${T('publico', 'cad_status')} WHERE mostrar_lead = 'True'`)) situacoes[s.d] = s.c;

  const estrategias = {};
  for (const e of await u.sql(`SELECT ID_ESTRATEGIA id, DESCRICAO d FROM ${T('principal', 'crm_estrategia')}`)) estrategias[e.d] = e.id;
  const fasesDe = async (estrategia) => (await u.sql(`SELECT LIG_ID_FASE fase FROM ${T('principal', 'crm_estrategia_fase')} WHERE LIG_ID_ESTRATEGIA = ? ORDER BY PRIORIDADE`, [estrategia])).map((f) => f.fase);
  const eventos = (await u.sql(`SELECT id FROM ${T('principal', 'crm_eventos')} WHERE COALESCE(ativo, 1) = 1 ORDER BY id`)).map((e) => e.id);

  // Leads (a última fase da "Venda consultiva" encerra a estratégia: o Thiago entra na Negociação e muda de fase depois)
  for (const [nome, tipo, email, telefone, evento, estrategia, fase, probabilidade, vencimento, vendedor, operador, captador, cidade, uf, obs] of LEADS) {
    const fases = await fasesDe(estrategias[estrategia]);
    await u.api('POST', '/crm_lead', {
      nome, tipo_pessoa: tipo, email, evento: eventos[evento % eventos.length], estrategia: estrategias[estrategia],
      fase: fases[Math.min(fase, fases.length - 2)], situacao: situacoes['Lead novo'], probabilidade, vencimento: u.dia(vencimento),
      vendedor, operador, captador, cidade, uf, observacao: obs,
      contatos: [{ tipo: tipo === 'JURIDICA' ? 'COMERCIAL' : 'CELULAR', telefone, observacao: '' }],
    });
  }

  // Possível duplicado: mesmo e-mail da Patrícia, gravado depois do aviso (como a tela faz)
  const patricia = await idLead('Patrícia Fernandes Rocha');
  await u.api('POST', '/crm_lead', {
    nome: 'Patrícia F. Rocha', tipo_pessoa: 'FISICA', email: 'patricia.rocha@exemplo.com.br', evento: eventos[0],
    estrategia: estrategias['Venda consultiva'], fase: (await fasesDe(estrategias['Venda consultiva']))[0], probabilidade: 'FRIA',
    vencimento: u.dia(15), duplicado_de: patricia, contatos: [{ tipo: 'CELULAR', telefone: '(44) 99812-3307' }],
  });

  // Indicação: a Fernanda foi indicada pela Larissa (a Larissa não pode ser excluída)
  const larissa = await idLead('Larissa Monteiro Alves');
  await u.api('POST', '/crm_lead', {
    nome: 'Fernanda Rocha (indicada)', tipo_pessoa: 'FISICA', email: 'fernanda.rocha@exemplo.com.br', evento: eventos[1],
    estrategia: estrategias['Venda consultiva'], fase: (await fasesDe(estrategias['Venda consultiva']))[0], probabilidade: 'MEDIA',
    vencimento: u.dia(30), indicado_por: larissa, observacao: 'Indicada pela Larissa, que reformou a casa no ano passado.',
    contatos: [{ tipo: 'CELULAR', telefone: '(44) 99504-2281' }],
  });

  // Notas (uma muda a situação para "Lead em atendimento")
  const notas = [
    ['Construtora Horizonte Azul', 'Engenheiro pediu proposta para o revestimento das áreas comuns.', 'S', 'Lead em atendimento'],
    ['Construtora Horizonte Azul', 'Visita marcada no canteiro para a próxima semana.', 'N', null],
    ['Patrícia Fernandes Rocha', 'Enviado o catálogo de revestimentos por e-mail.', 'N', null],
    ['Condomínio Residencial Ipê Roxo', 'Síndico aprovou em assembleia; aguardando as medidas.', 'S', 'Lead em atendimento'],
  ];
  for (const [nome, mensagem, contato, situacao] of notas) {
    const id = await idLead(nome);
    if (id) await u.api('POST', `/crm_lead/${id}/notas`, { mensagem, contato_telefonico: contato, situacao: situacao ? situacoes[situacao] : null });
  }

  // Troca de fase: Eduardo avança; Thiago vai para "Venda concluída" (encerra: término e "Lead qualificado")
  const consultiva = await fasesDe(estrategias['Venda consultiva']);
  const eduardo = await idLead('Eduardo Lins Cavalcanti');
  if (eduardo) await u.api('PUT', `/crm_lead/${eduardo}/fase`, { fase: consultiva[3] });
  const thiago = await idLead('Thiago Barros Quintela');
  if (thiago) await u.api('PUT', `/crm_lead/${thiago}/fase`, { fase: consultiva[consultiva.length - 1] });

  // Atribuições: vendedor para a Larissa e a Beatriz (situação padrão do parâmetro), operador para a Clínica
  const beatriz = await idLead('Beatriz Nogueira Campos');
  await u.api('PUT', '/crm_lead/atribuir', { ids: [larissa, beatriz].filter(Boolean), tipo: 'vendedor', vendedor: 4 });
  const clinica = await idLead('Clínica Vida Plena');
  if (clinica) await u.api('PUT', '/crm_lead/atribuir', { ids: [clinica], tipo: 'operador_captador', operador: 2 });

  // Retornos: hoje à tarde e um atrasado
  if (patricia) await u.api('PUT', `/crm_lead/${patricia}/retorno`, { usuario: 4, data_hora: `${u.dia(0)} 16:30`, concluido: 'N' });
  const arquitetura = await idLead('Arquitetura Traço Livre');
  if (arquitetura) await u.api('PUT', `/crm_lead/${arquitetura}/retorno`, { usuario: 2, data_hora: `${u.dia(-2)} 10:00`, concluido: 'N' });

  // Tarefas do lead (Minhas tarefas, origem Lead): uma no prazo e uma atrasada
  const horizonte = await idLead('Construtora Horizonte Azul');
  if (horizonte) {
    await u.api('POST', '/projeto_tarefa', { lead: horizonte, titulo: 'Montar a proposta das áreas comuns', responsavel_id: 3, fim_previsto: u.dia(6) });
    await u.api('POST', '/projeto_tarefa', { lead: horizonte, titulo: 'Confirmar a visita ao canteiro', responsavel_id: 1, fim_previsto: u.dia(-1) });
  }
  const ipe = await idLead('Condomínio Residencial Ipê Roxo');
  if (ipe) await u.api('POST', '/projeto_tarefa', { lead: ipe, titulo: 'Levantar as medidas dos 14 banheiros', responsavel_id: 3, fim_previsto: u.dia(4) });

  // Conversão: o Condomínio Ipê Roxo vira cliente (um cliente demo ainda sem lead) e ganha a oportunidade
  const [cliente] = await u.sql(`SELECT CODIGO codigo FROM ${T('publico', 'cad_clie')} WHERE COALESCE(LIG_ID_LEAD, 0) = 0 AND ATIVO = 'S' ORDER BY CODIGO LIMIT 1 OFFSET 3`);
  if (ipe && cliente) {
    await u.api('POST', `/crm_lead/${ipe}/converter`, { cliente: cliente.codigo });
    const fases = await fasesDe(estrategias['Venda consultiva']);
    await u.api('POST', '/crm_oportunidade', {
      descricao: 'Louças das áreas comuns do Ipê Roxo', cliente: cliente.codigo, estrategia: estrategias['Venda consultiva'],
      fase: fases[2], colaborador: 1, responsavel: 3, probabilidade: 'QUENTE', data_inicio: u.dia(0), data_termino: u.dia(30),
      evento: eventos[0], lead_origem: ipe, produtos: [], servicos: [],
    }, { tolerar: true });
  }

  if (ctx && ctx.contagem) ctx.contagem['CRM: leads'] = `${LEADS.length + 2} leads, ${notas.length} notas, 1 convertido`;
  return LEADS.length + 2;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`CRM: ${qtd} leads`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); u.fechar(); process.exit(1); });
}
