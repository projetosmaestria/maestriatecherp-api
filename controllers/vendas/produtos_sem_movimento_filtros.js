const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametros = require('../../utils/parametros_cliente');
const psm = require('../../services/vendas/produtos_sem_movimento');

/*
 * Filtro avançado e colunas da grid de Vendas > Relatórios gerenciais > Produtos sem movimentação
 * (controllers/vendas/produtos_sem_movimento.js).
 *
 * Os números (saldo anterior, vendas, giro...) só existem depois do cálculo, então o filtro avançado é aplicado em
 * memória (utils/filtro_avancado_memoria.js): cada campo tem `valor(registro)` sobre a linha já montada. O `sql` dos
 * campos é só um rótulo exigido por compilar(): nada do que vem da tela vira SQL.
 * Mantenha CAMPOS e COLUNAS alinhados com os campos devolvidos por montarLinha() no controller.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 009 - Cadastro > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';
// Aba Venda e Faturamento > Relatório Gerencial > 1044 - Relatório de produtos sem movimentação
const PERMISSAO_CONSULTAR = '1044.01';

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

/** Campos do filtro avançado (cadastro do produto e números do relatório). */
function campos(r = PADRAO_ROTULOS) {
	return {
		// Produto
		codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', ...calc('produto') },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', ...calc('descricao') },
		identificacao_1: { rotulo: r.id1, grupo: 'Produto', tipo: 'texto', ...calc('identificacao_1') },
		identificacao_2: { rotulo: r.id2, grupo: 'Produto', tipo: 'texto', ...calc('identificacao_2') },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', ...calc('codigo_barras') },
		ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', ...calc('ativo') },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'lista', ...calc('grupo'), semValor: 'grupo = 0' },
		// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo" (como em Produtos)
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'lista', valorTexto: true, sql: 'calc.subgrupo', valor: (x) => (x.subgrupo ? `${x.grupo}:${x.subgrupo}` : '') },
		marca: { rotulo: r.marca, grupo: 'Produto', tipo: 'lista', ...calc('marca'), semValor: 'marca = 0' },
		ultimo_fornecedor: { rotulo: 'Último fornecedor', grupo: 'Produto', tipo: 'lista', ...calc('ult_fornecedor'), busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		data_cadastro: { rotulo: 'Data de cadastro do produto', grupo: 'Produto', tipo: 'data', ...calc('data_cadastro') },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Produto', tipo: 'numero', permissao: PERMISSAO_CUSTOS, ...calc('custo_medio') },
		ult_custo: { rotulo: 'Último custo', grupo: 'Produto', tipo: 'numero', permissao: PERMISSAO_CUSTOS, ...calc('ult_custo') },

		// Números do período
		estoque: { rotulo: 'Estoque atual', grupo: 'Movimento', tipo: 'numero', ...calc('estoque') },
		anterior: { rotulo: 'Estoque anterior (início do período)', grupo: 'Movimento', tipo: 'numero', ...calc('anterior') },
		compras: { rotulo: 'Compras no período', grupo: 'Movimento', tipo: 'numero', ...calc('compras') },
		vendas: { rotulo: 'Vendas no período', grupo: 'Movimento', tipo: 'numero', ...calc('vendas') },
		outras_saidas: { rotulo: 'Outras saídas no período', grupo: 'Movimento', tipo: 'numero', ...calc('outras_saidas') },
		giro: { rotulo: '% de giro', grupo: 'Movimento', tipo: 'numero', ...calc('giro') },
		ult_compra: { rotulo: 'Data da última compra', grupo: 'Movimento', tipo: 'data', ...calc('ult_compra') },
		ult_venda: { rotulo: 'Data da última venda', grupo: 'Movimento', tipo: 'data', ...calc('ult_venda') },
		dias_sem_venda: { rotulo: 'Dias sem venda', grupo: 'Movimento', tipo: 'numero', ...calc('dias_sem_venda') },
		valor_parado: { rotulo: 'Valor parado (estoque × custo médio)', grupo: 'Movimento', tipo: 'numero', permissao: PERMISSAO_CUSTOS, ...calc('valor_parado') },
	};
}

/*
 * Colunas da grid. Tipo próprio da tela (desenhado no front): produto_sem_movimento. Todas com `dado` (a listagem
 * devolve tudo) e ordenáveis pelo próprio campo.
 */
function colunas(r = PADRAO_ROTULOS) {
	return {
		produto: { rotulo: 'Produto', tipo: 'produto_sem_movimento', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		unidade: { rotulo: 'Un.', grupo: 'Produto', tipo: 'texto', padrao: true, dado: 'unidade', ordem: false },
		estoque: { rotulo: 'Estoque atual', grupo: 'Movimento', tipo: 'quantidade', fixa: true, padrao: true, dado: 'estoque', ordem: 'estoque' },
		anterior: { rotulo: 'Estoque anterior', grupo: 'Movimento', tipo: 'quantidade', padrao: true, dado: 'anterior', ordem: 'anterior' },
		compras: { rotulo: 'Compras', grupo: 'Movimento', tipo: 'quantidade', padrao: true, dado: 'compras', ordem: 'compras' },
		vendas: { rotulo: 'Vendas', grupo: 'Movimento', tipo: 'quantidade', padrao: true, dado: 'vendas', ordem: 'vendas' },
		giro: { rotulo: '% Giro', grupo: 'Movimento', tipo: 'percentual', fixa: true, padrao: true, dado: 'giro', ordem: 'giro' },
		ult_compra: { rotulo: 'Última compra', grupo: 'Movimento', tipo: 'data', padrao: true, dado: 'ult_compra', ordem: 'ult_compra' },
		ult_venda: { rotulo: 'Última venda', grupo: 'Movimento', tipo: 'data', padrao: true, dado: 'ult_venda', ordem: 'ult_venda' },
		dias_sem_venda: { rotulo: 'Dias sem venda', grupo: 'Movimento', tipo: 'numero', padrao: true, dado: 'dias_sem_venda', ordem: 'dias_sem_venda' },
		valor_parado: { rotulo: 'Valor parado', grupo: 'Movimento', tipo: 'moeda', padrao: true, permissao: PERMISSAO_CUSTOS, dado: 'valor_parado', ordem: 'valor_parado' },

		outras_saidas: { rotulo: 'Outras saídas', grupo: 'Movimento', tipo: 'quantidade', dado: 'outras_saidas', ordem: 'outras_saidas' },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Produto', tipo: 'moeda', permissao: PERMISSAO_CUSTOS, dado: 'custo_medio', ordem: 'custo_medio' },
		ult_custo: { rotulo: 'Último custo', grupo: 'Produto', tipo: 'moeda', permissao: PERMISSAO_CUSTOS, dado: 'ult_custo', ordem: 'ult_custo' },
		codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', dado: 'produto', ordem: 'produto' },
		identificacao_1: { rotulo: r.id1, grupo: 'Produto', tipo: 'texto', dado: 'identificacao_1', ordem: 'identificacao_1' },
		identificacao_2: { rotulo: r.id2, grupo: 'Produto', tipo: 'texto', dado: 'identificacao_2', ordem: 'identificacao_2' },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', dado: 'codigo_barras', ordem: 'codigo_barras' },
		marca: { rotulo: r.marca, grupo: 'Produto', tipo: 'texto', dado: 'marca_nome', ordem: 'marca_nome' },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo_nome' },
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'texto', dado: 'subgrupo_nome', ordem: 'subgrupo_nome' },
		ult_fornecedor: { rotulo: 'Último fornecedor', grupo: 'Produto', tipo: 'texto', dado: 'ult_fornecedor_nome', ordem: 'ult_fornecedor_nome' },
		ativo: { rotulo: 'Ativo', grupo: 'Produto', tipo: 'sn', dado: 'ativo', ordem: 'ativo' },
	};
}

/** Catálogo de colunas com os nomes dos parâmetros (para GET /grid_preferencia/produtos_sem_movimento). */
const colunasComRotulos = async () => colunas(await rotulos());

/** Campos de ordenação permitidos (os `ordem` do catálogo). */
const ORDENS = () => new Set(Object.values(colunas()).map((c) => c.ordem).filter(Boolean));

// Filtros prontos
const ATALHOS = [
	{ nome: 'Nenhuma venda no período', definicao: { op: 'E', itens: [{ campo: 'vendas', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com estoque e sem venda há mais de 90 dias', definicao: { op: 'E', itens: [{ campo: 'estoque', operador: 'maior', valor: 0 }, { campo: 'dias_sem_venda', operador: 'maior', valor: 90 }] } },
	{ nome: 'Nunca vendido', definicao: { op: 'E', itens: [{ campo: 'ult_venda', operador: 'vazio' }] } },
	{ nome: 'Comprado no período e sem venda', definicao: { op: 'E', itens: [{ campo: 'compras', operador: 'maior', valor: 0 }, { campo: 'vendas', operador: 'igual', valor: 0 }] } },
];

/** Colunas e campos com permissão própria (custos exigem 009.11). */
async function permitido(req) {
	const custos = req ? await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId) : false;
	return (chave, c) => !c.permissao || (c.permissao === PERMISSAO_CUSTOS && custos);
}

/** GET /produtos_sem_movimento/filtros — campos, operadores, opções das listas e filtros prontos (1044.01). */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar o relatório de produtos sem movimentação (1044.01).' });
		const pub = `${P()}_publico`;
		const [r, grupos, subgrupos, marcas] = await Promise.all([
			rotulos(),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
				FROM ${pub}.subgrupos s JOIN ${pub}.cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = { grupo: grupos, subgrupo: subgrupos, marca: marcas };
		const pode = await permitido(req);
		const lista = catalogoPublico(campos(r), pode)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos produtos sem movimentação:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, colunasComRotulos, rotulos, permitido, catalogo, ORDENS, ATALHOS, PERMISSAO_CUSTOS, PERMISSAO_CONSULTAR, AGRUPAMENTOS: psm.AGRUPAMENTOS };
