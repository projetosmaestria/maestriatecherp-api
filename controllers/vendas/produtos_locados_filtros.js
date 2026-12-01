const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Vendas > Relatórios gerenciais > Produtos locados
 * (controllers/vendas/produtos_locados.js; no desktop, RelProdutosLocados.pas).
 * A listagem é SQL sobre uma tabela derivada "b" (uma linha por produtos_locados, com a nota de locação, a série,
 * o produto, o cliente, a transação, a devolução registrada e o retorno encontrado por nota de entrada). Por isso
 * todos os campos daqui usam "b.<coluna>"; a situação calculada é SQL_SITUACAO.
 *
 * Situação da locação (decisões aprovadas em 29/11/2026):
 *   D  Devolvido              devolução registrada pelo faturamento (nota de entrada não cancelada)
 *   R  Retorno sem registro   não há devolução registrada, mas a série voltou depois numa nota de entrada não
 *                             cancelada (transação de retorno sem "Controla locação por número de série")
 *   N  Devolução não registrada  a série foi locada de novo depois, sem nenhuma devolução nem retorno
 *   V  Vendido                saída por transação de venda (tipo V) que controla locação: não é locação
 *   L  Locado                 nenhuma das anteriores: continua com o cliente
 *
 * Mantenha CAMPOS e as listas de COLUNAS alinhados ao incluir campos na tela.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

const SITUACOES = { L: 'Locado', D: 'Devolvido', R: 'Retorno sem registro', N: 'Devolução não registrada', V: 'Vendido' };
const SITUACOES_FILTRO = { locados: ['L'], devolvidos: ['D', 'R'], todos: ['L', 'D', 'R', 'N', 'V'] };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];

const SQL_SITUACAO = `CASE WHEN b.devolucao_valida = 1 THEN 'D' WHEN b.retorno_id IS NOT NULL THEN 'R'
	WHEN b.relocado = 1 THEN 'N' WHEN b.transacao_tipo = 'V' THEN 'V' ELSE 'L' END`;
/**
 * Data em que a série voltou: a da devolução registrada, ou a de entrada (senão a de emissão) da nota de retorno
 * encontrada ("rt", juntada na consulta externa sobre b.retorno_id).
 */
const SQL_DATA_RETORNO = `CASE WHEN b.devolucao_valida = 1 THEN b.devolucao_data WHEN b.retorno_id IS NOT NULL
	THEN COALESCE(IF(rt.DATA_SAIDA_ENTRADA > '1900-01-01', DATE(rt.DATA_SAIDA_ENTRADA), NULL), IF(rt.DATA_EMISSAO > '1900-01-01', DATE(rt.DATA_EMISSAO), NULL)) END`;
/** Dias com o cliente: até a volta, ou até hoje quando ainda está locado; sem como saber na devolução não registrada. */
const SQL_DIAS = `CASE WHEN ${SQL_SITUACAO} IN ('D', 'R') THEN DATEDIFF(${SQL_DATA_RETORNO}, b.data_locacao)
	WHEN ${SQL_SITUACAO} = 'N' THEN NULL ELSE DATEDIFF(CURDATE(), b.data_locacao) END`;

/** Campos do filtro avançado. */
function campos() {
	return {
		// Locação
		situacao: { rotulo: 'Situação da locação', grupo: 'Locação', tipo: 'lista', valorTexto: true, sql: SQL_SITUACAO },
		data_locacao: { rotulo: 'Data da locação', grupo: 'Locação', tipo: 'data', sql: 'b.data_locacao' },
		dias: { rotulo: 'Dias com o cliente', grupo: 'Locação', tipo: 'numero', sql: SQL_DIAS },
		data_retorno: { rotulo: 'Data da devolução/retorno', grupo: 'Locação', tipo: 'data', sql: SQL_DATA_RETORNO },
		// Nota de locação
		numero_nf: { rotulo: 'Número da nota de locação', grupo: 'Nota', tipo: 'numero', sql: 'b.numero_nf' },
		data_emissao: { rotulo: 'Data de emissão da nota', grupo: 'Nota', tipo: 'data', sql: 'b.data_emissao' },
		empresa: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'lista', sql: 'b.filial' },
		transacao: { rotulo: 'Transação da nota', grupo: 'Nota', tipo: 'lista', sql: 'b.transacao' },
		// Série e produto
		serie: { rotulo: 'Número de série', grupo: 'Série e produto', tipo: 'texto', sql: 'b.serie' },
		lote: { rotulo: 'Lote', grupo: 'Série e produto', tipo: 'texto', sql: 'b.lote' },
		produto: { rotulo: 'Produto', grupo: 'Série e produto', tipo: 'lista', sql: 'b.produto', busca: { endpoint: '/produto/cadastro', titulo: 'Selecionar produto' } },
		descricao: { rotulo: 'Descrição do produto', grupo: 'Série e produto', tipo: 'texto', sql: 'b.produto_descricao' },
		num_fabricante: { rotulo: 'Código de barras / nº do fabricante', grupo: 'Série e produto', tipo: 'texto', sql: 'b.num_fabricante' },
		grupo: { rotulo: 'Grupo do produto', grupo: 'Série e produto', tipo: 'lista', sql: 'b.grupo' },
		marca: { rotulo: 'Marca do produto', grupo: 'Série e produto', tipo: 'lista', sql: 'b.marca' },
		// Cliente
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'lista', sql: 'b.cliente', busca: { endpoint: '/cliente/', titulo: 'Selecionar cliente' } },
		cliente_nome: { rotulo: 'Nome do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'b.cliente_nome' },
		cidade: { rotulo: 'Cidade do cliente', grupo: 'Cliente', tipo: 'texto', sql: 'b.cidade' },
		uf: { rotulo: 'UF do cliente', grupo: 'Cliente', tipo: 'lista', valorTexto: true, sql: 'b.uf' },
		cliente_ativo: { rotulo: 'Cliente ativo', grupo: 'Cliente', tipo: 'sn', sql: "IF(COALESCE(b.cliente_ativo, 'S') = 'N', 'N', 'S')" },
	};
}

/*
 * Colunas da visão "itens" (uma linha por série locada). Tipos próprios da tela (desenhados no front): serie,
 * produto, situacao_locacao, nota, retorno. Todas vêm na listagem base (dado); `ordem` é o campo de ordenação da API.
 */
function colunas() {
	return {
		serie: { rotulo: 'Série', grupo: 'Série e produto', tipo: 'serie', fixa: true, padrao: true, dado: 'serie', ordem: 'serie' },
		produto: { rotulo: 'Produto', grupo: 'Série e produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_descricao', ordem: 'produto_descricao' },
		cliente: { rotulo: 'Cliente', grupo: 'Cliente', tipo: 'texto', padrao: true, dado: 'cliente_nome', ordem: 'cliente_nome' },
		situacao: { rotulo: 'Situação', grupo: 'Locação', tipo: 'situacao_locacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		data_locacao: { rotulo: 'Locado em', grupo: 'Locação', tipo: 'data', padrao: true, dado: 'data_locacao', ordem: 'data_locacao' },
		dias: { rotulo: 'Dias', grupo: 'Locação', tipo: 'numero', padrao: true, dado: 'dias', ordem: 'dias' },
		nota: { rotulo: 'Nota de locação', grupo: 'Nota', tipo: 'nota', padrao: true, dado: 'numero_nf', ordem: 'numero_nf' },
		retorno: { rotulo: 'Devolução/retorno', grupo: 'Locação', tipo: 'retorno', padrao: true, dado: 'data_retorno', ordem: 'data_retorno' },

		lote: { rotulo: 'Lote', grupo: 'Série e produto', tipo: 'texto', dado: 'lote', ordem: 'lote' },
		num_fabricante: { rotulo: 'Cód. de barras / nº do fabricante', grupo: 'Série e produto', tipo: 'texto', dado: 'num_fabricante', ordem: 'num_fabricante' },
		grupo: { rotulo: 'Grupo', grupo: 'Série e produto', tipo: 'texto', dado: 'grupo_nome', ordem: 'grupo_nome' },
		marca: { rotulo: 'Marca', grupo: 'Série e produto', tipo: 'texto', dado: 'marca_nome', ordem: 'marca_nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Nota', tipo: 'texto', dado: 'empresa_nome', ordem: 'filial' },
		transacao: { rotulo: 'Transação', grupo: 'Nota', tipo: 'texto', dado: 'transacao_nome', ordem: 'transacao' },
		data_emissao: { rotulo: 'Emissão da nota', grupo: 'Nota', tipo: 'data', dado: 'data_emissao', ordem: 'data_emissao' },
		cidade_uf: { rotulo: 'Cidade/UF', grupo: 'Cliente', tipo: 'texto', dado: 'cidade_uf', ordem: 'cidade' },
		telefone: { rotulo: 'Telefone', grupo: 'Cliente', tipo: 'texto', dado: 'telefone', ordem: false },
	};
}

/*
 * Colunas das visões somadas ("por produto" e "por cliente"). A coluna do agrupamento (produto ou cliente) é fixa e
 * vem primeiro; as contagens obedecem à situação escolhida na tela (padrão: só os locados).
 */
function colunasResumo() {
	return {
		series: { rotulo: 'Séries', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'series', ordem: 'series' },
		locados: { rotulo: 'Locadas', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'locados', ordem: 'locados' },
		devolvidos: { rotulo: 'Devolvidas', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'devolvidos', ordem: 'devolvidos' },
		media_dias: { rotulo: 'Média de dias', grupo: 'Totais', tipo: 'numero', padrao: true, dado: 'media_dias', ordem: 'media_dias' },
		ultima_locacao: { rotulo: 'Última locação', grupo: 'Totais', tipo: 'data', padrao: true, dado: 'ultima_locacao', ordem: 'ultima_locacao' },

		nao_registrados: { rotulo: 'Devolução não registrada', grupo: 'Totais', tipo: 'numero', dado: 'nao_registrados', ordem: 'nao_registrados' },
		vendidos: { rotulo: 'Vendidas', grupo: 'Totais', tipo: 'numero', dado: 'vendidos', ordem: 'vendidos' },
		maior_dias: { rotulo: 'Maior nº de dias', grupo: 'Totais', tipo: 'numero', dado: 'maior_dias', ordem: 'maior_dias' },
		primeira_locacao: { rotulo: 'Primeira locação', grupo: 'Totais', tipo: 'data', dado: 'primeira_locacao', ordem: 'primeira_locacao' },
		outros: { rotulo: 'Clientes / produtos', grupo: 'Totais', tipo: 'numero', dado: 'outros', ordem: 'outros' },
	};
}

const ATALHOS = [
	{ nome: 'Locados há mais de 1 ano', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['L'] }, { campo: 'dias', operador: 'maior', valor: 365 }] } },
	{ nome: 'Voltaram sem a devolução registrada', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['R', 'N'] }] } },
	{ nome: 'Locados para clientes inativos', definicao: { op: 'E', itens: [{ campo: 'situacao', operador: 'em', valor: ['L'] }, { campo: 'cliente_ativo', operador: 'nao' }] } },
];

async function permitido() {
	return () => true;
}

/** Opções das listas (também usadas nos filtros da tela: empresa, transação e grupo). */
async function opcoes(req) {
	const pri = `${P()}_principal`;
	const pub = `${P()}_publico`;
	const filial = await filiais.condicao(req, 'e.FILIAL');
	const filialTr = await filiais.condicao(req, 't.FILIAL');
	const [empresas, transacoes, grupos, marcas] = await Promise.all([
		consultar(`SELECT e.FILIAL valor, CONCAT(e.FILIAL, ' - ', COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ)) texto
			FROM ${pri}.empresas e WHERE 1 = 1${filial} ORDER BY e.FILIAL`).catch(() => []),
		// Transações de saída que controlam a locação por número de série (o código vale por empresa: junta os nomes)
		consultar(`SELECT t.CODIGO valor, CONCAT(t.CODIGO, ' - ', GROUP_CONCAT(DISTINCT TRIM(t.NOME) ORDER BY t.FILIAL SEPARATOR ' / ')) texto
			FROM ${pri}.transacoes t WHERE t.CONTROLA_LOCACAO_SERIE = 'S' AND t.ENT_SAI = 'S'${filialTr} GROUP BY t.CODIGO ORDER BY t.CODIGO`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${pub}.cad_pgru WHERE TRIM(COALESCE(NOME, '')) <> '' ORDER BY NOME`).catch(() => []),
		consultar(`SELECT CODIGO valor, TRIM(DESCRICAO) texto FROM ${pub}.cad_pmar WHERE TRIM(COALESCE(DESCRICAO, '')) <> '' ORDER BY DESCRICAO`).catch(() => []),
	]);
	const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));
	return {
		empresa: empresas, transacao: transacoes, grupo: grupos, marca: marcas,
		situacao: doMapa(SITUACOES), uf: UFS.map((uf) => ({ valor: uf, texto: uf })),
	};
}

/** GET /produtos_locados/filtros — campos, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const listas = await opcoes(req);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS, opcoes: listas });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de produtos locados:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos, colunas, colunasResumo, permitido, catalogo, opcoes,
	SITUACOES, SITUACOES_FILTRO, SQL_SITUACAO, SQL_DATA_RETORNO, SQL_DIAS,
};
