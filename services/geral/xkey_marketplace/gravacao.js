const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação dos cadastros do Xkey Marketplace (os btnGravarClick e btnExcluirClick do desktop), genérica pela
 * definição. Diferenças de propósito:
 *   - SQL com parâmetros (uma aspa na descrição quebrava a gravação no desktop);
 *   - o código do registro novo vem do INSERT (o desktop relia pela descrição e, nas categorias, comparava a descrição
 *     com a DATA de cadastro: o código mostrado depois de gravar ficava errado);
 *   - as referências (categoria da subcategoria, tabela de preço do canal) são conferidas;
 *   - o registro em uso não é excluído: a categoria com subcategorias (o desktop parava no erro da chave estrangeira) e o
 *     canal usado na integração, em faturamentos, produtos, grades ou padronizados (nos produtos, grades e padronizados
 *     não há chave estrangeira e o desktop deixava o vínculo apontando para um canal que não existe mais);
 *   - exclusão de vários registros de uma vez, tudo ou nada.
 */

async function conferirReferencias(referencias, t) {
	const faltam = [];
	for (const { campo, valor } of referencias) {
		const r = campo.referencia;
		const [achado] = await b.consultar(`SELECT ${r.codigo} AS c FROM ${r.tabela()} WHERE ${r.codigo} = :v`, { v: valor }, t);
		if (!achado) faltam.push(`${campo.rotulo} ${valor} não encontrada`);
	}
	if (faltam.length) throw regras.erro(422, `${faltam.join('; ')}.`, faltam);
}

/** Grava o registro (novo sem `id`). Devolve { antes, depois }. */
async function gravar(def, id, dados) {
	const { valores, referencias } = regras.normalizar(def, dados);
	await consulta.conferirTabela(def);
	return b.emTransacao(null, async (t) => {
		const antes = id ? await consulta.ler(def, id, t, { travar: true }) : null;
		if (id && !antes) throw regras.erro(404, `Registro ${id} não encontrado.`);
		await conferirReferencias(referencias, t);
		const colunas = Object.keys(valores);
		let codigo = antes ? antes.codigo : 0;
		if (antes) {
			await b.executar(`UPDATE ${def.tabela()} SET ${colunas.map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :codigo`, { ...valores, codigo }, t);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${def.tabela()} (${colunas.join(', ')}) VALUES (${colunas.map((k) => `:${k}`).join(', ')})`, valores, t));
		}
		return { antes, depois: await consulta.ler(def, codigo, t) };
	});
}

/** Exclui os registros (tudo ou nada). Recusa (409) os que estão em uso. Devolve os excluídos (para o log). */
async function excluir(def, ids) {
	const lista = regras.codigos(ids);
	if (!lista.length) throw regras.erro(422, `Escolha ao menos um(a) ${def.singular}.`);
	await consulta.conferirTabela(def);
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		for (const id of lista) {
			const r = await consulta.ler(def, id, t, { travar: true });
			if (!r) throw regras.erro(404, `Registro ${id} não encontrado.`);
			alvos.push(r);
		}
		const emUso = alvos.filter((r) => r.uso && r.uso.total);
		if (emUso.length) {
			const texto = emUso.map((r) => `${r.codigo} - ${r.descricao} (${r.uso.texto})`).join('; ');
			throw regras.erro(409, `Nada foi excluído. Em uso: ${texto}. Tire o vínculo antes de excluir, ou desative o cadastro.`, { em_uso: emUso.map((r) => r.codigo) });
		}
		await b.executar(`DELETE FROM ${def.tabela()} WHERE ID IN (:ids)`, { ids: lista }, t);
		return alvos;
	});
}

module.exports = { gravar, excluir };
