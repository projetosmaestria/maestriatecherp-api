const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const { URLS } = require('./tabelas');
const empresas = require('./empresas');

/*
 * Produtos Mercos (TFrmProdutosMercos / getListaProdutos do desktop): os produtos cadastrados na Mercos de cada empresa
 * ativa, com saldo e preço de tabela, separados entre os que existem no SAX e os que não existem. Só leitura.
 *
 * Diferenças do desktop (erros corrigidos):
 * - a ligação com o SAX é pelo código Mercos da empresa (produto_mercos_ids, gravado pela integração); o desktop
 *   procurava cad_prod.MERCOS_ID, coluna que só existe em um banco (nos outros a tela dava erro);
 * - todas as páginas da Mercos são lidas (o desktop lia só os primeiros 50 produtos);
 * - o produto escolhido é consultado pelos seus códigos Mercos (o desktop ignorava a escolha e trazia todos);
 * - a ligação é feita em lote (o desktop abria o produto um a um).
 */

/** Produtos do SAX de cada código Mercos da empresa. */
async function ligarAoSax(empresa, itens, tr = null) {
	const codigos = [...new Set(itens.map((i) => i.mercos_id).filter(Boolean))];
	const mapa = new Map();
	for (let i = 0; i < codigos.length; i += 1000) {
		const parte = codigos.slice(i, i + 1000);
		const l = await b.consultar(`SELECT pmi.MERCOS_ID m, cp.CODIGO codigo, TRIM(cp.DESCRICAO) descricao FROM ${b.PUB()}.produto_mercos_ids pmi
			JOIN ${b.PUB()}.cad_prod cp ON cp.CODIGO = pmi.PRODUTO_ID WHERE pmi.EMPRESA_ID = :e AND pmi.MERCOS_ID IN (:l) ORDER BY pmi.ID`, { e: empresa.filial, l: parte }, tr);
		for (const x of l) if (!mapa.has(String(x.m))) mapa.set(String(x.m), x);
	}
	return itens.map((i) => {
		const sax = mapa.get(i.mercos_id);
		return { ...i, produto: sax ? Number(sax.codigo) : 0, produto_descricao: sax ? sax.descricao || '' : '' };
	});
}

/** Códigos Mercos do produto do SAX na empresa (produto_mercos_ids; um por unidade). */
async function codigosDoProduto(produto, empresa, tr = null) {
	const l = await b.consultar(`SELECT MERCOS_ID m FROM ${b.PUB()}.produto_mercos_ids WHERE PRODUTO_ID = :p AND EMPRESA_ID = :e AND IFNULL(MERCOS_ID, '') <> '' ORDER BY ID`,
		{ p: produto, e: empresa.filial }, tr);
	return [...new Set(l.map((x) => String(x.m).trim()))];
}

/**
 * Consulta. q: { empresa (opcional: todas as ativas), produto (opcional: código do SAX) }. Devolve os cadastrados, os não
 * cadastrados no SAX e os avisos (empresa com mais páginas que o limite, produto sem código Mercos).
 */
async function consultar(q, ctx, api) {
	const lista = Number(q.empresa) ? [await empresas.empresa(q.empresa, ctx)] : await empresas.ativas(ctx);
	if (!lista.length) throw new ErroBaixa(404, 'Nenhuma empresa com a Integração Mercos ativa está liberada para você.');
	const codigo = Number(q.produto) || 0;
	if (codigo) {
		const [p] = await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_prod WHERE CODIGO = :c`, { c: codigo });
		if (!p) throw new ErroBaixa(404, `Produto ${codigo} não encontrado.`);
	}
	const todos = [];
	const avisos = [];
	for (const empresa of lista) {
		let registros = [];
		if (codigo) {
			const ids = await codigosDoProduto(codigo, empresa);
			if (!ids.length) { avisos.push(`O produto ${codigo} não está ligado à Mercos na empresa ${empresa.filial}.`); continue; }
			for (const id of ids) {
				try { registros.push(await api.get(empresa, `${URLS.produtos}/${encodeURIComponent(id)}`)); } catch (e) {
					if (e.status === 404) avisos.push(`O código Mercos ${id} do produto ${codigo} não existe mais na Mercos (empresa ${empresa.filial}).`);
					else throw e;
				}
			}
		} else {
			const r = await api.listar(empresa, URLS.produtos);
			registros = r.registros;
			if (r.incompleta) avisos.push(`A empresa ${empresa.filial} tem mais produtos na Mercos do que a consulta lê de uma vez; a lista pode estar incompleta.`);
		}
		const itens = registros.filter(Boolean).map((p) => regras.produtoDaMercos(p, empresa.filial));
		todos.push(...(await ligarAoSax(empresa, itens)));
	}
	const cadastrados = todos.filter((i) => i.produto);
	const naoCadastrados = todos.filter((i) => !i.produto);
	return {
		cadastrados, nao_cadastrados: naoCadastrados, avisos,
		resumo: { total: todos.length, cadastrados: cadastrados.length, nao_cadastrados: naoCadastrados.length, empresas: lista.map((e) => e.filial) },
	};
}

module.exports = { consultar, ligarAoSax, codigosDoProduto };
