const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { empresaDoLogin } = require('../../utils/parametros_cliente');

/*
 * Filtro avançado e colunas da grid de Vendas > Relatórios gerenciais > Pedidos por produto
 * (controllers/vendas/pedidos_produto.js; no desktop, PedidosProduto.pas, permissão 026).
 * A listagem é SQL sobre principal.pro_orca (apelido "po") com o pedido/orçamento (c = cad_orca), o produto (p),
 * o cliente (cl), o vendedor (v), a transportadora (t), a empresa (e), o grupo (g) e a marca (m) do produto e o último
 * fornecedor do produto (uf). O filtro avançado vale para as duas visões (itens e por produto): ele filtra os itens
 * antes de somar.
 *
 * Quantidades: na visão "itens" a quantidade é a da unidade vendida (a do valor unitário); na visão "por produto" é
 * convertida para a unidade do estoque (× FATOR_QTDE), como o desktop, para poder somar itens vendidos em unidades
 * diferentes. "Saldo a atender" = quantidade − quantidade já movimentada, só nos pedidos/orçamentos em aberto
 * (EA, AI, AP, FP); nos faturados, baixados, reprovados e cancelados é zero.
 *
 * Mantenha CAMPOS e as duas listas de COLUNAS alinhados ao incluir campos na tela.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const SITUACOES = {
	EA: 'Em aberto', RE: 'Reprovado', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Faturado',
	BM: 'Baixado', CA: 'Cancelado',
};
const TIPOS = { 1: 'Orçamento', 2: 'Orçamento (gerado fora do sistema)', 3: 'Ordem de serviço', 4: 'Contrato', 5: 'Devolução' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];

// Fase como em controllers/vendas/pedido_venda.js: aprovado em diante é pedido; em aberto/reprovado é orçamento
const SQL_FASE_PEDIDO = "(c.SITUACAO IN ('AI', 'AP', 'FP', 'FI', 'BM') OR (c.SITUACAO = 'CA' AND c.DATA_PEDIDO > '1900-01-01'))";
const SQL_FASE_ABERTA = "(c.SITUACAO IN ('EA', 'RE') OR (c.SITUACAO = 'CA' AND (c.DATA_PEDIDO IS NULL OR c.DATA_PEDIDO <= '1900-01-01')))";
const SQL_EM_ABERTO = "c.SITUACAO IN ('EA', 'AI', 'AP', 'FP')";

/** Expressões de quantidade e valor dos itens (o fator converte para a unidade do estoque). */
const fator = "IF(COALESCE(po.FATOR_QTDE, 0) = 0, 1, po.FATOR_QTDE)";
const SQL = {
	quantidade: 'po.QUANTIDADE',
	saldo: `IF(${SQL_EM_ABERTO}, GREATEST(po.QUANTIDADE - COALESCE(po.QTDE_MOV, 0), 0), 0)`,
	separada: 'COALESCE(po.QTDE_SEPARADA, 0)',
	faturada: 'COALESCE(po.QTDE_FATURADA, 0)',
	total: '(po.QUANTIDADE * po.UNITARIO - COALESCE(po.DESCONTO, 0))',
	fator,
	peso: `(COALESCE(p.peso, 0) * po.QUANTIDADE * ${fator})`,
};
const dataValida = (coluna) => `IF(${coluna} > '1900-01-01', ${coluna}, NULL)`;
const nomeColaborador = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), ${a}.APELIDO)`;
const nomeFornecedor = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_FANTASIA), ''), ${a}.RAZAO_SOCIAL)`;

/** Campos do filtro avançado (sobre os itens). */
function campos() {
	return {
		// Produto
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'lista', sql: 'po.PRODUTO', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		num_fabricante: { rotulo: 'Código de barras / nº do fabricante', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_FABRICANTE' },
		num_original: { rotulo: 'Referência / nº original', grupo: 'Produto', tipo: 'texto', sql: 'p.NUM_ORIGINAL' },
		grupo: { rotulo: 'Grupo do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.GRUPO' },
		marca: { rotulo: 'Marca do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.MARCA' },
		ult_fornecedor: { rotulo: 'Último fornecedor do produto', grupo: 'Produto', tipo: 'lista', sql: 'p.ULT_FORNECEDOR', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		produto_ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: "IF(COALESCE(p.ATIVO, 'S') = 'N', 'N', 'S')" },
		// Item
		unidade: { rotulo: 'Unidade vendida', grupo: 'Item', tipo: 'texto', sql: 'TRIM(po.UNIDADE)' },
		quantidade: { rotulo: 'Quantidade', grupo: 'Item', tipo: 'numero', sql: SQL.quantidade },
		saldo: { rotulo: 'Saldo a atender', grupo: 'Item', tipo: 'numero', sql: SQL.saldo },
		separada: { rotulo: 'Quantidade separada', grupo: 'Item', tipo: 'numero', sql: SQL.separada },
		faturada: { rotulo: 'Quantidade faturada', grupo: 'Item', tipo: 'numero', sql: SQL.faturada },
		unitario: { rotulo: 'Valor unitário', grupo: 'Item', tipo: 'numero', unidade: 'R$', sql: 'po.UNITARIO' },
		desconto: { rotulo: 'Desconto do item', grupo: 'Item', tipo: 'numero', unidade: 'R$', sql: 'COALESCE(po.DESCONTO, 0)' },
		total: { rotulo: 'Total do item', grupo: 'Item', tipo: 'numero', unidade: 'R$', sql: SQL.total },
		// Pedido
		pedido: { rotulo: 'Número do pedido/orçamento', grupo: 'Pedido', tipo: 'numero', sql: 'c.CODIGO' },
		situacao: { rotulo: 'Situação', grupo: 'Pedido', tipo: 'lista', valorTexto: true, sql: 'c.SITUACAO' },
		tipo: { rotulo: 'Tipo', grupo: 'Pedido', tipo: 'lista', valorTexto: true, sql: 'c.TIPO' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'lista', sql: 'c.FILIAL' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Pedido', tipo: 'data', sql: 'c.DATA_CADASTRO' },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Pedido', tipo: 'data', sql: 'c.DATA_PEDIDO' },
		previsao: {
			rotulo: 'Previsão de entrega', grupo: 'Pedido', tipo: 'data', sql: 'c.PREVISAO_ENTREGA',
			especiais: { vencida: { rotulo: 'já vencida (antes de hoje)', sql: "(c.PREVISAO_ENTREGA > '1900-01-01' AND c.PREVISAO_ENTREGA < CURDATE())" } },
		},
		vendedor: { rotulo: 'Vendedor/técnico', grupo: 'Pedido', tipo: 'lista', sql: 'c.VENDEDOR' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Pedido', tipo: 'lista', sql: 'c.TRANSPORTADORA', busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' }, semValor: '(COALESCE(c.TRANSPORTADORA, 0) = 0)' },
		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'c.CLIENTE', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'cl.NOME' },
		cidade: { rotulo: 'Cidade de entrega', grupo: 'Cliente', tipo: 'texto', sql: 'c.CIDADE_CLI' },
		uf: { rotulo: 'UF de entrega', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'c.ESTADO_CLI' },
	};
}

/*
 * Colunas da visão "itens" (uma linha por item do pedido). Tipos próprios da tela (desenhados no front): pedido,
 * situacao_pedido, produto. Todas vêm na listagem base (dado); `ordem` é o campo de ordenação aceito pela API.
 */
function colunas() {
	return {
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'pedido', fixa: true, padrao: true, dado: 'pedido', ordem: 'pedido' },
		data: { rotulo: 'Data', grupo: 'Pedido', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		situacao: { rotulo: 'Situação', grupo: 'Pedido', tipo: 'situacao_pedido', padrao: true, dado: 'situacao', ordem: 'situacao' },
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_descricao', ordem: 'produto_descricao' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', padrao: true, dado: 'cliente_nome', ordem: 'cliente_nome' },
		vendedor: { rotulo: 'Vendedor/técnico', grupo: 'Pedido', tipo: 'texto', padrao: true, dado: 'vendedor_nome', ordem: 'vendedor_nome' },
		quantidade: { rotulo: 'Qtde.', grupo: 'Item', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		saldo: { rotulo: 'Saldo a atender', grupo: 'Item', tipo: 'quantidade', padrao: true, dado: 'saldo', ordem: 'saldo' },
		unitario: { rotulo: 'Valor unit.', grupo: 'Item', tipo: 'moeda', padrao: true, dado: 'unitario', ordem: 'unitario' },
		total: { rotulo: 'Total', grupo: 'Item', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },

		unidade: { rotulo: 'Unidade', grupo: 'Item', tipo: 'texto', dado: 'unidade', ordem: 'unidade' },
		separada: { rotulo: 'Qtde. separada', grupo: 'Item', tipo: 'quantidade', dado: 'separada', ordem: 'separada' },
		faturada: { rotulo: 'Qtde. faturada', grupo: 'Item', tipo: 'quantidade', dado: 'faturada', ordem: 'faturada' },
		desconto: { rotulo: 'Desconto', grupo: 'Item', tipo: 'moeda', dado: 'desconto', ordem: 'desconto' },
		peso: { rotulo: 'Peso líquido (kg)', grupo: 'Item', tipo: 'quantidade', dado: 'peso', ordem: 'peso' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Pedido', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Pedido', tipo: 'data', dado: 'data_pedido', ordem: 'data_pedido' },
		previsao: { rotulo: 'Previsão de entrega', grupo: 'Pedido', tipo: 'data', dado: 'previsao', ordem: 'previsao' },
		tipo: { rotulo: 'Tipo', grupo: 'Pedido', tipo: 'texto', dado: 'tipo_texto', ordem: 'tipo' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Pedido', tipo: 'texto', dado: 'transportadora_nome', ordem: 'transportadora_nome' },
		cidade_uf: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', dado: 'cidade_uf', ordem: 'cidade' },
		num_fabricante: { rotulo: 'Cód. de barras / nº do fabricante', grupo: 'Produto', tipo: 'texto', dado: 'num_fabricante', ordem: 'num_fabricante' },
		num_original: { rotulo: 'Referência / nº original', grupo: 'Produto', tipo: 'texto', dado: 'num_original', ordem: 'num_original' },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo_nome' },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', dado: 'marca_nome', ordem: 'marca_nome' },
		ult_fornecedor: { rotulo: 'Último fornecedor', grupo: 'Produto', tipo: 'texto', dado: 'ult_fornecedor_nome', ordem: 'ult_fornecedor_nome' },
	};
}

/*
 * Colunas da visão "por produto" (uma linha por produto, ou por produto e agrupamento). Quantidades na unidade do
 * estoque. A coluna do agrupamento (empresa, vendedor, transportadora ou cliente) é acrescentada pela tela.
 */
function colunasResumo() {
	return {
		produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_descricao', ordem: 'produto_descricao' },
		pedidos: { rotulo: 'Pedidos', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'pedidos', ordem: 'pedidos' },
		quantidade: { rotulo: 'Qtde.', grupo: 'Totais', tipo: 'quantidade', padrao: true, dado: 'quantidade', ordem: 'quantidade' },
		saldo: { rotulo: 'Saldo a atender', grupo: 'Totais', tipo: 'quantidade', padrao: true, dado: 'saldo', ordem: 'saldo' },
		faturada: { rotulo: 'Qtde. faturada', grupo: 'Totais', tipo: 'quantidade', padrao: true, dado: 'faturada', ordem: 'faturada' },
		peso: { rotulo: 'Peso líquido (kg)', grupo: 'Totais', tipo: 'quantidade', padrao: true, dado: 'peso', ordem: 'peso' },
		total: { rotulo: 'Total', grupo: 'Totais', tipo: 'moeda', padrao: true, dado: 'total', ordem: 'total' },

		separada: { rotulo: 'Qtde. separada', grupo: 'Totais', tipo: 'quantidade', dado: 'separada', ordem: 'separada' },
		unitario_medio: { rotulo: 'Valor unit. médio', grupo: 'Totais', tipo: 'moeda', dado: 'unitario_medio', ordem: 'unitario_medio' },
		clientes: { rotulo: 'Clientes', grupo: 'Totais', tipo: 'numero', dado: 'clientes', ordem: 'clientes' },
		primeira_data: { rotulo: 'Primeira data', grupo: 'Totais', tipo: 'data', dado: 'primeira_data', ordem: 'primeira_data' },
		ultima_data: { rotulo: 'Última data', grupo: 'Totais', tipo: 'data', dado: 'ultima_data', ordem: 'ultima_data' },
		num_fabricante: { rotulo: 'Cód. de barras / nº do fabricante', grupo: 'Produto', tipo: 'texto', dado: 'num_fabricante', ordem: 'num_fabricante' },
		num_original: { rotulo: 'Referência / nº original', grupo: 'Produto', tipo: 'texto', dado: 'num_original', ordem: 'num_original' },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo_nome' },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', dado: 'marca_nome', ordem: 'marca_nome' },
		ult_fornecedor: { rotulo: 'Último fornecedor', grupo: 'Produto', tipo: 'texto', dado: 'ult_fornecedor_nome', ordem: 'ult_fornecedor_nome' },
	};
}

const ATALHOS = [
	{ nome: 'Com saldo a atender', definicao: { op: 'E', itens: [{ campo: 'saldo', operador: 'maior', valor: 0 }] } },
	{ nome: 'Separados e ainda não faturados', definicao: { op: 'E', itens: [{ campo: 'separada', operador: 'maior', valor: 0 }, { campo: 'situacao', operador: 'em', valor: ['AI', 'AP', 'FP'] }] } },
	{ nome: 'Previsão de entrega vencida', definicao: { op: 'E', itens: [{ campo: 'previsao', operador: 'vencida' }, { campo: 'saldo', operador: 'maior', valor: 0 }] } },
	{ nome: 'Sem transportadora', definicao: { op: 'E', itens: [{ campo: 'transportadora', operador: 'vazio' }] } },
];

async function permitido() {
	return () => true;
}

/** Opções das listas (também usadas nos filtros da tela: empresa, grupo, marca e vendedor). */
async function opcoes(req) {
	const pub = `${P()}_publico`;
	const filial = await filiais.condicao(req, 'e.FILIAL');
	const [empresas, grupos, marcas, vendedores] = await Promise.all([
		consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ)) texto
			FROM ${P()}_principal.empresas e WHERE 1 = 1${filial} ORDER BY e.FILIAL`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru WHERE TRIM(COALESCE(NOME, '')) <> '' ORDER BY NOME`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_pmar WHERE TRIM(COALESCE(DESCRICAO, '')) <> '' ORDER BY DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(${nomeColaborador('v')}, ' (inativo)'), ${nomeColaborador('v')}) texto
			FROM ${pub}.cad_vend v WHERE ${nomeColaborador('v')} <> '' ORDER BY ATIVO = 'N', 2`).catch(() => []),
	]);
	const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
	return {
		empresa: empresas, grupo: grupos, marca: marcas, vendedor: vendedores,
		situacao: doMapa(SITUACOES), tipo: doMapa(TIPOS), uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
	};
}

/**
 * Parâmetros da empresa do login (ou a primeira ativa) que a tela usa, como no desktop (catálogo: assunto
 * "pedidos_produto" de utils/parametros_catalogo.js): casas decimais da quantidade nas vendas (em branco, as da
 * quantidade da empresa; sem nenhuma, 3) e o "Sistema" (Livraria: a marca se chama "Editora/Marca").
 */
async function regras() {
	const e = await empresaDoLogin().catch(() => null);
	const filial = e ? Number(e.filial) || 0 : 0;
	const [p] = filial ? await consultar(`SELECT DECIMAL_PROD_QTDE_VENDAS, DECIMAL_PROD_QTDE, SISTEMA FROM ${P()}_principal.empresas WHERE FILIAL = :filial`, { filial }).catch(() => []) : [];
	const casa = (...valores) => {
		for (const v of valores) {
			if (v === null || v === undefined || String(v).trim() === '') continue;
			const n = parseInt(v, 10);
			if (Number.isFinite(n)) return Math.min(Math.max(n, 0), 7);
		}
		return null;
	};
	return {
		casas_quantidade: casa(p && p.DECIMAL_PROD_QTDE_VENDAS, p && p.DECIMAL_PROD_QTDE) ?? 3,
		livraria: String((p && p.SISTEMA) || '').trim().toUpperCase() === 'L',
	};
}

/** GET /pedidos_produto/filtros — campos, opções das listas, filtros prontos e os parâmetros que a tela usa. */
async function catalogo(req, res) {
	try {
		const [listas, regrasTela] = await Promise.all([opcoes(req), regras()]);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		if (regrasTela.livraria) {
			const marca = lista.find((c) => c.campo === 'marca');
			if (marca) marca.rotulo = 'Editora/Marca do produto';
		}
		res.json({ campos: lista, atalhos: ATALHOS, opcoes: listas, regras: regrasTela });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de pedidos por produto:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, colunasResumo, permitido, catalogo, opcoes, regras,
	SITUACOES, TIPOS, SQL, SQL_FASE_PEDIDO, SQL_FASE_ABERTA, dataValida, nomeColaborador, nomeFornecedor,
};
