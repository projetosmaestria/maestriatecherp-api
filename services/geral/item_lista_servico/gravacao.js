const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação dos itens da lista de serviços (Tcad_ItemListaServico.btnGravarClick e TForm_ItemListaServico.btnExcluirClick
 * do desktop), numa transação: o item e os códigos de tributação do município juntos. Diferenças de propósito:
 *   - o desktop gravava o item e depois apagava e regravava os códigos de tributação, sem transação; aqui é tudo ou nada,
 *     e o código que continua mantém o mesmo id (as regras de ISS e as notas apontam para ele);
 *   - tirar um código de tributação usado em regra de ISS, nota, orçamento, ordem de faturamento, pré-nota ou contrato é
 *     recusado (o desktop perguntava e apagava, e quem usava ficava apontando para código inexistente);
 *   - excluir o item confere todos os usos (o desktop só olhava as notas) e leva os códigos de tributação junto (o
 *     desktop os deixava sem item);
 *   - item da LC 116 conferido no formato "NN.NN" e sem repetir; descrição e tamanhos conferidos; SQL com parâmetros;
 *   - código do item novo acima de qualquer código gravado nos documentos (o MySQL reaproveita o código de item
 *     excluído).
 */

const TABELAS_ITEM = () => [
	`${b.PRI()}.cad_nf`, `${b.PRI()}.cad_nf_espelho`, `${b.PRI()}.cad_orca`, `${b.PRI()}.ordens_fatur`, `${b.PRI()}.ordem_faturamento_nota_fiscal`,
	`${b.PRI()}.prenota_servico`, `${b.PRI()}.contrato_adm`,
];

/** Código do item novo: acima do maior item e do maior código gravado nos documentos. */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(CODIGO), 0) AS maior FROM ${b.PUB()}.lista_servicos FOR UPDATE`, {}, tr);
	let maior = Number(r.maior) || 0;
	for (const tabela of TABELAS_ITEM()) {
		const [u] = await b.consultar(`SELECT COALESCE(MAX(ITEM_SERVICO), 0) AS maior FROM ${tabela}`, {}, tr).catch(() => [{ maior: 0 }]);
		maior = Math.max(maior, Number(u.maior) || 0);
	}
	return maior + 1;
}

/** Regrava os códigos de tributação do item: mantém o id dos que continuam, inclui os novos e tira os que saíram. */
async function gravarTributacoes(tr, item, gravadas, novas) {
	const PRI = b.PRI();
	const doItem = new Set(gravadas.map((x) => x.id));
	const ficam = new Set(novas.filter((x) => x.id && doItem.has(x.id)).map((x) => x.id));
	const saem = gravadas.filter((x) => !ficam.has(x.id));
	if (saem.length) {
		const usos = await consulta.usosDasTributacoes(saem.map((x) => x.id), tr);
		const emUso = saem.filter((x) => usos.has(x.id));
		if (emUso.length) {
			const texto = emUso.map((x) => `${x.codigo} (${usos.get(x.id).join(', ')})`).join('; ');
			throw regras.erro(409, `Não é possível tirar o código de tributação ${texto}: ele continuaria gravado ali. Mantenha o código ou troque-o nesses cadastros antes.`,
				{ tributacoes_em_uso: emUso.map((x) => x.id) });
		}
		await b.executar(`DELETE FROM ${PRI}.tributacao_municipio WHERE ID IN (:ids) AND CODIGO_SERVICO_ID = :item`, { ids: saem.map((x) => x.id), item }, tr);
	}
	for (const x of novas) {
		if (x.id && ficam.has(x.id)) {
			await b.executar(`UPDATE ${PRI}.tributacao_municipio SET CODIGO_TRIBUTACAO_MUNICIPIO = :codigo, DESCRICAO = :descricao WHERE ID = :id`, x, tr);
		} else {
			await b.executar(`INSERT INTO ${PRI}.tributacao_municipio (CODIGO_SERVICO_ID, CODIGO_TRIBUTACAO_MUNICIPIO, DESCRICAO) VALUES (:item, :codigo, :descricao)`, { ...x, item }, tr);
		}
	}
}

/** Grava o item (novo sem `id`). Recusa (409) o item da LC 116 repetido. Devolve { antes, depois } (para o log). */
async function gravar(id, dados) {
	const novo = !id;
	const item = regras.normalizar(dados, { novo });
	return b.emTransacao(null, async (tr) => {
		const gravado = id ? await consulta.bruta(id, tr, { travar: true }) : null;
		if (id && !gravado) throw regras.erro(404, `Item da lista de serviços ${id} não encontrado.`);
		const e = await consulta.estrutura(tr);
		if (item.tributacoes.length && !e.tributacao) throw regras.erro(422, 'Este banco ainda não tem os códigos de tributação do município. Atualize o MaestriaTech desktop para usá-los.');
		if (novo) {
			const repetido = await consulta.mesmoCodigo(item.colunas.CODIGO_SERVICO, 0, tr);
			if (repetido) throw regras.erro(409, `O item ${item.colunas.CODIGO_SERVICO} já está cadastrado (código ${repetido.codigo} - ${repetido.descricao}).`, { conflito: repetido.codigo });
		}
		const antes = gravado ? await consulta.ler(id, tr) : null;
		const colunas = Object.keys(item.colunas).filter((k) => e.colunas.has(k));
		const valores = Object.fromEntries(colunas.map((k) => [k, item.colunas[k]]));
		let codigo = gravado ? Number(gravado.colunas.CODIGO) : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PUB()}.lista_servicos SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :codigo`, { ...valores, codigo }, tr);
		} else {
			codigo = await proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PUB()}.lista_servicos (CODIGO, ${colunas.map((k) => `\`${k}\``).join(', ')}) VALUES (:codigo, ${colunas.map((k) => `:${k}`).join(', ')})`,
				{ ...valores, codigo }, tr);
		}
		if (e.tributacao) await gravarTributacoes(tr, codigo, gravado ? gravado.tributacoes : [], item.tributacoes);
		return { antes, depois: await consulta.ler(codigo, tr) };
	});
}

/** Exclui os itens (tudo ou nada) com os códigos de tributação. Recusa (409) os usados. Devolve os excluídos (para o log). */
async function excluir(ids) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um item.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		for (const id of lista) {
			const r = await consulta.ler(id, tr);
			if (!r) throw regras.erro(404, `Item da lista de serviços ${id} não encontrado.`);
			alvos.push(r);
		}
		const emUso = alvos.filter((r) => r.usos.length || r.tributacoes.some((x) => x.usos.length));
		if (emUso.length) {
			const texto = emUso.map((r) => {
				const trib = r.tributacoes.filter((x) => x.usos.length).map((x) => `código de tributação ${x.codigo}: ${x.usos.join(', ')}`);
				return `item ${r.codigo_servico} (${[...r.usos, ...trib].join('; ')})`;
			}).join(' | ');
			throw regras.erro(409, `Nenhum item foi excluído: ${texto}. Item usado fica no histórico dos documentos.`, { em_uso: emUso.map((r) => r.codigo) });
		}
		const e = await consulta.estrutura(tr);
		for (const r of alvos) {
			if (e.tributacao) await b.executar(`DELETE FROM ${b.PRI()}.tributacao_municipio WHERE CODIGO_SERVICO_ID = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PUB()}.lista_servicos WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir, proximoCodigo };
