const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametros = require('../../utils/parametros_cliente');
const { TIPOS: TIPOS_PRODUTO } = require('../../utils/produto_tipos');
const { MOVIMENTOS_POR_TIPO } = require('../../services/estoque/planilha_estoque');

/*
 * Filtro avançado e colunas da grid de Compras > Estoque > Relatórios > Planilha do estoque geral
 * (controllers/compra/planilha_estoque.js; desktop VENDAS/RelEstoqueGeral.pas).
 *
 * Os estoques, movimentos e vendas só existem depois do cálculo, então o filtro avançado é aplicado em memória
 * (utils/filtro_avancado_memoria.js): cada campo tem `valor(registro)` sobre a linha já montada. O `sql` é só um rótulo
 * exigido por compilar(): nada do que vem da tela vira SQL.
 * Mantenha CAMPOS e COLUNAS alinhados com os campos devolvidos por montarLinha() no controller.
 */

const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 009 - Cadastro > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';
// Aba Venda e Faturamento > Estoque > Relatórios > 061 - Planilha do estoque geral
const PERMISSAO_CONSULTAR = '061.01';

const calc = (chave) => ({ sql: `calc.${chave}`, valor: (r) => r[chave] });

/** Nomes de Identificação 1 e 2 (parâmetros do sistema) e de marca (empresa de livraria = Editora/Marca). */
async function rotulos() {
	const [s, livro] = await Promise.all([parametros.sistema().catch(() => ({})), parametros.livraria().catch(() => false)]);
	const t = (v) => String(v ?? '').trim();
	return {
		id1: t(s && s.DESCRICAO_IDENTIFICACAO_1) || 'Identificação 1',
		id2: t(s && s.DESCRICAO_IDENTIFICACAO_2) || 'Identificação 2',
		marca: livro ? 'Editora/Marca' : 'Marca',
	};
}
const PADRAO_ROTULOS = { id1: 'Identificação 1', id2: 'Identificação 2', marca: 'Marca' };

/** Campos do filtro avançado (cadastro do produto, estoques, movimentos, valores e vendas). */
function campos(r = PADRAO_ROTULOS) {
	const custo = { permissao: PERMISSAO_CUSTOS };
	return {
		// Produto
		codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', ...calc('produto') },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', ...calc('descricao') },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', ...calc('codigo_barras') },
		identificacao_1: { rotulo: r.id1, grupo: 'Produto', tipo: 'texto', ...calc('identificacao_1') },
		identificacao_2: { rotulo: r.id2, grupo: 'Produto', tipo: 'texto', ...calc('identificacao_2') },
		ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', ...calc('ativo') },
		foto: { rotulo: 'Possui foto', grupo: 'Produto', tipo: 'sn', ...calc('foto') },
		tipo_produto: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'lista', ...calc('tipo') },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'lista', ...calc('grupo'), semValor: 'grupo = 0' },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'lista', valorTexto: true, sql: 'calc.subgrupo', valor: (x) => (x.subgrupo ? `${x.grupo}:${x.subgrupo}` : '') },
		marca: { rotulo: r.marca, grupo: 'Produto', tipo: 'lista', ...calc('marca'), semValor: 'marca = 0' },
		categoria: { rotulo: 'Categoria', grupo: 'Produto', tipo: 'lista', ...calc('categoria'), semValor: 'categoria = 0' },
		ultimo_fornecedor: { rotulo: 'Fornecedor da última compra', grupo: 'Produto', tipo: 'lista', ...calc('ult_fornecedor'), busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		ncm: { rotulo: 'NCM', grupo: 'Produto', tipo: 'texto', ajuda: 'Com ou sem pontos; "começa com 3208" pega o capítulo inteiro.', sql: 'calc.ncm', valor: (x) => String(x.ncm || '').replace(/\D/g, '') },
		cest: { rotulo: 'CEST', grupo: 'Produto', tipo: 'texto', ...calc('cest') },
		ult_compra: { rotulo: 'Data da última compra', grupo: 'Produto', tipo: 'data', ...calc('ult_compra') },
		data_cadastro: { rotulo: 'Data de cadastro do produto', grupo: 'Produto', tipo: 'data', ...calc('data_cadastro') },
		local: { rotulo: 'Local do produto no setor (com um setor)', grupo: 'Produto', tipo: 'texto', ...calc('local') },
		peso_unitario: { rotulo: 'Peso unitário', grupo: 'Produto', tipo: 'numero', ...calc('peso_unitario') },

		// Estoque
		estoque_atual: { rotulo: 'Estoque atual', grupo: 'Estoque', tipo: 'numero', ...calc('estoque_atual') },
		estoque_geral: { rotulo: 'Estoque geral (todos os setores)', grupo: 'Estoque', tipo: 'numero', ...calc('estoque_geral') },
		estoque_real: { rotulo: 'Estoque real', grupo: 'Estoque', tipo: 'numero', ...calc('estoque_real') },
		estoque_inventario: { rotulo: 'Estoque inventariado', grupo: 'Estoque', tipo: 'numero', ...calc('estoque_inventario') },
		a_receber: { rotulo: 'A receber de compras', grupo: 'Estoque', tipo: 'numero', ...calc('a_receber') },
		pedidos_venda: { rotulo: 'Em pedidos de venda', grupo: 'Estoque', tipo: 'numero', ...calc('pedidos_venda') },
		geral_menos_vendas: { rotulo: 'Estoque geral − pedidos de venda', grupo: 'Estoque', tipo: 'numero', ...calc('geral_menos_vendas') },
		saldo_mais_compras: { rotulo: 'Saldo + a receber de compras', grupo: 'Estoque', tipo: 'numero', ...calc('saldo_mais_compras') },
		estoque_min: { rotulo: 'Estoque mínimo', grupo: 'Estoque', tipo: 'numero', ...calc('estoque_min') },
		peso_estoque: { rotulo: 'Peso do estoque atual', grupo: 'Estoque', tipo: 'numero', ...calc('peso_estoque') },

		// Movimentos do período
		saldo_anterior: { rotulo: 'Saldo anterior (antes do período)', grupo: 'Movimentos do período', tipo: 'numero', ...calc('saldo_anterior') },
		entradas: { rotulo: 'Entradas no período', grupo: 'Movimentos do período', tipo: 'numero', ...calc('entradas') },
		saidas: { rotulo: 'Saídas no período', grupo: 'Movimentos do período', tipo: 'numero', ...calc('saidas') },
		saldo_periodo: { rotulo: 'Saldo no fim do período', grupo: 'Movimentos do período', tipo: 'numero', ...calc('saldo_periodo') },
		movimentou: { rotulo: 'Teve movimento no período', grupo: 'Movimentos do período', tipo: 'sn', ...calc('movimentou') },

		// Movimentos do período por tipo (entradas − saídas; o antigo relatório 056)
		...Object.fromEntries(Object.entries(MOVIMENTOS_POR_TIPO).map(([k, t]) => [k, {
			rotulo: `${t.rotulo} no período (entradas − saídas)`, grupo: 'Movimentos por tipo', tipo: 'numero', ...calc(k),
		}])),

		// Valores
		preco: { rotulo: 'Preço da tabela', grupo: 'Valores', tipo: 'numero', ...calc('preco') },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Valores', tipo: 'numero', ...custo, ...calc('custo_medio') },
		ult_custo: { rotulo: 'Último custo', grupo: 'Valores', tipo: 'numero', ...custo, ...calc('ult_custo') },
		valor_preco: { rotulo: 'Estoque atual × preço', grupo: 'Valores', tipo: 'numero', ...calc('valor_preco') },
		valor_ultimo_custo: { rotulo: 'Estoque atual × último custo', grupo: 'Valores', tipo: 'numero', ...custo, ...calc('valor_ultimo_custo') },
		valor_custo_medio: { rotulo: 'Estoque atual × custo médio', grupo: 'Valores', tipo: 'numero', ...custo, ...calc('valor_custo_medio') },
		valor_custo_medio_real: { rotulo: 'Estoque real × custo médio', grupo: 'Valores', tipo: 'numero', ...custo, ...calc('valor_custo_medio_real') },

		// Vendas do período
		venda_quantidade: { rotulo: 'Quantidade vendida', grupo: 'Vendas do período', tipo: 'numero', ...calc('venda_quantidade') },
		venda_liquida: { rotulo: 'Venda líquida (R$)', grupo: 'Vendas do período', tipo: 'numero', ...calc('venda_liquida') },
		venda_custo: { rotulo: 'Custo das vendas (R$)', grupo: 'Vendas do período', tipo: 'numero', ...custo, ...calc('venda_custo') },
		lucro_bruto: { rotulo: 'Lucro bruto (R$)', grupo: 'Vendas do período', tipo: 'numero', ...custo, ...calc('lucro_bruto') },
		lbc_perc: { rotulo: '% LBC (sobre o custo)', grupo: 'Vendas do período', tipo: 'numero', ...custo, ...calc('lbc_perc') },
		lbv_perc: { rotulo: '% LBV (sobre a venda)', grupo: 'Vendas do período', tipo: 'numero', ...custo, ...calc('lbv_perc') },
	};
}

/*
 * Colunas da grid (cada linha = um produto). Tipo próprio da tela: produto_planilha (nome + códigos). Todas com
 * `dado` (a listagem devolve tudo) e ordenáveis pelo próprio campo. O padrão segue as colunas marcadas de início no
 * desktop (código, descrição, unidade, estoque atual, geral e real).
 */
function colunas(r = PADRAO_ROTULOS) {
	const c = (rotulo, grupo, tipo, dado, extra = {}) => ({ rotulo, grupo, tipo, dado, ordem: dado, ...extra });
	const custo = { permissao: PERMISSAO_CUSTOS };
	return {
		produto: { rotulo: 'Produto', tipo: 'produto_planilha', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		unidade: { rotulo: 'Un.', grupo: 'Produto', tipo: 'texto', padrao: true, dado: 'unidade', ordem: false },
		estoque_atual: c('Estoque atual', 'Estoque', 'quantidade', 'estoque_atual', { padrao: true }),
		estoque_geral: c('Estoque geral', 'Estoque', 'quantidade', 'estoque_geral', { padrao: true }),
		estoque_real: c('Estoque real', 'Estoque', 'quantidade', 'estoque_real', { padrao: true }),
		situacao: { rotulo: 'Situação do estoque', grupo: 'Estoque', tipo: 'situacao_estoque', padrao: true, dado: 'situacao_atual', ordem: 'situacao_atual' },
		estoque_inventario: c('Estoque inventariado', 'Estoque', 'quantidade', 'estoque_inventario'),
		a_receber: c('A receber (compras)', 'Estoque', 'quantidade', 'a_receber'),
		pedidos_venda: c('Em pedidos de venda', 'Estoque', 'quantidade', 'pedidos_venda'),
		geral_menos_vendas: c('Geral − pedidos de venda', 'Estoque', 'quantidade', 'geral_menos_vendas'),
		saldo_mais_compras: c('Saldo + compras', 'Estoque', 'quantidade', 'saldo_mais_compras'),
		estoque_min: c('Estoque mínimo', 'Estoque', 'quantidade', 'estoque_min'),
		peso_unitario: c('Peso unitário', 'Estoque', 'quantidade', 'peso_unitario'),
		peso_estoque: c('Peso do estoque atual', 'Estoque', 'quantidade', 'peso_estoque'),

		saldo_anterior: c('Saldo anterior', 'Movimentos do período', 'quantidade', 'saldo_anterior'),
		entradas: c('Entradas', 'Movimentos do período', 'quantidade', 'entradas'),
		saidas: c('Saídas', 'Movimentos do período', 'quantidade', 'saidas'),
		saldo_periodo: c('Saldo (ant. + ent. − saí.)', 'Movimentos do período', 'quantidade', 'saldo_periodo'),
		...Object.fromEntries(Object.entries(MOVIMENTOS_POR_TIPO).map(([k, t]) => [k, c(t.rotulo, 'Movimentos por tipo', 'quantidade', k)])),

		preco: c('Preço da tabela', 'Valores', 'moeda', 'preco'),
		custo_medio: c('Custo médio', 'Valores', 'moeda', 'custo_medio', custo),
		ult_custo: c('Último custo', 'Valores', 'moeda', 'ult_custo', custo),
		valor_preco: c('Total pelo preço', 'Valores', 'moeda', 'valor_preco'),
		valor_ultimo_custo: c('Total pelo último custo', 'Valores', 'moeda', 'valor_ultimo_custo', custo),
		valor_custo_medio: c('Total pelo custo médio', 'Valores', 'moeda', 'valor_custo_medio', custo),
		valor_custo_medio_real: c('Custo médio × estoque real', 'Valores', 'moeda', 'valor_custo_medio_real', custo),

		venda_quantidade: c('Quantidade vendida', 'Vendas do período', 'quantidade', 'venda_quantidade'),
		venda_liquida: c('Venda líquida', 'Vendas do período', 'moeda', 'venda_liquida'),
		venda_custo: c('Custo das vendas', 'Vendas do período', 'moeda', 'venda_custo', custo),
		lucro_bruto: c('Lucro bruto', 'Vendas do período', 'moeda', 'lucro_bruto', custo),
		lbc_perc: c('% LBC', 'Vendas do período', 'percentual', 'lbc_perc', custo),
		lbv_perc: c('% LBV', 'Vendas do período', 'percentual', 'lbv_perc', custo),

		codigo: c('Código do produto', 'Produto', 'numero', 'produto'),
		codigo_barras: c('Código de barras', 'Produto', 'texto', 'codigo_barras'),
		identificacao_1: c(r.id1, 'Produto', 'texto', 'identificacao_1'),
		identificacao_2: c(r.id2, 'Produto', 'texto', 'identificacao_2'),
		ncm: c('NCM', 'Produto', 'texto', 'ncm'),
		cest: c('CEST', 'Produto', 'texto', 'cest'),
		ativo: c('Ativo', 'Produto', 'sn', 'ativo'),
		tipo_produto: c('Tipo do produto', 'Produto', 'texto', 'tipo_nome'),
		grupo: c('Grupo', 'Produto', 'texto', 'grupo_nome'),
		subgrupo: c('Subgrupo', 'Produto', 'texto', 'subgrupo_nome'),
		marca: c(r.marca, 'Produto', 'texto', 'marca_nome'),
		categoria: c('Categoria', 'Produto', 'texto', 'categoria_nome'),
		ult_fornecedor: c('Fornecedor (último)', 'Produto', 'texto', 'ult_fornecedor_nome'),
		ult_compra: c('Última compra', 'Produto', 'data', 'ult_compra'),
		setor: { rotulo: 'Setor (com um setor)', grupo: 'Produto', tipo: 'texto', dado: 'setor_nome', ordem: false },
		local: c('Local (com um setor)', 'Produto', 'texto', 'local'),
	};
}

const colunasComRotulos = async () => colunas(await rotulos());

/** Campos de ordenação permitidos (os `ordem` do catálogo). */
const ORDENS = () => new Set(Object.values(colunas()).map((c) => c.ordem).filter(Boolean));

// Filtros prontos
const ATALHOS = [
	{ nome: 'Estoque atual negativo', definicao: { op: 'E', itens: [{ campo: 'estoque_atual', operador: 'menor', valor: 0 }] } },
	{ nome: 'Estoque real negativo', definicao: { op: 'E', itens: [{ campo: 'estoque_real', operador: 'menor', valor: 0 }] } },
	{ nome: 'Com pedidos de venda e sem estoque', definicao: { op: 'E', itens: [{ campo: 'pedidos_venda', operador: 'maior', valor: 0 }, { campo: 'estoque_atual', operador: 'menor_igual', valor: 0 }] } },
	{ nome: 'Com estoque e sem movimento no período', definicao: { op: 'E', itens: [{ campo: 'estoque_atual', operador: 'maior', valor: 0 }, { campo: 'movimentou', operador: 'nao' }] } },
	{ nome: 'Sem foto', definicao: { op: 'E', itens: [{ campo: 'foto', operador: 'nao' }] } },
];

/** Colunas e campos com permissão própria (custos exigem 009.11). */
async function permitido(req) {
	const custos = req ? await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId) : false;
	return (chave, c) => !c.permissao || (c.permissao === PERMISSAO_CUSTOS && custos);
}

/** Listas usadas pelo catálogo e pelos filtros da tela (grupo, subgrupo, marca, categoria, tipo). */
async function listas() {
	const [grupos, subgrupos, marcas, categorias] = await Promise.all([
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${PUB}.cad_pgru ORDER BY NOME`).catch(() => []),
		consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
			FROM ${PUB}.subgrupos s JOIN ${PUB}.cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${PUB}.cad_categ ORDER BY DESCRICAO`).catch(() => []),
	]);
	return {
		grupo: grupos, subgrupo: subgrupos, marca: marcas, categoria: categorias,
		tipo_produto: Object.entries(TIPOS_PRODUTO).map(([valor, texto]) => ({ valor: Number(valor), texto })),
	};
}

/** GET /planilha_estoque/filtros — campos, operadores, opções das listas e filtros prontos (061.01). */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar a planilha do estoque geral (061.01).' });
		const [r, opcoes, pode] = await Promise.all([rotulos(), listas(), permitido(req)]);
		const lista = catalogoPublico(campos(r), pode)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da planilha do estoque geral:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, colunasComRotulos, rotulos, permitido, catalogo, listas, ORDENS, ATALHOS, PERMISSAO_CUSTOS, PERMISSAO_CONSULTAR };
