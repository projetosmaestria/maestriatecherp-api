const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Financeiro > Cadastros > Centros de custo
 * (controllers/financeiro/centro_custo.js). A listagem usa o Sequelize sobre principal.centro_custo (apelido "centro_custo").
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 *
 * Os números de movimento (contas a pagar/receber, compras, notas) seguem as empresas liberadas para o usuário:
 * campos() e colunas() recebem a condição de filiais_usuario (ex.: ' AND x.FILIAL IN (1,3)'), sempre sobre o apelido "x".
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PRI = () => bancoEmpresa.banco('principal');
const sn = (coluna) => `IF(${coluna} = 'N', 'N', 'S')`;
const NAO_PAGO = "(x.DATA_PGTO IS NULL OR x.DATA_PGTO <= '1900-01-01')";

// Subconsultas de movimento do centro de custo (a coluna DEPART do desktop guarda o centro de custo)
const MOV = {
	pagar: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_pagar x WHERE x.DEPART = centro_custo.CODIGO${f})`,
	receber: (f) => `(SELECT COUNT(*) FROM ${FIN()}.ct_receb x WHERE x.DEPART = centro_custo.CODIGO${f})`,
	pagarAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_pagar x WHERE x.DEPART = centro_custo.CODIGO AND ${NAO_PAGO}${f})`,
	receberAberto: (f) => `(SELECT COALESCE(SUM(x.VALOR), 0) FROM ${FIN()}.ct_receb x WHERE x.DEPART = centro_custo.CODIGO AND ${NAO_PAGO}${f})`,
	ultimo: (f) => `GREATEST(
		COALESCE((SELECT MAX(x.DATA_LANCAMENTO) FROM ${FIN()}.ct_pagar x WHERE x.DEPART = centro_custo.CODIGO AND x.DATA_LANCAMENTO > '1900-01-01'${f}), '1900-01-01'),
		COALESCE((SELECT MAX(x.DATA_LANCAMENTO) FROM ${FIN()}.ct_receb x WHERE x.DEPART = centro_custo.CODIGO AND x.DATA_LANCAMENTO > '1900-01-01'${f}), '1900-01-01'))`,
	compras: (f) => `(SELECT COUNT(*) FROM ${PRI()}.cad_comp x WHERE x.DEPART = centro_custo.CODIGO${f})`,
	notas: (f) => `(SELECT COUNT(*) FROM ${PRI()}.cad_nf x WHERE x.DEPART = centro_custo.CODIGO${f})`,
};
const ultimoLancamento = (f) => `NULLIF(${MOV.ultimo(f)}, '1900-01-01')`;

/** Campos do filtro avançado. f: condição das empresas liberadas sobre o apelido "x". */
function campos(f = '') {
	return {
		// Identificação
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'centro_custo.CODIGO' },
		nome: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'centro_custo.NOME' },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: sn('centro_custo.ATIVO') },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: "NULLIF(centro_custo.DATA_CADASTRO, '0000-00-00')" },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Identificação', tipo: 'data', sql: "NULLIF(centro_custo.DATA_ALTERACAO, '0000-00-00')" },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: 'CAST(NULLIF(centro_custo.PROJURIS_ID, 0) AS CHAR)', ajuda: 'Unidade (nível 1) do ProJuris ligada ao centro de custo. Vazio: sem vínculo.' },

		// Movimento (só das empresas liberadas para o usuário)
		lancamentos: { rotulo: 'Lançamentos (contas a pagar e a receber)', grupo: 'Movimento', tipo: 'numero', sql: `(${MOV.pagar(f)} + ${MOV.receber(f)})`, ajuda: 'Quantidade de contas a pagar e a receber com este centro de custo, nas empresas liberadas para você.' },
		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: MOV.pagar(f) },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: MOV.receber(f) },
		pagar_aberto: { rotulo: 'Valor a pagar em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.pagarAberto(f) },
		receber_aberto: { rotulo: 'Valor a receber em aberto', grupo: 'Movimento', tipo: 'numero', unidade: 'R$', sql: MOV.receberAberto(f) },
		ultimo_lancamento: { rotulo: 'Último lançamento (pagar ou receber)', grupo: 'Movimento', tipo: 'data', sql: ultimoLancamento(f) },
		qtd_compras: { rotulo: 'Compras', grupo: 'Movimento', tipo: 'numero', sql: MOV.compras(f) },
		qtd_notas: { rotulo: 'Notas fiscais', grupo: 'Movimento', tipo: 'numero', sql: MOV.notas(f) },
	};
}

/*
 * Colunas da grid: as padrão são as da listagem original. Tipos próprios da tela (desenhados no front): centro e situacao.
 */
function colunas(f = '') {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		centro: { rotulo: 'Centro de custo', grupo: 'Identificação', tipo: 'centro', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		qtd_lancamentos: { rotulo: 'Lançamentos', grupo: 'Movimento', tipo: 'numero', padrao: true, dado: 'qtd_lancamentos', ordem: 'qtd_lancamentos' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		qtd_pagar: { rotulo: 'Contas a pagar', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.pagar(f)}, 0)` },
		qtd_receber: { rotulo: 'Contas a receber', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.receber(f)}, 0)` },
		pagar_aberto: { rotulo: 'A pagar em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.pagarAberto(f)}, 0)` },
		receber_aberto: { rotulo: 'A receber em aberto', grupo: 'Movimento', tipo: 'moeda', sql: `NULLIF(${MOV.receberAberto(f)}, 0)` },
		ultimo_lancamento: { rotulo: 'Último lançamento', grupo: 'Movimento', tipo: 'data', sql: ultimoLancamento(f) },
		qtd_compras: { rotulo: 'Compras', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.compras(f)}, 0)` },
		qtd_notas: { rotulo: 'Notas fiscais', grupo: 'Movimento', tipo: 'numero', sql: `NULLIF(${MOV.notas(f)}, 0)` },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Identificação', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: 'NULLIF(centro_custo.PROJURIS_ID, 0)' },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Sem lançamentos', definicao: { op: 'E', itens: [{ campo: 'lancamentos', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com contas a pagar em aberto', definicao: { op: 'E', itens: [{ campo: 'pagar_aberto', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com contas a receber em aberto', definicao: { op: 'E', itens: [{ campo: 'receber_aberto', operador: 'maior', valor: 0 }] } },
	{
		nome: 'Ativos sem lançamento há mais de 1 ano',
		definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { op: 'OU', itens: [{ campo: 'ultimo_lancamento', operador: 'vazio' }, { campo: 'ultimo_lancamento', operador: 'mais_de_dias', valor: 365 }] }] },
	},
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem para quem consulta a tela, menos o código no ProJuris sem a integração ligada (utils/projuris_campo.js). */
async function permitido(req) {
	return require('../../utils/projuris_campo').permitido(req);
}

/** GET /centro_custo/filtros — campos, operadores e filtros prontos. */
async function catalogo(req, res) {
	try {
		res.json({ campos: catalogoPublico(campos(), await permitido(req)), atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de centros de custo:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo };
