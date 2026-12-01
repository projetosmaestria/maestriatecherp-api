const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Lançamentos manuais de comissão marketplace (TFrmCadastroGestaoComissaoMarketplace e o Excluir do desktop).
 * Diferenças de propósito:
 *   - o tipo de lançamento escolhido é sempre gravado (na alteração o desktop não guardava o tipo que vinha preenchido
 *     e gravava a comissão com o tipo de lançamento 0, que a tela passava a tratar como calculada pela regra);
 *   - o pedido precisa existir e ser de empresa liberada ao usuário (o desktop aceitava o pedido 0 quando a lista
 *     estava vazia), e o vendedor precisa existir;
 *   - o lançamento manual já usado na conciliação financeira não é alterado nem excluído;
 *   - na alteração o pedido não muda (a comissão é do pedido).
 */

async function conferirVendedor(vendedor, tr) {
	const [v] = await b.consultar(`SELECT COUNT(*) AS n FROM ${b.PUB()}.cad_vend WHERE CODIGO = :v`, { v: Number(vendedor) || 0 }, tr);
	if (!Number(v.n)) throw regras.erro(422, `Vendedor/marketplace ${vendedor} não encontrado.`);
}

/** Grava o lançamento manual (novo com id 0). Devolve { id, antes, depois } no formato da tela. */
async function gravar(id, dados, { filiais = '' } = {}) {
	return b.emTransacao(null, async (tr) => {
		const antes = id ? await consulta.ler(id, { filiais, tr, travar: true }) : null;
		if (id && !antes) throw regras.erro(404, `Lançamento de comissão ${id} não encontrado.`);
		if (antes && antes.bloqueio) throw regras.erro(409, antes.bloqueio);
		const tipo = await consulta.tipoLancamento(dados.tipo_lancamento, tr);
		const m = regras.normalizarManual({ ...dados, pedido: antes ? antes.pedido : dados.pedido }, tipo);
		const pedido = await consulta.pedido(String(m.PEDIDO_ID), { filiais, tr });
		if (!pedido || pedido.codigo !== m.PEDIDO_ID) throw regras.erro(422, `Pedido ${m.PEDIDO_ID} não encontrado${filiais ? ' entre as empresas liberadas para você' : ''}.`);
		const vendedor = Number(dados.vendedor) || pedido.vendedor;
		await conferirVendedor(vendedor, tr);
		const valores = { ...m, VENDEDOR_MARKETPLACE_ID: vendedor, DATA_CADASTRO: `${m.data} 00:00:00` };
		delete valores.data;
		let codigo = id;
		if (antes) {
			await b.executar(`UPDATE ${b.PRI()}.comissao_marketplace SET TIPO = :TIPO, TIPO_LANCAMENTO_ID = :TIPO_LANCAMENTO_ID, VENDEDOR_MARKETPLACE_ID = :VENDEDOR_MARKETPLACE_ID,
				API_INTEGRACAO = :API_INTEGRACAO, PARCELA = :PARCELA, VALOR_BASE_CALCULO = :VALOR_BASE_CALCULO, VALOR_COMISSAO = :VALOR_COMISSAO, DATA_CADASTRO = :DATA_CADASTRO
				WHERE ID = :id`, { ...valores, id }, tr);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.comissao_marketplace (PEDIDO_ID, TIPO, TIPO_LANCAMENTO_ID, VENDEDOR_MARKETPLACE_ID, API_INTEGRACAO, PARCELA,
				VALOR_BASE_CALCULO, VALOR_COMISSAO, DATA_CADASTRO, IDENTIFICADO_CONCILIACAO) VALUES (:PEDIDO_ID, :TIPO, :TIPO_LANCAMENTO_ID, :VENDEDOR_MARKETPLACE_ID,
				:API_INTEGRACAO, :PARCELA, :VALOR_BASE_CALCULO, :VALOR_COMISSAO, :DATA_CADASTRO, 'N')`, valores, tr));
		}
		return { id: codigo, antes, depois: await consulta.ler(codigo, { tr }) };
	});
}

/** Exclui o lançamento manual. Devolve o lançamento excluído (para o log). */
async function excluir(id, { filiais = '' } = {}) {
	return b.emTransacao(null, async (tr) => {
		const l = await consulta.ler(id, { filiais, tr, travar: true });
		if (!l) throw regras.erro(404, `Lançamento de comissão ${id} não encontrado.`);
		if (l.bloqueio) throw regras.erro(409, l.bloqueio);
		await b.executar(`DELETE FROM ${b.PRI()}.comissao_marketplace WHERE ID = :id AND TIPO_LANCAMENTO_ID > 0`, { id: l.id }, tr);
		return l;
	});
}

module.exports = { gravar, excluir };
