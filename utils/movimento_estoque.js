const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');

/*
 * Movimento de estoque por setor (mvto_produtos + prod_setor) usado pelo PPCP (encerramento e estorno da ordem de
 * produção). Regra: o movimento e o estoque do setor andam sempre juntos, na mesma transação — gravar() insere o
 * movimento e já aplica a diferença no prod_setor (criando a linha do setor quando falta); desfazer() devolve a
 * diferença ao setor e apaga o movimento. Nenhum caminho grava um sem o outro.
 * Isolado aqui para poder virar a rotina única de estoque da API.
 *
 *   await gravar({ chave, item, tipo, entSai, produto, setor, quantidade, unidade, itemUnid, fatorVal, fatorQtde,
 *                  valor, custoMedio, ultCusto, dia, hora, complemento }, transaction)   => { diferenca, estoqueAntes, existia }
 *   await desfazer(linhaMvto, transaction)      linha de mvto_produtos com CODIGO, TIPO, ENT_SAI, PRODUTO, SETOR, QUANTIDADE, FATOR_QTDE
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const q = (sql, replacements, transaction) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const exec = (sql, replacements, transaction) => dbPrincipal.query(sql, { replacements, transaction });

// Tipos com a regra de fatores do encerramento da consulta do desktop (P = entrada do produto acabado, PU = baixa do componente)
const TIPOS_FATOR = new Set(['P', 'PU']);

/**
 * Diferença no estoque do setor, pela regra de fatores do desktop (u_dm_ordem_producao). Entrada: fator igual soma a
 * quantidade, senão multiplica pelo fator do setor. Saída: fator igual baixa a quantidade; fator de entrada e do setor
 * iguais e > 1 divide; senão multiplica pelo fator do setor. Fator 0 no setor vale 1. Positivo = entra; negativo = sai.
 */
function diferencaSetor({ entrada, quantidade, fatorMovimento, fatorSetor, fatorEntrada }) {
	const fs = numero(fatorSetor) || 1;
	const fm = numero(fatorMovimento) || 1;
	let base;
	if (entrada) base = fm === fs ? quantidade : quantidade * fs;
	else if (fm === fs) base = quantidade;
	else if (numero(fatorEntrada) > 1 && fs > 1 && numero(fatorEntrada) === fs) base = quantidade / fs;
	else base = quantidade * fs;
	return arred(entrada ? base : -base);
}

async function lerSetor(produto, setor, transaction) {
	const [ps] = await q(`SELECT ps.ESTOQUE, ps.FATOR_QTDE,
		(SELECT u.FATOR_QTDE FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = ps.PRODUTO AND u.PADR_ENT = 'S' LIMIT 1) FATOR_ENTRADA
		FROM ${PRI()}.prod_setor ps WHERE ps.PRODUTO = :produto AND ps.SETOR = :setor AND ps.LIG_COD_REFERENCIA = 0 LIMIT 1 FOR UPDATE`, { produto, setor }, transaction);
	return ps || null;
}

async function aplicarSetor(produto, setor, diferenca, existe, transaction) {
	if (existe) {
		await exec(`UPDATE ${PRI()}.prod_setor SET ESTOQUE = ESTOQUE + :diferenca WHERE PRODUTO = :produto AND SETOR = :setor AND LIG_COD_REFERENCIA = 0`,
			{ diferenca, produto, setor }, transaction);
	} else {
		await exec(`INSERT INTO ${PRI()}.prod_setor (SETOR, PRODUTO, LIG_COD_REFERENCIA, FATOR_QTDE, ESTOQUE, LOCAL_PRODUTO) VALUES (:setor, :produto, 0, 1, :diferenca, '')`,
			{ diferenca, produto, setor }, transaction);
	}
}

/** Grava o movimento e o estoque do setor juntos. quantidade = na unidade base (o movimento grava × fatorQtde). */
async function gravar(m, transaction) {
	if (!transaction) throw new Error('movimento_estoque.gravar exige uma transação');
	if (!(numero(m.produto) > 0) || !(numero(m.setor) > 0)) throw new Error(`Movimento de estoque sem produto ou setor (produto ${m.produto}, setor ${m.setor})`);
	const fatorQtde = numero(m.fatorQtde) || 1;
	const entrada = m.entSai === 'E';
	await exec(`INSERT INTO ${PRI()}.mvto_produtos (
			CHAVE_MVTO, ITEM, TIPO, ENT_SAI, MOV_SALDO, PRODUTO, GRADE, UNIDADE, ITEM_UNID, FATOR_VAL, FATOR_QTDE, QUANTIDADE,
			VALOR_UNITARIO, VALOR_DESCONTO, TOTAL, ALIQ_ICMS, INCI_ICMS, DIFER, JUST_ICMS, JUST_SUBST, ALIQ_VAL_IPI, JUST_IPI,
			DATA_MVTO, HORA_MVTO, PRECO_TABELA, TABELA, CUSTO_MEDIO, ULT_CUSTO, COD_TABELA, SETOR, VEIO_PED, COMPLEMENTO, CANCELADA, ENCERRAMENTO_PARCIAL_ID
		) VALUES (
			:chave, :item, :tipo, :entSai, 'N', :produto, 0, :unidade, :itemUnid, :fatorVal, :fatorQtde, :quantidadeMovimento,
			:valor, 0, 0, 0, 0, 0, '', '', 0, '',
			:dia, :hora, 0, '', :custoMedio, :ultCusto, 0, :setor, 'N', :complemento, 'N', NULL)`, {
		chave: m.chave, item: m.item, tipo: m.tipo, entSai: entrada ? 'E' : 'S', produto: m.produto, unidade: m.unidade || 'UND',
		itemUnid: numero(m.itemUnid), fatorVal: numero(m.fatorVal) || 1, fatorQtde, quantidadeMovimento: arred(numero(m.quantidade) * fatorQtde),
		valor: arred(m.valor, 5), dia: m.dia, hora: m.hora, custoMedio: arred(m.custoMedio, 5), ultCusto: arred(m.ultCusto, 5),
		setor: m.setor, complemento: m.complemento || '',
	}, transaction);
	const ps = await lerSetor(m.produto, m.setor, transaction);
	const diferenca = diferencaSetor({ entrada, quantidade: numero(m.quantidade), fatorMovimento: fatorQtde, fatorSetor: ps && ps.FATOR_QTDE, fatorEntrada: ps && ps.FATOR_ENTRADA });
	await aplicarSetor(m.produto, m.setor, diferenca, !!ps, transaction);
	return { diferenca, estoqueAntes: numero(ps && ps.ESTOQUE), existia: !!ps };
}

/**
 * Desfaz um movimento: devolve ao setor a diferença que ele aplicou e apaga o movimento, juntos. Movimento sem setor ou
 * sem quantidade (encerramentos antigos com setor 0) não mexeu no estoque: só é apagado.
 */
async function desfazer(m, transaction) {
	if (!transaction) throw new Error('movimento_estoque.desfazer exige uma transação');
	const quantidade = numero(m.QUANTIDADE);
	if (quantidade > 0 && numero(m.SETOR) > 0 && numero(m.PRODUTO) > 0) {
		const ps = await lerSetor(m.PRODUTO, m.SETOR, transaction);
		let diferenca;
		if (TIPOS_FATOR.has(m.TIPO)) {
			const fm = numero(m.FATOR_QTDE) || 1;
			diferenca = -diferencaSetor({ entrada: m.ENT_SAI === 'E', quantidade: quantidade / fm, fatorMovimento: fm, fatorSetor: ps && ps.FATOR_QTDE, fatorEntrada: ps && ps.FATOR_ENTRADA });
		} else {
			// Tipos do encerramento antigo (PP/PSD/PST/PED), gravados sem a regra de fatores: entrada vira saída e vice-versa
			diferenca = m.ENT_SAI === 'E' ? -quantidade : quantidade;
		}
		await aplicarSetor(m.PRODUTO, m.SETOR, diferenca, !!ps, transaction);
	}
	await exec(`DELETE FROM ${PRI()}.mvto_produtos WHERE CODIGO = :codigo`, { codigo: m.CODIGO }, transaction);
}

module.exports = { gravar, desfazer, diferencaSetor, lerSetor };
