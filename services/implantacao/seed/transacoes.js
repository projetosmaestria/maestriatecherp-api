/*
 * Séries de nota e transações padrão do Comércio (Compra de mercadoria, Venda de mercadoria, Devolução de compra e Devolução de
 * venda), a partir dos moldes de seed/moldes/ (extraídos de uma base de referência por implantacao/extrair_moldes.js).
 *
 * O que muda de uma empresa para outra é refeito aqui: números de nota recomeçam, centro de custo e setor apontam para os
 * cadastros criados nesta implantação, e o código fiscal avulso (CFOP03 fora do catálogo) é zerado. Os CFOP das transações
 * (CFOP01..) são códigos do catálogo `publico.regras_cfop`, copiado da base modelo, e valem para qualquer empresa.
 *
 * As regras de ICMS, PIS e COFINS (publico.regras_icms, itens_regra_*) NÃO são criadas aqui: dependem da UF e do regime
 * tributário da empresa e são definidas pelo fiscal (base_inicial_novos_clientes.md, item 21). Sem elas a nota não calcula
 * imposto; o pedido, o estoque e o financeiro funcionam normalmente.
 */

const series = require('./moldes/series.json');
const transacoes = require('./moldes/transacoes.json');

const copia = (linha) => JSON.parse(JSON.stringify(linha));

/** Séries da filial: os mesmos códigos do molde (as transações apontam para eles), com a numeração zerada. */
function linhasSeries(filial) {
	return series.map((s) => {
		const linha = { ...copia(s), FILIAL: filial, ULT_NF: 0 };
		// PS (pedido sem nota) e as de terceiros começam em 0; as emitidas pela empresa, na nota 1
		if (s.ORIGEM === 'P' && s.MODELO !== '01') linha.PRIM_NF = 1;
		return linha;
	});
}

/** As transações padrão da filial, ligadas ao centro de custo e ao setor criados na implantação. */
function linhasTransacoes(filial, { centroCusto, setor }) {
	return transacoes.map((t) => {
		const linha = { ...copia(t), FILIAL: filial, CENTRO_CUSTO: centroCusto, SETOR: t.SETOR ? setor : 0 };
		delete linha.ID; // a coluna é do banco (gerada)
		// CFOP03 do molde pode vir com um CFOP de 4 dígitos digitado à mão em vez de um código do catálogo
		if (Number(linha.CFOP03) > 1000) linha.CFOP03 = 0;
		return linha;
	});
}

module.exports = { linhasSeries, linhasTransacoes, series, transacoes };
