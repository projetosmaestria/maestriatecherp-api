// Projetos > Horas (gestão de projetos, etapa 3): custo/hora da equipe e horas apontadas no projeto "Implantação das
// lojas do Norte do Paraná" (tarefas criadas por ./projeto_tarefas), gravados pela API como cada colaborador, para o
// histórico e as regras serem reais:
//  - custo/hora com vigência: Carla (R$ 95 até o mês passado e R$ 105 depois), Rafael (R$ 70) e Juliana (R$ 62);
//  - aprovação das horas ligada (parâmetro), horas do mês anterior aprovadas e o mês fechado;
//  - horas deste mês: lançadas com horário, por duração e pela semana; aprovadas, aguardando e uma rejeitada com motivo;
//  - uma hora sem tarefa (direto na atividade) e uma não faturável.
// Permissões: Carla (2) todas da 1046 e da 1047 (gerente do projeto, aprova e fecha o mês); Rafael (3) e Juliana (4)
// lançam as próprias (1046.01); Marcos (5) sem a 1046 (prints do "Acesso Negado").
// Reexecutável: com horas já lançadas no projeto, não lança de novo. Avulso: node demo/dados/projeto_horas.js
const u = require('./util');

const PROJETO = 'Implantação das lojas do Norte do Paraná';
const [CARLA, RAFAEL, JULIANA, MARCOS] = [2, 3, 4, 5];

/** Chamada à API como um colaborador (token gerado para ele). */
async function como(usuario, metodo, rota, corpo) {
  const { gerar, tokenAplicacao } = require('../token');
  const r = await fetch(`${u.API}${rota}`, {
    method: metodo, body: corpo === undefined ? undefined : JSON.stringify(corpo),
    headers: { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(usuario) },
  });
  const texto = await r.text();
  let json; try { json = JSON.parse(texto); } catch { json = texto; }
  if (!r.ok) { u.falhas.push(`${metodo} ${rota} (usuário ${usuario}) -> ${r.status}: ${String(typeof json === 'string' ? json : JSON.stringify(json)).slice(0, 300)}`); return null; }
  return json;
}

/** Dias úteis (segunda a sexta) entre dois deslocamentos a partir de hoje, sem passar de hoje. */
function diasUteis(de, ate) {
  const lista = [];
  for (let i = de; i <= ate; i++) {
    const d = u.dia(i);
    const sem = new Date(`${d}T12:00:00`).getDay();
    if (sem !== 0 && sem !== 6) lista.push(d);
  }
  return lista;
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'projeto_apontamento'))) {
    ctx.avisos.push('Horas de projeto: rode api/scripts_banco/script_projetos_horas.sql na base demo.');
    return 0;
  }
  const [projeto] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [PROJETO]);
  if (!projeto) { ctx.avisos.push(`Horas de projeto: projeto "${PROJETO}" não encontrado (rode antes ./projetos e ./projeto_tarefas).`); return 0; }
  const p = projeto.c;
  const tarefas = new Map((await u.sql(`SELECT ID id, TITULO t, ATIVIDADE_ID a FROM ${T('publico', 'projeto_tarefa')} WHERE PROJETO_ID = ?`, [p])).map((l) => [l.t, l]));
  const t = (titulo) => (tarefas.get(titulo) || {}).id;
  if (!t('Cabeamento de rede e dados')) { ctx.avisos.push('Horas de projeto: rode antes ./projeto_tarefas.'); return 0; }

  // Permissões
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (?, ?, ?, ?) AND (OPCOES LIKE '1046.%' OR OPCOES LIKE '1047.%')`, [CARLA, RAFAEL, JULIANA, MARCOS]);
  await u.inserir('principal', 'permissoes', [
    ...['1046.01', '1046.02', '1046.03', '1046.04', '1046.05', '1046.06', '1047.01', '1047.02'].map((OPCOES) => ({ VENDEDOR: CARLA, OPCOES })),
    { VENDEDOR: RAFAEL, OPCOES: '1046.01' },
    { VENDEDOR: JULIANA, OPCOES: '1046.01' },
  ]);

  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('publico', 'projeto_apontamento')} WHERE PROJETO_ID = ?`, [p]);
  if (Number(qtd)) return 0; // já gerado

  // Aprovação ligada (parâmetro do SAX Web)
  await u.sql(`INSERT INTO ${T('principal', 'parametros_web')} (CHAVE, VALOR, ALTERADO_EM, ALTERADO_POR) VALUES ('projeto_apontamento_aprovacao', 'S', NOW(), 1)
    ON DUPLICATE KEY UPDATE VALOR = 'S', ALTERADO_EM = NOW(), ALTERADO_POR = 1`);

  // Custo/hora da equipe (Carla grava; o reajuste dela vale do 1º dia deste mês)
  const inicioMes = `${u.dia(0).slice(0, 8)}01`;
  const mesAnterior = (() => { const d = new Date(`${inicioMes}T12:00:00`); d.setMonth(d.getMonth() - 1); return d.toLocaleDateString('sv-SE').slice(0, 7); })();
  await como(CARLA, 'POST', '/colaborador_custo_hora', { colaborador_id: CARLA, vigencia_inicio: u.dia(-400), custo_hora: 95, observacao: 'Salário e encargos ÷ 176 h' });
  await como(CARLA, 'POST', '/colaborador_custo_hora', { colaborador_id: RAFAEL, vigencia_inicio: u.dia(-400), custo_hora: 70, observacao: 'Técnico de instalação' });
  await como(CARLA, 'POST', '/colaborador_custo_hora', { colaborador_id: JULIANA, vigencia_inicio: u.dia(-400), custo_hora: 62 });
  const reajuste = await como(CARLA, 'POST', '/colaborador_custo_hora', { colaborador_id: CARLA, vigencia_inicio: inicioMes, custo_hora: 98, observacao: 'Reajuste do dissídio' });
  // Alteração para o histórico (valor corrigido)
  if (reajuste && reajuste.data) await como(CARLA, 'PUT', `/colaborador_custo_hora/${reajuste.data.id}`, { custo_hora: 105 });

  // Mês anterior: horas lançadas, aprovadas pela Carla e o mês fechado
  const anteriores = diasUteis(-45, -1).filter((d) => d.slice(0, 7) === mesAnterior).slice(-8);
  const idsAprovar = [];
  const daCarla = []; // as horas da Carla são aprovadas por outra pessoa (o supervisor)
  for (const [i, d] of anteriores.entries()) {
    const r1 = await como(RAFAEL, 'POST', '/projeto_apontamento', { tarefa_id: t('Quadro de distribuição'), data: d, inicio: '08:00', fim: i % 2 ? '12:00' : '11:30', descricao: i % 2 ? 'Montagem do quadro' : 'Instalação dos disjuntores' });
    const r2 = await como(CARLA, 'POST', '/projeto_apontamento', { tarefa_id: t('Levantamento das lojas'), data: d, duracao: i % 3 ? '2' : '1:30', descricao: 'Visita às lojas e medição' });
    if (r1 && r1.data) idsAprovar.push(r1.data.id);
    if (r2 && r2.data) daCarla.push(r2.data.id);
  }
  if (idsAprovar.length) await como(CARLA, 'POST', '/projeto_apontamento/aprovacao', { ids: idsAprovar, acao: 'aprovar' });
  if (daCarla.length) await como(1, 'POST', '/projeto_apontamento/aprovacao', { ids: daCarla, acao: 'aprovar' });
  if (anteriores.length) await como(CARLA, 'POST', '/projeto_apontamento/periodos', { mes: mesAnterior });

  // Este mês
  const dias = diasUteis(-31, 0).filter((d) => d >= inicioMes);
  const aprovar = [];
  for (const [i, d] of dias.entries()) {
    const ultimo = i === dias.length - 1;
    // Hoje: só a duração (o fim com horário não pode passar da hora atual)
    const r1 = await como(RAFAEL, 'POST', '/projeto_apontamento', { tarefa_id: t('Cabeamento de rede e dados'), data: d, ...(ultimo ? { duracao: '1' } : { inicio: '08:00', fim: '12:00' }), descricao: i ? 'Passagem dos cabos e organização do rack' : 'Passagem dos cabos na loja de Maringá' });
    if (!ultimo) {
      const r2 = await como(RAFAEL, 'POST', '/projeto_apontamento', { tarefa_id: t('Iluminação das vitrines'), data: d, inicio: '13:30', fim: i % 2 ? '16:00' : '17:30', descricao: 'Instalação dos trilhos e spots' });
      if (r2 && r2.data && i < dias.length - 3) aprovar.push(r2.data.id);
    }
    if (r1 && r1.data && i < dias.length - 3) aprovar.push(r1.data.id);
    await como(JULIANA, 'POST', '/projeto_apontamento', { tarefa_id: t('Treinamento da equipe de vendas'), data: d, duracao: i % 2 ? '1:30' : '2', descricao: 'Preparação do material do treinamento', faturavel: 'S' });
    await como(CARLA, 'POST', '/projeto_apontamento', { tarefa_id: t('Compra do mobiliário'), data: d, duracao: i % 2 ? '1' : '0:45', descricao: 'Cotação com os fornecedores de mobiliário' });
  }
  if (aprovar.length) await como(CARLA, 'POST', '/projeto_apontamento/aprovacao', { ids: aprovar, acao: 'aprovar' });

  // Direto na atividade (sem tarefa) e uma reunião interna não faturável
  const obras = (tarefas.get('Cabeamento de rede e dados') || {}).a;
  if (dias.length) {
    await como(CARLA, 'POST', '/projeto_apontamento', { projeto_id: p, atividade_id: obras, data: dias[0], duracao: '1', descricao: 'Reunião de abertura com a construtora' });
    const interno = await como(JULIANA, 'POST', '/projeto_apontamento', { tarefa_id: t('Comunicação visual das fachadas'), data: dias[Math.min(1, dias.length - 1)], duracao: '3', descricao: 'Revisão das artes', faturavel: 'N' });
    // Rejeitada pela Carla (sobrou na tarefa errada), com o aviso para a Juliana
    if (interno && interno.data) await como(CARLA, 'POST', '/projeto_apontamento/aprovacao', { ids: [interno.data.id], acao: 'rejeitar', motivo: 'As artes são da tarefa de treinamento? Confira a tarefa e corrija as horas, por favor.' });
  }
  // Semana: Juliana lança pela grade da semana (origem Semana)
  const segunda = (() => { const d = new Date(`${u.dia(0)}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('sv-SE'); })();
  const daSemana = diasUteis(-7, 0).filter((d) => d >= segunda && d >= inicioMes);
  if (daSemana.length) {
    await como(JULIANA, 'PUT', '/projeto_apontamento/semana', {
      celulas: daSemana.map((d) => ({ projeto_id: p, atividade_id: (tarefas.get('Comunicação visual das fachadas') || {}).a, tarefa_id: t('Comunicação visual das fachadas'), data: d, minutos: 60 })),
    });
  }
  const [{ total }] = await u.sql(`SELECT COUNT(*) total FROM ${T('publico', 'projeto_apontamento')} WHERE PROJETO_ID = ?`, [p]);
  ctx.contagem['Horas de projeto'] = Number(total);
  return Number(total);
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Horas de projeto: ${ctx.contagem['Horas de projeto'] || 0} lançamento(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, como };
