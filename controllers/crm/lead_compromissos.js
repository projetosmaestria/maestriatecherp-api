const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const regras = require('./lead_regras');

/*
 * CRM e BI > Leads, Etapa 5 (decisão 8a de docs/crm/02_tarefas_levantamento.md): compromissos da Agenda ligados ao
 * lead (agenda.LIG_ID_LEAD, o "Novo Compromisso" do TfrmLeads). Só leitura: o compromisso é criado e alterado na
 * própria Agenda (578), que abre já com o lead quando vem do lead.
 *
 *   GET /crm_lead/:id/compromissos   próximos (a partir de agora) e anteriores (os 10 últimos) do lead (191.01 + lead visível)
 *
 * Cada compromisso aparece uma vez: só a linha principal do grupo (os envolvidos são cópias com LIG_ID_AGENDA = pai).
 * Quem vê o lead vê os compromissos dele (assunto, data e responsável), como as tarefas; abrir o compromisso segue as
 * regras da Agenda (sem a 578.05, só os de que participa).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const ANTERIORES = 10;

// Linha principal do grupo: sem ligação, ou ligada a si mesma (envolvidos apontam para o pai)
const PRINCIPAL = '(a.lig_id_agenda IS NULL OR a.lig_id_agenda = 0 OR a.lig_id_agenda = a.ID_AGENDA)';

const CAMPOS = `a.ID_AGENDA id, a.LIG_ID_LEAD lead, TRIM(a.ASSUNTO) assunto, TRIM(a.LOCAL) local,
	DATE_FORMAT(a.inicio_compromisso, '%Y-%m-%dT%H:%i') inicio, DATE_FORMAT(GREATEST(a.fim_compromisso, a.inicio_compromisso), '%Y-%m-%dT%H:%i') fim,
	a.LIG_ID_COLABORADOR responsavel, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) responsavel_nome`;

const paraItem = (c) => ({
	id: Number(c.id), lead: Number(c.lead), assunto: c.assunto || '', local: c.local || '', inicio: c.inicio, fim: c.fim,
	responsavel: Number(c.responsavel) || 0, responsavel_nome: c.responsavel_nome || '',
});

/** Compromissos de vários leads: { [lead]: [...] } em ordem de início. futuros=true só os que ainda não terminaram. */
async function deVarios(ids, { futuros = false, limitePorLead = 0 } = {}) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return {};
	const linhas = await consultar(`SELECT ${CAMPOS}
		FROM ${PRI()}.agenda a LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.LIG_ID_COLABORADOR
		WHERE a.LIG_ID_LEAD IN (:lista) AND ${PRINCIPAL} AND a.inicio_compromisso IS NOT NULL
			${futuros ? 'AND GREATEST(a.fim_compromisso, a.inicio_compromisso) >= NOW()' : ''}
		ORDER BY a.LIG_ID_LEAD, a.inicio_compromisso, a.ID_AGENDA`, { lista });
	const r = {};
	for (const l of linhas) {
		const k = Number(l.lead);
		r[k] = r[k] || [];
		if (!limitePorLead || r[k].length < limitePorLead) r[k].push(paraItem(l));
	}
	return r;
}

/** Próximos (todos) e anteriores (os últimos) de um lead, com as quantidades. */
async function doLead(id) {
	const [proximos, anteriores, [conta]] = await Promise.all([
		consultar(`SELECT ${CAMPOS} FROM ${PRI()}.agenda a LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.LIG_ID_COLABORADOR
			WHERE a.LIG_ID_LEAD = :id AND ${PRINCIPAL} AND GREATEST(a.fim_compromisso, a.inicio_compromisso) >= NOW()
			ORDER BY a.inicio_compromisso, a.ID_AGENDA LIMIT 100`, { id }),
		consultar(`SELECT ${CAMPOS} FROM ${PRI()}.agenda a LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.LIG_ID_COLABORADOR
			WHERE a.LIG_ID_LEAD = :id AND ${PRINCIPAL} AND GREATEST(a.fim_compromisso, a.inicio_compromisso) < NOW()
			ORDER BY a.inicio_compromisso DESC, a.ID_AGENDA DESC LIMIT ${ANTERIORES}`, { id }),
		consultar(`SELECT SUM(GREATEST(a.fim_compromisso, a.inicio_compromisso) < NOW()) anteriores
			FROM ${PRI()}.agenda a WHERE a.LIG_ID_LEAD = :id AND ${PRINCIPAL}`, { id }),
	]);
	return {
		proximos: proximos.map(paraItem), anteriores: anteriores.map(paraItem),
		total_proximos: proximos.length, total_anteriores: Number(conta && conta.anteriores) || 0,
	};
}

/** GET /crm_lead/:id/compromissos */
async function compromissos(req, res) {
	if (await regras.semPermissao(req, res, '01')) return;
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [lead] = await consultar(`SELECT l.ID_LEAD codigo FROM ${PRI()}.crm_lead l WHERE l.ID_LEAD = :id${await regras.condicaoVisibilidade(req, 'l')}`, { id });
		if (!lead) return res.status(404).json({ message: 'Lead não encontrado (ou não liberado para você: leads de outros colaboradores ou vencidos).' });
		res.json(await doLead(id));
	} catch (erro) {
		console.error('Erro ao listar os compromissos do lead:', erro);
		res.status(500).json({ message: 'Erro ao carregar os compromissos do lead.' });
	}
}

module.exports = { compromissos, deVarios, doLead, PRINCIPAL };
