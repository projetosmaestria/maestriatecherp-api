const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação das metas de vendas (u_cadastroMetasVendas.btnGravarClick e u_consultaMetasVendas.btnExcluirClick do
 * desktop), numa transação: a meta, os vendedores, os departamentos e as transações juntos. Diferenças de propósito:
 *   - o código da meta nova vem do INSERT (o desktop lia o próximo AUTO_INCREMENT antes de gravar: duas pessoas
 *     gravando juntas pegavam o mesmo código);
 *   - a meta não pode se sobrepor a outra da mesma empresa ou de todas as empresas (o desktop só olhava o período
 *     idêntico, e com metas de empresas diferentes no mesmo período recusava a gravação sem mensagem);
 *   - vendedores, departamentos, transações e a empresa são conferidos; exige ao menos um vendedor ou departamento.
 */

const COLUNAS = Object.keys(regras.normalizar({ descricao: 'x', data_inicial: '2026-01-01', data_final: '2026-01-31', vendedores: [{ codigo: 1, valor: 1 }] }).colunas);

/** Confere a empresa e os itens das listas. Lança ErroBaixa(422) com o que não existe. */
async function conferir(t, nova) {
	const problemas = [];
	if (nova.colunas.LIG_ID_FILIAL) {
		const [e] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: nova.colunas.LIG_ID_FILIAL }, t);
		if (!e) problemas.push(`Empresa ${nova.colunas.LIG_ID_FILIAL} não encontrada.`);
	}
	const listas = [
		['vendedores', nova.vendedores.map((x) => ({ codigo: x.codigo, aux: 0 })), 'Vendedores'],
		['departamentos', nova.departamentos.map((x) => ({ codigo: x.codigo, aux: 0 })), 'Departamentos'],
		['transacoes', nova.transacoes.map((x) => ({ codigo: x.codigo, aux: x.filial })), 'Transações'],
	];
	for (const [lista, itens, rotulo] of listas) {
		if (!itens.length) continue;
		const mapa = await consulta.nomes(lista, itens, t);
		const faltam = itens.filter((x) => !mapa.has(`${x.codigo}/${x.aux}`));
		if (faltam.length) problemas.push(`${rotulo}: ${faltam.map((x) => (x.aux ? `${x.codigo} (empresa ${x.aux})` : x.codigo)).join(', ')} não encontrado(s).`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Grava a meta (nova sem `id`). Recusa (409) a meta que se sobrepõe a outra. Devolve { antes, depois } (para o log). */
async function gravar(id, dados) {
	const nova = regras.normalizar(dados);
	return b.emTransacao(null, async (t) => {
		const gravada = id ? await consulta.bruta(id, t, { travar: true }) : null;
		if (id && !gravada) throw regras.erro(404, `Meta de vendas ${id} não encontrada.`);
		await conferir(t, nova);
		const [outra] = await consulta.sobrepostas(nova.colunas, id, t);
		if (outra) {
			const p = consulta.periodo(outra);
			const empresa = Number(outra.LIG_ID_FILIAL) ? `da empresa ${outra.LIG_ID_FILIAL}` : 'de todas as empresas';
			throw regras.erro(409, `O período se sobrepõe à meta ${outra.ID_META} - ${outra.DESCRICAO} (${p.texto}, ${empresa}). Ajuste as datas ou a empresa, ou altere aquela meta.`,
				{ conflito: Number(outra.ID_META) });
		}
		const antes = gravada ? await consulta.ler(id, t) : null;
		const valores = Object.fromEntries(COLUNAS.map((k) => [k, nova.colunas[k]]));
		let codigo = gravada ? Number(gravada.ID_META) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PRI()}.metas SET ${COLUNAS.map((k) => `${k} = :${k}`).join(', ')} WHERE ID_META = :codigo`, { ...valores, codigo }, t);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PRI()}.metas (${COLUNAS.join(', ')}, DATA_CADASTRO) VALUES (${COLUNAS.map((k) => `:${k}`).join(', ')}, CURDATE())`, valores, t));
		}
		for (const tabela of ['metas_vendedor', 'metas_departamento', 'metas_transacao']) {
			await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE LIG_ID_META = :codigo`, { codigo }, t);
		}
		for (const x of nova.vendedores) {
			await b.executar(`INSERT INTO ${b.PRI()}.metas_vendedor (LIG_ID_META, LIG_ID_VENDEDOR, VALOR_META) VALUES (:codigo, :item, :valor)`, { codigo, item: x.codigo, valor: x.valor }, t);
		}
		for (const x of nova.departamentos) {
			await b.executar(`INSERT INTO ${b.PRI()}.metas_departamento (LIG_ID_META, LIG_ID_DEPARTAMENTO, VALOR_META) VALUES (:codigo, :item, :valor)`, { codigo, item: x.codigo, valor: x.valor }, t);
		}
		for (const x of nova.transacoes) {
			await b.executar(`INSERT INTO ${b.PRI()}.metas_transacao (LIG_ID_META, LIG_ID_TRANSACAO, FILIAL_TRANSACAO) VALUES (:codigo, :item, :filial)`, { codigo, item: x.codigo, filial: x.filial }, t);
		}
		return { antes, depois: await consulta.ler(codigo, t) };
	});
}

/** Ativa ou inativa as metas (tudo ou nada). Devolve as alteradas { antes, depois }. */
async function alterarSituacao(ids, ativo) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma meta.');
	const situacao = ativo === 'S' ? 'S' : 'N';
	return b.emTransacao(null, async (t) => {
		const alteradas = [];
		for (const id of lista) {
			const antes = await consulta.ler(id, t);
			if (!antes) throw regras.erro(404, `Meta de vendas ${id} não encontrada.`);
			if (antes.ativo === situacao) continue;
			await b.executar(`UPDATE ${b.PRI()}.metas SET ATIVO = :situacao WHERE ID_META = :id`, { situacao, id }, t);
			alteradas.push({ antes, depois: await consulta.ler(id, t) });
		}
		return alteradas;
	});
}

/** Exclui as metas (tudo ou nada) com os vendedores, os departamentos e as transações. Devolve as excluídas (para o log). */
async function excluir(ids) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma meta.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		for (const id of lista) {
			const r = await consulta.ler(id, t);
			if (!r) throw regras.erro(404, `Meta de vendas ${id} não encontrada.`);
			alvos.push(r);
		}
		for (const tabela of ['metas_vendedor', 'metas_departamento', 'metas_transacao']) {
			await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE LIG_ID_META IN (:ids)`, { ids: lista }, t);
		}
		await b.executar(`DELETE FROM ${b.PRI()}.metas WHERE ID_META IN (:ids)`, { ids: lista }, t);
		return alvos;
	});
}

module.exports = { gravar, alterarSituacao, excluir };
