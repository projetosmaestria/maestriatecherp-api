const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Compras > Necessidade de compra (controllers/compra/necessidade_compra.js).
 *
 * A listagem é calculada na API (falta, consumo, cobertura só existem depois da conta), então o filtro avançado é
 * aplicado em memória (utils/filtro_avancado_memoria.js): cada campo tem `valor(registro)` sobre a linha já calculada,
 * na unidade exibida. O `sql` dos campos é só um rótulo (compilar() exige a chave): nada do que vem da tela vira SQL.
 * Mantenha CAMPOS e COLUNAS alinhados com os campos devolvidos por montarLinha() no controller.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Cadastros > Produtos > 009 - Cadastro > Visualizar custos
const PERMISSAO_CUSTOS = '009.11';

// cad_prod.TIPO (lista do desktop: consumo, montagem, construção/reforma, acabado, revenda)
const TIPOS_PRODUTO = { 0: 'Consumo', 1: 'Montagem', 2: 'Construção/reforma', 3: 'Acabado', 4: 'Revenda' };
const ORIGENS_PRAZO = { historico: 'Pelo histórico de entregas', cadastro: 'Do cadastro do fornecedor', sem: 'Sem prazo' };

const calc = (chave) => ({ sql: `calc.${chave}`, valor: (r) => r[chave] });

/** Campos do filtro avançado (cadastro do produto e números da conta). */
function campos() {
	return {
		// Produto
		descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', ...calc('descricao') },
		referencia: { rotulo: 'Referência (nº original)', grupo: 'Produto', tipo: 'texto', ...calc('referencia') },
		codigo_barras: { rotulo: 'Código de barras / nº do fabricante', grupo: 'Produto', tipo: 'texto', ...calc('codigo_barras') },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'lista', ...calc('grupo'), semValor: 'grupo = 0' },
		// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo" (como em Produtos)
		subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'lista', valorTexto: true, sql: 'calc.subgrupo', valor: (r) => (r.subgrupo ? `${r.grupo}:${r.subgrupo}` : '') },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'lista', ...calc('marca'), semValor: 'marca = 0' },
		tipo: { rotulo: 'Tipo do produto', grupo: 'Produto', tipo: 'lista', ...calc('tipo') },
		fracionavel: { rotulo: 'Unidade de compra fracionável', grupo: 'Produto', tipo: 'sn', ...calc('fracionavel') },
		controla_lote: { rotulo: 'Controla lote/série', grupo: 'Produto', tipo: 'sn', ...calc('controla_lote') },
		minimo: { rotulo: 'Estoque mínimo', grupo: 'Produto', tipo: 'numero', ...calc('minimo') },
		maximo: { rotulo: 'Estoque máximo', grupo: 'Produto', tipo: 'numero', ...calc('maximo') },
		lote_economico: { rotulo: 'Lote econômico', grupo: 'Produto', tipo: 'numero', ...calc('lote_economico') },

		// Fornecedor
		fornecedor_produto: {
			rotulo: 'Fornecedor do produto', grupo: 'Fornecedor', tipo: 'lista', sql: 'calc.fornecedores', valor: (r) => r.fornecedores,
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
		},
		ultimo_fornecedor: {
			rotulo: 'Fornecedor da linha (último fornecedor)', grupo: 'Fornecedor', tipo: 'lista', ...calc('fornecedor'),
			busca: { endpoint: '/fornecedor/', titulo: 'Selecionar fornecedor' },
		},
		prazo: { rotulo: 'Prazo do fornecedor (dias)', grupo: 'Fornecedor', tipo: 'numero', ...calc('prazo') },
		prazo_origem: { rotulo: 'Origem do prazo', grupo: 'Fornecedor', tipo: 'lista', valorTexto: true, ...calc('prazo_origem') },
		ult_compra: { rotulo: 'Data da última compra', grupo: 'Fornecedor', tipo: 'data', ...calc('ult_compra') },

		// Números da conta (calculados)
		falta: { rotulo: 'Falta', grupo: 'Conta', tipo: 'numero', ...calc('falta') },
		comprar: { rotulo: 'Sugestão de compra', grupo: 'Conta', tipo: 'numero', ...calc('comprar') },
		consumo_mes: { rotulo: 'Consumo por mês', grupo: 'Conta', tipo: 'numero', ...calc('consumo_mes') },
		cobertura_atual: { rotulo: 'Dias que o disponível cobre', grupo: 'Conta', tipo: 'numero', ...calc('cobertura_atual') },
		estoque: { rotulo: 'Estoque atual', grupo: 'Conta', tipo: 'numero', ...calc('estoque') },
		a_receber: { rotulo: 'A receber de compras', grupo: 'Conta', tipo: 'numero', ...calc('a_receber') },
		reservado: { rotulo: 'Reservado (vendas, OS, empenho...)', grupo: 'Conta', tipo: 'numero', ...calc('reservado') },
		disponivel: { rotulo: 'Disponível projetado (estoque real)', grupo: 'Conta', tipo: 'numero', ...calc('disponivel') },
		alvo: { rotulo: 'Estoque alvo', grupo: 'Conta', tipo: 'numero', ...calc('alvo') },
		abaixo_minimo: { rotulo: 'Disponível abaixo do mínimo', grupo: 'Conta', tipo: 'sn', ...calc('abaixo_minimo') },

		// Documentos em andamento
		aviso: { rotulo: 'Já tem solicitação, cotação ou pedido em andamento', grupo: 'Em andamento', tipo: 'sn', ...calc('aviso') },
		solicitacoes: { rotulo: 'Solicitações aguardando', grupo: 'Em andamento', tipo: 'numero', ...calc('solicitacoes') },
		cotacoes: { rotulo: 'Cotações em aberto', grupo: 'Em andamento', tipo: 'numero', ...calc('cotacoes') },
		pedidos: { rotulo: 'Pedidos de compra a receber', grupo: 'Em andamento', tipo: 'numero', ...calc('pedidos') },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): produto_necessidade, comprar_editavel, prazo_fornecedor,
 * consumo_meses e em_andamento. Todas com `dado` (a listagem devolve tudo) e ordenáveis pelo próprio campo.
 */
function colunas() {
	return {
		produto: { rotulo: 'Produto', tipo: 'produto_necessidade', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		unidade: { rotulo: 'Un.', tipo: 'texto', padrao: true, dado: 'unidade', ordem: false },
		estoque: { rotulo: 'Estoque', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'estoque', ordem: 'estoque' },
		a_receber: { rotulo: 'A receber', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'a_receber', ordem: 'a_receber' },
		reservado: { rotulo: 'Reservado', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'reservado', ordem: 'reservado' },
		disponivel: { rotulo: 'Disponível', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'disponivel', ordem: 'disponivel' },
		consumo_mes: { rotulo: 'Consumo/mês', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'consumo_mes', ordem: 'consumo_mes' },
		cobertura_atual: { rotulo: 'Cobertura (dias)', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'cobertura_atual', ordem: 'cobertura_atual' },
		minimo: { rotulo: 'Mínimo', grupo: 'Produto', tipo: 'quantidade', padrao: true, dado: 'minimo', ordem: 'minimo' },
		falta: { rotulo: 'Falta', grupo: 'Conta', tipo: 'quantidade', padrao: true, dado: 'falta', ordem: 'falta' },
		comprar: { rotulo: 'Comprar', grupo: 'Conta', tipo: 'comprar_editavel', fixa: true, padrao: true, dado: 'comprar', ordem: 'comprar' },
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'texto', padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor_nome' },
		ult_custo: { rotulo: 'Último custo', grupo: 'Fornecedor', tipo: 'moeda', padrao: true, permissao: PERMISSAO_CUSTOS, dado: 'custo_compra', ordem: 'custo_compra' },
		em_andamento: { rotulo: 'Em andamento', grupo: 'Em andamento', tipo: 'em_andamento', padrao: true, dado: 'aviso', ordem: 'aviso' },

		maximo: { rotulo: 'Máximo', grupo: 'Produto', tipo: 'quantidade', dado: 'maximo', ordem: 'maximo' },
		lote_economico: { rotulo: 'Lote econômico', grupo: 'Produto', tipo: 'quantidade', dado: 'lote_economico', ordem: 'lote_economico' },
		alvo: { rotulo: 'Estoque alvo', grupo: 'Conta', tipo: 'quantidade', dado: 'alvo', ordem: 'alvo' },
		consumo_diario: { rotulo: 'Consumo/dia', grupo: 'Conta', tipo: 'quantidade', dado: 'consumo_diario', ordem: 'consumo_diario' },
		consumo_meses: { rotulo: 'Consumo mês a mês', grupo: 'Conta', tipo: 'consumo_meses', dado: 'consumo_meses', ordem: false },
		prazo: { rotulo: 'Prazo do fornecedor', grupo: 'Fornecedor', tipo: 'prazo_fornecedor', dado: 'prazo', ordem: 'prazo' },
		estoque_setores: { rotulo: 'Estoque por setor', grupo: 'Conta', tipo: 'texto', dado: 'estoque_setores', ordem: false },
		ult_compra: { rotulo: 'Última compra', grupo: 'Fornecedor', tipo: 'data', dado: 'ult_compra', ordem: 'ult_compra' },
		valor_estimado: { rotulo: 'Valor estimado', grupo: 'Fornecedor', tipo: 'moeda', permissao: PERMISSAO_CUSTOS, dado: 'valor_estimado', ordem: 'valor_estimado' },
		solicitacoes: { rotulo: 'Solicitações aguardando', grupo: 'Em andamento', tipo: 'quantidade', dado: 'solicitacoes', ordem: 'solicitacoes' },
		cotacoes: { rotulo: 'Cotações em aberto', grupo: 'Em andamento', tipo: 'quantidade', dado: 'cotacoes', ordem: 'cotacoes' },
		pedidos: { rotulo: 'Pedidos a receber', grupo: 'Em andamento', tipo: 'quantidade', dado: 'pedidos', ordem: 'pedidos' },
		referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', dado: 'referencia', ordem: 'referencia' },
		codigo_barras: { rotulo: 'Código de barras', grupo: 'Produto', tipo: 'texto', dado: 'codigo_barras', ordem: false },
		grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo_nome' },
		marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', dado: 'marca_nome', ordem: 'marca_nome' },
	};
}

/** Campos de ordenação permitidos (os `ordem` do catálogo). */
const ORDENS = () => new Set(Object.values(colunas()).map((c) => c.ordem).filter(Boolean).concat(['produto']));

// Filtros prontos
const ATALHOS = [
	{ nome: 'Com falta e sem nada em andamento', definicao: { op: 'E', itens: [{ campo: 'falta', operador: 'maior', valor: 0 }, { campo: 'aviso', operador: 'nao' }] } },
	{ nome: 'Disponível abaixo do mínimo', definicao: { op: 'E', itens: [{ campo: 'abaixo_minimo', operador: 'sim' }] } },
	{ nome: 'Cobre menos de 15 dias', definicao: { op: 'E', itens: [{ campo: 'consumo_mes', operador: 'maior', valor: 0 }, { campo: 'cobertura_atual', operador: 'menor', valor: 15 }] } },
	{ nome: 'Prazo do fornecedor pelo histórico', definicao: { op: 'E', itens: [{ campo: 'prazo_origem', operador: 'em', valor: ['historico'] }] } },
	{ nome: 'Sem compra há mais de 180 dias', definicao: { op: 'E', itens: [{ campo: 'ult_compra', operador: 'mais_de_dias', valor: 180 }] } },
];

/** Colunas e campos com permissão própria (custos exigem 009.11). */
async function permitido(req) {
	const custos = req ? await helper.verificarPermissao(PERMISSAO_CUSTOS, req.userId) : false;
	return (chave, c) => !c.permissao || (c.permissao === PERMISSAO_CUSTOS && custos);
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /necessidade_compra/filtros — campos, operadores, opções das listas e filtros prontos (060.01). */
async function catalogo(req, res) {
	try {
		if (!(await helper.verificarPermissao('060.01', req.userId))) return res.status(403).json({ message: 'Sem permissão para consultar a necessidade de compra (060.01).' });
		const pub = `${P()}_publico`;
		const [grupos, subgrupos, marcas] = await Promise.all([
			consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru ORDER BY NOME`).catch(() => []),
			consultar(`SELECT CONCAT(s.COD_GRUPO, ':', s.CODIGO) valor, CONCAT(TRIM(g.NOME), ' › ', TRIM(s.DESCRICAO)) texto
				FROM ${pub}.subgrupos s JOIN ${pub}.cad_pgru g ON g.CODIGO = s.COD_GRUPO ORDER BY g.NOME, s.DESCRICAO`).catch(() => []),
			consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_pmar ORDER BY DESCRICAO`).catch(() => []),
		]);
		const opcoes = { grupo: grupos, subgrupo: subgrupos, marca: marcas, tipo: doMapa(TIPOS_PRODUTO), prazo_origem: doMapa(ORIGENS_PRAZO) };
		const lista = catalogoPublico(campos(), () => true)
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da necessidade de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, ORDENS, ATALHOS, PERMISSAO_CUSTOS, TIPOS_PRODUTO, ORIGENS_PRAZO };
