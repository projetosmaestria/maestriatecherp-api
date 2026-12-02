const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Vendas > Cadastros > Composição de outras despesas acessórias
 * (services/vendas/composicao_despesa.js). A listagem usa comp_outras_desp com o apelido "d"; o uso vem de desp_fatur
 * (despesa e valor em cada faturamento) junto de cad_nf. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos.
 *
 * ctx (montado pelo service): situacao = o banco tem a coluna SITUACAO; filialNf = condição das empresas liberadas
 * (" AND nf.FILIAL IN (...)"), para os números de uso contarem só as notas que o usuário pode ver. Sem ctx (registro
 * das telas em grid_preferencia/filtro_salvo, que só leem rótulos e tipos), vale o banco atualizado e todas as empresas.
 */

const P = () => bancoEmpresa.banco('principal');
const TIPOS = { O: 'Outra', A: 'Aduaneira', I: 'IOF' };
const SITUACOES = { A: 'Ativa', I: 'Inativa' };

const situacaoSql = (ctx) => (ctx.situacao === false ? "'A'" : 'd.SITUACAO');
const uso = (ctx, expressao) => `(SELECT ${expressao} FROM ${P()}.desp_fatur df JOIN ${P()}.cad_nf nf ON nf.CODIGO = df.FATUR WHERE df.DESPESA = d.CODIGO${ctx.filialNf || ''})`;
const USOS = (ctx) => uso(ctx, 'COUNT(*)');
const ULTIMO_USO = (ctx) => uso(ctx, "NULLIF(MAX(nf.DATA_EMISSAO), '0000-00-00')");
const PRIMEIRO_USO = (ctx) => uso(ctx, "MIN(NULLIF(nf.DATA_EMISSAO, '0000-00-00'))");
const VALOR_TOTAL = (ctx) => uso(ctx, 'COALESCE(SUM(df.VALOR), 0)');

/** Campos do filtro avançado (todos os do cadastro e o uso em faturamentos). */
function campos(ctx = {}) {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'd.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'd.CODIGO' },
		tipo: {
			rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'd.TIPO',
			ajuda: 'Aduaneira: despesa aduaneira repartida entre os itens da nota. IOF: IOF da nota. Outra: só soma em outras despesas.',
		},
		ativa: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: `IF(${situacaoSql(ctx)} = 'I', 'N', 'S')` },
		usos: {
			rotulo: 'Faturamentos com a despesa', grupo: 'Uso', tipo: 'numero', sql: USOS(ctx),
			ajuda: 'Quantidade de faturamentos (das empresas liberadas a você) em que a despesa compõe as outras despesas.',
		},
		ultimo_uso: { rotulo: 'Data do último uso', grupo: 'Uso', tipo: 'data', sql: ULTIMO_USO(ctx) },
		primeiro_uso: { rotulo: 'Data do primeiro uso', grupo: 'Uso', tipo: 'data', sql: PRIMEIRO_USO(ctx) },
		valor_total: { rotulo: 'Valor total nos faturamentos', grupo: 'Uso', tipo: 'numero', unidade: 'R$', sql: VALOR_TOTAL(ctx) },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, despesa (descrição), tipo_despesa (selo do
 * tipo), situacao (selo Ativa/Inativa) e contagem ("Nenhum" quando zero).
 */
function colunas(ctx = {}) {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Despesa', grupo: 'Identificação', tipo: 'despesa', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_despesa', padrao: true, dado: 'tipo', ordem: 'tipo' },
		usos: { rotulo: 'Faturamentos', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: USOS(ctx) },
		ultimo_uso: { rotulo: 'Último uso', grupo: 'Uso', tipo: 'data', padrao: true, sql: ULTIMO_USO(ctx) },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		primeiro_uso: { rotulo: 'Primeiro uso', grupo: 'Uso', tipo: 'data', sql: PRIMEIRO_USO(ctx) },
		valor_total: { rotulo: 'Valor nos faturamentos', grupo: 'Uso', tipo: 'moeda', sql: VALOR_TOTAL(ctx) },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Aduaneiras', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['A'], rotulos: { A: 'Aduaneira' } }] } },
	{ nome: 'Nunca usadas em faturamentos', definicao: { op: 'E', itens: [{ campo: 'usos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Sem uso no último ano', definicao: { op: 'OU', itens: [{ campo: 'usos', operador: 'igual', valor: 0 }, { campo: 'ultimo_uso', operador: 'mais_de_dias', valor: 365 }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

const doMapa = (m) => Object.entries(m).map(([valor, texto]) => ({ valor, texto }));

/** GET /composicao_despesa/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const opcoes = { tipo: doMapa(TIPOS) };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da composição de outras despesas:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ATALHOS, TIPOS, SITUACOES };
