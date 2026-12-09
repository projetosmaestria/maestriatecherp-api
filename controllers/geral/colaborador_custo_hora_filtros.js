const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Projetos > Horas > Custo/hora da equipe (controllers/geral/colaborador_custo_hora.js).
 * SQL sobre publico.colaborador_custo_hora (apelido "c"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const PUB = () => bancoEmpresa.banco('publico');

const NOME = {
	colaborador: () => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = c.COLABORADOR_ID)`,
	ativo: () => `(SELECT v.ATIVO FROM ${PUB()}.cad_vend v WHERE v.CODIGO = c.COLABORADOR_ID)`,
	cadastradoPor: () => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = c.USUARIO_ID)`,
};
/** Dia anterior ao início da próxima vigência do mesmo colaborador (null = em aberto). */
const FIM = () => `(SELECT DATE_SUB(MIN(n.VIGENCIA_INICIO), INTERVAL 1 DAY) FROM ${PUB()}.colaborador_custo_hora n WHERE n.COLABORADOR_ID = c.COLABORADOR_ID AND n.VIGENCIA_INICIO > c.VIGENCIA_INICIO)`;
const VIGENTE = () => `IF(c.VIGENCIA_INICIO <= CURDATE() AND NOT EXISTS (SELECT 1 FROM ${PUB()}.colaborador_custo_hora n WHERE n.COLABORADOR_ID = c.COLABORADOR_ID AND n.VIGENCIA_INICIO > c.VIGENCIA_INICIO AND n.VIGENCIA_INICIO <= CURDATE()), 'S', 'N')`;
const HORAS = () => `(SELECT ROUND(COALESCE(SUM(a.MINUTOS), 0) / 60, 2) FROM ${PUB()}.projeto_apontamento a WHERE a.COLABORADOR_ID = c.COLABORADOR_ID AND a.SITUACAO <> 'R' AND a.DATA >= c.VIGENCIA_INICIO AND a.DATA <= COALESCE(${FIM()}, '9999-12-31'))`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Custo/hora', tipo: 'numero', sql: 'c.ID' },
		get colaborador() { return { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'texto', sql: NOME.colaborador() }; },
		colaborador_codigo: { rotulo: 'Colaborador (código)', grupo: 'Colaborador', tipo: 'numero', sql: 'c.COLABORADOR_ID' },
		get colaborador_ativo() { return { rotulo: 'Colaborador ativo', grupo: 'Colaborador', tipo: 'sn', sql: `IF(${NOME.ativo()} = 'N', 'N', 'S')` }; },
		vigencia_inicio: { rotulo: 'Vale a partir de', grupo: 'Custo/hora', tipo: 'data', sql: 'c.VIGENCIA_INICIO' },
		get vigencia_fim() { return { rotulo: 'Vale até', grupo: 'Custo/hora', tipo: 'data', sql: FIM(), semValor: `${FIM()} IS NULL` }; },
		get vigente() { return { rotulo: 'Vigente hoje', grupo: 'Custo/hora', tipo: 'sn', sql: VIGENTE() }; },
		custo_hora: { rotulo: 'Custo/hora', grupo: 'Custo/hora', tipo: 'numero', unidade: 'R$', sql: 'c.CUSTO_HORA' },
		observacao: { rotulo: 'Observação', grupo: 'Custo/hora', tipo: 'texto', sql: 'c.OBSERVACAO' },
		get horas() { return { rotulo: 'Horas apontadas na vigência', grupo: 'Uso', tipo: 'numero', unidade: 'h', sql: HORAS() }; },
		data_cadastro: { rotulo: 'Data do cadastro', grupo: 'Custo/hora', tipo: 'data', sql: 'DATE(c.DATA_CADASTRO)' },
	};
}

function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Custo/hora', tipo: 'numero', dado: 'id', ordem: 'id' },
		colaborador: { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'colaborador', fixa: true, padrao: true, dado: 'nome_colaborador', ordem: 'nome_colaborador' },
		vigencia: { rotulo: 'Vigência', grupo: 'Custo/hora', tipo: 'vigencia', padrao: true, dado: 'vigencia_inicio', ordem: 'vigencia_inicio' },
		custo_hora: { rotulo: 'Custo/hora', grupo: 'Custo/hora', tipo: 'moeda', fixa: true, padrao: true, dado: 'custo_hora', ordem: 'custo_hora' },
		vigente: { rotulo: 'Situação', grupo: 'Custo/hora', tipo: 'vigente', padrao: true, dado: 'vigente', ordem: 'vigente' },
		observacao: { rotulo: 'Observação', grupo: 'Custo/hora', tipo: 'texto', padrao: true, dado: 'observacao' },
		horas: { rotulo: 'Horas na vigência', grupo: 'Uso', tipo: 'quantidade', get sql() { return HORAS(); } },
		cadastrado_por: { rotulo: 'Cadastrado por', grupo: 'Custo/hora', tipo: 'texto', get sql() { return NOME.cadastradoPor(); } },
		data_cadastro: { rotulo: 'Cadastrado em', grupo: 'Custo/hora', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

const ATALHOS = [
	{ nome: 'Vigentes hoje', definicao: { op: 'E', itens: [{ campo: 'vigente', operador: 'sim' }] } },
	{ nome: 'Colaboradores inativos', definicao: { op: 'E', itens: [{ campo: 'colaborador_ativo', operador: 'nao' }] } },
];

/** Sem campos restritos: a tela inteira já exige 1047.01. */
async function permitido() {
	return () => true;
}

async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do custo/hora:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, NOME, FIM, VIGENTE };
