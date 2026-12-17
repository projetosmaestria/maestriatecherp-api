const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const unidadesEstoque = require('./unidades');
const { consultarComIndiceDeData } = require('./indice_data_mvto');

/*
 * RELATÓRIO MOVIMENTAÇÃO DE PRODUTOS POR INTERVALO (desktop VENDAS/CurvaABC.pas, TForm_CurvaABC; menu Compras >
 * Relatórios Gerenciais > Movimentação de produtos por intervalo, permissão 030.01). Só leitura.
 *
 * Entradas e saídas de faturamento (mvto_produtos TIPO F que mexeu no estoque, sem cancelados) de cada produto em
 * até seis intervalos de datas, com o total de cada lado, o saldo (entradas − saídas) e o estoque atual.
 *
 * Regras (decisões em docs/movimentacao_produtos/01_levantamento.md):
 *   - a data é a do movimento (DATA_MVTO, com índice); o desktop usava a data de saída/entrada da nota, que é a mesma
 *     nas bases conferidas (19 diferenças em 10 mil movimentos numa delas);
 *   - os intervalos não se sobrepõem (no desktop um movimento caía só no primeiro intervalo que o continha);
 *   - quantidades na unidade escolhida (o desktop somava na unidade base);
 *   - estoque atual = prod_setor dos setores liberados da empresa que compõem o estoque atual.
 */

const PRINCIPAL = () => bancoEmpresa.banco('principal');
const PUBLICO = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 6) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;

const MAXIMO_INTERVALOS = 6;
// Identificação do produto na primeira coluna e ordem do relatório (ComboBox1 do desktop)
const IDENTIFICACOES = {
	descricao: { texto: 'Descrição do produto', ordem: 'p.DESCRICAO, m.PRODUTO' },
	codigo: { texto: 'Código do produto', ordem: 'm.PRODUTO' },
	codigo_barras: { texto: 'Código de barras / número do fabricante', ordem: 'p.NUM_FABRICANTE, m.PRODUTO' },
	referencia: { texto: 'Referência / número original', ordem: 'p.NUM_ORIGINAL, m.PRODUTO' },
};
const UNIDADES = { base: 'Unidade base (fator 1)', saida: 'Unidade padrão de saída', entrada: 'Unidade padrão de entrada' };

/** FROM do relatório: a nota fiscal só entra quando há filtro de transação. `dica` = dica de índice de mvto_produtos. */
const DE = (f, dica = '') => `FROM ${PRINCIPAL()}.mvto_produtos m${dica}
	LEFT JOIN ${PUBLICO()}.cad_prod p ON p.CODIGO = m.PRODUTO${f.transacoes.length ? `
	LEFT JOIN ${PRINCIPAL()}.cad_nf n ON n.CODIGO = m.CHAVE_MVTO` : ''}`;
/** Consulta pelo índice de data, exceto com filtro de um produto (o índice de PRODUTO é melhor). */
const consultarPeriodo = (f, montarSql, repl) => consultarComIndiceDeData(consultar, montarSql, repl, !f.produto);

/** WHERE e valores: faturamento que mexeu no estoque, num dos intervalos, nos setores e com os filtros do produto. */
function montarFiltro(f) {
	const intervalos = f.intervalos.map((_, i) => `m.DATA_MVTO BETWEEN :ini${i} AND :fim${i}`);
	const where = ["m.TIPO = 'F'", "m.ENT_SAI IN ('E', 'S')", "m.CANCELADA = 'N'", 'm.PRODUTO > 0', 'm.SETOR IN (:setores)',
		'm.DATA_MVTO BETWEEN :inicio AND :fim', `(${intervalos.join(' OR ')})`];
	const repl = { setores: f.setores, inicio: f.intervalos[0].inicio, fim: f.intervalos[f.intervalos.length - 1].fim };
	f.intervalos.forEach((iv, i) => { repl[`ini${i}`] = iv.inicio; repl[`fim${i}`] = iv.fim; });
	const se = (condicao, valores = {}) => { where.push(condicao); Object.assign(repl, valores); };
	if (f.produto) se('m.PRODUTO = :produto', { produto: f.produto });
	if (f.grupo) se('p.GRUPO = :grupo', { grupo: f.grupo });
	if (f.subgrupo) se('p.SUBGRUPO = :subgrupo', { subgrupo: f.subgrupo });
	if (f.marca) se('p.MARCA = :marca', { marca: f.marca });
	if (f.categoria) se('p.CATEGORIA = :categoria', { categoria: f.categoria });
	if (f.fornecedor) {
		se(`(p.ULT_FORNECEDOR = :fornecedor OR m.PRODUTO IN (SELECT fp.PRODUTO FROM ${PRINCIPAL()}.for_prod fp WHERE fp.FORNECEDOR = :fornecedor))`, { fornecedor: f.fornecedor });
	}
	if (f.transacoes.length) {
		const ors = f.transacoes.map((t, i) => { repl[`tf${i}`] = t.filial; repl[`tc${i}`] = t.codigo; return `(n.FILIAL = :tf${i} AND n.TRANSACAO = :tc${i})`; });
		se(`(${ors.join(' OR ')})`);
	}
	return { where: where.join(' AND '), repl };
}

/** Produtos com movimento nos intervalos, na ordem da identificação escolhida. */
async function listarProdutos(f) {
	const { where, repl } = montarFiltro(f);
	const linhas = await consultarPeriodo(f, (dica) => `SELECT m.PRODUTO produto
		${DE(f, dica)}
		WHERE ${where}
		GROUP BY m.PRODUTO, p.DESCRICAO, p.NUM_FABRICANTE, p.NUM_ORIGINAL
		ORDER BY ${IDENTIFICACOES[f.identificacao].ordem}`, repl);
	return linhas.map((l) => numero(l.produto));
}

/** Colunas de soma por intervalo: e0, s0, e1, s1... (unidade base). */
function colunasDosIntervalos(f) {
	return f.intervalos.map((_, i) => `SUM(IF(m.DATA_MVTO BETWEEN :ini${i} AND :fim${i} AND m.ENT_SAI = 'E', m.QUANTIDADE, 0)) e${i},
		SUM(IF(m.DATA_MVTO BETWEEN :ini${i} AND :fim${i} AND m.ENT_SAI = 'S', m.QUANTIDADE, 0)) s${i}`).join(',\n\t\t');
}

/** Entradas e saídas de cada produto em cada intervalo (unidade base). */
async function quantidadesDosProdutos(f, produtos) {
	const mapa = new Map();
	if (!produtos.length) return mapa;
	const { where, repl } = montarFiltro(f);
	const linhas = await consultar(`SELECT m.PRODUTO produto, ${colunasDosIntervalos(f)}
		${DE(f)}
		WHERE ${where} AND m.PRODUTO IN (:pagina_produtos)
		GROUP BY m.PRODUTO`, { ...repl, pagina_produtos: produtos });
	for (const l of linhas) {
		mapa.set(numero(l.produto), f.intervalos.map((_, i) => ({ entradas: numero(l[`e${i}`]), saidas: numero(l[`s${i}`]) })));
	}
	return mapa;
}

/** Entradas e saídas de cada intervalo no filtro inteiro, na unidade base (rodapé quando a tela usa a base). */
async function totaisGerais(f) {
	const { where, repl } = montarFiltro(f);
	const [l = {}] = await consultarPeriodo(f, (dica) => `SELECT ${colunasDosIntervalos(f)} ${DE(f, dica)} WHERE ${where}`, repl);
	const intervalos = f.intervalos.map((_, i) => ({ entradas: arred(l[`e${i}`]), saidas: arred(l[`s${i}`]) }));
	const entradas = intervalos.reduce((s, iv) => s + iv.entradas, 0);
	const saidas = intervalos.reduce((s, iv) => s + iv.saidas, 0);
	return { intervalos, entradas: arred(entradas), saidas: arred(saidas), saldo: arred(entradas - saidas) };
}

/** Estoque atual (unidade base) dos produtos nos setores que compõem o estoque atual. */
async function estoquesAtuais(setores, produtos) {
	const mapa = new Map();
	if (!produtos.length || !setores.length) return mapa;
	const linhas = await consultar(`SELECT ps.PRODUTO produto, SUM(${unidadesEstoque.sql.saldoBase('ps', 'ups')}) estoque
		FROM ${PRINCIPAL()}.prod_setor ps
		LEFT JOIN ${PUBLICO()}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		WHERE ps.LIG_COD_REFERENCIA = 0 AND ps.SETOR IN (:setores) AND ps.PRODUTO IN (:produtos)
		GROUP BY ps.PRODUTO`, { setores, produtos });
	for (const l of linhas) mapa.set(numero(l.produto), numero(l.estoque));
	return mapa;
}

/* ------------------------------------------------------------------ montagem (sem banco) */

/** Linha de um produto na unidade exibida: cada intervalo, os totais, o saldo e o estoque atual. */
function montarLinha(produto, ctx) {
	const { fator, quantidades, estoque } = ctx;
	const intervalos = quantidades.map((q) => ({ entradas: arred(q.entradas / fator), saidas: arred(q.saidas / fator) }));
	const entradas = quantidades.reduce((s, q) => s + q.entradas, 0);
	const saidas = quantidades.reduce((s, q) => s + q.saidas, 0);
	return {
		...produto, intervalos, entradas: arred(entradas / fator), saidas: arred(saidas / fator),
		saldo: arred((entradas - saidas) / fator), estoque_atual: arred(numero(estoque) / fator),
	};
}

/**
 * Intervalos padrão do desktop: o mês atual e os três anteriores, do mais antigo para o mais novo (o 4º é o mês atual
 * inteiro). `hoje` em AAAA-MM-DD.
 */
function intervalosPadrao(hoje, quantidade = 4) {
	const [ano, mes] = hoje.split('-').map(Number);
	const lista = [];
	for (let k = quantidade - 1; k >= 0; k--) {
		const inicio = new Date(Date.UTC(ano, mes - 1 - k, 1));
		const fim = new Date(Date.UTC(inicio.getUTCFullYear(), inicio.getUTCMonth() + 1, 0));
		lista.push({ inicio: inicio.toISOString().slice(0, 10), fim: fim.toISOString().slice(0, 10) });
	}
	return lista;
}

/** Erros dos intervalos (ordem, sobreposição, quantidade). Lista vazia = válidos. Espera datas AAAA-MM-DD válidas. */
function validarIntervalos(intervalos) {
	const erros = [];
	if (!intervalos.length) erros.push('Informe ao menos um intervalo de datas.');
	if (intervalos.length > MAXIMO_INTERVALOS) erros.push(`Use no máximo ${MAXIMO_INTERVALOS} intervalos.`);
	intervalos.forEach((iv, i) => {
		if (iv.inicio > iv.fim) erros.push(`No ${i + 1}º intervalo a data inicial é depois da final.`);
		if (i > 0 && iv.inicio <= intervalos[i - 1].fim) erros.push(`O ${i + 1}º intervalo começa antes do fim do ${i}º: use intervalos em ordem e sem sobreposição.`);
	});
	return erros;
}

module.exports = {
	MAXIMO_INTERVALOS, IDENTIFICACOES, UNIDADES,
	montarFiltro, listarProdutos, quantidadesDosProdutos, totaisGerais, estoquesAtuais, montarLinha, intervalosPadrao, validarIntervalos,
};
