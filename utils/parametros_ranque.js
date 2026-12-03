const { QueryTypes } = require('sequelize');
const principal = require('../databases/sq_principal');
const parametrosCliente = require('./parametros_cliente');

/*
 * Parâmetros de Ranque de Vendas (SAX desktop: Configurações > Supervisor > Parâmetros Ranqueamento de Vendas,
 * u_cadastroParametrosRanqueVendas.pas), exibidos em Parâmetros > Parâmetros do sistema, assunto "Vendas: ranqueamento
 * de vendas" (catálogo utils/parametros_catalogo.js com tabela: 'parametros_ranquevendas'). Ficam nas mesmas tabelas do
 * desktop: principal.parametros_ranquevendas (uma linha só, para todas as empresas) e parametros_ranquevendas_transacao
 * (as transações, por empresa). Mudar aqui vale também no desktop. Lidos pelo Ranqueamento de Vendas e pelo Ranqueamento
 * de Vendas em Tempo Real (services/vendas/ranqueamento_vendas).
 *
 * As transações vão no catálogo como uma lista de "empresa-transação" (ex.: "1-26,2-26"); a lista vazia = todas as
 * transações de venda.
 */

const TABELA = 'parametros_ranquevendas';
const TABELA_TRANSACOES = 'parametros_ranquevendas_transacao';
const ehRanque = (d) => !!d && (d.tabela === TABELA || d.tabela === TABELA_TRANSACOES);
const semTabela = (erro) => erro && (erro.original || erro).errno === 1146;
const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

/** "1-26, 2-26" → ['1-26', '2-26'] (empresa-transação, sem repetir, em ordem). */
function listaTransacoes(v) {
	const itens = (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
	return [...new Set(itens)].sort((a, b) => {
		const [fa, ca] = a.split('-').map(Number);
		const [fb, cb] = b.split('-').map(Number);
		return fa - fb || ca - cb;
	});
}
const transacaoValida = (x) => /^\d{1,9}-\d{1,9}$/.test(x);

/** Valores das chaves do ranque no catálogo ({ chave: valor }), com o padrão quando não há linha ou tabela. */
async function ler(cat) {
	const chaves = Object.keys(cat).filter((k) => ehRanque(cat[k]));
	const valores = Object.fromEntries(chaves.map((k) => [k, cat[k].padrao ?? null]));
	if (!chaves.length) return valores;
	try {
		const [linha] = await consultar(`SELECT * FROM ${TABELA} ORDER BY ID_RANQUE LIMIT 1`);
		for (const k of chaves) {
			const d = cat[k];
			if (d.tabela === TABELA && linha && linha[d.coluna] !== undefined && linha[d.coluna] !== null) valores[k] = String(linha[d.coluna]);
		}
		const kTrans = chaves.find((k) => cat[k].tabela === TABELA_TRANSACOES);
		if (kTrans) {
			const trans = linha ? await consultar(`SELECT FILIAL_TRANSACAO f, LIG_ID_TRANSACAO c FROM ${TABELA_TRANSACOES} WHERE LIG_ID_RANQUE = :id`, { id: linha.ID_RANQUE }) : [];
			valores[kTrans] = listaTransacoes(trans.map((t) => `${t.f}-${t.c}`)).join(',');
		}
	} catch (erro) {
		if (!semTabela(erro)) throw erro;
	}
	return valores;
}

/** As tabelas existem nesta base? */
async function existe() {
	try {
		await consultar(`SELECT 1 FROM ${TABELA} LIMIT 1`);
		await consultar(`SELECT 1 FROM ${TABELA_TRANSACOES} LIMIT 1`);
		return true;
	} catch (erro) {
		if (semTabela(erro)) return false;
		throw erro;
	}
}

/**
 * Problemas dos valores do ranque antes de gravar: colunas que a base não tem (bases antigas sem SOMAR_FRETE) e
 * transações que não existem.
 */
async function problemas(cat, valores) {
	const lista = [];
	const colunas = Object.keys(valores).filter((k) => cat[k].tabela === TABELA).map((k) => cat[k].coluna);
	const existentes = colunas.length ? await parametrosCliente.colunasExistentes(TABELA, colunas) : [];
	for (const k of Object.keys(valores)) {
		if (cat[k].tabela === TABELA && !existentes.map((c) => c.toUpperCase()).includes(cat[k].coluna)) lista.push(`${cat[k].rotulo}: este parâmetro não existe nesta base`);
	}
	const kTrans = Object.keys(valores).find((k) => cat[k].tabela === TABELA_TRANSACOES);
	if (kTrans) {
		const itens = listaTransacoes(valores[kTrans]);
		if (itens.some((x) => !transacaoValida(x))) lista.push(`${cat[kTrans].rotulo}: escolha as transações da lista`);
		else if (itens.length) {
			const achadas = await consultar(`SELECT CONCAT(FILIAL, '-', CODIGO) k FROM transacoes WHERE CONCAT(FILIAL, '-', CODIGO) IN (:itens)`, { itens });
			const faltam = itens.filter((x) => !achadas.some((a) => a.k === x));
			if (faltam.length) lista.push(`${cat[kTrans].rotulo}: transação inexistente (${faltam.map((x) => x.replace('-', '/')).join(', ')}; empresa/transação)`);
		}
	}
	return lista;
}

/** Grava os valores (já validados): cria a linha do ranque se não houver e troca a lista de transações, numa transação. */
async function gravar(cat, valores) {
	const colunas = Object.keys(valores).filter((k) => cat[k].tabela === TABELA);
	const kTrans = Object.keys(valores).find((k) => cat[k].tabela === TABELA_TRANSACOES);
	await principal.transaction(async (transaction) => {
		let [linha] = await consultar(`SELECT ID_RANQUE id FROM ${TABELA} ORDER BY ID_RANQUE LIMIT 1 FOR UPDATE`, {}, transaction);
		if (!linha) {
			// Linha nova com os padrões do desktop para os parâmetros que não vieram (como a tela do desktop ao incluir)
			await principal.query(`INSERT INTO ${TABELA} (DESCONTAR_DEVOLUCOES, QTDE_CASAS_DECIMAIS, DIVISOR_EXIBICAO_VALORES, VALOR_MINIMO_VENDA, DATA_CADASTRO, EXIBIR_APELIDO_VENDEDOR, TIPO_VENDA_PROPORCIONAL)
				VALUES ('N', 2, 1, 0, CURDATE(), 'N', 'FIXO')`, { transaction });
			[linha] = await consultar(`SELECT ID_RANQUE id FROM ${TABELA} ORDER BY ID_RANQUE LIMIT 1`, {}, transaction);
		}
		if (colunas.length) {
			await principal.query(`UPDATE ${TABELA} SET ${colunas.map((k) => `${cat[k].coluna} = :${k}`).join(', ')} WHERE ID_RANQUE = :id`,
				{ replacements: { ...Object.fromEntries(colunas.map((k) => [k, valores[k]])), id: linha.id }, transaction });
		}
		if (kTrans) {
			await principal.query(`DELETE FROM ${TABELA_TRANSACOES} WHERE LIG_ID_RANQUE = :id`, { replacements: { id: linha.id }, transaction });
			for (const x of listaTransacoes(valores[kTrans])) {
				const [f, c] = x.split('-').map(Number);
				await principal.query(`INSERT INTO ${TABELA_TRANSACOES} (LIG_ID_RANQUE, LIG_ID_TRANSACAO, FILIAL_TRANSACAO) VALUES (:id, :c, :f)`, { replacements: { id: linha.id, c, f }, transaction });
			}
		}
	});
}

/**
 * Opções da lista de transações: as de venda (saída, tipo V) e as de devolução de venda (entrada, tipo D) de todas as
 * empresas, mais as gravadas que não servem mais, para a tela mostrar o valor atual.
 */
async function opcoesTransacoes(atual) {
	const linhas = await consultar(`SELECT t.FILIAL f, t.CODIGO c, TRIM(t.NOME) nome, t.TIPO tipo, t.ENT_SAI es
		FROM transacoes t WHERE (t.TIPO = 'V' AND t.ENT_SAI = 'S') OR (t.TIPO = 'D' AND t.ENT_SAI = 'E') ORDER BY t.FILIAL, t.CODIGO`).catch(() => []);
	const opcoes = {};
	for (const t of linhas) opcoes[`${t.f}-${t.c}`] = `Empresa ${t.f} · ${t.c} - ${t.nome || ''} (${t.tipo === 'D' ? 'devolução' : 'venda'})`;
	for (const x of listaTransacoes(atual)) if (!opcoes[x]) opcoes[x] = `Empresa ${x.split('-')[0]} · ${x.split('-')[1]} - transação que não é de venda nem de devolução (retire da lista)`;
	return opcoes;
}

module.exports = { TABELA, TABELA_TRANSACOES, ehRanque, ler, existe, problemas, gravar, opcoesTransacoes, listaTransacoes };
