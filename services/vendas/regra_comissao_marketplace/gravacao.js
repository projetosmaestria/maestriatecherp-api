const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const t = require('./tabelas');
const rf = require('../../geral/regras_filiais');

/*
 * Gravação das Regras de Comissão Marketplace (setRegracomis e btnExcluirClick do desktop), numa transação: a regra
 * e as listas de aplicação juntas. Diferenças de propósito em relação ao desktop:
 *   - os subgrupos são gravados com o grupo e o subgrupo (o desktop gravava o código do subgrupo no GRUPO_ID e deixava
 *     o SUBGRUPO_ID zerado, então a regra específica por subgrupo nunca se aplicava);
 *   - aplicação específica exige itens na lista (o desktop gravava "específica" com a lista vazia e a regra nunca se
 *     aplicava) e os códigos são conferidos no cadastro;
 *   - só a lista da aplicação escolhida fica gravada (o desktop deixava as listas de uma aplicação trocada);
 *   - a data de cadastro fica a da inclusão (o desktop trocava pela do dia a cada alteração);
 *   - a exclusão é recusada quando há comissões de pedidos calculadas com a regra: no banco, os itens de comissão
 *     estão ligados à regra com ON DELETE CASCADE, e o desktop os apagava junto, sem aviso.
 */

const COLUNAS = (e) => Object.keys(regras.normalizar({
	descricao: 'x', tipo_regra: 'PRODUTO', perc_comissao: 1, data_inicio: '2000-01-01', data_fim: '2000-01-01',
}).colunas).filter((c) => e.regra_comis_marketplace.has(c));

/** Confere se os itens das listas existem no cadastro. Lança ErroBaixa(422) com os que não existem. */
async function conferirItens(aplicacao, tr) {
	const problemas = [];
	for (const dim of t.DIMENSOES) {
		const a = aplicacao[dim.chave];
		if (a.tipo !== 'E' || !a.itens.length) continue;
		const achados = await consulta.existentes(dim.chave, a.lista, a.itens, tr);
		const def = dim.listas[a.lista];
		const faltam = a.itens.filter((x) => !achados.has(`${x.codigo}/${x.grupo}`));
		if (faltam.length) problemas.push(`${dim.rotulo}: ${faltam.map((x) => (def.grupo ? `${x.codigo} (grupo ${x.grupo})` : x.codigo)).join(', ')} não encontrado(s) em ${def.rotulo.toLowerCase()}.`);
	}
	const c = aplicacao.produtos.condicional;
	if (aplicacao.produtos.tipo === 'C') {
		const confere = [
			['grupo', `${b.PUB()}.cad_pgru WHERE CODIGO = :v`, 'O grupo'],
			['subgrupo', `${b.PUB()}.subgrupos WHERE CODIGO = :v AND COD_GRUPO = ${Number(c.grupo) || 0}`, 'O subgrupo'],
			['marca', `${b.PUB()}.cad_pmar WHERE CODIGO = :v`, 'A marca'],
			['classificacao_fiscal', `${b.PUB()}.class_fiscal WHERE CODIGO = :v`, 'A classificação fiscal'],
			['fornecedor', `${b.PUB()}.cad_forn WHERE CODIGO = :v`, 'O fornecedor'],
		];
		for (const [campo, de, rotulo] of confere) {
			if (!c[campo]) continue;
			const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM ${de}`, { v: c[campo] }, tr);
			if (!Number(r.n)) problemas.push(`Produtos (condicional): ${rotulo.toLowerCase()} ${c[campo]} não foi encontrado${campo === 'subgrupo' ? ' neste grupo' : ''}.`);
		}
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Regrava as listas da regra: apaga todas e insere só a da aplicação escolhida em cada dimensão. */
async function gravarListas(e, id, aplicacao, tr) {
	for (const l of t.LISTAS) await b.executar(`DELETE FROM ${b.PRI()}.${l.tabela} WHERE REGRA_ID = :id`, { id }, tr);
	for (const dim of t.DIMENSOES) {
		const a = aplicacao[dim.chave];
		if (a.tipo !== 'E') continue;
		const def = dim.listas[a.lista];
		const cols = ['REGRA_ID', def.campo];
		if (def.grupo) cols.push(def.grupo);
		if (def.valor && e[def.tabela].has(def.valor.coluna)) cols.push(def.valor.coluna);
		for (const x of a.itens) {
			const v = { REGRA_ID: id, [def.campo]: x.codigo, ...(def.grupo ? { [def.grupo]: x.grupo } : {}), ...(def.valor ? { [def.valor.coluna]: x.valor } : {}) };
			await b.executar(`INSERT INTO ${b.PRI()}.${def.tabela} (${cols.join(', ')}) VALUES (${cols.map((c) => `:${c}`).join(', ')})`, v, tr);
		}
	}
}

/** Grava a regra (nova com id 0). Devolve { id, antes, depois } no formato da tela (para o log, com todas as empresas). `filiais`: empresas liberadas ao usuário (null = todas). */
async function gravar(id, dados, { filiais = null } = {}) {
	const nova = regras.normalizar(dados);
	const e = await consulta.estrutura();
	return b.emTransacao(null, async (tr) => {
		const antes = id ? await consulta.ler(id, tr, { travar: true }) : null;
		if (id && !consulta.visivel(antes, filiais)) throw regras.erro(404, `Regra de comissão marketplace ${id} não encontrada.`);
		await conferirItens(nova.aplicacao, tr);
		// As empresas não liberadas que a regra já tinha continuam nela; incluir uma não liberada é recusado
		const empresas = nova.aplicacao.empresas;
		empresas.itens = rf.aplicarLista({ especifica: empresas.tipo === 'E', itens: empresas.itens },
			{ ocultas: consulta.ocultas(antes, filiais), filiais, filialDe: (x) => x.codigo, rotulo: t.DIMENSAO.empresas.rotulo, nome: ['empresa não liberada', 'empresas não liberadas'], erro: regras.erro });
		const colunas = COLUNAS(e);
		const valores = Object.fromEntries(colunas.map((c) => [c, nova.colunas[c]]));
		let codigo = id;
		if (antes) {
			await b.executar(`UPDATE ${b.PRI()}.regra_comis_marketplace SET ${colunas.map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...valores, id }, tr);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.regra_comis_marketplace (${colunas.join(', ')}, DATA_CADASTRO)
				VALUES (${colunas.map((c) => `:${c}`).join(', ')}, CURDATE())`, valores, tr));
		}
		await gravarListas(e, codigo, nova.aplicacao, tr);
		return { id: codigo, antes, depois: await consulta.ler(codigo, tr) };
	});
}

/** Exclui a regra sem comissões calculadas (as listas saem junto). Devolve a regra excluída (para o log). Com `filiais`, a regra que também vale para empresa não liberada não é excluída (422). */
async function excluir(id, { filiais = null } = {}) {
	return b.emTransacao(null, async (tr) => {
		const r = await consulta.ler(id, tr, { travar: true });
		if (!consulta.visivel(r, filiais)) throw regras.erro(404, `Regra de comissão marketplace ${id} não encontrada.`);
		rf.recusarExclusaoLista(consulta.ocultas(r, filiais).length ? [`${r.id} - ${r.descricao}`] : [], regras.erro);
		if (r.uso.itens > 0) {
			throw regras.erro(409, `A regra ${r.id} - ${r.descricao} já foi usada no cálculo da comissão de ${r.uso.pedidos} pedido(s). Excluir apagaria essas comissões junto; para ela deixar de valer, desmarque "Ativa" ou encerre a validade.`);
		}
		for (const l of t.LISTAS) await b.executar(`DELETE FROM ${b.PRI()}.${l.tabela} WHERE REGRA_ID = :id`, { id: r.id }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.regra_comis_marketplace WHERE ID = :id`, { id: r.id }, tr);
		return r;
	});
}

module.exports = { gravar, excluir, conferirItens };
