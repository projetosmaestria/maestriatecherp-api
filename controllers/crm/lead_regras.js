const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const { colunasExistentes, empresaDoLogin } = require('../../utils/parametros_cliente');

/*
 * Regras dos leads do CRM (191 - CRM Lista de Leads; untLeads.pas, claLeads.pas e u_dashboardcrmlead.pas do SAX
 * desktop) usadas pelo controller (lead.js), pelas tarefas do lead (oportunidade_tarefas.js), pela oportunidade
 * (lead de origem) e pelo cadastro de clientes (conversão). Decisões em docs/crm/01_leads_levantamento.md.
 *
 * Não faz require de ./lead nem de ./oportunidade_tarefas (dependência circular).
 *
 * Visibilidade (decisões 3, 4 e 5), em toda parte (listagem, prévia, busca, exportação, tarefas):
 *   - sem a 191.11, só os leads em que o usuário é o vendedor, o operador, o captador ou quem cadastrou;
 *   - sem a 191.12, os vencidos ficam de fora (vencimento vazio, 1899-12-30 ou 0000-00-00 conta como não vencido);
 *   - o lead segue a empresa da estratégia (Liberação de filial); lead sem estratégia vale para todos.
 *   Supervisor e acesso restrito passam pela helper.verificarPermissao (veem tudo).
 *
 * Convertido (decisão 15): SITUACAO = 'True' OU um cliente ligado ao lead (cad_clie.LIG_ID_LEAD).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

const PERMISSAO = '191';
const ITEM = '191 - CRM Lista de Leads';
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM &gt; Cadastro &gt; ';
const FUNCOES = {
	'01': 'Visualizar', '02': 'Inserir Novo Registro', '03': 'Alterar Registro', '04': 'Excluir', '06': 'Criar Compromissos', '07': 'Converter para Cliente',
	10: 'Importar Leads', 11: 'Visualizar Leads de outros colaboradores', 12: 'Visualizar Leads vencidos', 13: 'Atribuir vendedores',
	14: 'Importar Leads por Arquivo', 16: 'Cadastrar Data de Retorno de Leads', 17: 'Relatórios',
};
const ACOES = {
	'01': 'consultar os leads', '02': 'cadastrar leads', '03': 'alterar leads', '04': 'excluir leads', '06': 'criar compromissos para os leads', '07': 'converter leads em clientes',
	10: 'importar leads', 11: 'ver os leads de outros colaboradores', 12: 'ver os leads vencidos', 13: 'atribuir vendedores, operadores e captadores aos leads',
	14: 'importar leads por arquivo', 16: 'agendar o retorno dos leads', 17: 'gerar os relatórios e exportar os leads',
};

const pode = (req, funcao) => helper.verificarPermissao(`${PERMISSAO}.${funcao}`, req.userId);
const mensagemPermissao = (funcao, acao) => `Você não tem permissão para ${acao || ACOES[funcao]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${ITEM} &gt; Marcar ${FUNCOES[funcao]} (${PERMISSAO}.${funcao})</small>`;

async function semPermissao(req, res, funcao) {
	if (await pode(req, funcao)) return false;
	res.status(403).json({ message: mensagemPermissao(funcao) });
	return true;
}

const PROBABILIDADES = [{ valor: 'QUENTE', texto: 'Quente' }, { valor: 'MEDIA', texto: 'Média' }, { valor: 'FRIA', texto: 'Fria' }];
// Tipos de telefone do cadastro do desktop (cbCadTipoContato); INDICACAO é gravado pelas indicações (só leitura)
const TIPOS_CONTATO = [{ valor: 'CELULAR', texto: 'Celular' }, { valor: 'COMERCIAL', texto: 'Comercial' }, { valor: 'RESIDENCIAL', texto: 'Residencial' }];
const TIPOS_CONTATO_LEITURA = [{ valor: 'INDICACAO', texto: 'Indicação' }];

/** Data do desktop (1899-12-30 e 0000-00-00 são vazias). */
const data = (coluna) => `IF(${coluna} > '1900-01-01', DATE(${coluna}), NULL)`;
/** Vencido: vencimento válido antes de hoje (1 ou 0, nunca nulo). */
const VENCIDO = (a = 'l') => `IF(${a}.data_vencimento > '1900-01-01' AND ${a}.data_vencimento < CURDATE(), 1, 0)`;
/** Convertido (1 ou 0): SITUACAO 'True' ou um cliente ligado ao lead. */
const CONVERTIDO = (a = 'l') => `IF(UPPER(COALESCE(${a}.SITUACAO, 'False')) = 'TRUE' OR EXISTS (SELECT 1 FROM ${PUB()}.cad_clie cv WHERE cv.LIG_ID_LEAD = ${a}.ID_LEAD), 1, 0)`;
/** Possível duplicado: marcado com o lead de origem. */
const DUPLICADO = (a = 'l') => `IF(COALESCE(${a}.LEAD_DUPLICIDADE_ORIGEM_ID, 0) > 0, 1, 0)`;
/** Próximo retorno (data e hora) válido. */
const RETORNO = (a = 'l') => `IF(${a}.DATA_HORA_RETORNO > '1900-01-01', ${a}.DATA_HORA_RETORNO, NULL)`;

/** O que o usuário vê: { outros (191.11), vencidos (191.12), eu }. */
async function visao(req) {
	const [outros, vencidos] = await Promise.all([pode(req, 11), pode(req, 12)]);
	return { outros: !!outros, vencidos: !!vencidos, eu: Number(req.userId) || 0 };
}

/**
 * Condição SQL dos leads visíveis ao usuário (começa com " AND", ou '' para quem vê tudo). Só usa números do
 * próprio usuário (sem replacements, para servir em qualquer consulta).
 */
async function condicaoVisibilidade(req, a = 'l') {
	const v = await visao(req);
	const partes = [];
	if (!v.outros) {
		const eu = Number(v.eu) || 0;
		partes.push(`(${a}.lig_id_responsavel = ${eu} OR ${a}.lig_id_operador = ${eu} OR ${a}.LIG_ID_CAPTADOR = ${eu} OR ${a}.LIG_ID_COLABORADOR = ${eu})`);
	}
	if (!v.vencidos) partes.push(`${VENCIDO(a)} = 0`);
	const empresa = await filiais.condicao(req, 've.LIG_ID_EMPRESA');
	if (empresa) {
		partes.push(`(NOT EXISTS (SELECT 1 FROM ${PRI()}.crm_estrategia ve WHERE ve.ID_ESTRATEGIA = ${a}.LIG_ID_ESTRATEGIA)
			OR EXISTS (SELECT 1 FROM ${PRI()}.crm_estrategia ve WHERE ve.ID_ESTRATEGIA = ${a}.LIG_ID_ESTRATEGIA${empresa}))`);
	}
	return partes.length ? ` AND ${partes.join(' AND ')}` : '';
}

/** O lead (código, nome, estratégia, empresa) se existe e é visível ao usuário; senão null. */
async function leadVisivel(req, id, transaction) {
	const codigo = Number(id) || 0;
	if (codigo <= 0) return null;
	const [r] = await consultar(`SELECT l.ID_LEAD id, TRIM(l.DESCRICAO) nome, NULLIF(l.LIG_ID_ESTRATEGIA, 0) estrategia, est.LIG_ID_EMPRESA empresa
		FROM ${PRI()}.crm_lead l LEFT JOIN ${PRI()}.crm_estrategia est ON est.ID_ESTRATEGIA = l.LIG_ID_ESTRATEGIA
		WHERE l.ID_LEAD = :id${await condicaoVisibilidade(req, 'l')}`, { id: codigo }, transaction);
	return r ? { id: Number(r.id), nome: r.nome || '', estrategia: r.estrategia ? Number(r.estrategia) : null, empresa: r.empresa === null || r.empresa === undefined ? null : Number(r.empresa) } : null;
}

/** Clientes ligados ao lead (cad_clie.LIG_ID_LEAD). */
async function clientesDoLead(id, transaction) {
	return (await consultar(`SELECT c.CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)) nome FROM ${PUB()}.cad_clie c WHERE c.LIG_ID_LEAD = :id ORDER BY c.CODIGO`,
		{ id: Number(id) || 0 }, transaction)).map((c) => ({ id: Number(c.codigo), nome: c.nome }));
}

/** Situação de conversão do lead: { existe, convertido, clientes }. */
async function conversao(id, transaction) {
	const [l] = await consultar(`SELECT ID_LEAD id, UPPER(COALESCE(SITUACAO, 'False')) = 'TRUE' marcado FROM ${PRI()}.crm_lead WHERE ID_LEAD = :id`, { id: Number(id) || 0 }, transaction);
	if (!l) return { existe: false, convertido: false, clientes: [] };
	const clientes = await clientesDoLead(id, transaction);
	return { existe: true, convertido: !!Number(l.marcado) || clientes.length > 0, clientes };
}

/** Empresa cujos parâmetros valem para o lead: a da estratégia ou, sem ela, a do login (ou a primeira ativa). */
async function empresaDoLead(empresaEstrategia) {
	if (Number(empresaEstrategia) > 0) return Number(empresaEstrategia);
	const e = await empresaDoLogin().catch(() => null);
	return e ? Number(e.filial) || 0 : 0;
}

/**
 * Parâmetros do CRM da empresa (crm_parametros; 0 = em branco): { estrategia, evento, fase_vendedor,
 * situacao_vendedor, situacao_encerra }.
 */
async function parametrosCrm(empresa, transaction) {
	const vazio = { estrategia: null, evento: null, fase_vendedor: null, situacao_vendedor: null, situacao_encerra: null };
	if (!Number(empresa)) return vazio;
	const extra = (await colunasExistentes('crm_parametros', ['SITUACAO_ENCERRA_LEAD']).catch(() => [])).length ? ', SITUACAO_ENCERRA_LEAD situacao_encerra' : '';
	const [p] = await consultar(`SELECT estrategia_padrao estrategia, evento_padrao evento, fase_vendedor, SITUACAO_PADRAO_VENDEDOR situacao_vendedor${extra}
		FROM ${PRI()}.crm_parametros WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { empresa: Number(empresa) }, transaction).catch(() => []);
	if (!p) return vazio;
	const n = (v) => (Number(v) > 0 ? Number(v) : null);
	return { estrategia: n(p.estrategia), evento: n(p.evento), fase_vendedor: n(p.fase_vendedor), situacao_vendedor: n(p.situacao_vendedor), situacao_encerra: n(p.situacao_encerra) };
}

const DIAS_VENCIMENTO_PADRAO = 30;

/** "Dias até o vencimento do lead" da empresa (empresa_parametros.crm_lead_dias_vencimento; padrão 30). */
async function diasVencimento(empresa) {
	if (!Number(empresa)) return DIAS_VENCIMENTO_PADRAO;
	const existe = (await colunasExistentes('empresa_parametros', ['crm_lead_dias_vencimento']).catch(() => [])).length;
	if (!existe) return DIAS_VENCIMENTO_PADRAO;
	const [p] = await consultar(`SELECT crm_lead_dias_vencimento dias FROM ${PRI()}.empresa_parametros WHERE empresa_id = :empresa LIMIT 1`, { empresa: Number(empresa) }).catch(() => []);
	const dias = p ? Number(p.dias) : NaN;
	return Number.isInteger(dias) && dias >= 0 ? dias : DIAS_VENCIMENTO_PADRAO;
}

/**
 * Quem pode trocar a fase do lead (TFRM_DashboardCRMLead.FaseStepClick, decisão 8): o vendedor ou o operador do
 * lead, qualquer um (com a 191.03) quando o lead não tem vendedor nem operador, e o supervisor (o desktop não deixava).
 */
async function podeTrocarFase(req, lead) {
	const eu = Number(req.userId) || 0;
	const vendedor = Number(lead.vendedor) || 0;
	const operador = Number(lead.operador) || 0;
	if (!vendedor && !operador) return true;
	if ((vendedor && vendedor === eu) || (operador && operador === eu)) return true;
	if (req.supervisor === 'S' || req.restrito === true || helper.ehSupervisor(req.supervisor)) return true;
	const [u] = eu ? await consultar(`SELECT SUPERVISOR s FROM ${PUB()}.cad_vend WHERE CODIGO = :eu`, { eu }).catch(() => []) : [];
	return !!u && helper.ehSupervisor(u.s);
}

module.exports = {
	PERMISSAO, ITEM, CAMINHO, FUNCOES, ACOES, pode, mensagemPermissao, semPermissao,
	PROBABILIDADES, TIPOS_CONTATO, TIPOS_CONTATO_LEITURA, DIAS_VENCIMENTO_PADRAO,
	data, VENCIDO, CONVERTIDO, DUPLICADO, RETORNO,
	visao, condicaoVisibilidade, leadVisivel, clientesDoLead, conversao, empresaDoLead, parametrosCrm, diasVencimento, podeTrocarFase,
};
