const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Locação por número de série (tabela produtos_locados), a mesma que o faturamento do SAX desktop grava e que o
 * relatório Vendas > Relatórios gerenciais > Produtos locados lê (controllers/vendas/produtos_locados.js).
 *
 * Desktop (VENDAS/NF.pas, btnGravarClick, ao gravar a nota e antes da NF-e), só quando a transação tem
 * CONTROLA_LOCACAO_SERIE = 'S' e o item movimenta estoque:
 *   - nota de SAÍDA: uma linha por lote/série do item (CHAVE_MVTO_LOCACAO = nota, SERIE = lotes_series.CODIGO);
 *   - nota de ENTRADA: fecha a locação aberta da série (CHAVE_MVTO_DEVOLUCAO = 0) com a nota e a data;
 *   - exclusão (_Shared/DADOS.pas, ExcluirFatur): apaga as linhas da nota de saída e reabre as que a nota de entrada fechou.
 *
 * Diferenças aprovadas em 29/11/2026 (o desktop não valida nada e usa a data do computador):
 *   - a data é a de saída/entrada da nota;
 *   - a devolução fecha só a locação aberta MAIS RECENTE da série (o desktop fecha todas), ignorando nota de locação cancelada;
 *   - série que já consta como locada (na saída) ou sem locação aberta (na entrada) gera aviso, sem bloquear a nota.
 *
 * Funções (sempre dentro da transação de quem grava a nota):
 *   await registrarItem({ nota, entSai, transacao, lotes, data, rotulo }, { transaction })  -> { avisos: [] }
 *   await desfazerNota(codigo, { transaction })   exclusão da nota: apaga as locações dela e reabre as devoluções
 */

const P = () => bancoEmpresa.prefixo();
const numero = (v) => Number(v) || 0;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });

function dataIso(v) {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const t = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
}

/** A transação controla a locação por série (Cadastros > Transações, "Controla locação por número de série"). */
function controla(transacao) {
	if (!transacao) return false;
	const v = typeof transacao.get === 'function' ? transacao.get('controla_locacao_serie') : transacao.controla_locacao_serie;
	return String(v || '').toUpperCase() === 'S';
}

/** Códigos de lotes_series distintos do item (o retorno de estoque.movimentar traz lote_serie em cada lote). */
function codigosDosLotes(lotes) {
	const codigos = (Array.isArray(lotes) ? lotes : [])
		.map((l) => numero(l && (l.lote_serie ?? l.loteSerie)))
		.filter((c) => c > 0);
	return [...new Set(codigos)];
}

/** Texto da série para os avisos ("série ABC123", "lote L1 / série ABC123"). */
async function nomesDasSeries(codigos, transaction) {
	const linhas = await consultar(
		`SELECT CODIGO, TRIM(SERIE) SERIE, TRIM(LOTE) LOTE FROM ${P()}_publico.lotes_series WHERE CODIGO IN (:codigos)`,
		{ codigos }, transaction
	);
	const nomes = new Map();
	for (const l of linhas) {
		const partes = [];
		if (l.LOTE) partes.push(`lote ${l.LOTE}`);
		if (l.SERIE) partes.push(`série ${l.SERIE}`);
		nomes.set(numero(l.CODIGO), partes.join(' / ') || `lote/série ${l.CODIGO}`);
	}
	return (c) => nomes.get(c) || `lote/série ${c}`;
}

/**
 * Registra a locação (saída) ou a devolução (entrada) dos lotes/séries de um item da nota.
 * entSai é o do movimento do item ('X' quando a transação não movimenta o tipo do produto: não grava, como o desktop).
 */
async function registrarItem({ nota, entSai, transacao, lotes, data, rotulo = '' }, { transaction } = {}) {
	const avisos = [];
	const chave = numero(nota);
	if (!chave || !controla(transacao) || (entSai !== 'S' && entSai !== 'E')) return { avisos };
	const codigos = codigosDosLotes(lotes);
	if (!codigos.length) return { avisos };
	const dia = dataIso(data) || dataIso(new Date());
	const nome = await nomesDasSeries(codigos, transaction);
	const prefixo = rotulo ? `${rotulo}: ` : '';

	for (const serie of codigos) {
		// Locação aberta mais recente da série (nota de locação não cancelada), travada até o fim da transação
		const [aberta] = await consultar(`
			SELECT pl.CODIGO, pl.CHAVE_MVTO_LOCACAO, nf.NUMERO_NF
			  FROM ${P()}_principal.produtos_locados pl
			  JOIN ${P()}_principal.cad_nf nf ON nf.CODIGO = pl.CHAVE_MVTO_LOCACAO
			 WHERE pl.SERIE = :serie AND pl.CHAVE_MVTO_DEVOLUCAO = 0 AND pl.CHAVE_MVTO_LOCACAO <> :chave
			   AND COALESCE(nf.CANCELADA, 'N') <> 'S'
			 ORDER BY pl.DATA_LOCACAO DESC, pl.CODIGO DESC
			 LIMIT 1
			 FOR UPDATE`, { serie, chave }, transaction);

		if (entSai === 'S') {
			if (aberta) {
				avisos.push(`${prefixo}a ${nome(serie)} já consta como locada na nota ${aberta.NUMERO_NF || aberta.CHAVE_MVTO_LOCACAO}, sem devolução registrada. A nova locação foi registrada; a anterior aparece no relatório Produtos locados como "Devolução não registrada".`);
			}
			// A mesma série em dois itens da nota grava uma linha só (chave única CHAVE_MVTO_LOCACAO + SERIE)
			await executar(`
				INSERT INTO ${P()}_principal.produtos_locados (SERIE, CHAVE_MVTO_LOCACAO, DATA_LOCACAO)
				VALUES (:serie, :chave, :dia)
				ON DUPLICATE KEY UPDATE CODIGO = CODIGO`, { serie, chave, dia }, transaction);
		} else if (aberta) {
			await executar(`
				UPDATE ${P()}_principal.produtos_locados SET CHAVE_MVTO_DEVOLUCAO = :chave, DATA_DEVOLUCAO = :dia
				 WHERE CODIGO = :codigo`, { chave, dia, codigo: aberta.CODIGO }, transaction);
		} else {
			avisos.push(`${prefixo}a ${nome(serie)} não tem locação em aberto: a devolução não foi registrada no relatório Produtos locados.`);
		}
	}
	return { avisos };
}

/** Exclusão da nota (como ExcluirFatur do desktop): apaga as locações que ela criou e reabre as que ela devolveu. */
async function desfazerNota(codigo, { transaction } = {}) {
	const chave = numero(codigo);
	if (!chave) return;
	await executar(`DELETE FROM ${P()}_principal.produtos_locados WHERE CHAVE_MVTO_LOCACAO = :chave`, { chave }, transaction);
	await executar(`
		UPDATE ${P()}_principal.produtos_locados SET CHAVE_MVTO_DEVOLUCAO = 0, DATA_DEVOLUCAO = DEFAULT
		 WHERE CHAVE_MVTO_DEVOLUCAO = :chave`, { chave }, transaction);
}

module.exports = { registrarItem, desfazerNota, _interno: { controla, codigosDosLotes, dataIso } };
