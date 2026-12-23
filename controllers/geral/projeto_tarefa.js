const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const F = require('./projeto_tarefa_filtros');
const anexosDisco = require('../../services/geral/projeto_anexos');
const portal = require('../../utils/projeto_portal');
const CRM = require('../crm/oportunidade_tarefas');

/*
 * Projetos > Tarefas e Minhas tarefas — publico.projeto_tarefa (tabelas novas do SAX Web,
 * scripts_banco/script_projetos_tarefas.sql). Decisões em docs/projetos/gestao_projetos_decisoes.md.
 *
 * Estrutura: projeto → atividade (opcional, a "fase" de projeto_atividades) → tarefa → subtarefa (até 3 níveis),
 * mais marcos (TIPO = 'M'). Cada tarefa tem um responsável, auxiliares (com horas alocadas) e interessados
 * (projeto_tarefa_pessoa) e predecessoras (projeto_tarefa_dependencia: TI, II, TT, IT, com defasagem em dias).
 *
 * Regras principais:
 *  - Quem vê: quem tem 1045.07 (ou supervisor/acesso restrito) vê todos os projetos; os demais, só os projetos de
 *    que participam (gerente = responsável do projeto, interessado do projeto, ou responsável, auxiliar, interessado
 *    ou criador de alguma tarefa dele). Fora disso, a tarefa responde 404.
 *  - Quem altera (1045.03): responsável, auxiliar, criador da tarefa ou gerente do projeto; 1045.06 altera
 *    qualquer tarefa visível. Concluir e cancelar: todos esses menos o auxiliar (decisão 8).
 *  - Tarefa com subtarefas: prazos previstos, horas previstas e % concluído são calculados das subtarefas
 *    (média ponderada pelas horas; decisão 7). Não conclui com subtarefa aberta.
 *  - Situação: em andamento preenche o início real; concluída preenche o fim real e 100%; ao reabrir, o fim real
 *    preenchido automaticamente sai.
 *  - Dependências só no mesmo projeto, sem ciclo, sem ligar uma tarefa à sua mãe ou às suas subtarefas.
 *  - Gravação simultânea: a alteração confere a versão lida (409 com quem alterou).
 *  - Avisos (sino): responsável, auxiliares e interessados novos; tarefa liberada quando a última predecessora
 *    termina. Linha do tempo (projeto_registro) com os eventos; log de auditoria com os campos.
 *
 * Tarefas do CRM (decisões 8 a 14 de 12/12/2026, saxweb-ia/decisoes/vendas/crm_oportunidades_leads.md): a tarefa tem
 * um só dono, o projeto (PROJETO_ID) ou o registro do CRM (CRM_TIPO 'O' oportunidade / 'L' lead, CRM_ID; 422 com os
 * dois ou nenhum). Tarefa do CRM só com o básico (sem atividade, marco, dependências, horas e portal: 422). Permissões
 * herdadas da oportunidade: 190.01 vê, 190.03 cria, altera e exclui; empresa da estratégia liberada ao usuário (404);
 * os participantes (responsável, auxiliares, interessados e quem criou) sempre veem. A regra "participa do projeto" e
 * a 1045 continuam só para as tarefas de projeto. Regras do CRM em controllers/crm/oportunidade_tarefas.js.
 *
 * Tarefas de títulos (22/12/2026, docs/promessas_tarefas/01_levantamento.md): CRM_TIPO 'R' recebimento e 'G' pagamento,
 * com as mesmas regras das do CRM, menos uma: o responsável conclui e muda a situação mesmo sem a "Adicionar Tarefa"
 * (102.28 / 115.19). POST /projeto_tarefa/titulos cria uma tarefa para cada título marcado na listagem.
 */

// Cadastros > Colaboradores > Configurar Permissões > Gerenciamento de Projeto > Cadastro > 1045 - Tarefas de projeto
const PERMISSAO = {
	consultar: '1045.01', novo: '1045.02', alterar: '1045.03', excluir: '1045.04',
	relatorios: '1045.05', outros: '1045.06', todos: '1045.07',
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Gerenciamento de Projeto &gt; Cadastro &gt; 1045 - Tarefas de projeto';

const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction, type: QueryTypes.SELECT });
const executar = (sql, replacements = {}, transaction, type = QueryTypes.UPDATE) => db.query(sql, { replacements, transaction, type });

const SITUACAO_NOME = Object.fromEntries(F.SITUACOES.map((s) => [s.valor, s.texto]));
const PRIORIDADE_NOME = Object.fromEntries(F.PRIORIDADES.map((s) => [Number(s.valor), s.texto]));
const TIPOS_DEPENDENCIA = { TI: 'término → início', II: 'início → início', TT: 'término → término', IT: 'início → término' };
const ABERTAS = new Set(F.ABERTAS);
const MAX_NIVEL = 3;

const ROTULOS = {
	titulo: 'Título', tipo: 'Tipo', projeto: 'Projeto', oportunidade: 'Oportunidade, lead ou título', atividade: 'Atividade', tarefa_mae: 'Tarefa-mãe', descricao: 'Descrição',
	responsavel: 'Responsável', auxiliares: 'Auxiliares', interessados: 'Interessados', prioridade: 'Prioridade', situacao: 'Situação',
	inicio_previsto: 'Início previsto', fim_previsto: 'Fim previsto', inicio_real: 'Início real', fim_real: 'Fim real',
	horas_previstas: 'Horas previstas', percentual: 'Concluído (%)', dependencias: 'Predecessoras',
	visivel_cliente: 'Visível ao cliente', pede_aprovacao: 'Pede aprovação do cliente', aprovacao: 'Aprovação do cliente',
};
const LOG = { tabela: 'projeto_tarefa', entidade: 'Tarefa do projeto', rotulos: ROTULOS };

const semPermissaoTexto = (acao, funcao) => `Você não tem permissão para ${acao} tarefas de projeto.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`;

function semPermissao(res, acao, funcao) {
	return res.status(403).json({ message: semPermissaoTexto(acao, funcao) });
}

const agora = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');
const hoje = () => agora().slice(0, 10);
const dataValida = (v) => (v && /^\d{4}-\d{2}-\d{2}/.test(String(v)) && String(v).slice(0, 10) > '1900-01-01' && !Number.isNaN(Date.parse(String(v).slice(0, 10))) ? String(v).slice(0, 10) : null);
const dataTexto = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
const inteiro = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));

/** Número da tela (aceita 1.234,56) → número, null (vazio) ou NaN (inválido). */
function numero(v) {
	if (v === null || v === undefined || String(v).trim() === '') return null;
	if (typeof v === 'number') return v;
	const t = String(v).trim();
	return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
}

// ------------------------------------------------------------------------------------------------
// Acesso
// ------------------------------------------------------------------------------------------------

/** O que o usuário pode na tela: { eu, todos (vê todos os projetos), outros (altera tarefas de outros) }. */
async function acesso(req) {
	const eu = Number(req.userId) || 0;
	const supervisor = req.supervisor === 'S' || req.restrito === true;
	const [todos, outros, alterar, consultar, crm, crmTipos] = await Promise.all([
		supervisor || helper.verificarPermissao(PERMISSAO.todos, req.userId),
		supervisor || helper.verificarPermissao(PERMISSAO.outros, req.userId),
		helper.verificarPermissao(PERMISSAO.alterar, req.userId),
		helper.verificarPermissao(PERMISSAO.consultar, req.userId),
		CRM.disponivel(),
		CRM.podeTudo(req),
	]);
	const algum = (acao) => Object.values(crmTipos).some((p) => p[acao]);
	return {
		eu, todos: !!todos, outros: !!outros, alterar: !!alterar, supervisor, consultar: !!consultar,
		// crmTipos: { O: { consultar, alterar }, L: {...} } (oportunidade 190.01/190.03, lead 191.01/191.03);
		// crmConsultar/crmAlterar: o usuário pode em algum dos donos do CRM
		crm: !!crm, crmTipos, crmConsultar: !!crm && algum('consultar'), crmAlterar: !!crm && algum('alterar'),
	};
}

/** O usuário pode consultar ou alterar as tarefas do dono do CRM (tipo O ou L). */
const crmPode = (ac, tipo, acao) => !!ac.crm && !!(ac.crmTipos && ac.crmTipos[String(tipo || '').toUpperCase()] || {})[acao];

/** Responsável, quem criou, auxiliar ou interessado da tarefa (vale para as tarefas do CRM). */
function participa(tarefa, eu) {
	const p = papeis(tarefa, eu);
	return p.has('R') || p.has('C') || p.has('A') || p.has('I');
}

/**
 * Condição das tarefas visíveis na listagem: de projeto (1045.01 e participar do projeto, ou 1045.07) e do CRM
 * (participante da tarefa, ou 190.01 e a empresa da estratégia liberada).
 */
async function condicaoVisibilidade(req, ac) {
	if (!ac.crm) return !ac.consultar ? '1 = 0' : ac.todos ? '1 = 1' : condicaoProjetosVisiveis('t.PROJETO_ID');
	const projeto = !ac.consultar ? '1 = 0' : ac.todos ? 't.PROJETO_ID IS NOT NULL' : `(t.PROJETO_ID IS NOT NULL AND ${condicaoProjetosVisiveis('t.PROJETO_ID')})`;
	const participante = `(t.RESPONSAVEL_ID = :eu OR t.USUARIO_ID = :eu OR EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa_pessoa pv WHERE pv.TAREFA_ID = t.ID AND pv.COLABORADOR_ID = :eu))`;
	const crm = ac.crmConsultar ? `(${participante} OR ${await CRM.condicaoRegistrosVisiveis(req, 't', ac.crmTipos)})` : participante;
	return `(${projeto} OR (t.CRM_TIPO IS NOT NULL AND ${crm}))`;
}

/** Condição dos projetos visíveis (sobre a coluna do projeto informada) para quem não vê todos. */
function condicaoProjetosVisiveis(coluna) {
	return `${coluna} IN (
		SELECT p.ID_PROJETO FROM ${PUB()}.projeto p WHERE p.LIG_ID_RESPONSAVEL = :eu
		UNION SELECT i.LIG_ID_PROJETO FROM ${PUB()}.projeto_interessado i WHERE i.LIG_ID_COLABORADOR = :eu
		UNION SELECT x.PROJETO_ID FROM ${PUB()}.projeto_tarefa x WHERE x.RESPONSAVEL_ID = :eu OR x.USUARIO_ID = :eu
		UNION SELECT x.PROJETO_ID FROM ${PUB()}.projeto_tarefa x JOIN ${PUB()}.projeto_tarefa_pessoa pp ON pp.TAREFA_ID = x.ID WHERE pp.COLABORADOR_ID = :eu)`;
}

async function projetoVisivel(ac, projeto) {
	if (ac.todos) return true;
	const [ok] = await consultar(`SELECT 1 ok FROM DUAL WHERE ${condicaoProjetosVisiveis(':projeto')}`, { eu: ac.eu, projeto });
	return !!ok;
}

/** Papel do usuário na tarefa: R responsável, A auxiliar, I interessado, C criador, G gerente do projeto. */
function papeis(tarefa, eu) {
	const lista = new Set();
	if (Number(tarefa.responsavel_id) === eu) lista.add('R');
	if (Number(tarefa.usuario_id) === eu) lista.add('C');
	if (Number(tarefa.gerente_id) === eu) lista.add('G');
	for (const p of tarefa.auxiliares || []) if (Number(p.codigo) === eu) lista.add('A');
	for (const p of tarefa.interessados || []) if (Number(p.codigo) === eu) lista.add('I');
	return lista;
}

/** { alterar, concluir, situacao (muda a situação) } da tarefa para o usuário (já com a permissão 1045.03). */
function direitos(tarefa, ac) {
	// Tarefa do CRM: quem altera a oportunidade (190.03) ou o lead (191.03) altera e conclui as tarefas dele
	// Tarefa de título: igual (102.28 / 115.19), e o responsável conclui e muda a situação mesmo sem a permissão
	if (tarefa.crm_tipo) {
		const pode = crmPode(ac, tarefa.crm_tipo, 'alterar');
		const situacao = pode || (CRM.ehTitulo(tarefa.crm_tipo) && Number(tarefa.responsavel_id) === ac.eu);
		return { alterar: pode, concluir: situacao, situacao };
	}
	if (!ac.alterar) return { alterar: false, concluir: false, situacao: false };
	if (ac.outros) return { alterar: true, concluir: true, situacao: true };
	const p = papeis(tarefa, ac.eu);
	const concluir = p.has('R') || p.has('C') || p.has('G');
	const alterar = concluir || p.has('A');
	return { alterar, concluir, situacao: alterar };
}

function semDireito(res) {
	return res.status(403).json({
		message: `Você só pode alterar tarefas em que é responsável, auxiliar ou quem criou, ou dos projetos de que é o responsável.<br><br><b>Para alterar tarefas de outros, solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar Alterar tarefas de outros (1045.06)</small>`,
	});
}

// ------------------------------------------------------------------------------------------------
// Leitura
// ------------------------------------------------------------------------------------------------

/** Dono do CRM e origem (sem as colunas do script, toda tarefa é de projeto). */
const SELECT_CRM = (crm) => (crm
	? `, t.CRM_TIPO crm_tipo, t.CRM_ID crm_id, ${CRM.nomeSql('t')} nome_crm, ${CRM.origemSql('t')} origem, ${CRM.origemTextoSql('t')} origem_texto`
	: `, NULL crm_tipo, NULL crm_id, NULL nome_crm, 'P' origem, CONCAT('Projeto ', t.PROJETO_ID, ' - ', IFNULL(${F.NOME.projeto()}, '')) origem_texto`);

const SELECT_BASE = (crm = CRM.disponivelAgora()) => `
	t.ID id, t.PROJETO_ID projeto_id, t.ATIVIDADE_ID atividade_id, t.PAI_ID pai_id, t.TIPO tipo, t.TITULO titulo,
	t.RESPONSAVEL_ID responsavel_id, t.PRIORIDADE prioridade, t.SITUACAO situacao, t.ORDEM ordem,
	t.INICIO_PREVISTO inicio_previsto, t.FIM_PREVISTO fim_previsto, t.INICIO_REAL inicio_real, t.FIM_REAL fim_real,
	t.HORAS_PREVISTAS horas_previstas, t.PERCENTUAL percentual, t.USUARIO_ID usuario_id, DATE_FORMAT(t.DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') data_cadastro,
	DATE_FORMAT(t.DATA_ALTERACAO, '%Y-%m-%d %H:%i:%s') data_alteracao, t.VERSAO versao,
	${F.NOME.projeto()} nome_projeto, ${F.NOME.projetoAtivo()} projeto_ativo, ${F.NOME.gerente()} gerente_id,
	${F.NOME.atividade()} nome_atividade, ${F.NOME.responsavel()} nome_responsavel, ${F.NOME.pai()} titulo_pai,
	${F.NOME.auxiliares()} auxiliares, ${F.NOME.subtarefas()} qtd_subtarefas, ${F.NOME.subtarefasAbertas()} qtd_subtarefas_abertas,
	${F.NOME.nivel()} nivel, ${F.AGUARDANDO()} aguardando, ${F.ATRASADA} atrasada, ${F.DIAS_ATRASO} dias_atraso,
	${F.ESTRUTURA} estrutura${SELECT_CRM(crm)}`;

/** Horas apontadas (só na leitura de uma tarefa e na prévia: na listagem é a coluna escolhível horas_apontadas). */
const SELECT_HORAS = () => `, ${F.NOME.horasApontadas()} horas_apontadas`;

const ORDENACOES = {
	id: 't.ID', codigo: 't.ID', titulo: 't.TITULO', estrutura: 'estrutura', nome_projeto: 'nome_projeto', nome_atividade: 'nome_atividade',
	nome_responsavel: 'nome_responsavel', situacao: "FIELD(t.SITUACAO, 'I', 'E', 'R', 'A', 'C', 'X')", prioridade: 't.PRIORIDADE',
	inicio_previsto: 't.INICIO_PREVISTO', fim_previsto: 'COALESCE(t.FIM_PREVISTO, \'9999-12-31\')', inicio_real: 't.INICIO_REAL', fim_real: 't.FIM_REAL',
	horas_previstas: 't.HORAS_PREVISTAS', percentual: 't.PERCENTUAL', qtd_subtarefas: 'qtd_subtarefas', data_cadastro: 't.DATA_CADASTRO',
	origem: 'origem_texto',
};

function ordemPedida(ordem, extras) {
	try {
		let pedida = typeof ordem === 'string' ? JSON.parse(ordem || '[]') : ordem;
		if (pedida && !Array.isArray(pedida)) pedida = [pedida];
		pedida = pedida && pedida[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		// Quadro (Kanban) e calendário: prazo (sem prazo no fim), depois a prioridade mais alta
		if (pedida && pedida.campo === 'prazo_prioridade') return "COALESCE(t.FIM_PREVISTO, '9999-12-31') ASC, t.PRIORIDADE DESC, t.ID ASC";
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, estrutura ASC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, estrutura ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'estrutura ASC';
}

/**
 * Condições da listagem (sem o filtro avançado nem a visibilidade). Busca: palavras no título, no projeto ou no
 * código; termine com vírgula, ponto ou asterisco para o código exato (ex.: 12,).
 */
function condicoes(entrada, eu) {
	const where = [];
	const repl = {};
	const crm = CRM.disponivelAgora();
	// oportunidade=N é o mesmo que crm_tipo=O&crm_id=N; lead=N (L), recebimento=N (R) e pagamento=N (G)
	const atalho = Object.keys(CRM.TIPOS).find((t) => ![undefined, null, ''].includes(entrada[CRM.frases(t).parametro]));
	const q = atalho ? { ...entrada, crm_tipo: atalho, crm_id: donoDoCorpo(entrada).id } : entrada;
	const texto = String(q.texto ?? '').trim();
	if (/^\d+[,.*]$/.test(texto)) {
		where.push('t.ID = :codigo_exato');
		repl.codigo_exato = Number(texto.slice(0, -1));
	} else if (texto) {
		texto.split(/\s+/).slice(0, 8).forEach((palavra, i) => {
			where.push(`(t.TITULO LIKE :t${i} OR ${F.NOME.projeto()} LIKE :t${i}${crm ? ` OR ${F.NOME.crm()} LIKE :t${i}` : ''} OR CAST(t.ID AS CHAR) LIKE :t${i})`);
			repl[`t${i}`] = `%${palavra.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		});
	}
	const numeroDe = (v) => (v !== undefined && v !== '' ? inteiro(v) || -1 : null);
	const projeto = numeroDe(q.projeto_id);
	if (projeto !== null) { where.push('t.PROJETO_ID = :projeto'); repl.projeto = projeto; }
	// Origem: P projeto, O oportunidade, L lead, R recebimento, G pagamento (lista separada por vírgula)
	const origens = [...new Set(String(q.origem ?? '').toUpperCase().split(',').map((o) => o.trim()).filter((o) => o === 'P' || CRM.tipoValido(o)))];
	if (origens.length) {
		const crmPedidos = origens.filter((o) => o !== 'P');
		const partes = [];
		if (origens.includes('P')) partes.push(crm ? 't.CRM_TIPO IS NULL' : '1 = 1');
		if (crmPedidos.length && crm) { partes.push('t.CRM_TIPO IN (:origens_crm)'); repl.origens_crm = crmPedidos; }
		where.push(partes.length ? `(${partes.join(' OR ')})` : '1 = 0');
	}
	// Registro do CRM dono (lista da oportunidade): crm_tipo=O&crm_id=N
	const crmTipo = String(q.crm_tipo ?? '').trim().toUpperCase();
	const crmId = numeroDe(q.crm_id);
	if (crmTipo || crmId !== null) {
		if (!crm) where.push('1 = 0');
		else {
			if (crmTipo) { where.push('t.CRM_TIPO = :crm_tipo'); repl.crm_tipo = CRM.tipoValido(crmTipo) ? crmTipo : '-'; }
			if (crmId !== null) { where.push('t.CRM_ID = :crm_id'); repl.crm_id = crmId; }
		}
	}
	const atividade = numeroDe(q.atividade_id);
	if (atividade !== null) { where.push('t.ATIVIDADE_ID = :atividade'); repl.atividade = atividade; }
	const responsavel = numeroDe(q.responsavel_id);
	if (responsavel !== null) { where.push('t.RESPONSAVEL_ID = :responsavel'); repl.responsavel = responsavel; }
	const pai = numeroDe(q.pai_id);
	if (pai !== null) { where.push('t.PAI_ID = :pai'); repl.pai = pai; }
	// Pessoa: responsável ou auxiliar (a tela de Minhas tarefas usa minhas=1, que é o próprio usuário)
	const pessoa = q.minhas === '1' ? eu : numeroDe(q.pessoa_id);
	if (pessoa !== null) {
		const papel = String(q.papel || '');
		repl.pessoa = pessoa;
		const aux = (p) => `EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa_pessoa pp WHERE pp.TAREFA_ID = t.ID AND pp.COLABORADOR_ID = :pessoa AND pp.PAPEL = '${p}')`;
		if (papel === 'R') where.push('t.RESPONSAVEL_ID = :pessoa');
		else if (papel === 'A') where.push(aux('A'));
		else if (papel === 'I') where.push(aux('I'));
		else where.push(`(t.RESPONSAVEL_ID = :pessoa OR ${aux('A')})`);
	}
	// Situação: "abertas" ou lista (A,E,I,R,C,X)
	const situacao = String(q.situacao ?? '').trim();
	if (situacao) {
		const lista = situacao === 'abertas' ? F.ABERTAS : situacao.split(',').filter((s) => SITUACAO_NOME[s]);
		if (lista.length) { where.push('t.SITUACAO IN (:situacoes)'); repl.situacoes = lista; }
	}
	if (['1', '2', '3', '4'].includes(String(q.prioridade))) { where.push('t.PRIORIDADE = :prioridade'); repl.prioridade = Number(q.prioridade); }
	if (['T', 'M'].includes(q.tipo)) { where.push('t.TIPO = :tipo'); repl.tipo = q.tipo; }
	// Prazo: vencidas, hoje, semana (próximos 7 dias), sem_prazo — só abertas
	const abertas = "t.SITUACAO IN ('A','E','I','R')";
	if (q.prazo === 'vencidas') where.push(`${abertas} AND t.FIM_PREVISTO < CURDATE()`);
	else if (q.prazo === 'hoje') where.push(`${abertas} AND t.FIM_PREVISTO = CURDATE()`);
	else if (q.prazo === 'semana') where.push(`${abertas} AND t.FIM_PREVISTO BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY)`);
	else if (q.prazo === 'sem_prazo') where.push(`${abertas} AND t.FIM_PREVISTO IS NULL`);
	// Sem subtarefas dela mesma (busca de tarefa-mãe e de predecessora no formulário)
	const exceto = numeroDe(q.exceto_id);
	if (exceto !== null) {
		where.push(`t.ID <> :exceto AND (t.PAI_ID IS NULL OR t.PAI_ID <> :exceto) AND (pa.PAI_ID IS NULL OR pa.PAI_ID <> :exceto)`);
		repl.exceto = exceto;
	}
	if (q.nivel_max !== undefined && q.nivel_max !== '') { where.push(`${F.NOME.nivel()} <= :nivel_max`); repl.nivel_max = inteiro(q.nivel_max); }
	if (q.so_tarefas === '1') where.push("t.TIPO = 'T'");
	// Quadro (Kanban): concluídas só dos últimos 30 dias (fim real; sem ele, a data da última alteração)
	if (q.visao === 'quadro') where.push("(t.SITUACAO <> 'C' OR COALESCE(t.FIM_REAL, DATE(t.DATA_ALTERACAO)) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY))");
	// Calendário: tarefas com prazo cujo período (início previsto, ou o prazo, até o prazo) toca o período pedido
	const periodoInicio = dataValida(q.periodo_inicio);
	const periodoFim = dataValida(q.periodo_fim);
	if (periodoInicio || periodoFim) where.push('t.FIM_PREVISTO IS NOT NULL');
	if (periodoInicio) { where.push('t.FIM_PREVISTO >= :periodo_inicio'); repl.periodo_inicio = periodoInicio; }
	if (periodoFim) { where.push('COALESCE(t.INICIO_PREVISTO, t.FIM_PREVISTO) <= :periodo_fim'); repl.periodo_fim = periodoFim; }
	return { where, repl };
}

const pessoaDe = (r) => (r ? { codigo: r.codigo, nome: String(r.nome || r.apelido || '').trim() || `Colaborador ${r.codigo}`, ativo: r.ativo, existe: r.existe } : null);

/** Tarefa com nomes, pessoas, predecessoras, sucessoras e subtarefas. */
async function carregar(codigo, transaction) {
	// Portal do cliente (etapa 7a): só com as colunas do script_projetos_portal.sql
	const comPortal = await portal.disponivel();
	const crm = await CRM.disponivel();
	const camposPortal = comPortal ? `, t.PEDE_APROVACAO pede_aprovacao, t.APROVACAO_SITUACAO aprovacao_situacao,
			DATE_FORMAT(t.APROVACAO_EM, '%Y-%m-%d %H:%i:%s') aprovacao_em, t.APROVACAO_PESSOA aprovacao_pessoa` : '';
	const [linha] = await consultar(`SELECT ${SELECT_BASE(crm)}${SELECT_HORAS()}${camposPortal}, t.DESCRICAO descricao, t.VISIVEL_CLIENTE visivel_cliente, t.ALTERADO_POR alterado_por,
			${F.NOME.responsavel().replace('t.RESPONSAVEL_ID', 't.ALTERADO_POR')} nome_alterado_por, ${F.NOME.responsavel().replace('t.RESPONSAVEL_ID', 't.USUARIO_ID')} nome_criador
		FROM ${PUB()}.projeto_tarefa t ${F.JUNCAO_ESTRUTURA()} WHERE t.ID = :codigo`, { codigo }, transaction);
	if (!linha) return null;
	const pessoas = await consultar(`SELECT pp.COLABORADOR_ID codigo, pp.PAPEL papel, pp.HORAS_ALOCADAS horas_alocadas, v.NOME nome, v.APELIDO apelido,
			IF(v.ATIVO = 'N', 'N', 'S') ativo, IF(v.CODIGO IS NULL, 'N', 'S') existe
		FROM ${PUB()}.projeto_tarefa_pessoa pp LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = pp.COLABORADOR_ID
		WHERE pp.TAREFA_ID = :codigo ORDER BY v.NOME`, { codigo }, transaction);
	const predecessoras = await consultar(`SELECT d.PREDECESSORA_ID codigo, d.TIPO tipo, d.DEFASAGEM_DIAS defasagem_dias, x.TITULO titulo, x.SITUACAO situacao,
			x.INICIO_PREVISTO inicio_previsto, x.FIM_PREVISTO fim_previsto
		FROM ${PUB()}.projeto_tarefa_dependencia d JOIN ${PUB()}.projeto_tarefa x ON x.ID = d.PREDECESSORA_ID WHERE d.TAREFA_ID = :codigo ORDER BY x.ID`, { codigo }, transaction);
	const sucessoras = await consultar(`SELECT d.TAREFA_ID codigo, d.TIPO tipo, d.DEFASAGEM_DIAS defasagem_dias, x.TITULO titulo, x.SITUACAO situacao, x.RESPONSAVEL_ID responsavel_id
		FROM ${PUB()}.projeto_tarefa_dependencia d JOIN ${PUB()}.projeto_tarefa x ON x.ID = d.TAREFA_ID WHERE d.PREDECESSORA_ID = :codigo ORDER BY x.ID`, { codigo }, transaction);
	const subtarefas = await consultar(`SELECT s.ID codigo, s.TITULO titulo, s.TIPO tipo, s.SITUACAO situacao, s.PRIORIDADE prioridade, s.FIM_PREVISTO fim_previsto,
			s.PERCENTUAL percentual, s.RESPONSAVEL_ID responsavel_id, ${F.NOME.responsavel().replace('t.RESPONSAVEL_ID', 's.RESPONSAVEL_ID')} nome_responsavel,
			IF(s.SITUACAO IN ('A','E','I','R') AND s.FIM_PREVISTO < CURDATE(), 'S', 'N') atrasada,
			(SELECT COUNT(*) FROM ${PUB()}.projeto_tarefa n WHERE n.PAI_ID = s.ID) qtd_subtarefas
		FROM ${PUB()}.projeto_tarefa s WHERE s.PAI_ID = :codigo ORDER BY s.ORDEM, s.ID`, { codigo }, transaction);
	const datas = ['inicio_previsto', 'fim_previsto', 'inicio_real', 'fim_real'];
	const normal = (o) => { datas.forEach((d) => { if (d in o) o[d] = dataTexto(o[d]); }); return o; };
	return normal({
		...linha,
		crm_id: linha.crm_tipo ? Number(linha.crm_id) : null,
		crm_rotulo: linha.crm_tipo ? CRM.rotulo(linha.crm_tipo, linha.crm_id, linha.nome_crm) : null,
		crm_link: linha.crm_tipo && CRM.TIPOS[linha.crm_tipo] ? CRM.TIPOS[linha.crm_tipo].link(linha.crm_id) : null,
		visivel_cliente: linha.visivel_cliente === 'S' ? 'S' : 'N',
		pede_aprovacao: linha.pede_aprovacao === 'S' ? 'S' : 'N',
		aprovacao: portal.aprovacao(linha),
		portal_disponivel: comPortal,
		descricao: linha.descricao || '',
		auxiliares: pessoas.filter((p) => p.papel === 'A').map((p) => ({ ...pessoaDe(p), horas_alocadas: p.horas_alocadas === null ? null : Number(p.horas_alocadas) })),
		interessados: pessoas.filter((p) => p.papel === 'I').map(pessoaDe),
		predecessoras: predecessoras.map(normal),
		sucessoras,
		subtarefas: subtarefas.map(normal),
	});
}

const rotulo = (t) => `${t.id} - ${String(t.titulo || '').trim()}`;
const dataBr = (v) => { const d = dataValida(v); return d ? d.split('-').reverse().join('/') : null; };
const vinculo = (codigo, nome) => (Number(codigo) > 0 ? `${codigo} - ${String(nome || '').trim() || '(não encontrado)'}` : '');
const horasTexto = (v) => (v === null || v === undefined || v === '' ? null : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const paraLog = (t) => ({
	titulo: t.titulo,
	tipo: t.tipo === 'M' ? 'Marco' : 'Tarefa',
	projeto: vinculo(t.projeto_id, t.nome_projeto),
	oportunidade: t.crm_tipo ? CRM.rotulo(t.crm_tipo, t.crm_id, t.nome_crm) : '',
	atividade: vinculo(t.atividade_id, t.nome_atividade),
	tarefa_mae: vinculo(t.pai_id, t.titulo_pai),
	descricao: t.descricao || '',
	responsavel: vinculo(t.responsavel_id, t.nome_responsavel),
	auxiliares: (t.auxiliares || []).map((p) => `${p.codigo} - ${p.nome}${p.horas_alocadas ? ` (${horasTexto(p.horas_alocadas)} h)` : ''}`),
	interessados: (t.interessados || []).map((p) => `${p.codigo} - ${p.nome}`),
	prioridade: PRIORIDADE_NOME[Number(t.prioridade)] || '',
	situacao: SITUACAO_NOME[t.situacao] || '',
	inicio_previsto: dataBr(t.inicio_previsto),
	fim_previsto: dataBr(t.fim_previsto),
	inicio_real: dataBr(t.inicio_real),
	fim_real: dataBr(t.fim_real),
	horas_previstas: horasTexto(t.horas_previstas),
	percentual: horasTexto(t.percentual),
	dependencias: (t.predecessoras || []).map((d) => `${d.codigo} - ${d.titulo} (${d.tipo}${Number(d.defasagem_dias) ? `${d.defasagem_dias > 0 ? '+' : ''}${d.defasagem_dias}d` : ''})`),
	visivel_cliente: t.visivel_cliente === 'S' ? 'Sim' : 'Não',
	pede_aprovacao: t.pede_aprovacao === 'S' ? 'Sim' : 'Não',
	aprovacao: portal.APROVACAO_NOME[portal.aprovacao(t)] || '',
});

// ------------------------------------------------------------------------------------------------
// Linha do tempo e avisos
// ------------------------------------------------------------------------------------------------

async function registrarEvento(req, tarefa, evento, texto, dados = null, transaction) {
	await executar(`INSERT INTO ${PUB()}.projeto_registro (PROJETO_ID, TAREFA_ID, ATIVIDADE_ID, TIPO, EVENTO, TEXTO, DADOS, USUARIO_ID, DATA_HORA)
		VALUES (:projeto, :tarefa, :atividade, 'E', :evento, :texto, :dados, :usuario, :agora)`, {
		projeto: tarefa.projeto_id, tarefa: tarefa.id, atividade: tarefa.atividade_id || null, evento, texto,
		dados: dados ? JSON.stringify(dados) : null, usuario: Number(req.userId) || 0, agora: agora(),
	}, transaction, QueryTypes.INSERT);
}

/**
 * Tarefa do CRM que passa a Concluída: com o parâmetro "Encerrar tarefa sem observação" = Não, a observação de
 * encerramento (observacao_conclusao) é obrigatória e entra na linha do tempo como comentário. Devolve o texto a
 * gravar ('' quando não há), ou null com o 422 já respondido.
 */
async function observacaoDaConclusao(res, body, crmTipo, situacaoAntes, situacaoDepois) {
	const texto = String((body || {}).observacao_conclusao || '').trim().slice(0, 5000);
	if (!crmTipo || situacaoDepois !== 'C' || situacaoAntes === 'C') return '';
	if (!texto && (await CRM.observacaoObrigatoria())) {
		const m = `Informe a observação de encerramento para concluir a tarefa ${CRM.ehTitulo(crmTipo) ? CRM.frases(crmTipo).da : 'do CRM'} (parâmetro "Encerrar tarefa do CRM sem observação" = Não).`;
		res.status(422).json({ codigo: 'observacao_conclusao', message: m, erros: [m] });
		return null;
	}
	return texto;
}

async function gravarObservacaoConclusao(req, tarefa, texto, transaction) {
	if (!texto) return;
	await executar(`INSERT INTO ${PUB()}.projeto_registro (PROJETO_ID, TAREFA_ID, ATIVIDADE_ID, TIPO, EVENTO, TEXTO, USUARIO_ID, DATA_HORA)
		VALUES (:projeto, :tarefa, :atividade, 'C', 'comentario', :texto, :usuario, :agora)`, {
		projeto: tarefa.projeto_id || null, tarefa: tarefa.id, atividade: tarefa.atividade_id || null,
		texto: `Encerramento: ${texto}`, usuario: Number(req.userId) || 0, agora: agora(),
	}, transaction, QueryTypes.INSERT);
}

/** Avisa (sino) sem atrapalhar a gravação se o aviso falhar. */
async function avisar(usuarioId, req, tarefa, titulo, mensagem, registroLinha = 0) {
	if (!Number(usuarioId) || Number(usuarioId) === Number(req.userId)) return;
	try {
		await notificacao.criar(Number(usuarioId), {
			tipo: 'TAREFA', titulo: titulo.slice(0, 150), mensagem,
			// registroLinha: abre a tarefa já no comentário da linha do tempo
			link: `project/tasks/view/${tarefa.id}${Number(registroLinha) ? `?registro=${Number(registroLinha)}` : ''}`,
			registroTabela: 'projeto_tarefa', registroId: tarefa.id,
		});
	} catch (erro) {
		console.error('Aviso da tarefa não enviado:', erro && erro.message ? erro.message : erro);
	}
}

/** Eventos e avisos de uma inclusão (antes = null) ou alteração. */
async function eventosDaGravacao(req, antes, depois) {
	const nomeTarefa = `${depois.tipo === 'M' ? 'Marco' : 'Tarefa'} ${depois.id} - ${depois.titulo}`;
	const projeto = depois.crm_tipo ? CRM.rotulo(depois.crm_tipo, depois.crm_id, depois.nome_crm) : `Projeto ${depois.projeto_id} - ${String(depois.nome_projeto || '').trim()}`;
	const quem = (lista) => new Map((lista || []).map((p) => [Number(p.codigo), p]));
	if (!antes) {
		await registrarEvento(req, depois, 'criada', `${depois.tipo === 'M' ? 'Marco criado' : 'Tarefa criada'}`);
	} else {
		if (antes.situacao !== depois.situacao) {
			await registrarEvento(req, depois, 'situacao', `Situação: ${SITUACAO_NOME[antes.situacao]} → ${SITUACAO_NOME[depois.situacao]}`, { antes: antes.situacao, depois: depois.situacao });
		}
		if (Number(antes.responsavel_id || 0) !== Number(depois.responsavel_id || 0)) {
			await registrarEvento(req, depois, 'responsavel', `Responsável: ${antes.nome_responsavel || 'sem responsável'} → ${depois.nome_responsavel || 'sem responsável'}`);
		}
		if (antes.inicio_previsto !== depois.inicio_previsto || antes.fim_previsto !== depois.fim_previsto) {
			const p = (t) => [dataBr(t.inicio_previsto), dataBr(t.fim_previsto)].filter(Boolean).join(' a ') || 'sem prazo';
			await registrarEvento(req, depois, 'prazo', `Prazo previsto: ${p(antes)} → ${p(depois)}`);
		}
		const pessoasAntes = [...(antes.auxiliares || []), ...(antes.interessados || [])].map((p) => `${p.codigo}`).sort().join(',');
		const pessoasDepois = [...(depois.auxiliares || []), ...(depois.interessados || [])].map((p) => `${p.codigo}`).sort().join(',');
		if (pessoasAntes !== pessoasDepois) await registrarEvento(req, depois, 'pessoas', 'Auxiliares ou interessados alterados');
		const depAntes = (antes.predecessoras || []).map((d) => `${d.codigo}${d.tipo}${d.defasagem_dias}`).sort().join(',');
		const depDepois = (depois.predecessoras || []).map((d) => `${d.codigo}${d.tipo}${d.defasagem_dias}`).sort().join(',');
		if (depAntes !== depDepois) await registrarEvento(req, depois, 'dependencia', 'Predecessoras alteradas');
		if (antes.visivel_cliente !== depois.visivel_cliente) {
			await registrarEvento(req, depois, 'portal', depois.visivel_cliente === 'S' ? 'Passou a aparecer no portal do cliente' : 'Deixou de aparecer no portal do cliente');
		}
		if (antes.pede_aprovacao !== depois.pede_aprovacao) {
			await registrarEvento(req, depois, 'portal', depois.pede_aprovacao === 'S' ? 'Passou a pedir a aprovação do cliente' : 'Deixou de pedir a aprovação do cliente');
		}
	}

	// Avisos às pessoas novas
	if (Number(depois.responsavel_id) && Number(depois.responsavel_id) !== Number(antes && antes.responsavel_id)) {
		await avisar(depois.responsavel_id, req, depois, `Você é o responsável: ${nomeTarefa}`, `${projeto}.${depois.fim_previsto ? ` Prazo: ${dataBr(depois.fim_previsto)}.` : ''}`);
	}
	const auxAntes = quem(antes && antes.auxiliares);
	for (const p of depois.auxiliares || []) {
		if (!auxAntes.has(Number(p.codigo))) await avisar(p.codigo, req, depois, `Você é auxiliar: ${nomeTarefa}`, `${projeto}.${p.horas_alocadas ? ` Horas alocadas: ${horasTexto(p.horas_alocadas)}.` : ''}`);
	}
	const intAntes = quem(antes && antes.interessados);
	for (const p of depois.interessados || []) {
		if (!intAntes.has(Number(p.codigo))) await avisar(p.codigo, req, depois, `Você acompanha: ${nomeTarefa}`, `${projeto}. Você foi incluído como interessado.`);
	}
	// Mudança de situação avisa os interessados (concluída, impedida, cancelada)
	if (antes && antes.situacao !== depois.situacao && ['C', 'I', 'X'].includes(depois.situacao)) {
		for (const p of depois.interessados || []) {
			if (intAntes.has(Number(p.codigo))) await avisar(p.codigo, req, depois, `${nomeTarefa}: ${SITUACAO_NOME[depois.situacao].toLowerCase()}`, projeto);
		}
	}
	// Concluída: sucessoras cujas predecessoras de término→início terminaram ficam liberadas
	if (depois.situacao === 'C' && (!antes || antes.situacao !== 'C')) await liberarSucessoras(req, depois);
}

async function liberarSucessoras(req, tarefa) {
	const liberadas = await consultar(`SELECT s.ID id FROM ${PUB()}.projeto_tarefa_dependencia d JOIN ${PUB()}.projeto_tarefa s ON s.ID = d.TAREFA_ID
		WHERE d.PREDECESSORA_ID = :codigo AND d.TIPO IN ('TI', 'IT') AND s.SITUACAO IN ('A', 'I')
		  AND NOT EXISTS (SELECT 1 FROM ${PUB()}.projeto_tarefa_dependencia d2 JOIN ${PUB()}.projeto_tarefa p2 ON p2.ID = d2.PREDECESSORA_ID
		                   WHERE d2.TAREFA_ID = s.ID AND d2.TIPO IN ('TI', 'IT') AND p2.SITUACAO IN ('A','E','I','R'))`, { codigo: tarefa.id });
	for (const { id } of liberadas) {
		const s = await carregar(id);
		if (!s) continue;
		await registrarEvento(req, s, 'liberada', `Liberada: a predecessora ${tarefa.id} - ${tarefa.titulo} foi concluída`);
		const texto = `Tarefa ${s.id} - ${s.titulo} liberada`;
		const msg = `A tarefa ${tarefa.id} - ${tarefa.titulo}, que vinha antes, foi concluída. Projeto ${s.projeto_id} - ${String(s.nome_projeto || '').trim()}.`;
		await avisar(s.responsavel_id, req, s, texto, msg);
		for (const p of s.auxiliares || []) await avisar(p.codigo, req, s, texto, msg);
	}
}

// ------------------------------------------------------------------------------------------------
// Cálculo das tarefas-mãe
// ------------------------------------------------------------------------------------------------

/**
 * Recalcula a tarefa-mãe (e as acima dela) a partir das subtarefas: prazos previstos (menor início, maior fim),
 * horas previstas (soma), início real (menor), fim real (maior, só com todas concluídas ou canceladas) e % concluído
 * (média ponderada pelas horas das não canceladas; sem horas, média simples). Uma mãe "a fazer" passa para
 * "em andamento" quando alguma subtarefa começa.
 */
async function recalcularMae(paiId, transaction, req) {
	let atual = Number(paiId) || 0;
	const vistos = new Set();
	while (atual && !vistos.has(atual)) {
		vistos.add(atual);
		const [s] = await consultar(`SELECT COUNT(*) qtd, MIN(INICIO_PREVISTO) ini, MAX(FIM_PREVISTO) fim, SUM(HORAS_PREVISTAS) horas,
				MIN(INICIO_REAL) ini_real, MAX(FIM_REAL) fim_real,
				SUM(SITUACAO IN ('A','E','I','R')) abertas, SUM(SITUACAO IN ('E','R','C')) comecadas,
				SUM(IF(SITUACAO <> 'X', COALESCE(HORAS_PREVISTAS, 0) * PERCENTUAL, 0)) soma_ponderada,
				SUM(IF(SITUACAO <> 'X', COALESCE(HORAS_PREVISTAS, 0), 0)) soma_horas,
				AVG(IF(SITUACAO <> 'X', PERCENTUAL, NULL)) media
			FROM ${PUB()}.projeto_tarefa WHERE PAI_ID = :pai`, { pai: atual }, transaction);
		const [mae] = await consultar(`SELECT ID id, PAI_ID pai_id, SITUACAO situacao, INICIO_REAL inicio_real, PROJETO_ID projeto_id, ATIVIDADE_ID atividade_id, TITULO titulo
			FROM ${PUB()}.projeto_tarefa WHERE ID = :pai`, { pai: atual }, transaction);
		if (!mae) break;
		if (Number(s.qtd) > 0) {
			const percentual = Number(s.soma_horas) > 0 ? Number(s.soma_ponderada) / Number(s.soma_horas) : Number(s.media || 0);
			const situacao = mae.situacao === 'A' && Number(s.comecadas) > 0 ? 'E' : mae.situacao;
			await executar(`UPDATE ${PUB()}.projeto_tarefa SET INICIO_PREVISTO = :ini, FIM_PREVISTO = :fim, HORAS_PREVISTAS = :horas,
					INICIO_REAL = :ini_real, FIM_REAL = :fim_real, PERCENTUAL = :percentual, SITUACAO = :situacao WHERE ID = :pai`, {
				ini: dataTexto(s.ini), fim: dataTexto(s.fim), horas: s.horas === null ? null : Number(s.horas),
				ini_real: dataTexto(s.ini_real), fim_real: Number(s.abertas) === 0 ? dataTexto(s.fim_real) : null,
				percentual: Math.round(Math.min(Math.max(percentual, 0), 100) * 100) / 100, situacao, pai: atual,
			}, transaction);
			if (situacao !== mae.situacao && req) {
				await registrarEvento(req, mae, 'situacao', `Situação: ${SITUACAO_NOME[mae.situacao]} → ${SITUACAO_NOME[situacao]} (uma subtarefa começou)`, null, transaction);
			}
		}
		atual = Number(mae.pai_id) || 0;
	}
}

// ------------------------------------------------------------------------------------------------
// Validação
// ------------------------------------------------------------------------------------------------

async function colaboradoresValidos(codigos, rotuloCampo, problemas, jaGravados = new Set()) {
	const novos = [...new Set(codigos.filter((c) => !jaGravados.has(c)))];
	if (!novos.length) return;
	const achados = await consultar(`SELECT CODIGO codigo, IF(ATIVO = 'N', 'N', 'S') ativo FROM ${PUB()}.cad_vend WHERE CODIGO IN (:codigos)`, { codigos: novos });
	const mapa = new Map(achados.map((a) => [Number(a.codigo), a]));
	for (const c of novos) {
		if (!mapa.has(c)) problemas.push(`${rotuloCampo}: colaborador ${c} não encontrado`);
		else if (mapa.get(c).ativo === 'N') problemas.push(`${rotuloCampo}: colaborador ${c} está inativo`);
	}
}

/** Lista de pessoas do corpo → [{ codigo, horas }] sem repetir (aceita números ou objetos). */
function listaPessoas(valor) {
	if (valor === undefined) return undefined;
	const lista = Array.isArray(valor) ? valor : [];
	const vistos = new Map();
	for (const item of lista) {
		const codigo = inteiro(typeof item === 'object' && item !== null ? item.colaborador_id ?? item.codigo : item);
		if (!Number.isInteger(codigo) || codigo <= 0) continue;
		const horas = typeof item === 'object' && item !== null ? numero(item.horas_alocadas) : null;
		vistos.set(codigo, { codigo, horas });
	}
	return [...vistos.values()];
}

/**
 * Confere e monta os dados da tarefa (422 com a lista). atual: tarefa salva (alteração). Campo que não vem no corpo
 * fica como está na alteração.
 */
async function montarDados(body, atual, ac) {
	const problemas = [];
	const veio = (c) => Object.prototype.hasOwnProperty.call(body, c);
	const valor = (c, padrao) => (veio(c) ? body[c] : atual ? atual[c] : padrao);

	let tipo = String(valor('tipo', 'T')) === 'M' ? 'M' : 'T';
	const titulo = String(valor('titulo', '') ?? '').trim();
	if (!titulo) problemas.push('Informe o título');
	else if (titulo.length > 200) problemas.push('O título deve ter até 200 caracteres');

	// Dono: o projeto ou o registro do CRM (nunca os dois). Na alteração o dono não muda.
	const crmDisponivel = CRM.disponivelAgora();
	const pedido = donoDoCorpo(body);
	let crmTipo = atual ? atual.crm_tipo || null : crmDisponivel ? pedido.tipo : null;
	let crmId = atual ? Number(atual.crm_id) || 0 : crmDisponivel ? pedido.id : 0;
	if (atual && pedido.tipo && (pedido.tipo !== (atual.crm_tipo || null) || pedido.id !== Number(atual.crm_id || 0))) {
		problemas.push('A tarefa não muda de dono (projeto, oportunidade, lead ou título)');
	}

	// Tarefa-mãe: o dono (projeto ou CRM) e a atividade vêm dela
	let pai = inteiro(valor('pai_id', null));
	let projeto = inteiro(valor('projeto_id', 0));
	let atividade = inteiro(valor('atividade_id', null));
	let mae = null;
	if (!Number.isInteger(pai) || pai < 0) { problemas.push('Tarefa-mãe: código inválido'); pai = 0; }
	if (pai > 0) {
		[mae] = await consultar(`SELECT t.ID id, t.PROJETO_ID projeto_id, t.ATIVIDADE_ID atividade_id, t.TIPO tipo, t.PAI_ID pai_id, ${F.NOME.nivel()} nivel${crmDisponivel ? ', t.CRM_TIPO crm_tipo, t.CRM_ID crm_id' : ''}
			FROM ${PUB()}.projeto_tarefa t WHERE t.ID = :pai`, { pai });
		if (!mae) problemas.push(`Tarefa-mãe ${pai} não encontrada`);
		else if (mae.tipo === 'M') problemas.push('Um marco não pode ter subtarefas: escolha uma tarefa como tarefa-mãe');
		else if (mae.crm_tipo) {
			if (crmTipo && (crmTipo !== mae.crm_tipo || crmId !== Number(mae.crm_id))) problemas.push(CRM.ehTitulo(crmTipo) ? 'A tarefa-mãe é de outro registro' : 'A tarefa-mãe é de outro registro do CRM');
			else if (atual && !atual.crm_tipo) problemas.push(`A tarefa-mãe é de ${CRM.frases(mae.crm_tipo).um}: escolha uma tarefa do mesmo projeto`);
			crmTipo = mae.crm_tipo;
			crmId = Number(mae.crm_id);
			if (atual && pai === Number(atual.id)) problemas.push('A tarefa não pode ser mãe dela mesma');
		} else {
			if (crmTipo) problemas.push(`A tarefa-mãe é de um projeto: escolha uma tarefa ${CRM.frases(crmTipo).mesma}`);
			projeto = Number(mae.projeto_id);
			atividade = Number(mae.atividade_id) || 0;
			if (atual && pai === Number(atual.id)) problemas.push('A tarefa não pode ser mãe dela mesma');
		}
	}
	const ehCrm = !!crmTipo;
	if (ehCrm) {
		if (!CRM.tipoValido(crmTipo)) problemas.push('Origem da tarefa inválida');
		if (!Number.isInteger(crmId) || crmId <= 0) problemas.push(CRM.frases(crmTipo).informe);
		if (inteiro(body.projeto_id) > 0 && !atual) problemas.push(`A tarefa tem um só dono: escolha o projeto ou ${CRM.ehTitulo(crmTipo) ? 'o título' : 'a oportunidade'}, não os dois`);
		const soProjeto = camposSoDeProjeto(body);
		if (soProjeto.length) problemas.push(`Tarefa ${CRM.ehTitulo(crmTipo) ? 'de título' : 'de oportunidade'} não tem ${soProjeto.join(', ')} (só nas tarefas de projeto)`);
		projeto = 0;
		atividade = 0;
		tipo = 'T';
	} else if (!Number.isInteger(projeto) || projeto <= 0) problemas.push('Escolha o projeto da tarefa');

	// Nível: a mãe + 1 + os níveis abaixo da tarefa (na alteração) não passam de 3
	if (mae && (!atual || pai !== Number(atual.pai_id || 0))) {
		let profundidade = 0;
		if (atual) {
			const [p] = await consultar(`SELECT IF(EXISTS(SELECT 1 FROM ${PUB()}.projeto_tarefa n JOIN ${PUB()}.projeto_tarefa n2 ON n2.PAI_ID = n.ID WHERE n.PAI_ID = :id), 2,
				IF(EXISTS(SELECT 1 FROM ${PUB()}.projeto_tarefa n WHERE n.PAI_ID = :id), 1, 0)) prof FROM DUAL`, { id: atual.id });
			profundidade = Number(p.prof);
			// Não pode ir para dentro de uma subtarefa dela mesma
			const [ciclo] = await consultar(`SELECT 1 ok FROM ${PUB()}.projeto_tarefa x LEFT JOIN ${PUB()}.projeto_tarefa y ON y.ID = x.PAI_ID
				WHERE x.ID = :pai AND (x.PAI_ID = :id OR y.PAI_ID = :id)`, { pai, id: atual.id });
			if (ciclo) problemas.push('A tarefa-mãe não pode ser uma subtarefa da própria tarefa');
		}
		if (Number(mae.nivel) + 1 + profundidade > MAX_NIVEL) problemas.push(`Limite de ${MAX_NIVEL} níveis: a tarefa-mãe escolhida já está no nível ${mae.nivel}`);
	}

	if (projeto > 0 && (!atual || projeto !== Number(atual.projeto_id))) {
		const [p] = await consultar(`SELECT ID_PROJETO id, ATIVO ativo FROM ${PUB()}.projeto WHERE ID_PROJETO = :projeto`, { projeto });
		if (!p) problemas.push(`Projeto ${projeto} não encontrado`);
		else if (p.ativo === 'N') problemas.push(`Projeto ${projeto} está inativo`);
		else if (!(await projetoVisivel(ac, projeto)) && !atual) {
			problemas.push(`Você não participa do projeto ${projeto}: peça ao responsável do projeto para incluí-lo como interessado, ou a liberação de "Ver todos os projetos" (1045.07)`);
		}
		if (atual && Number(atual.qtd_subtarefas) > 0) problemas.push('Uma tarefa com subtarefas não muda de projeto');
	}
	if (!Number.isInteger(atividade) || atividade < 0) { problemas.push('Atividade: código inválido'); atividade = 0; }
	if (atividade > 0 && !mae && (!atual || atividade !== Number(atual.atividade_id || 0) || projeto !== Number(atual.projeto_id))) {
		const [a] = await consultar(`SELECT LIG_ID_PROJETO projeto FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :atividade`, { atividade });
		if (!a) problemas.push(`Atividade ${atividade} não encontrada`);
		else if (Number(a.projeto) !== projeto) problemas.push(`A atividade ${atividade} é de outro projeto`);
	}

	// Pessoas
	const responsavel = inteiro(valor('responsavel_id', 0));
	if (!Number.isInteger(responsavel) || responsavel < 0) problemas.push('Responsável: código inválido');
	else if (responsavel > 0 && (!atual || responsavel !== Number(atual.responsavel_id || 0))) await colaboradoresValidos([responsavel], 'Responsável', problemas);

	let auxiliares = listaPessoas(body.auxiliares);
	let interessados = listaPessoas(body.interessados);
	if (auxiliares) {
		auxiliares = auxiliares.filter((p) => p.codigo !== responsavel);
		for (const p of auxiliares) {
			if (p.horas !== null && (!Number.isFinite(p.horas) || p.horas < 0 || p.horas >= 1e7)) problemas.push(`Horas alocadas do colaborador ${p.codigo}: valor inválido`);
		}
		await colaboradoresValidos(auxiliares.map((p) => p.codigo), 'Auxiliares', problemas, new Set((atual ? atual.auxiliares : []).map((p) => Number(p.codigo))));
	}
	if (interessados) {
		const fora = new Set([responsavel, ...(auxiliares || (atual ? atual.auxiliares : [])).map((p) => Number(p.codigo))]);
		interessados = interessados.filter((p) => !fora.has(p.codigo));
		await colaboradoresValidos(interessados.map((p) => p.codigo), 'Interessados', problemas, new Set((atual ? atual.interessados : []).map((p) => Number(p.codigo))));
	}

	const prioridade = inteiro(valor('prioridade', 2)) || 2;
	if (![1, 2, 3, 4].includes(prioridade)) problemas.push('Prioridade inválida');
	const situacao = String(valor('situacao', 'A') || 'A');
	if (!SITUACAO_NOME[situacao]) problemas.push('Situação inválida');

	// Datas
	const datas = {};
	for (const [campo, rot] of [['inicio_previsto', 'Início previsto'], ['fim_previsto', 'Fim previsto'], ['inicio_real', 'Início real'], ['fim_real', 'Fim real']]) {
		const v = valor(campo, null);
		if (v === undefined || v === null || v === '') { datas[campo] = null; continue; }
		const d = dataValida(v);
		if (!d) problemas.push(`${rot}: data inválida`);
		datas[campo] = d;
	}
	if (tipo === 'M') {
		// Marco: um dia só (a data do marco é o fim previsto)
		if (!datas.fim_previsto && datas.inicio_previsto) datas.fim_previsto = datas.inicio_previsto;
		if (!datas.fim_previsto) problemas.push('Informe a data do marco');
		datas.inicio_previsto = datas.fim_previsto;
	}
	if (datas.inicio_previsto && datas.fim_previsto && datas.fim_previsto < datas.inicio_previsto) problemas.push('O fim previsto não pode ser antes do início previsto');
	if (datas.inicio_real && datas.fim_real && datas.fim_real < datas.inicio_real) problemas.push('O fim real não pode ser antes do início real');
	if (datas.inicio_real && datas.inicio_real > hoje()) problemas.push('O início real não pode ser depois de hoje');
	if (datas.fim_real && datas.fim_real > hoje()) problemas.push('O fim real não pode ser depois de hoje');

	let horas = numero(valor('horas_previstas', null));
	if (horas !== null && (!Number.isFinite(horas) || horas < 0 || horas >= 1e7)) problemas.push('Horas previstas: valor inválido');
	if (tipo === 'M') horas = null;
	let percentual = numero(valor('percentual', 0)) || 0;
	if (!Number.isFinite(percentual) || percentual < 0 || percentual > 100) { problemas.push('Concluído: informe de 0 a 100%'); percentual = 0; }

	// Efeitos da situação
	const situacaoAntes = atual ? atual.situacao : null;
	if (situacao === 'E' && !datas.inicio_real) datas.inicio_real = hoje();
	if (situacao === 'C') {
		if (!datas.fim_real) datas.fim_real = hoje();
		if (!datas.inicio_real) datas.inicio_real = datas.fim_real;
		percentual = 100;
		if (atual && Number(atual.qtd_subtarefas_abertas) > 0) problemas.push(`Conclua ou cancele as ${atual.qtd_subtarefas_abertas} subtarefa(s) aberta(s) antes de concluir a tarefa`);
	} else if (situacaoAntes === 'C' && datas.fim_real && datas.fim_real === dataTexto(atual.fim_real)) {
		// Reaberta: o fim real que veio da conclusão sai
		datas.fim_real = null;
		if (percentual >= 100) percentual = 0;
	}
	if (tipo === 'M') percentual = situacao === 'C' ? 100 : 0;

	// Portal do cliente (etapa 7a): aparece no portal e pede a aprovação do cliente (só aparecendo no portal)
	const simNao = (c) => { const v = valor(c, 'N'); return v === true || v === 'S' || v === 's' || v === 1 || v === '1' ? 'S' : 'N'; };
	const visivelCliente = ehCrm ? 'N' : simNao('visivel_cliente');
	const comPortal = await portal.disponivel();
	const pedeAprovacao = comPortal && !ehCrm ? simNao('pede_aprovacao') : 'N';
	if (pedeAprovacao === 'S' && visivelCliente !== 'S') problemas.push('Para pedir a aprovação do cliente, marque também "Visível ao cliente"');

	const descricao = String(valor('descricao', '') ?? '').replace(/\s+$/, '');
	if (descricao.length > 60000) problemas.push('A descrição deve ter até 60.000 caracteres');

	// Dependências
	let dependencias;
	if (ehCrm) dependencias = veio('dependencias') ? [] : undefined;
	else if (veio('dependencias')) {
		const lista = Array.isArray(body.dependencias) ? body.dependencias : [];
		const mapa = new Map();
		for (const d of lista) {
			const codigo = inteiro(d && (d.predecessora_id ?? d.codigo));
			if (!Number.isInteger(codigo) || codigo <= 0) continue;
			const tipoDep = String(d.tipo || 'TI').toUpperCase();
			const defasagem = inteiro(d.defasagem_dias);
			if (!TIPOS_DEPENDENCIA[tipoDep]) problemas.push(`Predecessora ${codigo}: tipo inválido`);
			if (!Number.isInteger(defasagem) || Math.abs(defasagem) > 365) problemas.push(`Predecessora ${codigo}: defasagem de -365 a 365 dias`);
			mapa.set(codigo, { codigo, tipo: tipoDep, defasagem: Number.isInteger(defasagem) ? defasagem : 0 });
		}
		dependencias = [...mapa.values()];
		if (dependencias.length) await conferirDependencias(dependencias, atual, projeto, pai, problemas);
	}

	if (ehCrm) { tipo = 'T'; horas = null; }
	const dados = {
		PROJETO_ID: ehCrm ? null : projeto, ATIVIDADE_ID: atividade || null, PAI_ID: pai || null, TIPO: tipo, TITULO: titulo,
		DESCRICAO: descricao || null, RESPONSAVEL_ID: responsavel || null, PRIORIDADE: prioridade, SITUACAO: situacao,
		INICIO_PREVISTO: datas.inicio_previsto, FIM_PREVISTO: datas.fim_previsto, INICIO_REAL: datas.inicio_real, FIM_REAL: datas.fim_real,
		HORAS_PREVISTAS: horas === null ? null : Math.round(horas * 100) / 100, PERCENTUAL: Math.round(percentual * 100) / 100,
		VISIVEL_CLIENTE: visivelCliente,
	};
	if (crmDisponivel) Object.assign(dados, { CRM_TIPO: ehCrm ? crmTipo : null, CRM_ID: ehCrm ? crmId : null });
	if (comPortal) {
		dados.PEDE_APROVACAO = pedeAprovacao;
		// Voltou para "Em revisão": nova rodada de aprovação (a resposta anterior fica na linha do tempo)
		if (situacao === 'R' && situacaoAntes !== 'R') Object.assign(dados, { APROVACAO_SITUACAO: null, APROVACAO_EM: null, APROVACAO_LINK_ID: null, APROVACAO_PESSOA: null });
	}
	// Tarefa com subtarefas: prazos previstos, horas e % vêm delas (recalcularMae)
	if (atual && Number(atual.qtd_subtarefas) > 0) {
		for (const c of ['INICIO_PREVISTO', 'FIM_PREVISTO', 'HORAS_PREVISTAS', 'PERCENTUAL']) delete dados[c];
		if (situacao === 'C') dados.PERCENTUAL = 100;
	}
	return { dados, problemas, auxiliares, interessados, dependencias };
}

/** Dono pedido no corpo: oportunidade=N, lead=N, recebimento=N, pagamento=N ou crm_tipo + crm_id → { tipo, id } (tipo null = nenhum). */
function donoDoCorpo(body) {
	for (const t of Object.keys(CRM.TIPOS)) {
		const v = body[CRM.frases(t).parametro];
		if (v !== undefined && v !== null && v !== '') return { tipo: t, id: inteiro(helper.verificarDecodificarPk(v)) };
	}
	const tipo = String(body.crm_tipo ?? '').trim().toUpperCase();
	return tipo ? { tipo, id: inteiro(body.crm_id) } : { tipo: null, id: 0 };
}

/** Campos só das tarefas de projeto preenchidos no corpo (recusados na tarefa do CRM). Vazio, zero ou "N" passam. */
function camposSoDeProjeto(body) {
	const tem = (c) => Object.prototype.hasOwnProperty.call(body, c);
	const sim = (v) => v === true || v === 'S' || v === 's' || v === 1 || v === '1';
	const lista = [];
	if (tem('atividade_id') && inteiro(body.atividade_id) > 0) lista.push('atividade (fase)');
	if (tem('tipo') && String(body.tipo) === 'M') lista.push('marco');
	if (tem('dependencias') && Array.isArray(body.dependencias) && body.dependencias.length) lista.push('predecessoras');
	if (tem('horas_previstas') && Number(numero(body.horas_previstas)) > 0) lista.push('horas previstas');
	if (Array.isArray(body.auxiliares) && body.auxiliares.some((p) => p && typeof p === 'object' && Number(numero(p.horas_alocadas)) > 0)) lista.push('horas alocadas');
	if (tem('visivel_cliente') && sim(body.visivel_cliente)) lista.push('portal do cliente');
	if (tem('pede_aprovacao') && sim(body.pede_aprovacao)) lista.push('aprovação do cliente');
	return lista;
}

async function conferirDependencias(dependencias, atual, projeto, pai, problemas) {
	const id = atual ? Number(atual.id) : 0;
	const codigos = dependencias.map((d) => d.codigo);
	const achadas = await consultar(`SELECT t.ID id, t.PROJETO_ID projeto_id, t.PAI_ID pai_id, pa.PAI_ID avo_id
		FROM ${PUB()}.projeto_tarefa t LEFT JOIN ${PUB()}.projeto_tarefa pa ON pa.ID = t.PAI_ID WHERE t.ID IN (:codigos)`, { codigos });
	const mapa = new Map(achadas.map((a) => [Number(a.id), a]));
	// Mães da própria tarefa (não pode depender delas)
	const maes = new Set();
	if (pai) {
		maes.add(pai);
		const [p] = await consultar(`SELECT PAI_ID pai FROM ${PUB()}.projeto_tarefa WHERE ID = :pai`, { pai });
		if (p && p.pai) maes.add(Number(p.pai));
	}
	for (const d of dependencias) {
		const a = mapa.get(d.codigo);
		if (d.codigo === id) problemas.push('A tarefa não pode depender dela mesma');
		else if (!a) problemas.push(`Predecessora ${d.codigo} não encontrada`);
		else if (Number(a.projeto_id) !== projeto) problemas.push(`A predecessora ${d.codigo} é de outro projeto`);
		else if (maes.has(d.codigo)) problemas.push(`A predecessora ${d.codigo} é a tarefa-mãe desta tarefa`);
		else if (id && (Number(a.pai_id) === id || Number(a.avo_id) === id)) problemas.push(`A predecessora ${d.codigo} é uma subtarefa desta tarefa`);
	}
	if (!id) return;
	// Ciclo: a partir desta tarefa, seguindo as sucessoras, não pode chegar a uma das predecessoras novas
	const arestas = await consultar(`SELECT d.PREDECESSORA_ID pred, d.TAREFA_ID suc FROM ${PUB()}.projeto_tarefa_dependencia d
		JOIN ${PUB()}.projeto_tarefa t ON t.ID = d.TAREFA_ID WHERE t.PROJETO_ID = :projeto AND d.TAREFA_ID <> :id`, { projeto, id });
	const sucessoras = new Map();
	for (const a of arestas) {
		if (!sucessoras.has(Number(a.pred))) sucessoras.set(Number(a.pred), []);
		sucessoras.get(Number(a.pred)).push(Number(a.suc));
	}
	const alcancadas = new Set();
	const fila = [id];
	while (fila.length) {
		const atualNo = fila.shift();
		for (const s of sucessoras.get(atualNo) || []) if (!alcancadas.has(s)) { alcancadas.add(s); fila.push(s); }
	}
	for (const d of dependencias) {
		if (alcancadas.has(d.codigo)) problemas.push(`A predecessora ${d.codigo} já vem depois desta tarefa (as dependências formariam um ciclo)`);
	}
}

async function gravarPessoas(tarefaId, auxiliares, interessados, transaction) {
	for (const [papel, lista] of [['A', auxiliares], ['I', interessados]]) {
		if (!lista) continue;
		const codigos = lista.map((p) => p.codigo);
		await executar(`DELETE FROM ${PUB()}.projeto_tarefa_pessoa WHERE TAREFA_ID = :tarefa AND PAPEL = :papel${codigos.length ? ' AND COLABORADOR_ID NOT IN (:codigos)' : ''}`,
			{ tarefa: tarefaId, papel, codigos }, transaction, QueryTypes.DELETE);
		for (const p of lista) {
			// Quem muda de papel (auxiliar ↔ interessado) fica só com o novo
			await executar(`INSERT INTO ${PUB()}.projeto_tarefa_pessoa (TAREFA_ID, COLABORADOR_ID, PAPEL, HORAS_ALOCADAS) VALUES (:tarefa, :codigo, :papel, :horas)
				ON DUPLICATE KEY UPDATE PAPEL = VALUES(PAPEL), HORAS_ALOCADAS = VALUES(HORAS_ALOCADAS)`,
			{ tarefa: tarefaId, codigo: p.codigo, papel, horas: papel === 'A' && p.horas !== null ? Math.round(p.horas * 100) / 100 : null }, transaction, QueryTypes.INSERT);
		}
	}
}

async function gravarDependencias(tarefaId, dependencias, transaction) {
	if (!dependencias) return;
	const codigos = dependencias.map((d) => d.codigo);
	await executar(`DELETE FROM ${PUB()}.projeto_tarefa_dependencia WHERE TAREFA_ID = :tarefa${codigos.length ? ' AND PREDECESSORA_ID NOT IN (:codigos)' : ''}`,
		{ tarefa: tarefaId, codigos }, transaction, QueryTypes.DELETE);
	for (const d of dependencias) {
		await executar(`INSERT INTO ${PUB()}.projeto_tarefa_dependencia (TAREFA_ID, PREDECESSORA_ID, TIPO, DEFASAGEM_DIAS) VALUES (:tarefa, :pred, :tipo, :defasagem)
			ON DUPLICATE KEY UPDATE TIPO = VALUES(TIPO), DEFASAGEM_DIAS = VALUES(DEFASAGEM_DIAS)`,
		{ tarefa: tarefaId, pred: d.codigo, tipo: d.tipo, defasagem: d.defasagem }, transaction, QueryTypes.INSERT);
	}
}

const respostaComDireitos = (tarefa, ac) => ({ ...tarefa, ...prefixar(direitos(tarefa, ac)), papeis: [...papeis(tarefa, ac.eu)] });
const prefixar = (d) => ({ pode_alterar: d.alterar, pode_concluir: d.concluir, pode_situacao: d.situacao });

// ------------------------------------------------------------------------------------------------
// Rotas
// ------------------------------------------------------------------------------------------------

module.exports.index = async function (req, res) {
	try {
		const q = req.query;
		const ac = await acesso(req);
		// Tarefas de projeto (1045.01) e do CRM (190.01); a lista de uma oportunidade exige a 190.01 e vê-la (404)
		const dono = donoDoCorpo(q);
		if (dono.tipo && ac.crm) {
			if (!crmPode(ac, dono.tipo, 'consultar')) return res.status(403).json({ message: CRM.mensagemPermissao(CRM.permissaoDo(dono.tipo, 'consultar')) });
			if (dono.id > 0 && !(await CRM.registro(req, dono.tipo, dono.id))) return res.status(404).json({ message: naoEncontrado(dono.tipo, dono.id) });
		} else if (!ac.consultar && !ac.crmConsultar) return semPermissao(res, 'consultar', 'Consultar (1045.01)');
		const { where, repl } = condicoes(q, ac.eu);
		repl.eu = ac.eu;
		where.push(await condicaoVisibilidade(req, ac));
		// Tarefas de modelos de projeto (decisão 14 da etapa 5) só aparecem quando o próprio projeto é pedido
		if (q.projeto_id === undefined || q.projeto_id === '') {
			const semModelos = await require('./projeto_filtros').semModelosEm('t.PROJETO_ID');
			if (semModelos) where.push(`(t.PROJETO_ID IS NULL OR ${semModelos})`);
		}

		if (q.avancado) {
			try {
				const compilado = compilar(q.avancado, F.campos(), { permitido: await F.permitido(req) });
				if (compilado.sql) { where.push(compilado.sql); Object.assign(repl, compilado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
		const de = `FROM ${PUB()}.projeto_tarefa t ${F.JUNCAO_ESTRUTURA()} ${condicao}`;
		const [{ total }] = await consultar(`SELECT COUNT(*) total ${de}`, repl);
		if (q.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = F.colunas();
		const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
		const limit = q.limit === undefined || q.limit === '' || Number.isNaN(parseInt(q.limit, 10)) ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const dados = await consultar(`SELECT ${SELECT_BASE()}${colunasGrid.selectExtra(catalogo, extras)} ${de}
			ORDER BY ${ordemPedida(q.ordem, extras)}${pagina}`, repl);

		// Pode alterar (para o clique rápido de situação): responsável, auxiliar, criador, gerente ou 1045.06
		const ids = dados.map((d) => d.id);
		const auxiliaresMeus = ids.length ? new Set((await consultar(`SELECT TAREFA_ID id FROM ${PUB()}.projeto_tarefa_pessoa
			WHERE TAREFA_ID IN (:ids) AND COLABORADOR_ID = :eu AND PAPEL = 'A'`, { ids, eu: ac.eu })).map((r) => Number(r.id))) : new Set();
		const data = dados.map((d) => {
			const t = { ...d, auxiliares: d.auxiliares || '' };
			['inicio_previsto', 'fim_previsto', 'inicio_real', 'fim_real'].forEach((c) => { t[c] = dataTexto(t[c]); });
			const meu = [d.responsavel_id, d.usuario_id, d.gerente_id].some((c) => Number(c) === ac.eu);
			if (d.crm_tipo) Object.assign(t, prefixar(direitos(d, ac)));
			else {
				t.pode_alterar = ac.alterar && (ac.outros || meu || auxiliaresMeus.has(Number(d.id)));
				t.pode_concluir = ac.alterar && (ac.outros || meu);
				t.pode_situacao = t.pode_alterar;
			}
			if (d.crm_tipo && CRM.TIPOS[d.crm_tipo]) t.crm_link = CRM.TIPOS[d.crm_tipo].link(d.crm_id);
			return t;
		});
		res.json({ total: Number(total), data });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** GET /projeto_tarefa/filtros */
module.exports.filtros = (req, res) => F.catalogo(req, res);

const naoEncontrado = (tipo, id) => `${CRM.rotulo(tipo, id)} ${tipo === 'O' ? 'não encontrada' : 'não encontrado'}.`;
const FUNCAO_1045 = { consultar: 'Consultar (1045.01)', alterar: 'Alterar (1045.03)', excluir: 'Excluir (1045.04)' };
const ACAO_1045 = { consultar: 'consultar', alterar: 'alterar', excluir: 'excluir' };

/**
 * Confere se o usuário pode consultar, alterar ou excluir a tarefa já carregada: null (pode) ou { status, message }.
 * Projeto: 1045.01/.03/.04 (403) e participar do projeto ou 1045.07 (404). CRM: participante consulta sempre;
 * senão 190.01 para consultar e 190.03 para alterar ou excluir (403), com a empresa da estratégia liberada (404).
 * Título: igual com 102.01/102.28 e 115.01/115.19; a ação 'situacao' vale também para o responsável. Tarefa de título
 * que já não existe (excluído fora do SAX Web) segue com quem participa dela, para poder ser concluída ou excluída.
 */
async function conferirAcesso(req, tarefa, ac, acao = 'consultar') {
	const naoEncontrada = { status: 404, message: `Tarefa ${tarefa.id} não encontrada ou de um projeto de que você não participa.` };
	if (tarefa.crm_tipo) {
		if (acao === 'consultar' && participa(tarefa, ac.eu)) return null;
		if (acao === 'situacao' && CRM.ehTitulo(tarefa.crm_tipo) && Number(tarefa.responsavel_id) === ac.eu) return null;
		const precisa = acao === 'consultar' ? 'consultar' : 'alterar';
		if (!crmPode(ac, tarefa.crm_tipo, precisa)) return { status: 403, message: CRM.mensagemPermissao(CRM.permissaoDo(tarefa.crm_tipo, precisa)) };
		if (!(await CRM.registro(req, tarefa.crm_tipo, tarefa.crm_id))) {
			if (CRM.ehTitulo(tarefa.crm_tipo) && participa(tarefa, ac.eu) && !(await require('../../services/financeiro/titulo_tarefas').existe(tarefa.crm_tipo, tarefa.crm_id))) return null;
			return { status: 404, message: `Tarefa ${tarefa.id} não encontrada ou de ${CRM.frases(tarefa.crm_tipo).naoVe}.` };
		}
		return null;
	}
	if (acao === 'situacao') return conferirAcesso(req, tarefa, ac, 'alterar');
	const temPermissao = acao === 'consultar' && ac.consultar !== undefined ? ac.consultar
		: await helper.verificarPermissao(PERMISSAO[ACAO_1045[acao]], req.userId);
	if (!temPermissao) return { status: 403, message: semPermissaoTexto(ACAO_1045[acao], FUNCAO_1045[acao]) };
	if (!(await projetoVisivel(ac, tarefa.projeto_id))) return naoEncontrada;
	return null;
}

/** Tarefa visível para o usuário ou null (inexistente, de projeto de que não participa ou de oportunidade que não vê). */
async function tarefaVisivel(req, codigo, ac, acao = 'consultar') {
	const tarefa = codigo ? await carregar(codigo) : null;
	if (!tarefa) return null;
	return (await conferirAcesso(req, tarefa, ac, acao)) ? null : tarefa;
}

/** Tarefa da rota (req.params.id) conferida para a ação; senão responde 403/404 e devolve null. */
async function tarefaDaRota(req, res, ac, acao = 'consultar') {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const tarefa = codigo ? await carregar(codigo) : null;
	if (!tarefa) {
		res.status(404).json({ message: `Tarefa ${req.params.id} não encontrada ou de um projeto de que você não participa.` });
		return null;
	}
	const erro = await conferirAcesso(req, tarefa, ac, acao);
	if (erro) {
		res.status(erro.status).json({ message: erro.message });
		return null;
	}
	return tarefa;
}

module.exports.read = async function (req, res) {
	try {
		const ac = await acesso(req);
		const tarefa = await tarefaDaRota(req, res, ac);
		if (!tarefa) return undefined;
		res.json(respostaComDireitos(tarefa, ac));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** GET /projeto_tarefa/:id/resumo — prévia na listagem: a tarefa e os últimos eventos da linha do tempo. */
module.exports.resumo = async function (req, res) {
	try {
		const ac = await acesso(req);
		const tarefa = await tarefaDaRota(req, res, ac);
		if (!tarefa) return undefined;
		const codigo = tarefa.id;
		const eventos = await linhaDoTempo(codigo, 8);
		const [qtd] = await consultar(`SELECT COUNT(*) comentarios, (SELECT COUNT(*) FROM ${PUB()}.projeto_anexo a WHERE a.TAREFA_ID = :codigo) anexos
			FROM ${PUB()}.projeto_registro r WHERE r.TAREFA_ID = :codigo AND r.TIPO = 'C' AND r.APAGADO = 'N'`, { codigo });
		tarefa.qtd_comentarios = Number(qtd.comentarios) || 0;
		tarefa.qtd_anexos = Number(qtd.anexos) || 0;
		res.json({ ...respostaComDireitos(tarefa, ac), eventos });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** Comentário pode ser editado (e apagado) pelo autor por HORAS_EDICAO horas; depois, só o gerente do projeto ou o supervisor apaga (decisão 10). */
const HORAS_EDICAO = 24;
const limiteEdicao = () => new Date(Date.now() - HORAS_EDICAO * 3600 * 1000).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).replace('T', ' ');

/** O que o usuário pode fazer com um comentário (registro com usuario_id e data_hora). */
function direitosComentario(registro, tarefa, ac) {
	const autor = Number(registro.usuario_id) === ac.eu;
	const recente = String(registro.data_hora) >= limiteEdicao();
	const gerente = Number(tarefa.gerente_id) === ac.eu;
	return { editar: autor && recente, apagar: (autor && recente) || gerente || !!ac.supervisor };
}

/**
 * Linha do tempo da tarefa, da mais recente para a mais antiga: eventos automáticos (E) e comentários (C) com
 * menções e anexos. Com a tarefa e o acesso, cada comentário traz pode_editar e pode_apagar.
 */
async function linhaDoTempo(codigo, limite = 200, tarefa = null, ac = null) {
	// Portal do cliente (etapa 7a): comentário visível ao cliente e o que o próprio cliente escreveu (nome da pessoa)
	const camposPortal = (await portal.disponivel()) ? ', r.VISIVEL_CLIENTE visivel_cliente, r.PORTAL_LINK_ID portal_link_id, r.AUTOR_EXTERNO autor_externo' : '';
	const linhas = await consultar(`SELECT r.ID id, r.TIPO tipo, r.EVENTO evento, r.TEXTO texto, r.USUARIO_ID usuario_id, DATE_FORMAT(r.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora${camposPortal},
			DATE_FORMAT(r.EDITADO_EM, '%Y-%m-%d %H:%i:%s') editado_em, ${F.NOME.responsavel().replace('t.RESPONSAVEL_ID', 'r.USUARIO_ID')} nome_usuario
		FROM ${PUB()}.projeto_registro r WHERE r.TAREFA_ID = :tarefa AND r.APAGADO = 'N' ORDER BY r.DATA_HORA DESC, r.ID DESC LIMIT ${Number(limite) || 200}`, { tarefa: codigo });
	const comentarios = linhas.filter((l) => l.tipo === 'C').map((l) => l.id);
	const anexos = comentarios.length ? await consultar(`SELECT a.ID id, a.REGISTRO_ID registro_id, a.NOME nome, a.MIME mime, a.TAMANHO tamanho,
			IF(a.MINIATURA IS NULL, 'N', 'S') miniatura, a.LARGURA largura, a.ALTURA altura
		FROM ${PUB()}.projeto_anexo a WHERE a.REGISTRO_ID IN (:ids) ORDER BY a.ID`, { ids: comentarios }) : [];
	const mencoes = comentarios.length ? await consultar(`SELECT m.REGISTRO_ID registro_id, m.COLABORADOR_ID codigo, v.NOME nome, v.APELIDO apelido
		FROM ${PUB()}.projeto_registro_mencao m LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = m.COLABORADOR_ID WHERE m.REGISTRO_ID IN (:ids) ORDER BY v.NOME`, { ids: comentarios }) : [];
	return linhas.map((x) => {
		const l = { ...x, cliente: Number(x.portal_link_id) > 0, visivel_cliente: x.visivel_cliente === 'S' ? 'S' : 'N' };
		if (l.cliente) l.nome_usuario = String(l.autor_externo || 'Cliente').trim();
		delete l.portal_link_id;
		delete l.autor_externo;
		if (l.tipo !== 'C') return l;
		const c = {
			...l,
			anexos: anexos.filter((a) => a.registro_id === l.id).map(({ registro_id, ...a }) => ({ ...a, tamanho: Number(a.tamanho) || 0 })),
			mencoes: mencoes.filter((m) => m.registro_id === l.id).map((m) => ({ codigo: Number(m.codigo), nome: String(m.nome || '').trim() })),
		};
		if (tarefa && ac) {
			const d = direitosComentario(l, tarefa, ac);
			c.pode_editar = d.editar;
			c.pode_apagar = d.apagar;
			// Marcar "Visível ao cliente" segue o direito de alterar a tarefa (1045.03); o que o cliente escreveu já é visível
			c.pode_visivel = !c.cliente && direitos(tarefa, ac).alterar;
		}
		return c;
	});
}

/** GET /projeto_tarefa/:id/linha_do_tempo */
module.exports.linhaDoTempo = async function (req, res) {
	try {
		const ac = await acesso(req);
		const tarefa = await tarefaDaRota(req, res, ac);
		if (!tarefa) return undefined;
		res.json({ data: await linhaDoTempo(tarefa.id, 300, tarefa, ac), horas_edicao: HORAS_EDICAO });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** Grava a tarefa nova (já conferida por montarDados) dentro da transação e devolve o código. */
async function inserir(req, ac, { dados, auxiliares, interessados, dependencias, encerramento }, transaction) {
	const [{ proxima }] = await consultar(`SELECT COALESCE(MAX(ORDEM), 0) + 1 proxima FROM ${PUB()}.projeto_tarefa
		WHERE ${donoSql(dados)} AND ${dados.PAI_ID ? 'PAI_ID = :pai' : 'PAI_ID IS NULL'}`, { ...donoRepl(dados), pai: dados.PAI_ID }, transaction);
	const linha = { ...dados, ORDEM: Number(proxima), USUARIO_ID: ac.eu, DATA_CADASTRO: agora(), VERSAO: 1 };
	const colunas = Object.keys(linha);
	const [novo] = await executar(`INSERT INTO ${PUB()}.projeto_tarefa (${colunas.join(', ')}) VALUES (${colunas.map((c) => `:${c}`).join(', ')})`, linha, transaction, QueryTypes.INSERT);
	await gravarPessoas(novo, auxiliares || [], interessados || [], transaction);
	await gravarDependencias(novo, dependencias || [], transaction);
	await gravarObservacaoConclusao(req, { id: novo, projeto_id: dados.PROJETO_ID, atividade_id: dados.ATIVIDADE_ID }, encerramento, transaction);
	await recalcularMae(dados.PAI_ID, transaction, req);
	return novo;
}

/** Depois do commit: log, linha do tempo e avisos da tarefa nova. Devolve a tarefa. */
async function concluirInclusao(req, id) {
	const tarefa = await carregar(id);
	await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(tarefa), descricao: rotulo(tarefa) });
	await eventosDaGravacao(req, null, tarefa);
	return tarefa;
}

module.exports.create = async function (req, res) {
	try {
		const ac = await acesso(req);
		const body = req.body || {};
		// Tarefa do CRM (pedida no corpo ou pela tarefa-mãe): 190.03 e a oportunidade visível; de projeto: 1045.02
		const dono = ac.crm ? await donoPedido(body) : { tipo: null, id: 0 };
		if (dono.tipo) {
			if (CRM.tipoValido(dono.tipo) && !crmPode(ac, dono.tipo, 'alterar')) return res.status(403).json({ message: CRM.mensagemPermissao(CRM.permissaoDo(dono.tipo, 'alterar')) });
			if (CRM.tipoValido(dono.tipo) && dono.id > 0 && !(await CRM.registro(req, dono.tipo, dono.id))) {
				return res.status(404).json({ message: `${naoEncontrado(dono.tipo, dono.id).slice(0, -1)} ou ${CRM.ehTitulo(dono.tipo) ? 'fora do que você pode ver' : 'de empresa não liberada para você'}.` });
			}
		} else if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (1045.02)');
		const { dados, problemas, auxiliares, interessados, dependencias } = await montarDados(body, null, ac);
		if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
		const encerramento = await observacaoDaConclusao(res, body, dados.CRM_TIPO, null, dados.SITUACAO);
		if (encerramento === null) return undefined;

		const id = await db.transaction((transaction) => inserir(req, ac, { dados, auxiliares, interessados, dependencias, encerramento }, transaction));
		res.json(respostaComDireitos(await concluirInclusao(req, id), ac));
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/**
 * POST /projeto_tarefa/titulos — uma tarefa para cada título marcado (decisões 12 e 13):
 * { tipo: 'R' | 'G', titulos: [códigos], responsavel_id, inicio_previsto, fim_previsto, prioridade, titulo, descricao }.
 * Sem título, usa "Recebimento <documento>"; a descrição é o texto informado seguido do histórico do título. Tudo ou
 * nada: com um título que o usuário não vê ou um dado inválido, nenhuma tarefa é criada.
 */
module.exports.criarDosTitulos = async function (req, res) {
	try {
		const T = require('../../services/financeiro/titulo_tarefas');
		const body = req.body || {};
		const tipo = String(body.tipo || '').toUpperCase();
		if (!CRM.ehTitulo(tipo)) return res.status(422).json({ message: 'Informe se os títulos são recebimentos (R) ou pagamentos (G).', erros: ['Tipo inválido'] });
		const ac = await acesso(req);
		if (!ac.crm) return res.status(422).json({ message: 'As tarefas dos títulos ainda não estão disponíveis nesta base (falta o script de atualização do banco).', erros: ['Sem as colunas do CRM'] });
		for (const acao of ['consultar', 'alterar']) {
			if (!crmPode(ac, tipo, acao)) return res.status(403).json({ message: CRM.mensagemPermissao(CRM.permissaoDo(tipo, acao)), permissao: CRM.permissaoDo(tipo, acao) });
		}
		const codigos = [...new Set((Array.isArray(body.titulos) ? body.titulos : []).map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter((c) => c > 0))];
		if (!codigos.length) return res.status(422).json({ message: 'Marque os títulos que vão receber a tarefa.', erros: ['Nenhum título'] });
		if (codigos.length > T.MAX_LOTE) {
			const m = `Crie tarefas para até ${T.MAX_LOTE} títulos por vez (${codigos.length} marcados).`;
			return res.status(422).json({ message: m, erros: [m] });
		}
		const titulos = await T.lerVisiveis(req, tipo, codigos);
		const faltando = codigos.filter((c) => !titulos.some((t) => t.codigo === c));
		if (faltando.length) return res.status(404).json({ message: `Título(s) não encontrado(s): ${faltando.join(', ')}. Nenhuma tarefa foi criada.` });

		const comuns = {};
		for (const c of ['responsavel_id', 'inicio_previsto', 'fim_previsto', 'prioridade']) if (body[c] !== undefined) comuns[c] = body[c];
		const titulo = String(body.titulo || '').trim();
		const texto = String(body.descricao || '').trim();
		const usarHistorico = body.historico !== false;
		const novas = [];
		for (const t of titulos) {
			const p = T.padrao(tipo, t);
			const m = await montarDados({
				...comuns, crm_tipo: tipo, crm_id: t.codigo, titulo: titulo || p.titulo,
				descricao: [texto, usarHistorico ? p.descricao : ''].filter(Boolean).join('\n\n'),
			}, null, ac);
			if (m.problemas.length) {
				return res.status(422).json({ message: m.problemas.join('; '), erros: m.problemas });
			}
			novas.push({ ...m, encerramento: '' });
		}
		const ids = await db.transaction(async (transaction) => {
			const lista = [];
			for (const nova of novas) lista.push(await inserir(req, ac, nova, transaction));
			return lista;
		});
		for (const id of ids) await concluirInclusao(req, id);
		return res.status(201).json({ message: ids.length === 1 ? `Tarefa ${ids[0]} criada.` : `${ids.length} tarefas criadas.`, tarefas: ids });
	} catch (erro) {
		console.error('Tarefas dos títulos:', erro);
		return res.status(500).json({ message: 'Não foi possível criar as tarefas. Nenhuma foi gravada.' });
	}
};

/** Dono pedido na inclusão: o do corpo ou o da tarefa-mãe (só com as colunas do CRM). */
async function donoPedido(body) {
	const pedido = donoDoCorpo(body);
	if (pedido.tipo) return pedido;
	const pai = inteiro(body.pai_id);
	if (!(pai > 0)) return pedido;
	const [mae] = await consultar(`SELECT CRM_TIPO crm_tipo, CRM_ID crm_id FROM ${PUB()}.projeto_tarefa WHERE ID = :pai`, { pai });
	return mae && mae.crm_tipo ? { tipo: mae.crm_tipo, id: Number(mae.crm_id) } : pedido;
}

/** Condição das irmãs da tarefa pelo dono (projeto ou registro do CRM) — colunas da linha gravada. */
const donoSql = (d) => (d.CRM_TIPO ? 'CRM_TIPO = :dono_crm_tipo AND CRM_ID = :dono_crm_id' : 'PROJETO_ID = :projeto');
const donoRepl = (d) => (d.CRM_TIPO ? { dono_crm_tipo: d.CRM_TIPO, dono_crm_id: d.CRM_ID } : { projeto: d.PROJETO_ID });

/** Confere a versão lida pela tela: 409 se outra pessoa gravou antes. */
function versaoConflitante(res, body, atual) {
	if (body.versao === undefined || body.versao === null || body.versao === '' || Number(body.versao) === Number(atual.versao)) return false;
	const quando = atual.data_alteracao ? String(atual.data_alteracao).slice(0, 16).replace(/^(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1') : '';
	res.status(409).json({
		codigo: 'versao',
		message: `Esta tarefa foi alterada${atual.nome_alterado_por ? ` por ${String(atual.nome_alterado_por).trim()}` : ''}${quando ? ` em ${quando}` : ''} depois que você a abriu. Recarregue a tela para ver as mudanças e grave de novo.`,
	});
	return true;
}

async function gravarAlteracao(req, res, atual, body, ac) {
	const { dados, problemas, auxiliares, interessados, dependencias } = await montarDados(body, atual, ac);
	if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
	const d = direitos(atual, ac);
	if (['C', 'X'].includes(dados.SITUACAO) && dados.SITUACAO !== atual.situacao && !d.concluir) {
		return res.status(403).json({ message: 'Só o responsável, quem criou a tarefa ou o responsável do projeto pode concluir ou cancelar a tarefa (o auxiliar não).' });
	}
	const encerramento = await observacaoDaConclusao(res, body, atual.crm_tipo, atual.situacao, dados.SITUACAO);
	if (encerramento === null) return undefined;

	await db.transaction(async (transaction) => {
		const linha = { ...dados, ALTERADO_POR: ac.eu, DATA_ALTERACAO: agora() };
		// Mudou de mãe: vai para o fim da lista da nova mãe
		if (Number(dados.PAI_ID || 0) !== Number(atual.pai_id || 0)) {
			const [{ proxima }] = await consultar(`SELECT COALESCE(MAX(ORDEM), 0) + 1 proxima FROM ${PUB()}.projeto_tarefa
				WHERE ${donoSql(dados)} AND ${dados.PAI_ID ? 'PAI_ID = :pai' : 'PAI_ID IS NULL'}`, { ...donoRepl(dados), pai: dados.PAI_ID }, transaction);
			linha.ORDEM = Number(proxima);
		}
		const [, afetadas] = await executar(`UPDATE ${PUB()}.projeto_tarefa SET ${Object.keys(linha).map((c) => `${c} = :${c}`).join(', ')}, VERSAO = VERSAO + 1
			WHERE ID = :codigo AND VERSAO = :versao`, { ...linha, codigo: atual.id, versao: atual.versao }, transaction);
		if (afetadas === 0) throw Object.assign(new Error('versao'), { versao: true });
		// Subtarefas acompanham a atividade da mãe
		if (Number(dados.ATIVIDADE_ID || 0) !== Number(atual.atividade_id || 0)) {
			await executar(`UPDATE ${PUB()}.projeto_tarefa s LEFT JOIN ${PUB()}.projeto_tarefa n ON n.PAI_ID = s.ID SET s.ATIVIDADE_ID = :atividade, n.ATIVIDADE_ID = :atividade WHERE s.PAI_ID = :codigo`,
				{ atividade: dados.ATIVIDADE_ID, codigo: atual.id }, transaction);
		}
		await gravarPessoas(atual.id, auxiliares, interessados, transaction);
		await gravarDependencias(atual.id, dependencias, transaction);
		await gravarObservacaoConclusao(req, atual, encerramento, transaction);
		await recalcularMae(dados.PAI_ID, transaction, req);
		if (Number(dados.PAI_ID || 0) !== Number(atual.pai_id || 0)) await recalcularMae(atual.pai_id, transaction, req);
	});
	const tarefa = await carregar(atual.id);
	await auditoria.registrar(req, { ...LOG, registroId: atual.id, acao: 'A', antes: paraLog(atual), depois: paraLog(tarefa), descricao: rotulo(tarefa) });
	await eventosDaGravacao(req, atual, tarefa);
	return res.json(respostaComDireitos(tarefa, ac));
}

module.exports.update = async function (req, res) {
	try {
		const ac = await acesso(req);
		const atual = await tarefaDaRota(req, res, ac, 'alterar');
		if (!atual) return undefined;
		if (!direitos(atual, ac).alterar) return semDireito(res);
		const body = req.body || {};
		if (versaoConflitante(res, body, atual)) return undefined;
		return await gravarAlteracao(req, res, atual, body, ac);
	} catch (erro) {
		if (erro && erro.versao) return res.status(409).json({ codigo: 'versao', message: 'Esta tarefa foi alterada por outra pessoa agora mesmo. Recarregue a tela e grave de novo.' });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** PUT /projeto_tarefa/:id/situacao — muda só a situação (botões da prévia, da lista e, depois, do Kanban). */
module.exports.situacao = async function (req, res) {
	try {
		const ac = await acesso(req);
		const atual = await tarefaDaRota(req, res, ac, 'situacao');
		if (!atual) return undefined;
		if (!direitos(atual, ac).situacao) return semDireito(res);
		const situacao = String((req.body || {}).situacao || '');
		if (!SITUACAO_NOME[situacao]) return res.status(422).json({ message: 'Situação inválida', erros: ['Situação inválida'] });
		if (situacao === atual.situacao) return res.json(respostaComDireitos(atual, ac));
		// Versão lida (lista, prévia ou cartão do quadro): outra pessoa alterou a tarefa depois → 409
		if (versaoConflitante(res, req.body || {}, atual)) return undefined;
		return await gravarAlteracao(req, res, atual, { situacao, versao: (req.body || {}).versao, observacao_conclusao: (req.body || {}).observacao_conclusao }, ac);
	} catch (erro) {
		if (erro && erro.versao) return res.status(409).json({ codigo: 'versao', message: 'Esta tarefa foi alterada por outra pessoa agora mesmo. Recarregue e tente de novo.' });
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/** PUT /projeto_tarefa/:id/mover — { direcao: 'cima' | 'baixo' } entre as irmãs (mesma mãe e projeto). */
module.exports.mover = async function (req, res) {
	try {
		const ac = await acesso(req);
		const atual = await tarefaDaRota(req, res, ac, 'alterar');
		if (!atual) return undefined;
		if (!direitos(atual, ac).alterar) return semDireito(res);
		const cima = String((req.body || {}).direcao) === 'cima';
		await db.transaction(async (transaction) => {
			// Renumera as irmãs (1, 2, 3...) e troca de posição com a vizinha
			const dono = { PROJETO_ID: atual.projeto_id, CRM_TIPO: atual.crm_tipo, CRM_ID: atual.crm_id };
			const irmas = await consultar(`SELECT ID id FROM ${PUB()}.projeto_tarefa WHERE ${donoSql(dono)}
				AND ${atual.pai_id ? 'PAI_ID = :pai' : 'PAI_ID IS NULL'} AND ${atual.atividade_id ? 'ATIVIDADE_ID = :atividade' : 'ATIVIDADE_ID IS NULL'} ORDER BY ORDEM, ID`,
			{ ...donoRepl(dono), pai: atual.pai_id, atividade: atual.atividade_id }, transaction);
			const ids = irmas.map((i) => Number(i.id));
			const pos = ids.indexOf(Number(atual.id));
			const alvo = cima ? pos - 1 : pos + 1;
			if (pos < 0 || alvo < 0 || alvo >= ids.length) return;
			[ids[pos], ids[alvo]] = [ids[alvo], ids[pos]];
			for (let i = 0; i < ids.length; i++) await executar(`UPDATE ${PUB()}.projeto_tarefa SET ORDEM = :ordem WHERE ID = :id`, { ordem: i + 1, id: ids[i] }, transaction);
		});
		res.json({ message: 'Ordem alterada.' });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports.delete = async function (req, res) {
	const codigos = [...new Set(String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter((c) => c > 0))];
	try {
		const ac = await acesso(req);
		const tarefas = [];
		let proibida = null;
		for (const codigo of codigos) {
			const t = await carregar(codigo);
			if (!t) continue;
			// Projeto: 1045.04; CRM: 190.03. Sem a permissão (403), nenhuma é excluída; não visível (404), fica de fora
			const erro = await conferirAcesso(req, t, ac, 'excluir');
			if (!erro) tarefas.push(t);
			else if (erro.status === 403 && !proibida) proibida = erro;
		}
		if (proibida) return res.status(403).json({ message: proibida.message });
		if (!tarefas.length) return res.status(404).json({ message: `Tarefa(s) ${req.params.id} não encontrada(s).` });
		// Tudo ou nada: sem direito em alguma, nenhuma é excluída
		const semDireitoEm = tarefas.filter((t) => !direitos(t, ac).alterar);
		if (semDireitoEm.length) {
			return res.status(403).json({ message: `Nenhuma tarefa foi excluída: você não pode alterar ${semDireitoEm.map(rotulo).join('; ')}. Só exclui tarefas em que é responsável, auxiliar ou quem criou, ou dos projetos de que é o responsável (ou com a liberação 1045.06).` });
		}
		// Horas lançadas na tarefa ou nas subtarefas impedem a exclusão (o caminho é cancelar a tarefa)
		const comHoras = await consultar(`SELECT x.ID id, TRIM(x.TITULO) titulo, COUNT(*) qtd, ROUND(SUM(a.MINUTOS) / 60, 2) horas
			FROM ${PUB()}.projeto_apontamento a JOIN ${PUB()}.projeto_tarefa x ON x.ID = a.TAREFA_ID LEFT JOIN ${PUB()}.projeto_tarefa m ON m.ID = x.PAI_ID
			WHERE x.ID IN (:ids) OR x.PAI_ID IN (:ids) OR m.PAI_ID IN (:ids) GROUP BY x.ID ORDER BY x.ID LIMIT 30`, { ids: tarefas.map((t) => t.id) });
		if (comHoras.length) {
			const lista = comHoras.map((h) => `${h.id} - ${h.titulo}: ${h.qtd} lançamento(s) de horas (${String(h.horas).replace('.', ',')} h)`);
			return res.status(409).json({ message: `Nenhuma tarefa foi excluída: há horas lançadas.<br>${lista.join('<br>')}<br><br>Cancele a tarefa (situação Cancelada) para mantê-la no histórico com as horas, ou exclua antes os lançamentos em Projetos > Horas > Apontamentos.`, erros: lista });
		}
		const maes = new Set(tarefas.map((t) => Number(t.pai_id || 0)).filter(Boolean));
		// Arquivos em disco da linha do tempo destas tarefas e das subtarefas (até 3 níveis): apagados depois da exclusão
		const ids = tarefas.map((t) => t.id);
		const arquivos = await consultar(`SELECT a.ARQUIVO arquivo, a.MINIATURA miniatura FROM ${PUB()}.projeto_anexo a
			WHERE a.TAREFA_ID IN (SELECT x.ID FROM ${PUB()}.projeto_tarefa x LEFT JOIN ${PUB()}.projeto_tarefa m ON m.ID = x.PAI_ID
				WHERE x.ID IN (:ids) OR x.PAI_ID IN (:ids) OR m.PAI_ID IN (:ids))`, { ids });
		await db.transaction(async (transaction) => {
			// Subtarefas, pessoas, dependências e linha do tempo saem junto (ON DELETE CASCADE)
			await executar(`DELETE FROM ${PUB()}.projeto_tarefa WHERE ID IN (:codigos)`, { codigos: tarefas.map((t) => t.id) }, transaction, QueryTypes.DELETE);
			for (const m of maes) await recalcularMae(m, transaction, null);
		});
		anexosDisco.apagar(arquivos.flatMap((a) => [a.arquivo, a.miniatura]));
		for (const t of tarefas) {
			await auditoria.registrar(req, { ...LOG, registroId: t.id, acao: 'E', antes: paraLog(t), descricao: rotulo(t) });
		}
		const subtarefas = tarefas.reduce((s, t) => s + Number(t.qtd_subtarefas || 0), 0);
		res.json({ message: `${tarefas.length} tarefa(s) removida(s)${subtarefas ? `, com as subtarefas` : ''}.` });
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

/**
 * GET /projeto_tarefa/crm/:tipo/:id/resumo — tarefas de uma oportunidade para a prévia e o card da tela: o registro,
 * o total (com subtarefas), as abertas, as atrasadas e a próxima tarefa aberta. Exige 190.01 e a oportunidade visível
 * (do lead, 191.01 e o lead visível).
 */
module.exports.crmResumo = async function (req, res) {
	try {
		const ac = await acesso(req);
		if (!ac.crm) return res.status(422).json({ message: 'As tarefas do CRM ainda não estão disponíveis nesta base (falta o script de atualização do banco).', erros: ['Sem as colunas do CRM'] });
		const tipo = String(req.params.tipo || '').toUpperCase();
		if (CRM.tipoValido(tipo) && !crmPode(ac, tipo, 'consultar')) return res.status(403).json({ message: CRM.mensagemPermissao(CRM.permissaoDo(tipo, 'consultar')) });
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const registro = await CRM.registro(req, tipo, id);
		if (!registro) return res.status(404).json({ message: naoEncontrado(tipo, id) });
		const [total, resumos] = await Promise.all([CRM.contar([id], undefined, tipo), CRM.resumoDeVarias([id], undefined, tipo)]);
		const r = resumos[id] || { tarefas_abertas: 0, tarefas_atrasadas: 0, proxima_tarefa: null };
		res.json({
			registro, total, ...r, pode_criar: crmPode(ac, tipo, 'alterar'),
			aviso_criar: crmPode(ac, tipo, 'alterar') ? '' : CRM.mensagemPermissao(CRM.permissaoDo(tipo, 'alterar')),
			nova_tarefa: `project/tasks/create?${CRM.frases(tipo).parametro}=${id}&voltar=${encodeURIComponent(registro.link)}`,
		});
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro: erro.message || erro });
	}
};

module.exports._interno = {
	montarDados, conferirAcesso, crmPode, tarefaDaRota, condicaoVisibilidade, participa, camposSoDeProjeto, donoDoCorpo, SELECT_BASE, condicoes, ordemPedida, listaPessoas, direitos, papeis, PERMISSAO, LOG, ROTULOS,
	acesso, tarefaVisivel, semPermissao, avisar, rotulo, linhaDoTempo, direitosComentario, HORAS_EDICAO,
	PUB, consultar, executar, agora, db, condicaoProjetosVisiveis, projetoVisivel,
	carregar, paraLog, registrarEvento, recalcularMae, dataTexto, dataBr, SITUACAO_NOME, CAMINHO_PERMISSAO,
};
