const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');

/*
 * Tarefas das oportunidades do CRM (e, na etapa 4, dos leads) — decisões 8 a 14 de 12/12/2026
 * (saxweb-ia/decisoes/vendas/crm_oportunidades_leads.md). A tarefa é a mesma tarefa de projeto (publico.projeto_tarefa,
 * controllers/geral/projeto_tarefa.js), com o dono no CRM: CRM_TIPO ('O' oportunidade, 'L' lead) e CRM_ID, e
 * PROJETO_ID vazio (scripts_banco/script_crm_tarefas.sql).
 *
 * Aqui fica o que é do CRM: o registro dono (existe e é visível ao usuário), as permissões herdadas do dono
 * (oportunidade: 190.01 vê as tarefas, 190.03 cria, altera e exclui; lead: 191.01 e 191.03), a condição SQL da
 * visibilidade e as funções que as telas da oportunidade e do lead usam (contar, excluir junto, resumoDeVarias e
 * transferirAbertas, que passa as tarefas abertas do lead convertido para a oportunidade).
 *
 * Visibilidade da oportunidade pela empresa da estratégia (Liberação de filial), a mesma regra de
 * controllers/crm/oportunidade.js (condicaoEmpresa): oportunidade sem estratégia vale para todos. Do lead, a regra de
 * controllers/crm/lead_regras.js (191.11 leads de outros, 191.12 vencidos e a empresa da estratégia). Não faz require
 * de ./oportunidade nem de ./lead (dependência circular: os controllers usam este módulo).
 *
 * Sem as colunas do script (base ainda não atualizada), disponivel() devolve false e as tarefas continuam só de projeto.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
// Conexões carregadas na hora (o módulo é usado por controllers testados sem banco). Com a transação da exclusão da
// oportunidade, a conexão é a do banco principal (a da transação); sem ela, a do público (nomes com o banco sempre).
const conexao = (transaction) => require(transaction ? '../../databases/sq_principal' : '../../databases/sq_publico');
const consultar = (sql, replacements = {}, transaction) => conexao(transaction).query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => conexao(transaction).query(sql, { replacements, transaction });
const filiais = () => require('../../utils/filiais_usuario');
const leadRegras = () => require('./lead_regras');

const TIPOS = {
	O: {
		nome: 'Oportunidade', item: '190 - CRM Lista de Oportunidades', link: (id) => `crm/oportunidades/view/${id}`,
		permissao: { consultar: '190.01', alterar: '190.03' },
	},
	L: {
		nome: 'Lead', item: '191 - CRM Lista de Leads', link: (id) => `crm/leads/view/${id}`,
		permissao: { consultar: '191.01', alterar: '191.03' },
	},
};
const ORIGENS = [{ valor: 'P', texto: 'Projeto' }, { valor: 'O', texto: 'Oportunidade' }, { valor: 'L', texto: 'Lead' }];
// Permissões da oportunidade (mantidas para quem já usa PERMISSAO.consultar/alterar); as de cada dono em TIPOS
const PERMISSAO = TIPOS.O.permissao;
const FUNCOES = { '190.01': 'Acessar a Tela(Listar)', '190.03': 'Alterar Registro', '191.01': 'Visualizar', '191.03': 'Alterar Registro' };
const ACOES = {
	'190.01': 'ver as tarefas das oportunidades', '190.03': 'criar, alterar ou excluir tarefas das oportunidades',
	'191.01': 'ver as tarefas dos leads', '191.03': 'criar, alterar ou excluir tarefas dos leads',
};
const CAMINHO_BASE = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const CAMINHO = `${CAMINHO_BASE}${TIPOS.O.item}`;
const itemDoCodigo = (codigo) => (String(codigo).startsWith('191.') ? TIPOS.L.item : TIPOS.O.item);

const mensagemPermissao = (codigo) => `Você não tem permissão para ${ACOES[codigo]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_BASE}${itemDoCodigo(codigo)} &gt; Marcar ${FUNCOES[codigo]} (${codigo})</small>`;
const tipoValido = (tipo) => Object.prototype.hasOwnProperty.call(TIPOS, String(tipo || '').toUpperCase());
/** Código da permissão de consultar ou alterar as tarefas do dono (O oportunidade, L lead). */
const permissaoDo = (tipo, acao) => (TIPOS[String(tipo || 'O').toUpperCase()] || TIPOS.O).permissao[acao];
const pode = (req, acao, tipo = 'O') => helper.verificarPermissao(permissaoDo(tipo, acao), req.userId);
/** { O: { consultar, alterar }, L: { consultar, alterar } } do usuário. */
async function podeTudo(req) {
	const saida = {};
	for (const tipo of Object.keys(TIPOS)) {
		const [consultar, alterar] = await Promise.all([pode(req, 'consultar', tipo), pode(req, 'alterar', tipo)]);
		saida[tipo] = { consultar: !!consultar, alterar: !!alterar };
	}
	return saida;
}
const rotulo = (tipo, id, descricao) => `${(TIPOS[tipo] || { nome: 'Registro do CRM' }).nome} nº ${id}${String(descricao || '').trim() ? ` — ${String(descricao).trim()}` : ''}`;

// ------------------------------------------------------------------------------------------------
// Colunas do script
// ------------------------------------------------------------------------------------------------

const cache = bancoEmpresa.porEmpresa(() => ({ existe: false, em: 0 }));

/** As colunas CRM_TIPO e CRM_ID existem em projeto_tarefa (guardado por 5 minutos). */
async function disponivel() {
	const c = cache();
	if (c.em && Date.now() - c.em < 300000) return c.existe;
	try {
		const esquema = String(PUB()).replace(/[^\w]/g, '');
		const [l] = await consultar(`SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = '${esquema}'
			AND TABLE_NAME = 'projeto_tarefa' AND COLUMN_NAME IN ('CRM_TIPO', 'CRM_ID')`);
		c.existe = Number(l && l.qtd) === 2;
		c.em = Date.now();
	} catch (erro) {
		console.error('[Tarefas do CRM] Falha ao conferir as colunas:', erro && erro.message);
		return false;
	}
	return c.existe;
}
/** Último resultado de disponivel() (para os catálogos, que são síncronos). */
const disponivelAgora = () => !!cache().existe;

// ------------------------------------------------------------------------------------------------
// Registro dono e visibilidade
// ------------------------------------------------------------------------------------------------

/** Condição da empresa da estratégia (apelido est); '' para quem vê todas. */
async function condicaoEmpresa(req) {
	const condicao = await filiais().condicao(req, 'est.LIG_ID_EMPRESA');
	return condicao ? ` AND (est.ID_ESTRATEGIA IS NULL OR (1 = 1${condicao}))` : '';
}

/**
 * O registro do CRM dono da tarefa, se existe e é de empresa liberada ao usuário: { tipo, id, descricao, empresa,
 * rotulo, link }; senão null.
 */
async function registro(req, tipo, id, transaction) {
	const t = String(tipo || '').toUpperCase();
	const codigo = Number(id) || 0;
	if (!tipoValido(t) || codigo <= 0) return null;
	if (t === 'L') {
		const lead = await leadRegras().leadVisivel(req, codigo, transaction);
		if (!lead) return null;
		const nome = String(lead.nome || '').replace(/\s+/g, ' ').slice(0, 150);
		return { tipo: t, id: lead.id, descricao: nome, empresa: lead.empresa, rotulo: rotulo(t, lead.id, nome), link: TIPOS[t].link(lead.id) };
	}
	const [r] = await consultar(`SELECT o.ID_OPORTUNIDADE id, TRIM(o.DESCRICAO) descricao, est.LIG_ID_EMPRESA empresa
		FROM ${PRI()}.crm_oportunidade o LEFT JOIN ${PRI()}.crm_estrategia est ON est.ID_ESTRATEGIA = o.LIG_ID_ESTRATEGIA
		WHERE o.ID_OPORTUNIDADE = :id${await condicaoEmpresa(req)}`, { id: codigo }, transaction);
	if (!r) return null;
	const descricao = String(r.descricao || '').replace(/\s+/g, ' ').slice(0, 150);
	return { tipo: t, id: Number(r.id), descricao, empresa: r.empresa === null || r.empresa === undefined ? null : Number(r.empresa), rotulo: rotulo(t, r.id, descricao), link: TIPOS[t].link(r.id) };
}

/**
 * Condição SQL: a tarefa é de um registro do CRM que o usuário vê (oportunidade pela empresa da estratégia; lead pelas
 * regras do lead). `tipos` limita aos donos de que o usuário pode ver as tarefas ({ O: { consultar }, L: ... });
 * sem ele, todos os tipos.
 */
async function condicaoRegistrosVisiveis(req, alias = 't', tipos = null) {
	const vale = (t) => !tipos || (tipos[t] && tipos[t].consultar);
	const partes = [];
	if (vale('O')) {
		const empresa = await condicaoEmpresa(req);
		partes.push(!empresa ? `${alias}.CRM_TIPO = 'O'` : `(${alias}.CRM_TIPO = 'O' AND ${alias}.CRM_ID IN (SELECT o.ID_OPORTUNIDADE FROM ${PRI()}.crm_oportunidade o
		LEFT JOIN ${PRI()}.crm_estrategia est ON est.ID_ESTRATEGIA = o.LIG_ID_ESTRATEGIA WHERE 1 = 1${empresa}))`);
	}
	if (vale('L')) {
		const lead = await leadRegras().condicaoVisibilidade(req, 'lv');
		partes.push(!lead ? `${alias}.CRM_TIPO = 'L'` : `(${alias}.CRM_TIPO = 'L' AND ${alias}.CRM_ID IN (SELECT lv.ID_LEAD FROM ${PRI()}.crm_lead lv WHERE 1 = 1${lead}))`);
	}
	return partes.length ? `(${partes.join(' OR ')})` : '1 = 0';
}

/** Descrição (oportunidade) ou nome (lead) do registro dono (apelido da tarefa). */
const nomeSql = (alias = 't') => `(CASE ${alias}.CRM_TIPO
	WHEN 'O' THEN (SELECT TRIM(o.DESCRICAO) FROM ${PRI()}.crm_oportunidade o WHERE o.ID_OPORTUNIDADE = ${alias}.CRM_ID)
	WHEN 'L' THEN (SELECT TRIM(ld.DESCRICAO) FROM ${PRI()}.crm_lead ld WHERE ld.ID_LEAD = ${alias}.CRM_ID) END)`;
/** Origem da tarefa: P projeto, O oportunidade, L lead. */
const origemSql = (alias = 't') => `IFNULL(${alias}.CRM_TIPO, 'P')`;
/** Texto da origem: "Projeto 3 - Obra", "Oportunidade nº 15 — Telhado". */
const origemTextoSql = (alias = 't') => `IF(${alias}.CRM_TIPO IS NULL,
	CONCAT('Projeto ', ${alias}.PROJETO_ID, ' - ', IFNULL((SELECT TRIM(p.DESCRICAO) FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = ${alias}.PROJETO_ID), '')),
	CONCAT(IF(${alias}.CRM_TIPO = 'O', 'Oportunidade', 'Lead'), ' nº ', ${alias}.CRM_ID, IFNULL(CONCAT(' — ', ${nomeSql(alias)}), '')))`;

// ------------------------------------------------------------------------------------------------
// Para as telas da oportunidade e do lead (tipo 'O' ou 'L'; padrão a oportunidade)
// ------------------------------------------------------------------------------------------------

const listaIds = (ids) => [...new Set((Array.isArray(ids) ? ids : [ids]).map((v) => Number(v) || 0).filter((v) => v > 0))];
const tipoDono = (tipo) => (String(tipo || 'O').toUpperCase() === 'L' ? 'L' : 'O');
const SITUACOES_ABERTAS = ['A', 'E', 'I', 'R'];

/** Quantidade de tarefas (com as subtarefas) de uma ou mais oportunidades (ou leads) — para a confirmação da exclusão. */
async function contar(ids, transaction, tipo = 'O') {
	const lista = listaIds(ids);
	if (!lista.length || !(await disponivel())) return 0;
	const [r] = await consultar(`SELECT COUNT(*) qtd FROM ${PUB()}.projeto_tarefa t WHERE t.CRM_TIPO = '${tipoDono(tipo)}' AND t.CRM_ID IN (:lista)`, { lista }, transaction);
	return Number(r && r.qtd) || 0;
}

/**
 * Exclui as tarefas de uma ou mais oportunidades dentro da transação da exclusão da oportunidade (subtarefas, pessoas,
 * linha do tempo e arquivos saem junto por ON DELETE CASCADE). Devolve { quantidade, concluir }: chame
 * `await concluir()` depois do commit — grava o log de auditoria de cada tarefa e apaga os arquivos em disco.
 */
async function excluir(req, ids, transaction, tipo = 'O') {
	const lista = listaIds(ids);
	const nada = { quantidade: 0, concluir: async () => {} };
	if (!lista.length || !(await disponivel())) return nada;
	const T = require('../geral/projeto_tarefa')._interno; // tarde: projeto_tarefa também usa este módulo
	const linhas = await consultar(`SELECT t.ID id FROM ${PUB()}.projeto_tarefa t WHERE t.CRM_TIPO = '${tipoDono(tipo)}' AND t.CRM_ID IN (:lista) ORDER BY t.ID`, { lista }, transaction);
	if (!linhas.length) return nada;
	const ids2 = linhas.map((l) => Number(l.id));
	const antes = [];
	for (const id of ids2) {
		const t = await T.carregar(id);
		if (t) antes.push(t);
	}
	const arquivos = await consultar(`SELECT a.ARQUIVO arquivo, a.MINIATURA miniatura FROM ${PUB()}.projeto_anexo a WHERE a.TAREFA_ID IN (:ids)`, { ids: ids2 }, transaction);
	// As subtarefas também têm CRM_TIPO/CRM_ID: saem pela lista e pelo ON DELETE CASCADE de PAI_ID
	await executar(`DELETE FROM ${PUB()}.projeto_tarefa WHERE ID IN (:ids)`, { ids: ids2 }, transaction);
	return {
		quantidade: ids2.length,
		concluir: async () => {
			require('../../services/geral/projeto_anexos').apagar(arquivos.flatMap((a) => [a.arquivo, a.miniatura]));
			const auditoria = require('../../utils/auditoria');
			for (const t of antes) {
				await auditoria.registrar(req, { ...T.LOG, registroId: t.id, acao: 'E', antes: T.paraLog(t), descricao: T.rotulo(t) });
			}
		},
	};
}

/**
 * Resumo das tarefas abertas de várias oportunidades numa consulta só (funil e prévia):
 * { [id]: { tarefas_abertas, tarefas_atrasadas, proxima_tarefa: { codigo, titulo, prazo } | null } }.
 * Oportunidade sem tarefa aberta fica fora do objeto. Próxima: o menor prazo (sem prazo por último), depois a
 * prioridade mais alta e o menor código.
 */
async function resumoDeVarias(ids, transaction, tipo = 'O') {
	const lista = listaIds(ids);
	if (!lista.length || !(await disponivel())) return {};
	const linhas = await consultar(`SELECT t.CRM_ID op, t.ID codigo, TRIM(t.TITULO) titulo, DATE_FORMAT(t.FIM_PREVISTO, '%Y-%m-%d') prazo,
			IF(t.FIM_PREVISTO IS NOT NULL AND t.FIM_PREVISTO < CURDATE(), 1, 0) atrasada
		FROM ${PUB()}.projeto_tarefa t
		WHERE t.CRM_TIPO = '${tipoDono(tipo)}' AND t.CRM_ID IN (:lista) AND t.SITUACAO IN ('A', 'E', 'I', 'R')
		ORDER BY t.CRM_ID, COALESCE(t.FIM_PREVISTO, '9999-12-31'), t.PRIORIDADE DESC, t.ID`, { lista }, transaction);
	const saida = {};
	for (const l of linhas) {
		const op = Number(l.op);
		if (!saida[op]) saida[op] = { tarefas_abertas: 0, tarefas_atrasadas: 0, proxima_tarefa: { codigo: Number(l.codigo), titulo: l.titulo, prazo: l.prazo || null } };
		saida[op].tarefas_abertas += 1;
		if (Number(l.atrasada)) saida[op].tarefas_atrasadas += 1;
	}
	return saida;
}

/**
 * Passa as tarefas ABERTAS do lead convertido para a oportunidade criada a partir dele (decisão 14), dentro da
 * transação da gravação da oportunidade: a tarefa de 1º nível aberta (A, E, I, R) muda de dono junto com as
 * subtarefas (CRM_TIPO 'O', CRM_ID = oportunidade); as concluídas e canceladas ficam no lead, como histórico.
 * Devolve a quantidade de tarefas (com as subtarefas) que mudaram de dono.
 */
async function transferirAbertas(leadId, opId, transaction) {
	const lead = Number(leadId) || 0;
	const op = Number(opId) || 0;
	if (!lead || !op || !(await disponivel())) return 0;
	const linhas = await consultar(`SELECT t.ID id, t.PAI_ID pai, t.SITUACAO situacao FROM ${PUB()}.projeto_tarefa t
		WHERE t.CRM_TIPO = 'L' AND t.CRM_ID = :lead ORDER BY t.ID`, { lead }, transaction);
	if (!linhas.length) return 0;
	const porId = new Map(linhas.map((l) => [Number(l.id), l]));
	const raiz = (l) => {
		let atual = l;
		for (let i = 0; i < 5 && atual.pai && porId.has(Number(atual.pai)); i++) atual = porId.get(Number(atual.pai));
		return atual;
	};
	const mover = linhas.filter((l) => SITUACOES_ABERTAS.includes(String(raiz(l).situacao || ''))).map((l) => Number(l.id));
	if (!mover.length) return 0;
	await executar(`UPDATE ${PUB()}.projeto_tarefa SET CRM_TIPO = 'O', CRM_ID = :op WHERE ID IN (:ids)`, { op, ids: mover }, transaction);
	return mover.length;
}

/**
 * Parâmetro do sistema CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO (desktop: Parâmetros do sistema > CRM): com 'N', concluir
 * uma tarefa do CRM pede a observação de encerramento (como o ENCERRAMENTO da tarefa do desktop). Sem a coluna na base,
 * não pede. Decisão 10a de docs/crm/02_tarefas_levantamento.md.
 */
async function observacaoObrigatoria() {
	const { colunasExistentes } = require('../../utils/parametros_cliente');
	const colunas = await colunasExistentes('parametros', ['CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO']).catch(() => []);
	if (!colunas.length) return false;
	const [p] = await consultar(`SELECT CRM_ENCERRAR_TAREFA_SEM_OBSERVACAO v FROM ${PRI()}.parametros LIMIT 1`).catch(() => []);
	return !!p && String(p.v || '').trim().toUpperCase() === 'N';
}

module.exports = {
	observacaoObrigatoria,
	TIPOS, ORIGENS, PERMISSAO, CAMINHO, mensagemPermissao, pode, podeTudo, permissaoDo, tipoValido, rotulo,
	disponivel, disponivelAgora, registro, condicaoRegistrosVisiveis, nomeSql, origemSql, origemTextoSql,
	contar, excluir, resumoDeVarias, transferirAbertas, SITUACOES_ABERTAS,
	_interno: { esquecer: () => { cache().em = 0; } },
};
