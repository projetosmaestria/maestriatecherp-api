const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Contábil e Escrita > SPED > Indicador de benefício (controllers/contabil/
 * sped_beneficio.js). A listagem usa principal.sped_ajuste_beneficio com o apelido "b" (tabela única para todas as
 * empresas: o código do ajuste já traz a UF). Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

// IND_BENEFICIO (NT 2026.001, Guia Prático 3.2.4; comentário da tabela em scripts_banco/script_sped_ajuste_beneficio.sql)
const INDICADORES = {
	0: 'Não compõe o cálculo',
	1: 'Compõe a repercussão da alínea "a" do art. 385, V, da LC 214/2025',
	2: 'Compõe a repercussão da alínea "b" do art. 385, V, da LC 214/2025',
	3: 'Compõe a repercussão da alínea "c" do art. 385, V, da LC 214/2025',
	9: 'Compõe a repercussão não prevista nas alíneas do art. 385, V, da LC 214/2025',
};
// Tamanho do código: 8 = ajuste da apuração (E111, E220, 1921); 10 = ajuste do documento (C197, D197)
const TIPOS = { A: 'Ajuste da apuração (E111, E220, 1921)', D: 'Ajuste do documento (C197, D197)' };

const SQL = {
	UF: 'LEFT(b.COD_AJ, 2)',
	TIPO: "IF(CHAR_LENGTH(TRIM(b.COD_AJ)) = 10, 'D', 'A')",
	USUARIO: () => `(SELECT TRIM(v.APELIDO) FROM ${bancoEmpresa.banco('publico')}.cad_vend v WHERE v.CODIGO = b.LIG_ID_USUARIO LIMIT 1)`,
};

/** Campos do filtro avançado. */
function campos() {
	return {
		cod_aj: { rotulo: 'Código do ajuste', grupo: 'Ajuste', tipo: 'texto', sql: 'b.COD_AJ' },
		uf: { rotulo: 'UF (dois primeiros caracteres do código)', grupo: 'Ajuste', tipo: 'texto', sql: SQL.UF },
		tipo: { rotulo: 'Tipo do ajuste', grupo: 'Ajuste', tipo: 'lista', valorTexto: true, sql: SQL.TIPO },
		indicador: { rotulo: 'Indicador de benefício', grupo: 'Ajuste', tipo: 'lista', valorTexto: true, sql: 'b.IND_BENEFICIO' },
		descricao: { rotulo: 'Descrição', grupo: 'Ajuste', tipo: 'texto', sql: 'b.DESCRICAO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'b.DATA_ALTERACAO' },
	};
}

/* Colunas da grid. Tipos próprios (desenhados no front): ajuste (código em destaque com a descrição) e indicador (selo). */
function colunas() {
	return {
		cod_aj: { rotulo: 'Código do ajuste', grupo: 'Ajuste', tipo: 'ajuste', fixa: true, padrao: true, dado: 'cod_aj', ordem: 'cod_aj' },
		indicador: { rotulo: 'Indicador', grupo: 'Ajuste', tipo: 'indicador', padrao: true, dado: 'indicador', ordem: 'indicador' },
		tipo: { rotulo: 'Tipo', grupo: 'Ajuste', tipo: 'texto', padrao: true, dado: 'tipo_nome', ordem: 'tipo' },
		uf: { rotulo: 'UF', grupo: 'Ajuste', tipo: 'texto', padrao: true, dado: 'uf', ordem: 'uf' },
		descricao: { rotulo: 'Descrição', grupo: 'Ajuste', tipo: 'texto', dado: 'descricao', ordem: 'descricao' },
		data_alteracao: { rotulo: 'Alteração', grupo: 'Datas', tipo: 'data', padrao: true, dado: 'data_alteracao', ordem: 'data_alteracao' },
		usuario: { rotulo: 'Alterado por', grupo: 'Datas', tipo: 'texto', dado: 'usuario', ordem: 'usuario' },
	};
}

const ATALHOS = [
	{ nome: 'Compõem o cálculo (indicador diferente de 0)', definicao: { op: 'E', itens: [{ campo: 'indicador', operador: 'nao_em', valor: ['0'] }] } },
	{ nome: 'Ajustes da apuração (E111)', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['A'] }] } },
	{ nome: 'Ajustes do documento (C197)', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['D'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /contabil_sped_beneficio/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = {
			indicador: Object.entries(INDICADORES).map(([valor, texto]) => ({ valor, texto: `${valor} - ${texto}` })),
			tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros do indicador de benefício:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { INDICADORES, TIPOS, SQL, campos, colunas, permitido, catalogo, ATALHOS };
