const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametros = require('../../utils/parametros_cliente');
const pp = require('../../services/vendas/produtos_pendentes');

/*
 * Filtro avançado e colunas da grid de Vendas > Relatórios gerenciais > Produtos pendentes
 * (controllers/vendas/produtos_pendentes.js).
 *
 * A lista é calculada na API (estoque e atendimento só existem depois da distribuição do estoque), então o filtro
 * avançado é aplicado em memória (utils/filtro_avancado_memoria.js): cada campo tem `valor(registro)` sobre a linha
 * já montada. O `sql` dos campos é só um rótulo exigido por compilar(): nada do que vem da tela vira SQL.
 * Mantenha CAMPOS e COLUNAS alinhados com os campos devolvidos por montarLinha() no controller.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 009 - Cadastro > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';
// Aba Venda e Faturamento > Relatório Gerencial > 025 - Relatório de produtos pendentes
const PERMISSAO_CONSULTAR = '025.01';

// Situações do pedido que entram no relatório (as mesmas do desktop)
const SITUACOES = { AI: 'Em aberto (aprovação integral)', AP: 'Em aberto (aprovação parcial)', FP: 'Faturado parcialmente' };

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

/** Campos do filtro avançado (pedido, produto e números do relatório). */
function campos(r = { id1: 'Identificação 1', id2: 'Identificação 2', marca: 'Marca' }) {
	return {
		// Pedido
		pedido: { rotulo: 'Número do pedido', grupo: 'Pedido', tipo: 'numero', ...calc('pedido') },
		situacao: { rotulo: 'Situação do pedido', grupo: 'Pedido', tipo: 'lista', valorTexto: true, ...calc('situacao') },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'lista', ...calc('filial') },
		cliente: { rotulo: 'Cliente', grupo: 'Pedido', tipo: 'lista', ...calc('cliente'), busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_uf: { rotulo: 'UF do cliente', grupo: 'Pedido', tipo: 'texto', ...calc('cliente_uf') },
		cliente_cidade: { rotulo: 'Cidade do cliente', grupo: 'Pedido', tipo: 'texto', ...calc('cliente_cidade') },
		vendedor: { rotulo: 'Vendedor', grupo: 'Pedido', tipo: 'lista', ...calc('vendedor') },
		transportadora: { rotulo: 'Transportadora', grupo: 'Pedido', tipo: 'lista', ...calc('transportadora'), busca: { endpoint: '/fornecedor/', titulo: 'Selecionar transportadora' } },
		data_cadastro: { rotulo: 'Data de cadastro do pedido', grupo: 'Pedido', tipo: 'data', ...calc('data_cadastro') },
		data_pedido: { rotulo: 'Data de finalização do pedido', grupo: 'Pedido', tipo: 'data', ...calc('data_pedido') },
		previsao_entrega: { rotulo: 'Previsão de entrega', grupo: 'Pedido', tipo: 'data', ...calc('previsao_entrega') },
		destacado: { rotulo: 'Pedido destacado', grupo: 'Pedido', tipo: 'sn', ...calc('destacado') },
		observacoes: { rotulo: 'Observações do pedido', grupo: 'Pedido', tipo: 'texto', ...calc('observacoes') },

		// Produto
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', ...calc('descricao') },
		identificacao_1: { rotulo: r.id1, grupo: 'Produto', tipo: 'texto', ...calc('identificacao_1') },
		identificacao_2: { rotulo: r.id2, grupo: 'Produto', tipo: 'texto', ...calc('identificacao_2') },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', ...calc('codigo_barras') },
		referencia: { rotulo: 'Referência da grade', grupo: 'Produto', tipo: 'texto', ...calc('referencia') },
		complemento: { rotulo: 'Complemento do item', grupo: 'Produto', tipo: 'texto', ...calc('complemento') },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'lista', ...calc('grupo'), semValor: 'grupo = 0' },
		// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo" (como em Produtos)
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'lista', valorTexto: true, sql: 'calc.subgrupo', valor: (x) => (x.subgrupo ? `${x.grupo}:${x.subgrupo}` : '') },
		marca: { rotulo: r.marca, grupo: 'Produto', tipo: 'lista', ...calc('marca'), semValor: 'marca = 0' },
		ultimo_fornecedor: { rotulo: 'Último fornecedor', grupo: 'Produto', tipo: 'lista', ...calc('ult_fornecedor'), busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' } },
		ult_compra: { rotulo: 'Data da última compra', grupo: 'Produto', tipo: 'data', ...calc('ult_compra') },
		ult_custo: { rotulo: 'Último custo', grupo: 'Produto', tipo: 'numero', permissao: PERMISSAO_CUSTOS, ...calc('ult_custo') },

		// Números do relatório
		pendente: { rotulo: 'Quantidade pendente', grupo: 'Pendência', tipo: 'numero', ...calc('pendente') },
		estoque: { rotulo: 'Estoque', grupo: 'Pendência', tipo: 'numero', ...calc('estoque') },
		atendimento: { rotulo: 'Atendimento pelo estoque', grupo: 'Pendência', tipo: 'lista', valorTexto: true, ...calc('atendimento') },
		atendivel: { rotulo: 'Quantidade que o estoque atende', grupo: 'Pendência', tipo: 'numero', ...calc('atendivel') },
		pedido_completo: { rotulo: 'Pedido completo (todos os itens atendidos)', grupo: 'Pendência', tipo: 'sn', ...calc('pedido_completo') },
		custo_total: { rotulo: 'Custo do pendente', grupo: 'Pendência', tipo: 'numero', permissao: PERMISSAO_CUSTOS, ...calc('custo_total') },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): produto_pendente, pedido_pendente, cliente_pendente e
 * atendimento. Todas com `dado` (a listagem devolve tudo) e ordenáveis pelo próprio campo.
 */
function colunas(r = { id1: 'Identificação 1', id2: 'Identificação 2', marca: 'Marca' }) {
	return {
		produto: { rotulo: 'Produto', tipo: 'produto_pendente', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		pedido: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'pedido_pendente', padrao: true, dado: 'pedido', ordem: 'pedido' },
		cliente: { rotulo: 'Cliente', grupo: 'Pedido', tipo: 'cliente_pendente', padrao: true, dado: 'cliente_nome', ordem: 'cliente_nome' },
		data_pedido: { rotulo: 'Data do pedido', grupo: 'Pedido', tipo: 'data', padrao: true, dado: 'data_pedido', ordem: 'data_pedido' },
		unidade: { rotulo: 'Un.', grupo: 'Produto', tipo: 'texto', padrao: true, dado: 'unidade', ordem: false },
		pendente: { rotulo: 'Pendente', grupo: 'Pendência', tipo: 'quantidade', fixa: true, padrao: true, dado: 'pendente', ordem: 'pendente' },
		estoque: { rotulo: 'Estoque', grupo: 'Pendência', tipo: 'quantidade', padrao: true, dado: 'estoque', ordem: 'estoque' },
		atendimento: { rotulo: 'Atendimento', grupo: 'Pendência', tipo: 'atendimento', padrao: true, dado: 'atendimento', ordem: 'atendimento' },
		ult_custo: { rotulo: 'Último custo', grupo: 'Produto', tipo: 'moeda', padrao: true, permissao: PERMISSAO_CUSTOS, dado: 'ult_custo', ordem: 'ult_custo' },
		ult_compra: { rotulo: 'Última compra', grupo: 'Produto', tipo: 'data', padrao: true, dado: 'ult_compra', ordem: 'ult_compra' },

		custo_total: { rotulo: 'Custo do pendente', grupo: 'Pendência', tipo: 'moeda', permissao: PERMISSAO_CUSTOS, dado: 'custo_total', ordem: 'custo_total' },
		atendivel: { rotulo: 'Estoque atende', grupo: 'Pendência', tipo: 'quantidade', dado: 'atendivel', ordem: 'atendivel' },
		pedido_completo: { rotulo: 'Pedido completo', grupo: 'Pendência', tipo: 'sn', dado: 'pedido_completo', ordem: 'pedido_completo' },
		situacao: { rotulo: 'Situação do pedido', grupo: 'Pedido', tipo: 'texto', dado: 'situacao_nome', ordem: 'situacao_nome' },
		data_cadastro: { rotulo: 'Cadastro do pedido', grupo: 'Pedido', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		previsao_entrega: { rotulo: 'Previsão de entrega', grupo: 'Pedido', tipo: 'data', dado: 'previsao_entrega', ordem: 'previsao_entrega' },
		vendedor: { rotulo: 'Vendedor', grupo: 'Pedido', tipo: 'texto', dado: 'vendedor_nome', ordem: 'vendedor_nome' },
		transportadora: { rotulo: 'Transportadora', grupo: 'Pedido', tipo: 'texto', dado: 'transportadora_nome', ordem: 'transportadora_nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa_nome' },
		cidade: { rotulo: 'Cidade/UF do cliente', grupo: 'Pedido', tipo: 'texto', dado: 'cliente_local', ordem: 'cliente_local' },
		destacado: { rotulo: 'Destacado', grupo: 'Pedido', tipo: 'sn', dado: 'destacado', ordem: 'destacado' },
		observacoes: { rotulo: 'Observações do pedido', grupo: 'Pedido', tipo: 'texto', dado: 'observacoes', ordem: false },
		codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', dado: 'produto', ordem: 'produto' },
		identificacao_1: { rotulo: r.id1, grupo: 'Produto', tipo: 'texto', dado: 'identificacao_1', ordem: 'identificacao_1' },
		identificacao_2: { rotulo: r.id2, grupo: 'Produto', tipo: 'texto', dado: 'identificacao_2', ordem: 'identificacao_2' },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', dado: 'codigo_barras', ordem: 'codigo_barras' },
		referencia: { rotulo: 'Referência da grade', grupo: 'Produto', tipo: 'texto', dado: 'referencia', ordem: 'referencia' },
		complemento: { rotulo: 'Complemento', grupo: 'Produto', tipo: 'texto', dado: 'complemento', ordem: false },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo_nome' },
		marca: { rotulo: r.marca, grupo: 'Produto', tipo: 'texto', dado: 'marca_nome', ordem: 'marca_nome' },
		ult_fornecedor: { rotulo: 'Último fornecedor', grupo: 'Produto', tipo: 'texto', dado: 'ult_fornecedor_nome', ordem: 'ult_fornecedor_nome' },
	};
}

/** Catálogo de colunas com os nomes dos parâmetros (para GET /grid_preferencia/produtos_pendentes). */
const colunasComRotulos = async () => colunas(await rotulos());

/** Campos de ordenação permitidos (os `ordem` do catálogo). */
const ORDENS = () => new Set(Object.values(colunas()).map((c) => c.ordem).filter(Boolean));

// Filtros prontos
const ATALHOS = [
	{ nome: 'O estoque atende o item', definicao: { op: 'E', itens: [{ campo: 'atendimento', operador: 'em', valor: ['atende'] }] } },
	{ nome: 'Sem estoque para o item', definicao: { op: 'E', itens: [{ campo: 'atendimento', operador: 'em', valor: ['sem'] }] } },
	{ nome: 'Pedidos completos (todos os itens atendidos)', definicao: { op: 'E', itens: [{ campo: 'pedido_completo', operador: 'sim' }] } },
	{ nome: 'Previsão de entrega vencida', definicao: { op: 'E', itens: [{ campo: 'previsao_entrega', operador: 'mais_de_dias', valor: 0 }] } },
	{ nome: 'Pedido há mais de 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'mais_de_dias', valor: 30 }] } },
];

/** Colunas e campos com permissão própria (custos exigem 009.11). */
async function permitido(req) {
	const custos = req ? await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId) : false;
	return (chave, c) => !c.permissao || (c.permissao === PERMISSAO_CUSTOS && custos);
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /produtos_pendentes/filtros — campos, operadores, opções das listas e filtros prontos (025.01). */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO_CONSULTAR, req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar o relatório de produtos pendentes (025.01).' });
		const pub = `${P()}_publico`;
		const pri = `${P()}_principal`;
		const filiais = require('../../utils/filiais_usuario');
		const condFilial = await filiais.condicao(req, 'FILIAL');
		const [r, grupos, subgrupos, marcas, vendedores, empresas] = await Promise.all([
			rotulos(),
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
				FROM ${pub}.subgrupos s JOIN ${pub}.cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, IF(APELIDO REGEXP '[0-9A-Za-z]', TRIM(APELIDO), TRIM(NOME)) texto FROM ${pub}.cad_vend ORDER BY texto`).catch(() => []),
			consultar(`SELECT FILIAL valor, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ, RAZAO_SOCIAL) texto FROM ${pri}.empresas
				WHERE COALESCE(ATIVO, 'S') <> 'N'${condFilial} ORDER BY FILIAL`).catch(() => []),
		]);
		const opcoes = {
			grupo: grupos, subgrupo: subgrupos, marca: marcas, vendedor: vendedores, empresa: empresas,
			situacao: doMapa(SITUACOES), atendimento: doMapa(pp.ATENDIMENTOS),
		};
		const pode = await permitido(req);
		const lista = catalogoPublico(campos(r), pode)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos produtos pendentes:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, colunasComRotulos, rotulos, permitido, catalogo, ORDENS, ATALHOS, SITUACOES, PERMISSAO_CUSTOS, PERMISSAO_CONSULTAR };
