const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const portal = require('../../utils/projeto_portal');
const CRM = require('../crm/oportunidade_tarefas');

/*
 * Filtro avançado e colunas da grid de Projetos > Tarefas e Minhas tarefas (controllers/geral/projeto_tarefa.js).
 * A listagem é SQL próprio sobre publico.projeto_tarefa (apelido "t"). Mantenha CAMPOS e COLUNAS alinhados ao
 * incluir campos na tarefa.
 *
 * Tarefas do CRM (oportunidade; lead na etapa 4): PROJETO_ID vazio e o dono em CRM_TIPO/CRM_ID
 * (controllers/crm/oportunidade_tarefas.js). Os campos do filtro que usam essas colunas só entram com o script
 * script_crm_tarefas.sql aplicado; a coluna Origem existe sempre (sem o script, é sempre o projeto).
 */

const PUB = () => bancoEmpresa.banco('publico');
const data = (coluna) => `NULLIF(${coluna}, '0000-00-00')`;

const SITUACOES = [
	{ valor: 'A', texto: 'A fazer' }, { valor: 'E', texto: 'Em andamento' }, { valor: 'I', texto: 'Impedida' },
	{ valor: 'R', texto: 'Em revisão' }, { valor: 'C', texto: 'Concluída' }, { valor: 'X', texto: 'Cancelada' },
];
const PRIORIDADES = [{ valor: '1', texto: 'Baixa' }, { valor: '2', texto: 'Normal' }, { valor: '3', texto: 'Alta' }, { valor: '4', texto: 'Urgente' }];
const TIPOS = [{ valor: 'T', texto: 'Tarefa' }, { valor: 'M', texto: 'Marco' }];
const ABERTAS = ['A', 'E', 'I', 'R'];

const nomeColaborador = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = ${coluna})`;

// Nomes e indicadores calculados (apelido "t")
const NOME = {
	crm: () => CRM.nomeSql('t'),
	projeto: () => `(SELECT TRIM(p.DESCRICAO) FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = t.PROJETO_ID)`,
	projetoAtivo: () => `(SELECT IF(p.ATIVO = 'N', 'N', 'S') FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = t.PROJETO_ID)`,
	gerente: () => `(SELECT p.LIG_ID_RESPONSAVEL FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = t.PROJETO_ID)`,
	atividade: () => `(SELECT TRIM(a.DESCRICAO) FROM ${PUB()}.projeto_atividades a WHERE a.ID_ATIVIDADE = t.ATIVIDADE_ID)`,
	responsavel: () => nomeColaborador('t.RESPONSAVEL_ID'),
	pai: () => `(SELECT x.TITULO FROM ${PUB()}.projeto_tarefa x WHERE x.ID = t.PAI_ID)`,
	auxiliares: () => `(SELECT GROUP_CONCAT(COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) ORDER BY v.NOME SEPARATOR ', ')
		FROM ${PUB()}.projeto_tarefa_pessoa pp JOIN ${PUB()}.cad_vend v ON v.CODIGO = pp.COLABORADOR_ID WHERE pp.TAREFA_ID = t.ID AND pp.PAPEL = 'A')`,
	interessados: () => `(SELECT GROUP_CONCAT(COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) ORDER BY v.NOME SEPARATOR ', ')
		FROM ${PUB()}.projeto_tarefa_pessoa pp JOIN ${PUB()}.cad_vend v ON v.CODIGO = pp.COLABORADOR_ID WHERE pp.TAREFA_ID = t.ID AND pp.PAPEL = 'I')`,
	subtarefas: () => `(SELECT COUNT(*) FROM ${PUB()}.projeto_tarefa s WHERE s.PAI_ID = t.ID)`,
	subtarefasAbertas: () => `(SELECT COUNT(*) FROM ${PUB()}.projeto_tarefa s WHERE s.PAI_ID = t.ID AND s.SITUACAO IN ('A','E','I','R'))`,
	predecessoras: () => `(SELECT COUNT(*) FROM ${PUB()}.projeto_tarefa_dependencia d WHERE d.TAREFA_ID = t.ID)`,
	// Linha do tempo (etapa 2): comentários não apagados, arquivos e data do último comentário
	comentarios: () => `(SELECT COUNT(*) FROM ${PUB()}.projeto_registro r WHERE r.TAREFA_ID = t.ID AND r.TIPO = 'C' AND r.APAGADO = 'N')`,
	anexos: () => `(SELECT COUNT(*) FROM ${PUB()}.projeto_anexo a WHERE a.TAREFA_ID = t.ID)`,
	/** Horas apontadas (sem as rejeitadas) na tarefa e nas subtarefas (até 3 níveis), em horas. */
	horasApontadas: () => `(SELECT ROUND(COALESCE(SUM(a.MINUTOS), 0) / 60, 2) FROM ${PUB()}.projeto_apontamento a WHERE a.SITUACAO <> 'R'
		AND (a.TAREFA_ID = t.ID OR a.TAREFA_ID IN (SELECT f.ID FROM ${PUB()}.projeto_tarefa f LEFT JOIN ${PUB()}.projeto_tarefa m ON m.ID = f.PAI_ID WHERE f.PAI_ID = t.ID OR m.PAI_ID = t.ID)))`,
	ultimoComentario: () => `(SELECT MAX(r.DATA_HORA) FROM ${PUB()}.projeto_registro r WHERE r.TAREFA_ID = t.ID AND r.TIPO = 'C' AND r.APAGADO = 'N')`,
	// Nível: 1 tarefa, 2 subtarefa, 3 subtarefa da subtarefa
	nivel: () => `(CASE WHEN t.PAI_ID IS NULL THEN 1 WHEN (SELECT x.PAI_ID FROM ${PUB()}.projeto_tarefa x WHERE x.ID = t.PAI_ID) IS NULL THEN 2 ELSE 3 END)`,
};

// Aguardando: alguma predecessora de término→início ou início→término ainda aberta
const AGUARDANDO = () => `(SELECT IF(COUNT(*) > 0, 'S', 'N') FROM ${PUB()}.projeto_tarefa_dependencia d JOIN ${PUB()}.projeto_tarefa pr ON pr.ID = d.PREDECESSORA_ID
	WHERE d.TAREFA_ID = t.ID AND d.TIPO IN ('TI', 'IT') AND pr.SITUACAO IN ('A','E','I','R'))`;
// Atrasada: aberta e com o fim previsto antes de hoje
const ATRASADA = `IF(t.SITUACAO IN ('A','E','I','R') AND t.FIM_PREVISTO IS NOT NULL AND t.FIM_PREVISTO < CURDATE(), 'S', 'N')`;
const DIAS_ATRASO = `IF(t.SITUACAO IN ('A','E','I','R') AND t.FIM_PREVISTO < CURDATE(), DATEDIFF(CURDATE(), t.FIM_PREVISTO), 0)`;

/*
 * Ordem da estrutura (árvore): projeto, atividade, depois a posição de cada nível (ordem + código). Precisa dos
 * apelidos "pa" (mãe) e "av" (avó), ligados por LEFT JOIN na listagem.
 */
const nivelChave = (ordem, id) => `CONCAT(LPAD(${ordem}, 6, '0'), LPAD(${id}, 10, '0'))`;
const ESTRUTURA = `CONCAT(LPAD(COALESCE(t.PROJETO_ID, 9999999999), 10, '0'), LPAD(COALESCE(NULLIF(t.ATIVIDADE_ID, 0), 9999999999), 10, '0'),
	${nivelChave('COALESCE(av.ORDEM, pa.ORDEM, t.ORDEM)', 'COALESCE(av.ID, pa.ID, t.ID)')},
	IF(pa.ID IS NULL, '', ${nivelChave('IF(av.ID IS NULL, t.ORDEM, pa.ORDEM)', 'IF(av.ID IS NULL, t.ID, pa.ID)')}),
	IF(av.ID IS NULL, '', ${nivelChave('t.ORDEM', 't.ID')}))`;
const JUNCAO_ESTRUTURA = () => `LEFT JOIN ${PUB()}.projeto_tarefa pa ON pa.ID = t.PAI_ID LEFT JOIN ${PUB()}.projeto_tarefa av ON av.ID = pa.PAI_ID`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 't.ID' },
		titulo: { rotulo: 'Título', grupo: 'Identificação', tipo: 'texto', sql: 't.TITULO' },
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 't.DESCRICAO' },
		tipo: { rotulo: 'Tipo (tarefa ou marco)', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 't.TIPO' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 't.SITUACAO' },
		prioridade: { rotulo: 'Prioridade', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'CAST(t.PRIORIDADE AS CHAR)' },
		get nivel() { return { rotulo: 'Nível (1 tarefa, 2 e 3 subtarefas)', grupo: 'Identificação', tipo: 'numero', sql: NOME.nivel() }; },
		get tarefa_mae() { return { rotulo: 'Tarefa-mãe (título)', grupo: 'Identificação', tipo: 'texto', sql: NOME.pai(), semValor: 't.PAI_ID IS NULL' }; },
		get subtarefas() { return { rotulo: 'Quantidade de subtarefas', grupo: 'Identificação', tipo: 'numero', sql: NOME.subtarefas() }; },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: 'DATE(t.DATA_CADASTRO)' },

		// Projeto
		get projeto() { return { rotulo: 'Projeto (descrição)', grupo: 'Projeto', tipo: 'texto', sql: NOME.projeto() }; },
		projeto_codigo: { rotulo: 'Projeto (código)', grupo: 'Projeto', tipo: 'numero', sql: 't.PROJETO_ID' },
		get projeto_ativo() { return { rotulo: 'Projeto ativo', grupo: 'Projeto', tipo: 'sn', sql: NOME.projetoAtivo() }; },
		get atividade() { return { rotulo: 'Atividade (descrição)', grupo: 'Projeto', tipo: 'texto', sql: NOME.atividade(), semValor: 't.ATIVIDADE_ID IS NULL' }; },
		...camposCrm(),

		// Pessoas
		get responsavel() { return { rotulo: 'Responsável', grupo: 'Pessoas', tipo: 'texto', sql: NOME.responsavel(), semValor: 't.RESPONSAVEL_ID IS NULL' }; },
		responsavel_codigo: { rotulo: 'Responsável (código)', grupo: 'Pessoas', tipo: 'numero', sql: 't.RESPONSAVEL_ID' },
		get auxiliares() { return { rotulo: 'Auxiliares (nomes)', grupo: 'Pessoas', tipo: 'texto', sql: NOME.auxiliares() }; },
		get interessados() { return { rotulo: 'Interessados (nomes)', grupo: 'Pessoas', tipo: 'texto', sql: NOME.interessados() }; },

		// Prazos e esforço
		inicio_previsto: { rotulo: 'Início previsto', grupo: 'Prazos', tipo: 'data', sql: data('t.INICIO_PREVISTO') },
		fim_previsto: { rotulo: 'Fim previsto', grupo: 'Prazos', tipo: 'data', sql: data('t.FIM_PREVISTO') },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', sql: data('t.INICIO_REAL') },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', sql: data('t.FIM_REAL') },
		horas_previstas: { rotulo: 'Horas previstas', grupo: 'Prazos', tipo: 'numero', unidade: 'h', sql: 't.HORAS_PREVISTAS' },
		percentual: { rotulo: 'Concluído (%)', grupo: 'Prazos', tipo: 'numero', unidade: '%', sql: 't.PERCENTUAL' },
		get horas_apontadas() { return { rotulo: 'Horas apontadas', grupo: 'Horas', tipo: 'numero', unidade: 'h', sql: NOME.horasApontadas(), ajuda: 'Horas lançadas na tarefa e nas subtarefas (sem as rejeitadas).' }; },
		get horas_excedidas() { return { rotulo: 'Horas apontadas acima das previstas', grupo: 'Horas', tipo: 'sn', sql: `IF(t.HORAS_PREVISTAS > 0 AND ${NOME.horasApontadas()} > t.HORAS_PREVISTAS, 'S', 'N')` }; },
		atrasada: { rotulo: 'Atrasada', grupo: 'Prazos', tipo: 'sn', sql: ATRASADA, ajuda: 'Aberta (a fazer, em andamento, impedida ou em revisão) e com o fim previsto antes de hoje.' },
		dias_atraso: { rotulo: 'Dias de atraso', grupo: 'Prazos', tipo: 'numero', sql: DIAS_ATRASO },
		get aguardando() { return { rotulo: 'Aguardando outra tarefa', grupo: 'Prazos', tipo: 'sn', sql: AGUARDANDO(), ajuda: 'Tem predecessora (término→início ou início→término) ainda aberta.' }; },
		get predecessoras() { return { rotulo: 'Quantidade de predecessoras', grupo: 'Prazos', tipo: 'numero', sql: NOME.predecessoras() }; },
		get comentarios() { return { rotulo: 'Quantidade de comentários', grupo: 'Linha do tempo', tipo: 'numero', sql: NOME.comentarios() }; },
		get anexos() { return { rotulo: 'Quantidade de arquivos', grupo: 'Linha do tempo', tipo: 'numero', sql: NOME.anexos(), ajuda: 'Imagens e arquivos anexados nos comentários.' }; },
		get ultimo_comentario() { return { rotulo: 'Último comentário', grupo: 'Linha do tempo', tipo: 'data', sql: `DATE(${NOME.ultimoComentario()})` }; },

		// Portal do cliente (etapa 7a, scripts_banco/script_projetos_portal.sql)
		visivel_cliente: { rotulo: 'Visível ao cliente', grupo: 'Portal do cliente', tipo: 'sn', sql: "IF(t.VISIVEL_CLIENTE = 'S', 'S', 'N')", ajuda: 'Aparece no portal do cliente do projeto.' },
		pede_aprovacao: { rotulo: 'Pede aprovação do cliente', grupo: 'Portal do cliente', tipo: 'sn', sql: "IF(t.PEDE_APROVACAO = 'S', 'S', 'N')" },
		aprovacao_cliente: { rotulo: 'Aprovação do cliente', grupo: 'Portal do cliente', tipo: 'lista', valorTexto: true, sql: portal.aprovacaoSql('t'), semValor: "IFNULL(t.PEDE_APROVACAO, 'N') <> 'S'", ajuda: 'Só para as tarefas que pedem a aprovação do cliente.' },
	};
}

/** Origem (projeto, oportunidade, lead, recebimento ou pagamento) e cada uma delas: só com as colunas do CRM no banco. */
function camposCrm() {
	if (!CRM.disponivelAgora()) return {};
	return {
		origem: { rotulo: 'Origem (projeto, CRM ou título)', grupo: 'Projeto', tipo: 'lista', valorTexto: true, sql: CRM.origemSql('t') },
		oportunidade: { rotulo: 'Oportunidade (descrição)', grupo: 'Projeto', tipo: 'texto', sql: `IF(t.CRM_TIPO = 'O', ${CRM.nomeSql('t')}, NULL)`, semValor: "IFNULL(t.CRM_TIPO, '') <> 'O'" },
		oportunidade_codigo: { rotulo: 'Oportunidade (código)', grupo: 'Projeto', tipo: 'numero', sql: "IF(t.CRM_TIPO = 'O', t.CRM_ID, NULL)" },
		lead: { rotulo: 'Lead (nome)', grupo: 'Projeto', tipo: 'texto', sql: `IF(t.CRM_TIPO = 'L', ${CRM.nomeSql('t')}, NULL)`, semValor: "IFNULL(t.CRM_TIPO, '') <> 'L'" },
		lead_codigo: { rotulo: 'Lead (código)', grupo: 'Projeto', tipo: 'numero', sql: "IF(t.CRM_TIPO = 'L', t.CRM_ID, NULL)" },
		recebimento: { rotulo: 'Recebimento (documento ou cliente)', grupo: 'Projeto', tipo: 'texto', sql: `IF(t.CRM_TIPO = 'R', ${CRM.nomeSql('t')}, NULL)`, semValor: "IFNULL(t.CRM_TIPO, '') <> 'R'" },
		recebimento_codigo: { rotulo: 'Recebimento (código)', grupo: 'Projeto', tipo: 'numero', sql: "IF(t.CRM_TIPO = 'R', t.CRM_ID, NULL)" },
		pagamento: { rotulo: 'Pagamento (documento ou fornecedor)', grupo: 'Projeto', tipo: 'texto', sql: `IF(t.CRM_TIPO = 'G', ${CRM.nomeSql('t')}, NULL)`, semValor: "IFNULL(t.CRM_TIPO, '') <> 'G'" },
		pagamento_codigo: { rotulo: 'Pagamento (código)', grupo: 'Projeto', tipo: 'numero', sql: "IF(t.CRM_TIPO = 'G', t.CRM_ID, NULL)" },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): tarefa (título com o recuo do nível, projeto e
 * atividade abaixo), origem (projeto ou registro do CRM, com link para a oportunidade), pessoa (responsável), situacao, prioridade, percentual (barra) e prazo (fim previsto com atraso).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', dado: 'id', ordem: 'id' },
		tarefa: { rotulo: 'Tarefa', grupo: 'Identificação', tipo: 'tarefa', fixa: true, padrao: true, dado: 'titulo', ordem: 'estrutura' },
		projeto: { rotulo: 'Projeto', grupo: 'Projeto', tipo: 'texto', dado: 'nome_projeto', ordem: 'nome_projeto' },
		origem: { rotulo: 'Origem', grupo: 'Projeto', tipo: 'origem', dado: 'origem_texto', ordem: 'origem' },
		atividade: { rotulo: 'Atividade', grupo: 'Projeto', tipo: 'texto', dado: 'nome_atividade', ordem: 'nome_atividade' },
		responsavel: { rotulo: 'Responsável', grupo: 'Pessoas', tipo: 'pessoa', padrao: true, dado: 'nome_responsavel', ordem: 'nome_responsavel' },
		auxiliares: { rotulo: 'Auxiliares', grupo: 'Pessoas', tipo: 'texto', padrao: true, dado: 'auxiliares' },
		interessados: { rotulo: 'Interessados', grupo: 'Pessoas', tipo: 'texto', sql: NOME.interessados() },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		prioridade: { rotulo: 'Prioridade', grupo: 'Identificação', tipo: 'prioridade', padrao: true, dado: 'prioridade', ordem: 'prioridade' },
		inicio_previsto: { rotulo: 'Início previsto', grupo: 'Prazos', tipo: 'data', dado: 'inicio_previsto', ordem: 'inicio_previsto' },
		fim_previsto: { rotulo: 'Prazo', grupo: 'Prazos', tipo: 'prazo', padrao: true, dado: 'fim_previsto', ordem: 'fim_previsto' },
		inicio_real: { rotulo: 'Início real', grupo: 'Prazos', tipo: 'data', dado: 'inicio_real', ordem: 'inicio_real' },
		fim_real: { rotulo: 'Fim real', grupo: 'Prazos', tipo: 'data', dado: 'fim_real', ordem: 'fim_real' },
		horas_previstas: { rotulo: 'Horas previstas', grupo: 'Prazos', tipo: 'numero', dado: 'horas_previstas', ordem: 'horas_previstas' },
		percentual: { rotulo: 'Concluído', grupo: 'Prazos', tipo: 'percentual', padrao: true, dado: 'percentual', ordem: 'percentual' },
		horas_apontadas: { rotulo: 'Horas apontadas', grupo: 'Horas', tipo: 'horas_apontadas', get sql() { return NOME.horasApontadas(); } },
		subtarefas: { rotulo: 'Subtarefas', grupo: 'Identificação', tipo: 'numero', dado: 'qtd_subtarefas', ordem: 'qtd_subtarefas' },
		predecessoras: { rotulo: 'Predecessoras', grupo: 'Prazos', tipo: 'texto', sql: `(SELECT GROUP_CONCAT(d.PREDECESSORA_ID ORDER BY d.PREDECESSORA_ID SEPARATOR ', ') FROM ${PUB()}.projeto_tarefa_dependencia d WHERE d.TAREFA_ID = t.ID)` },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		comentarios: { rotulo: 'Comentários', grupo: 'Linha do tempo', tipo: 'numero', sql: NOME.comentarios() },
		anexos: { rotulo: 'Arquivos', grupo: 'Linha do tempo', tipo: 'numero', sql: NOME.anexos() },
		ultimo_comentario: { rotulo: 'Último comentário', grupo: 'Linha do tempo', tipo: 'data', sql: `DATE(${NOME.ultimoComentario()})` },
		visivel_cliente: { rotulo: 'Visível ao cliente', grupo: 'Portal do cliente', tipo: 'sn', sql: "IF(t.VISIVEL_CLIENTE = 'S', 'S', 'N')" },
		pede_aprovacao: { rotulo: 'Pede aprovação', grupo: 'Portal do cliente', tipo: 'sn', sql: "IF(t.PEDE_APROVACAO = 'S', 'S', 'N')" },
		aprovacao_cliente: { rotulo: 'Aprovação do cliente', grupo: 'Portal do cliente', tipo: 'texto', sql: APROVACAO_TEXTO() },
	};
}

// Aprovação do cliente por extenso (coluna da grid)
const APROVACAO_TEXTO = () => `(CASE ${portal.aprovacaoSql('t')} ${Object.entries(portal.APROVACAO_NOME).map(([v, n]) => `WHEN '${v}' THEN '${n}'`).join(' ')} ELSE '' END)`;

// Filtros prontos
const ATALHOS = [
	{ nome: 'Atrasadas', definicao: { op: 'E', itens: [{ campo: 'atrasada', operador: 'sim' }] } },
	{ nome: 'Impedidas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['I'] }] } },
	{ nome: 'Aguardando outra tarefa', definicao: { op: 'E', itens: [{ campo: 'aguardando', operador: 'sim' }] } },
	{ nome: 'Sem responsável', definicao: { op: 'E', itens: [{ campo: 'responsavel', operador: 'vazio' }] } },
	{ nome: 'Sem prazo', definicao: { op: 'E', itens: [{ campo: 'fim_previsto', operador: 'vazio' }, { campo: 'situacao', operador: 'em', valor: ABERTAS }] } },
	{ nome: 'Marcos', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['M'] }] } },
	{ nome: 'Aguardando aprovação do cliente', definicao: { op: 'E', itens: [{ campo: 'aprovacao_cliente', operador: 'em', valor: ['P'] }] } },
	{ nome: 'Urgentes e altas abertas', definicao: { op: 'E', itens: [{ campo: 'prioridade', operador: 'em', valor: ['3', '4'] }, { campo: 'situacao', operador: 'em', valor: ABERTAS }] } },
];

const OPCOES = {
	tipo: TIPOS, situacao: SITUACOES, prioridade: PRIORIDADES, origem: CRM.ORIGENS,
	aprovacao_cliente: Object.entries(portal.APROVACAO_NOME).map(([valor, texto]) => ({ valor, texto })),
};

/** Todos os campos valem para quem consulta a tela. */
const permitido = async () => () => true;

/** GET /projeto_tarefa/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		await CRM.disponivel();
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (OPCOES[c.campo] ? { ...c, opcoes: OPCOES[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das tarefas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, permitido, catalogo, NOME, AGUARDANDO, ATRASADA, DIAS_ATRASO, ESTRUTURA, JUNCAO_ESTRUTURA,
	SITUACOES, PRIORIDADES, TIPOS, ABERTAS, CRM,
};
