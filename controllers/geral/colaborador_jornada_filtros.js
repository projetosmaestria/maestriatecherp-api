const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Projetos > Horas > Capacidade da equipe (controllers/geral/colaborador_jornada.js).
 * SQL sobre publico.colaborador_jornada (apelido "j"). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const NOME = {
	colaborador: () => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = j.COLABORADOR_ID)`,
	ativo: () => `(SELECT v.ATIVO FROM ${PUB()}.cad_vend v WHERE v.CODIGO = j.COLABORADOR_ID)`,
	empresa: () => `(SELECT COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), e.NOME_FANTASIA, e.RAZAO_SOCIAL) FROM ${PRI()}.empresas e WHERE e.FILIAL = j.EMPRESA_FERIADOS)`,
	cadastradoPor: () => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = j.USUARIO_ID)`,
};
const SEMANA = '(j.MINUTOS_SEG + j.MINUTOS_TER + j.MINUTOS_QUA + j.MINUTOS_QUI + j.MINUTOS_SEX + j.MINUTOS_SAB + j.MINUTOS_DOM)';
const DIAS_TRABALHO = '((j.MINUTOS_SEG > 0) + (j.MINUTOS_TER > 0) + (j.MINUTOS_QUA > 0) + (j.MINUTOS_QUI > 0) + (j.MINUTOS_SEX > 0) + (j.MINUTOS_SAB > 0) + (j.MINUTOS_DOM > 0))';
const AUSENCIAS_FUTURAS = () => `(SELECT COUNT(*) FROM ${PUB()}.colaborador_ausencia a WHERE a.COLABORADOR_ID = j.COLABORADOR_ID AND a.FIM >= CURDATE())`;
const AUSENTE_HOJE = () => `IF(EXISTS (SELECT 1 FROM ${PUB()}.colaborador_ausencia a WHERE a.COLABORADOR_ID = j.COLABORADOR_ID AND CURDATE() BETWEEN a.INICIO AND a.FIM), 'S', 'N')`;
const PROXIMA_AUSENCIA = () => `(SELECT MIN(a.INICIO) FROM ${PUB()}.colaborador_ausencia a WHERE a.COLABORADOR_ID = j.COLABORADOR_ID AND a.INICIO >= CURDATE())`;
const dia = (coluna) => `ROUND(${coluna} / 60, 2)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Jornada', tipo: 'numero', sql: 'j.ID' },
		get colaborador() { return { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'texto', sql: NOME.colaborador() }; },
		colaborador_codigo: { rotulo: 'Colaborador (código)', grupo: 'Colaborador', tipo: 'numero', sql: 'j.COLABORADOR_ID' },
		get colaborador_ativo() { return { rotulo: 'Colaborador ativo', grupo: 'Colaborador', tipo: 'sn', sql: `IF(${NOME.ativo()} = 'N', 'N', 'S')` }; },
		horas_semana: { rotulo: 'Horas por semana', grupo: 'Jornada', tipo: 'numero', unidade: 'h', sql: dia(SEMANA) },
		dias_trabalho: { rotulo: 'Dias de trabalho na semana', grupo: 'Jornada', tipo: 'numero', sql: DIAS_TRABALHO },
		horas_seg: { rotulo: 'Horas na segunda', grupo: 'Jornada', tipo: 'numero', unidade: 'h', sql: dia('j.MINUTOS_SEG') },
		horas_sab: { rotulo: 'Horas no sábado', grupo: 'Jornada', tipo: 'numero', unidade: 'h', sql: dia('j.MINUTOS_SAB') },
		horas_dom: { rotulo: 'Horas no domingo', grupo: 'Jornada', tipo: 'numero', unidade: 'h', sql: dia('j.MINUTOS_DOM') },
		get empresa() { return { rotulo: 'Empresa dos feriados', grupo: 'Jornada', tipo: 'texto', sql: NOME.empresa(), semValor: 'j.EMPRESA_FERIADOS IS NULL' }; },
		observacao: { rotulo: 'Observação', grupo: 'Jornada', tipo: 'texto', sql: 'j.OBSERVACAO' },
		get ausente_hoje() { return { rotulo: 'Ausente hoje', grupo: 'Ausências', tipo: 'sn', sql: AUSENTE_HOJE() }; },
		get ausencias_futuras() { return { rotulo: 'Ausências marcadas (a partir de hoje)', grupo: 'Ausências', tipo: 'numero', sql: AUSENCIAS_FUTURAS() }; },
		get proxima_ausencia() { return { rotulo: 'Próxima ausência', grupo: 'Ausências', tipo: 'data', sql: PROXIMA_AUSENCIA(), semValor: `${PROXIMA_AUSENCIA()} IS NULL` }; },
		data_cadastro: { rotulo: 'Data do cadastro', grupo: 'Jornada', tipo: 'data', sql: 'DATE(j.DATA_CADASTRO)' },
	};
}

function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Jornada', tipo: 'numero', dado: 'id', ordem: 'id' },
		colaborador: { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'colaborador', fixa: true, padrao: true, dado: 'nome_colaborador', ordem: 'nome_colaborador' },
		jornada: { rotulo: 'Jornada', grupo: 'Jornada', tipo: 'jornada', fixa: true, padrao: true, dado: 'resumo', ordem: 'horas_semana' },
		horas_semana: { rotulo: 'Horas/semana', grupo: 'Jornada', tipo: 'quantidade', padrao: true, dado: 'horas_semana', ordem: 'horas_semana' },
		empresa: { rotulo: 'Feriados de', grupo: 'Jornada', tipo: 'texto', padrao: true, dado: 'nome_empresa', ordem: 'nome_empresa' },
		ausencias: { rotulo: 'Ausências', grupo: 'Ausências', tipo: 'ausencias', padrao: true, dado: 'ausencias_futuras', ordem: 'ausencias_futuras' },
		proxima_ausencia: { rotulo: 'Próxima ausência', grupo: 'Ausências', tipo: 'data', get sql() { return PROXIMA_AUSENCIA(); } },
		observacao: { rotulo: 'Observação', grupo: 'Jornada', tipo: 'texto', dado: 'observacao' },
		cadastrado_por: { rotulo: 'Cadastrado por', grupo: 'Jornada', tipo: 'texto', get sql() { return NOME.cadastradoPor(); } },
		data_cadastro: { rotulo: 'Cadastrado em', grupo: 'Jornada', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

const ATALHOS = [
	{ nome: 'Ausentes hoje', definicao: { op: 'E', itens: [{ campo: 'ausente_hoje', operador: 'sim' }] } },
	{ nome: 'Trabalham no sábado', definicao: { op: 'E', itens: [{ campo: 'horas_sab', operador: 'maior', valor: 0 }] } },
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
		console.error('Erro ao montar o catálogo de filtros da capacidade da equipe:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, NOME, SEMANA, AUSENCIAS_FUTURAS, AUSENTE_HOJE };
