const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Feriados (services/financeiro/feriado.js,
 * SQL sobre ${prefixo}_pedagogico.feriado com o apelido "f" e a empresa em "e"). Os booleanos do desktop são texto
 * 'True'/'False'; aqui viram 'S'/'N'. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const verdadeiro = (coluna) => `IF(UPPER(f.${coluna}) = 'TRUE', 'S', 'N')`;
const SQL = {
	EMPRESA_NOME: "COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), e.NOME_FANTASIA, e.RAZAO_SOCIAL, '')",
	EMPRESA: "IFNULL(COALESCE(NULLIF(TRIM(e.DESCRICAO_MULTIEMPRESA), ''), e.NOME_FANTASIA, e.RAZAO_SOCIAL), '')",
	ADMINISTRATIVO: verdadeiro('TIPO_ADMINISTRATIVO'),
	PEDAGOGICO: verdadeiro('TIPO_PEDAGOGICO'),
	// Situação: só 'False' é inativo (o desktop grava 'True' por padrão)
	ATIVO: "IF(UPPER(f.SITUACAO) = 'FALSE', 'N', 'S')",
	COM_TURMA: "IF(IFNULL(f.TURMA_ID, 0) > 0, 'S', 'N')",
	// Do Pedagógico: com turma ou marcado como pedagógico (só o desktop altera e exclui)
	SO_DESKTOP: "IF(IFNULL(f.TURMA_ID, 0) > 0 OR UPPER(f.TIPO_PEDAGOGICO) = 'TRUE', 'S', 'N')",
	DIAS: '(DATEDIFF(f.PERIODO_FINAL, f.PERIODO_INICIAL) + 1)',
	DIA_SEMANA: "ELT(DAYOFWEEK(f.PERIODO_INICIAL), 'Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado')",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Feriado', tipo: 'texto', sql: 'f.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Feriado', tipo: 'numero', sql: 'f.ID_FERIADO' },
		empresa: { rotulo: 'Empresa', grupo: 'Feriado', tipo: 'lista', sql: 'f.LIG_ID_EMPRESA' },
		data_inicial: { rotulo: 'Período inicial', grupo: 'Período', tipo: 'data', sql: 'f.PERIODO_INICIAL' },
		data_final: { rotulo: 'Período final', grupo: 'Período', tipo: 'data', sql: 'f.PERIODO_FINAL' },
		dias: { rotulo: 'Quantidade de dias', grupo: 'Período', tipo: 'numero', sql: SQL.DIAS },
		administrativo: { rotulo: 'Feriado administrativo', grupo: 'Tipo', tipo: 'sn', sql: SQL.ADMINISTRATIVO, ajuda: 'Dia sem recebimentos (feriado do financeiro).' },
		pedagogico: { rotulo: 'Feriado pedagógico', grupo: 'Tipo', tipo: 'sn', sql: SQL.PEDAGOGICO, ajuda: 'Dia sem aulas (Pedagógico).' },
		com_turma: { rotulo: 'De uma turma', grupo: 'Tipo', tipo: 'sn', sql: SQL.COM_TURMA },
		ativo: { rotulo: 'Ativo', grupo: 'Situação', tipo: 'sn', sql: SQL.ATIVO },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'f.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data de alteração', grupo: 'Datas', tipo: 'data', sql: 'f.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, feriado (descrição com a empresa),
 * periodo (início–fim com a quantidade de dias) e situacao (selo ativo/inativo).
 */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Feriado', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Feriado', grupo: 'Feriado', tipo: 'feriado', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		periodo: { rotulo: 'Período', grupo: 'Período', tipo: 'periodo', fixa: true, padrao: true, dado: 'data_inicial', ordem: 'periodo' },
		dia_semana: { rotulo: 'Dia da semana', grupo: 'Período', tipo: 'texto', padrao: true, sql: SQL.DIA_SEMANA },
		administrativo: { rotulo: 'Administrativo', grupo: 'Tipo', tipo: 'sn', padrao: true, dado: 'administrativo', ordem: 'administrativo' },
		ativo: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		pedagogico: { rotulo: 'Pedagógico', grupo: 'Tipo', tipo: 'sn', dado: 'pedagogico', ordem: 'pedagogico' },
		turma: { rotulo: 'Turma', grupo: 'Tipo', tipo: 'texto', dado: 'turma' },
		dias: { rotulo: 'Dias', grupo: 'Período', tipo: 'numero', dado: 'dias', ordem: 'dias' },
		data_final: { rotulo: 'Período final', grupo: 'Período', tipo: 'data', dado: 'data_final', ordem: 'data_final' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com mais de um dia', definicao: { op: 'E', itens: [{ campo: 'dias', operador: 'maior', valor: 1 }] } },
	{ nome: 'Não administrativos', definicao: { op: 'E', itens: [{ campo: 'administrativo', operador: 'nao' }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /feriado/filtros — campos, operadores, empresas liberadas (lista) e filtros prontos. */
async function catalogo(req, res) {
	try {
		const feriados = require('../../services/financeiro/feriado');
		const empresas = (await feriados.empresas(req)).map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}${e.cidade ? ` / ${e.cidade}` : ''}` }));
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (c.campo === 'empresa' ? { ...c, opcoes: empresas } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de feriados:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, SQL };
