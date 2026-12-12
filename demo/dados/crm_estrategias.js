// CRM e BI > Cadastros > Estratégias (194), Configurações > Status de oportunidades (1049) e os Parâmetros do CRM
// (Empresas > Parâmetros da empresa > CRM). Tudo fictício:
//   - Status marcados como fase do CRM (um encerra a estratégia, um inativo) e situações de lead, no cadastro de Status;
//   - status de oportunidades pela API (abertos e encerrados, um alterado para o histórico);
//   - estratégias pela API (empresa 1 e 2, uma inativa, uma com as fases reordenadas e uma fase incluída);
//   - oportunidades paradas em fases da "Venda consultiva" (bloqueiam a exclusão da estratégia e a retirada da fase);
//   - parâmetros do CRM da empresa 1 pela API.
// Sozinho: node demo/dados/crm_estrategias.js [--limpar]
const u = require('./util');

// [descrição, cor TColor (0x00BBGGRR), fase do CRM, encerra a estratégia, situação de lead, ativo]
const STATUS = [
  ['Primeiro contato', 0xE6A23C, 1, 0, 0, 1],
  ['Qualificação', 0xC77B30, 1, 0, 0, 1],
  ['Visita técnica', 0x2E8B57, 1, 0, 0, 1],
  ['Proposta enviada', 0x00A5FF, 1, 0, 0, 1],
  ['Negociação', 0x3C14DC, 1, 0, 0, 1],
  ['Venda concluída', 0x228B22, 1, 1, 0, 1],
  ['Telemarketing (antigo)', 0x808080, 1, 0, 0, 0],
  ['Lead novo', 0xFFBF00, 0, 0, 1, 1],
  ['Lead em atendimento', 0x8B008B, 0, 0, 1, 1],
];
// [nome, #rrggbb, encerrada]
const STATUS_OPORTUNIDADE = [
  ['Em andamento', '#2e86de', 'N'],
  ['Aguardando o cliente', '#f6b93b', 'N'],
  ['Ganha', '#27ae60', 'S'],
  ['Perdida', '#c0392b', 'S'],
  ['Cancelada pelo cliente', '#7f8c8d', 'S'],
];
// [descrição, empresa, fases, ativa]
const ESTRATEGIAS = [
  ['Venda consultiva', 1, ['Primeiro contato', 'Qualificação', 'Proposta enviada', 'Negociação', 'Venda concluída'], 'S'],
  ['Venda rápida no balcão', 1, ['Primeiro contato', 'Proposta enviada', 'Venda concluída'], 'S'],
  ['Obras e construtoras', 2, ['Primeiro contato', 'Visita técnica', 'Proposta enviada', 'Negociação', 'Venda concluída'], 'S'],
  ['Prospecção por telefone (antiga)', 1, ['Telemarketing (antigo)', 'Proposta enviada'], 'N'],
];
// [descrição, cliente, fase, status, dias atrás, probabilidade]
const OPORTUNIDADES = [
  ['Revestimento da área gourmet', 1, 'Proposta enviada', 'Em andamento', 12, 'QUENTE'],
  ['Louças e metais do condomínio', 2, 'Negociação', 'Aguardando o cliente', 20, 'MEDIA'],
  ['Piso vinílico das salas comerciais', 3, 'Negociação', 'Em andamento', 6, 'QUENTE'],
  ['Reforma do banheiro social', 4, 'Venda concluída', 'Ganha', 40, 'QUENTE'],
  ['Telhado do galpão', 5, 'Qualificação', 'Perdida', 55, 'FRIA'],
];

const T = (b, t) => u.T(b, t);

async function limpar() {
  await u.sql(`DELETE FROM ${T('principal', 'crm_parametros')}`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_oportunidade')}`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_estrategia_fase')}`);
  await u.sql(`DELETE FROM ${T('principal', 'crm_estrategia')}`);
  await u.sql(`DELETE FROM ${T('principal', 'status_oportunidade_crm')}`);
  await u.sql(`DELETE FROM ${T('publico', 'cad_status')} WHERE DESCRICAO IN (?)`, [STATUS.map((s) => s[0])]);
}

async function gerar(ctx) {
  const [existentes] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'crm_estrategia')} WHERE DESCRICAO <> 'INDEFINIDO'`);
  if (existentes.qtd > 0) {
    const aviso = 'CRM (estratégias e status de oportunidades): já existem no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const tf = (v) => (v ? 'True' : 'False');
  const fases = {};
  for (const [descricao, cor, fase, encerra, lead, ativo] of STATUS) {
    fases[descricao] = (await u.sql(`INSERT INTO ${T('publico', 'cad_status')}
      SET DESCRICAO = ?, COR = ?, SITUACAO = ?, MOSTRAR_FASE = ?, ENCERRA_ESTRATEGIA = ?, mostrar_lead = ?`,
      [descricao, cor, tf(ativo), tf(fase), tf(encerra), tf(lead)])).insertId;
  }

  const status = {};
  for (const [descricao, cor, encerrado] of STATUS_OPORTUNIDADE) {
    status[descricao] = u.idDe(await u.api('POST', '/crm_status_oportunidade', { descricao, cor, encerrado }));
  }
  // Alteração para o histórico: o nome curto vira o nome completo
  await u.api('PUT', `/crm_status_oportunidade/${status['Aguardando o cliente']}`, { descricao: 'Aguardando retorno do cliente' });

  const estrategias = {};
  for (const [descricao, empresa, lista, ativo] of ESTRATEGIAS) {
    // A inativa nasce ativa (a fase "Telemarketing (antigo)" já está inativa: entra pelo banco) e é inativada pela API
    const inativa = lista.some((f) => STATUS.find((s) => s[0] === f)[5] === 0);
    if (inativa) {
      const id = (await u.sql(`INSERT INTO ${T('principal', 'crm_estrategia')} SET DESCRICAO = ?, LIG_ID_EMPRESA = ?, SITUACAO = 'True', DATA_CADASTRO = CURDATE() - INTERVAL 400 DAY`,
        [descricao, empresa])).insertId;
      for (const [i, f] of lista.entries()) {
        await u.sql(`INSERT INTO ${T('principal', 'crm_estrategia_fase')} SET LIG_ID_ESTRATEGIA = ?, LIG_ID_FASE = ?, PRIORIDADE = ?, DATA_CADASTRO = CURDATE() - INTERVAL 400 DAY`,
          [id, fases[f], i + 1]);
      }
      estrategias[descricao] = id;
      if (ativo === 'N') await u.api('PUT', `/crm_estrategia/${id}`, { ativo: 'N' });
      continue;
    }
    estrategias[descricao] = u.idDe(await u.api('POST', '/crm_estrategia', { descricao, empresa, fases: lista.map((f) => fases[f]) }));
  }
  // Alteração para o histórico: a venda rápida ganha a negociação antes da conclusão
  await u.api('PUT', `/crm_estrategia/${estrategias['Venda rápida no balcão']}`, {
    fases: ['Primeiro contato', 'Proposta enviada', 'Negociação', 'Venda concluída'].map((f) => fases[f]),
  });

  // Oportunidades antigas, como as do desktop (sem histórico na web); a encerrada tem o término efetivo
  const [evento] = await u.sql(`SELECT id FROM ${T('principal', 'crm_eventos')} WHERE ativo = 1 ORDER BY id LIMIT 1`);
  for (const [descricao, cliente, fase, st, dias, probabilidade] of OPORTUNIDADES) {
    const encerrada = fase === 'Venda concluída';
    await u.sql(`INSERT INTO ${T('principal', 'crm_oportunidade')}
      SET LIG_ID_PESSOA = ?, LIG_ID_COLABORADOR = 1, COLABORADOR_RESPONSAVEL_ID = 2, LIG_ID_FASE = ?, LIG_ID_ESTRATEGIA = ?, LIG_ID_EVENTO = ?, DESCRICAO = ?,
          PROBABILIDADE = ?, DATA_INICIO = CURDATE() - INTERVAL ? DAY, DATA_TERMINO = CURDATE() + INTERVAL ? DAY,
          DATA_CADASTRO = CURDATE() - INTERVAL ? DAY, STATUS_OPORTUNIDADE_ID = ?, DATA_TERMINO_EFETIVO = ${encerrada ? 'NOW() - INTERVAL 5 DAY' : "'0000-00-00 00:00:00'"}`,
      [cliente, fases[fase], estrategias['Venda consultiva'], evento ? evento.id : null, descricao, probabilidade, dias, encerrada ? -5 : 30 - dias, dias, status[st]]);
  }

  // Parâmetros do CRM da empresa 1 (pela tela Empresas > Parâmetros da empresa)
  await u.api('PUT', '/parametros_sistema/empresa/1', {
    crm_status_encerramento: status['Ganha'],
    crm_estrategia_padrao: estrategias['Venda consultiva'],
    crm_evento_padrao: evento ? evento.id : 0,
    crm_fase_vendedor: fases['Primeiro contato'],
    crm_situacao_vendedor: fases['Lead em atendimento'],
  });

  if (ctx && ctx.contagem) ctx.contagem['CRM: estratégias e status'] = `${ESTRATEGIAS.length}/${STATUS_OPORTUNIDADE.length} (${OPORTUNIDADES.length} oportunidades)`;
  return ESTRATEGIAS.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    await u.prepararApi();
    const qtd = await gerar();
    console.log(`CRM: ${qtd} estratégias`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); u.fechar(); process.exit(1); });
}
