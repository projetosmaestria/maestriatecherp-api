const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Contábil > Competências (controllers/contabil/competencia.js).
 * A listagem usa principal.contabil_competencia com o apelido "cc" e a empresa em principal.empresas ("e").
 * O movimento do período fica em contabil_lote (FILIAL, EXERCICIO, COMPETENCIA e LIG_ID_COMPETENCIA),
 * contabil_lote_mvto (lançamentos de cada lote) e contabil_saldos (saldos apurados). Mantenha CAMPOS e COLUNAS
 * alinhados ao incluir campos no cadastro.
 */

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SITUACOES = { A: 'Aberta', E: 'Encerrada' };

const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
// Lotes do período: os da mesma empresa, ano e mês e os ligados à competência pelo código
const SQL = {
	LOTES: '(SELECT COUNT(*) FROM contabil_lote l WHERE l.LIG_ID_COMPETENCIA = cc.CODIGO OR (l.FILIAL = cc.FILIAL AND l.EXERCICIO = cc.EXERCICIO AND l.COMPETENCIA = cc.COMPETENCIA))',
	LANCAMENTOS: `(SELECT COUNT(*) FROM contabil_lote_mvto m JOIN contabil_lote l ON l.ID_LOTE = m.LIG_ID_LOTE
		WHERE l.FILIAL = cc.FILIAL AND m.EXERCICIO = cc.EXERCICIO AND m.COMPETENCIA = cc.COMPETENCIA)`,
	TEM_LOTES: "IF(EXISTS (SELECT 1 FROM contabil_lote l WHERE l.LIG_ID_COMPETENCIA = cc.CODIGO OR (l.FILIAL = cc.FILIAL AND l.EXERCICIO = cc.EXERCICIO AND l.COMPETENCIA = cc.COMPETENCIA)), 'S', 'N')",
	APURADA: "IF(cc.DATA_APURACAO_RESULTADO > '1900-01-01', 'S', 'N')",
	EMPRESA: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), NULLIF(TRIM(e.RAZAO_SOCIAL), ''))",
};

/** Campos do filtro avançado. */
function campos() {
	return {
		exercicio: { rotulo: 'Ano', grupo: 'Período', tipo: 'numero', sql: 'cc.EXERCICIO' },
		mes: { rotulo: 'Mês', grupo: 'Período', tipo: 'lista', sql: 'cc.COMPETENCIA' },
		filial: { rotulo: 'Empresa', grupo: 'Período', tipo: 'lista', sql: 'cc.FILIAL' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: 'cc.STATUS' },
		apurada: { rotulo: 'Resultado apurado', grupo: 'Situação', tipo: 'sn', sql: SQL.APURADA },
		data_apuracao: { rotulo: 'Data da apuração do resultado', grupo: 'Datas', tipo: 'data', sql: 'cc.DATA_APURACAO_RESULTADO' },
		data_encerramento: { rotulo: 'Data do encerramento', grupo: 'Datas', tipo: 'data', sql: 'cc.DATA_ENCERRAMENTO' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'cc.DATA_CADASTRO' },
		tem_lotes: { rotulo: 'Tem lotes contábeis', grupo: 'Movimento', tipo: 'sn', sql: SQL.TEM_LOTES },
		lotes: { rotulo: 'Quantidade de lotes', grupo: 'Movimento', tipo: 'numero', sql: SQL.LOTES },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cc.CODIGO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): periodo (mês/ano em destaque), empresa e situacao
 * (selo Aberta/Encerrada). Lotes e lançamentos são contados só quando a coluna é escolhida (sql).
 */
function colunas() {
	return {
		periodo: { rotulo: 'Competência', grupo: 'Período', tipo: 'periodo', fixa: true, padrao: true, dado: 'competencia', ordem: 'periodo' },
		empresa: { rotulo: 'Empresa', grupo: 'Período', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		data_apuracao: { rotulo: 'Apuração do resultado', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_apuracao', ordem: 'data_apuracao' },
		data_encerramento: { rotulo: 'Encerramento', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_encerramento', ordem: 'data_encerramento' },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_cadastro', ordem: 'data_cadastro' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		lotes: { rotulo: 'Lotes', grupo: 'Movimento', tipo: 'contagem', sql: SQL.LOTES },
		lancamentos: { rotulo: 'Lançamentos', grupo: 'Movimento', tipo: 'contagem', sql: SQL.LANCAMENTOS },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Abertas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Encerradas', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['E'] }] } },
	{ nome: 'Abertas com resultado apurado', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['A'] }, { campo: 'apurada', operador: 'sim' }] } },
	{ nome: 'Sem lotes contábeis', definicao: { op: 'E', itens: [{ campo: 'tem_lotes', operador: 'nao' }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Empresas que o usuário pode ver (Colaboradores > Liberação de filial), para os filtros e o cadastro. */
async function empresas(req) {
	const cond = await filiais.condicao(req, 'e.FILIAL');
	const linhas = await principal.query(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', COALESCE(${SQL.EMPRESA}, '')) texto
		FROM empresas e WHERE e.FILIAL > 0 ${cond} ORDER BY e.FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ valor: Number(l.valor), texto: String(l.texto || '').replace(/ - $/, '') }));
}

/** GET /competencia/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			filial: await empresas(req),
			mes: MESES.map((texto, i) => ({ valor: i + 1, texto })),
			situacao: Object.entries(SITUACOES).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de competências:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { MESES, SITUACOES, SQL, campos, colunas, permitido, catalogo, empresas, dataSql };
