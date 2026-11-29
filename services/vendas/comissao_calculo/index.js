const b = require('../../financeiro/baixa/banco');
const { calcularNota } = require('./nota');
const { calcularPedido } = require('./pedido');
const dadosMod = require('./dados');
const regra = require('./regra');

/*
 * Motor de cálculo da comissão (fiel ao SAX desktop). Levantamento das regras: docs/comissoes/motor_calculo.md.
 *   regra.js           escolha da regra (RegraComissaoNew) e o % que ela dá
 *   nota.js            itens da nota (Gerador de comissões s/faturamento e gravação da nota)
 *   pedido.js          itens do orçamento/pedido (Gerador de comissões s/pedido)
 *   dados.js           leitura das tabelas (SQL fixo; `consultar` injetado)
 *   arredondamento.js  arredondamentos do Delphi e do MySQL
 * Funções puras (calcularNota, calcularPedido) recebem os dados já lidos; estas, com a transação da API, leem e calculam.
 */

function leitor(t) {
	return dadosMod.criar((sql, parametros) => b.consultar(sql, parametros, t), { pri: b.PRI(), pub: b.PUB(), fin: b.FIN() });
}

/** Comissão dos itens da nota pela regra (como o Gerador de comissões). `vendedor`: só este vendedor. */
async function nota(t, codigo, { vendedor = 0, origem = 'gerador' } = {}) {
	const dados = await leitor(t).nota(codigo, { vendedor });
	if (!dados) return null;
	return { ...calcularNota(dados, { vendedor, origem }), dados };
}

/** Comissão dos itens do orçamento/pedido pela regra (como o Gerador de comissões s/pedido). */
async function pedido(t, codigo, { vendedor = 0 } = {}) {
	const dados = await leitor(t).pedido(codigo);
	if (!dados) return null;
	return { ...calcularPedido(dados, { vendedor }), dados };
}

module.exports = { nota, pedido, calcularNota, calcularPedido, leitor, regra, criarLeitor: dadosMod.criar };
