const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * BALANÇO DE INVENTÁRIO × MOVIMENTO DE ESTOQUE (conferência compartilhada; só leitura).
 *
 * Mesma regra do desktop (_Shared/uFuncoesEstoque.pas: balancoAberto e balancoEncerrado), usada antes de gravar um
 * movimento pela rotina única de estoque (services/estoque/movimento.js):
 *   - balanço ABERTO (SITUACAO = 'A') da marca, do grupo e/ou do setor do movimento bloqueia;
 *   - balanço ENCERRADO (E/R) com encerramento depois do momento do movimento bloqueia (movimento retroativo).
 * Correção do desktop: lá a condição é "MARCA = 0 OR MARCA = :marca"; o banco grava NULL para "todas" (as colunas têm
 * chave estrangeira para marcas, grupos e setores, então 0 não é gravado) e o desktop nunca encontrava esses balanços.
 * Aqui nulo ou zero valem como "todas", que é o sentido do balanço.
 * Decisão 13 do balanço no SAX Web (09/12/2026): com o produto informado, vale a lista de itens do balanço
 * (itens_balanco do setor), que já respeita grupo, subgrupo, marca e a lista de produtos escolhidos; o filtro do
 * cabeçalho (com o subgrupo) só vale para balanço sem itens. Sem o produto, o cabeçalho decide, com o subgrupo quando
 * informado (sem ele, o subgrupo do balanço não restringe, como antes).
 *
 *   await balanco.bloqueio({ marca, grupo, subgrupo, setor, produto, momento }, { transaction })   mensagem ou null
 *   await balanco.bloqueioProduto({ produto, setor, momento }, { transaction })  idem, lendo marca e grupo do produto
 *   await balanco.corretorAberto({ produto, grupo }, { transaction })            corretor de estoque aberto (mensagem ou null)
 *   await balanco.conferirItens([{ produto, setor, rotulo }], { momento, transaction })  lista das mensagens (balanço e corretor)
 *
 * Corretor de estoque (_Shared/uFuncoesEstoque.pas corretorEstoqueAberto): corretor_estoque aberto (SITUACAO = 'A') sem
 * filtro ou com o filtro no produto/grupo bloqueia a movimentação. Correção do desktop: a nota (NF.pas l. 29924) passava a
 * constante da coluna da grade em vez do código do produto, e o corretor de um produto nunca bloqueava.
 *
 * Usado por: Acertos de estoque (controllers/compra/acerto_estoque.js), encerramento da ordem de produção
 * (controllers/ppcp/ordens_producao_encerramento.js) e, desde a etapa 2 do faturamento de saída (05/12/2026), pelas
 * notas: nota de entrada (services/financeiro/faturamento_entrada.js), faturar pedido e nota de saída manual.
 */

const numero = (v) => Number(v) || 0;
const TODOS = (coluna, parametro) => `(${coluna} IS NULL OR ${coluna} = 0 OR ${coluna} = :${parametro})`;

function consultar(sql, replacements, transaction) {
	return principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
}

/** Trecho "da marca 3, do grupo 5 e do setor 1" com o que o balanço restringe. */
function alcance(b) {
	const partes = [];
	if (numero(b.MARCA)) partes.push(`a marca ${b.MARCA}`);
	if (numero(b.GRUPO)) partes.push(`o grupo ${b.GRUPO}`);
	if (numero(b.SETOR)) partes.push(`o setor ${b.SETOR}`);
	if (!partes.length) return 'todas as marcas, grupos e setores';
	return partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

const dataBr = (d) => {
	const t = d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t.split('-').reverse().join('/') : t;
};

/**
 * Mensagem do bloqueio (para 409/422) ou null quando o movimento pode ser gravado.
 * momento: 'AAAA-MM-DD HH:MM:SS' do movimento (padrão: agora, no relógio do banco).
 */
async function bloqueio({ marca = 0, grupo = 0, subgrupo, setor = 0, produto = 0, momento = null } = {}, { transaction } = {}) {
	const PRI = bancoEmpresa.banco('principal');
	const r = { marca: numero(marca), grupo: numero(grupo), subgrupo: numero(subgrupo), setor: numero(setor), produto: numero(produto), momento };
	let cabecalho = `${TODOS('b.MARCA', 'marca')} AND ${TODOS('b.GRUPO', 'grupo')}`;
	if (subgrupo !== undefined && subgrupo !== null) cabecalho += ` AND ${TODOS('b.SUBGRUPO', 'subgrupo')}`;
	let cond = `${TODOS('b.SETOR', 'setor')} AND ${cabecalho}`;
	if (r.produto) {
		// Itens do balanço no setor; balanço sem itens (antigo) segue o cabeçalho
		cond = `${TODOS('b.SETOR', 'setor')} AND (EXISTS (SELECT 1 FROM ${PRI}.itens_balanco i WHERE i.BALANCO = b.CODIGO AND i.PRODUTO = :produto AND (:setor = 0 OR i.SETOR = :setor))
			OR (NOT EXISTS (SELECT 1 FROM ${PRI}.itens_balanco i2 WHERE i2.BALANCO = b.CODIGO) AND ${cabecalho}))`;
	}
	const [aberto] = await consultar(`SELECT b.CODIGO, b.MARCA, b.GRUPO, b.SETOR FROM ${PRI}.balancos b WHERE b.SITUACAO = 'A' AND ${cond} ORDER BY b.CODIGO LIMIT 1`, r, transaction);
	if (aberto) {
		return `Há um balanço de inventário aberto (nº ${aberto.CODIGO}) para ${r.produto ? `este produto em ${alcance(aberto)}` : alcance(aberto)}: não é possível movimentar o estoque até ele ser encerrado.`;
	}
	const [encerrado] = await consultar(`SELECT b.CODIGO, b.MARCA, b.GRUPO, b.SETOR, b.DATA_ENCER, TIME_FORMAT(b.HORA_ENCER, '%H:%i') HORA_ENCER FROM ${PRI}.balancos b
		WHERE b.SITUACAO IN ('E', 'R') AND ${cond} AND CONCAT(b.DATA_ENCER, ' ', b.HORA_ENCER) > ${momento ? ':momento' : 'NOW()'}
		ORDER BY b.DATA_ENCER DESC, b.HORA_ENCER DESC LIMIT 1`, r, transaction);
	if (encerrado) {
		return `Não é possível movimentar o estoque com data anterior ao encerramento do balanço nº ${encerrado.CODIGO} (${dataBr(encerrado.DATA_ENCER)} ${encerrado.HORA_ENCER}) de ${alcance(encerrado)}.`;
	}
	return null;
}

/** Igual a bloqueio(), com a marca, o grupo e o subgrupo lidos do cadastro do produto. */
async function bloqueioProduto({ produto, setor = 0, momento = null } = {}, { transaction } = {}) {
	const [p] = await consultar(`SELECT MARCA, GRUPO, SUBGRUPO FROM ${bancoEmpresa.banco('publico')}.cad_prod WHERE CODIGO = :produto`, { produto: numero(produto) }, transaction);
	return bloqueio({ marca: p ? p.MARCA : 0, grupo: p ? p.GRUPO : 0, subgrupo: p ? p.SUBGRUPO : 0, setor, produto, momento }, { transaction });
}

/** Corretor de estoque aberto para o produto (ou o grupo dele, ou sem filtro): mensagem ou null. */
async function corretorAberto({ produto = 0, grupo = 0 } = {}, { transaction } = {}) {
	const PRI = bancoEmpresa.banco('principal');
	const [c] = await consultar(`SELECT CODIGO, FILTRO_PRODUTO, FILTRO_GRUPO FROM ${PRI}.corretor_estoque WHERE SITUACAO = 'A'
		AND (IFNULL(FILTRO_PRODUTO, 0) = 0 OR FILTRO_PRODUTO = :produto) AND (IFNULL(FILTRO_GRUPO, 0) = 0 OR FILTRO_GRUPO = :grupo)
		ORDER BY CODIGO LIMIT 1`, { produto: numero(produto), grupo: numero(grupo) }, transaction).catch(() => []);
	if (!c) return null;
	const alvo = numero(c.FILTRO_PRODUTO) ? `o produto ${c.FILTRO_PRODUTO}` : numero(c.FILTRO_GRUPO) ? `o grupo ${c.FILTRO_GRUPO}` : 'todos os produtos';
	return `Há um corretor de estoque aberto (nº ${c.CODIGO}) para ${alvo}: não é possível movimentar o estoque até ele ser encerrado.`;
}

/**
 * Confere balanço (aberto ou encerrado depois do momento) e corretor de estoque de cada item que movimenta estoque.
 * itens: [{ produto, setor, rotulo }]. Devolve a lista das mensagens (vazia = pode gravar), uma por item bloqueado.
 */
async function conferirItens(itens, { momento = null, transaction } = {}) {
	const PUB = bancoEmpresa.banco('publico');
	const erros = [];
	const vistos = new Set();
	for (const i of itens || []) {
		const produto = numero(i.produto);
		const chave = `${produto}|${numero(i.setor)}`;
		if (!produto || vistos.has(chave)) continue;
		vistos.add(chave);
		const [p] = await consultar(`SELECT MARCA, GRUPO, SUBGRUPO FROM ${PUB}.cad_prod WHERE CODIGO = :produto`, { produto }, transaction);
		const marca = p ? p.MARCA : 0;
		const grupo = p ? p.GRUPO : 0;
		const msg = await bloqueio({ marca, grupo, subgrupo: p ? p.SUBGRUPO : 0, setor: i.setor, produto, momento }, { transaction }) || await corretorAberto({ produto, grupo }, { transaction });
		if (msg) erros.push(`${i.rotulo || `Produto ${produto}`}: ${msg}`);
	}
	return erros;
}

module.exports = { bloqueio, bloqueioProduto, alcance, corretorAberto, conferirItens };
