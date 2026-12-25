const filiais = require('../../../utils/filiais_usuario');
const c = require('../conferencia/comum');
const regras = require('./regras');
const ctx = require('./contexto');

/*
 * Aviso de item em garantia (parâmetro da empresa AVISO_GARANTIA), como a Venda rápida do desktop
 * (VENDAS/PDV/uVendaRapidaItemServico.pas): o produto tem garantia (cad_prod.GARANTIA, em meses) e o cliente da venda
 * já o comprou dentro do prazo. Só avisa: quem decide se é nova compra ou garantia é o operador.
 *
 * Diferente do desktop: o cliente padrão da empresa (consumidor final) não gera aviso, porque as compras dele são de
 * pessoas diferentes; e só contam as vendas das empresas liberadas ao operador.
 */

const LIMITE_PRODUTOS = 200;

/** Texto do aviso. Pura. */
function mensagem({ descricao, meses, quantidade, unidade }) {
	const qtde = String(Number(Number(quantidade).toFixed(3))).replace('.', ',');
	return `${descricao}: este cliente comprou ${qtde}${unidade ? ` ${unidade}` : ''} há menos de ${meses} ${meses === 1 ? 'mês' : 'meses'} (prazo da garantia).`;
}

/** GET /pdv/garantia?empresa=&cliente=&produtos=1,2 — { avisos: [{ produto, descricao, meses, quantidade, unidade, mensagem }] } */
async function consultar(req, query = {}) {
	const filial = c.inteiro(query.empresa);
	await ctx.exigirAcesso(req, filial);
	const cliente = c.inteiro(query.cliente);
	const produtos = [...new Set(c.texto(query.produtos).split(',').map((x) => c.inteiro(x)).filter((x) => x > 0))].slice(0, LIMITE_PRODUTOS);
	if (!cliente || !produtos.length) throw new regras.ErroPdv(422, 'campos_invalidos', 'Informe o cliente e os produtos.');
	const emp = await ctx.empresa(filial);
	if (!emp || !emp.aviso_garantia || cliente === emp.cliente_padrao) return { avisos: [] };
	const linhas = await c.consultar(`SELECT P.CODIGO, TRIM(P.DESCRICAO) DESCRICAO, P.GARANTIA, SUM(MP.QUANTIDADE) COMPRADO,
			(SELECT TRIM(U.SIGLA) FROM ${c.PUB()}.unid_prod U WHERE U.PRODUTO = P.CODIGO AND U.FATOR_VAL = 1 AND U.FATOR_QTDE = 1 ORDER BY U.ITEM LIMIT 1) SIGLA
		FROM ${c.PRI()}.cad_nf NF
		INNER JOIN ${c.PRI()}.transacoes T ON T.CODIGO = NF.TRANSACAO AND T.FILIAL = NF.FILIAL AND T.TIPO = 'V'
		INNER JOIN ${c.PRI()}.mvto_produtos MP ON MP.CHAVE_MVTO = NF.CODIGO AND MP.TIPO = 'F'
		INNER JOIN ${c.PUB()}.cad_prod P ON P.CODIGO = MP.PRODUTO
		WHERE NF.CLI_FOR = 'C' AND NF.CODIGO_CLI_FOR = :cliente AND NF.CANCELADA = 'N' AND MP.PRODUTO IN (:produtos) AND P.GARANTIA > 0
			AND NF.DATA_EMISSAO >= DATE_SUB(CURDATE(), INTERVAL P.GARANTIA MONTH)${await filiais.condicao(req, 'NF.FILIAL')}
		GROUP BY P.CODIGO, P.DESCRICAO, P.GARANTIA HAVING COMPRADO > 0 ORDER BY P.DESCRICAO`, { cliente, produtos });
	return {
		avisos: linhas.map((l) => {
			const a = { produto: Number(l.CODIGO), descricao: c.texto(l.DESCRICAO), meses: Number(l.GARANTIA), quantidade: c.n(l.COMPRADO), unidade: c.texto(l.SIGLA) };
			return { ...a, mensagem: mensagem(a) };
		}),
	};
}

module.exports = { consultar, mensagem };
