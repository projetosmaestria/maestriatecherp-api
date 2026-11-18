const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação dos itens da NBS (Tcad_ItemListaServicoNBS.btnGravarClick e TForm_ItemListaServicoNBS.btnExcluirClick do
 * desktop), numa transação. Diferenças de propósito:
 *   - o código NBS do item novo é conferido no formato oficial (o desktop gravava o que estivesse digitado) e não se
 *     repete comparando só os dígitos, como a nota fiscal procura o item ("1.0101.11.00" e "101011100" são o mesmo);
 *   - excluir confere todos os usos (o desktop só olhava as notas fiscais): orçamentos, ordens de faturamento,
 *     pré-notas, contratos e regras de IBS e CBS também guardam o item;
 *   - descrição conferida (vazia ou maior que a coluna) e SQL com parâmetros (uma aspa quebrava a gravação);
 *   - código do item novo acima de qualquer código gravado nos documentos (o MySQL reaproveita o código de item
 *     excluído, e o documento passaria a apontar para outro serviço).
 * O código NBS não muda depois de gravado, como no desktop.
 */

/** Código do item novo: acima do maior item e do maior código gravado nos documentos. */
async function proximoCodigo(tr) {
	const [r] = await b.consultar(`SELECT COALESCE(MAX(ID), 0) AS maior FROM ${b.PUB()}.lista_servicos_nbs FOR UPDATE`, {}, tr);
	let maior = Number(r.maior) || 0;
	for (const tabela of consulta.TABELAS_ID()) {
		const [u] = await b.consultar(`SELECT COALESCE(MAX(ITEM_SERVICO_NBS), 0) AS maior FROM ${tabela}`, {}, tr).catch(() => [{ maior: 0 }]);
		maior = Math.max(maior, Number(u.maior) || 0);
	}
	return maior + 1;
}

/** Grava o item (novo sem `id`). Recusa (409) o código NBS repetido. Devolve { antes, depois } (para o log). */
async function gravar(id, dados) {
	const novo = !id;
	const e = await consulta.estrutura();
	const colunas = regras.normalizar(dados, { novo, tamanhoDescricao: e.tamanhoDescricao });
	return b.emTransacao(null, async (tr) => {
		const gravado = id ? await consulta.bruta(id, tr, { travar: true }) : null;
		if (id && !gravado) throw regras.erro(404, `Item da NBS ${id} não encontrado.`);
		if (novo) {
			if (colunas.CODIGO_SERVICO_NBS.length > e.tamanhoCodigo) throw regras.erro(422, `O código NBS vai até ${e.tamanhoCodigo} caracteres neste banco.`);
			const repetido = await consulta.mesmoCodigo(colunas.CODIGO_SERVICO_NBS, 0, tr);
			if (repetido) throw regras.erro(409, `O código NBS ${colunas.CODIGO_SERVICO_NBS} já está cadastrado (código ${repetido.id} - ${repetido.descricao}).`, { conflito: repetido.id });
		}
		const antes = gravado ? await consulta.ler(id, tr) : null;
		let codigo = gravado ? Number(gravado.ID) : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PUB()}.lista_servicos_nbs SET DESCRICAO = :DESCRICAO WHERE ID = :codigo`, { ...colunas, codigo }, tr);
		} else {
			codigo = await proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PUB()}.lista_servicos_nbs (ID, CODIGO_SERVICO_NBS, DESCRICAO) VALUES (:codigo, :CODIGO_SERVICO_NBS, :DESCRICAO)`, { ...colunas, codigo }, tr);
		}
		return { antes, depois: await consulta.ler(codigo, tr) };
	});
}

/** Exclui os itens (tudo ou nada). Recusa (409) os usados. Devolve os excluídos (para o log). */
async function excluir(ids) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um item.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		for (const id of lista) {
			const r = await consulta.ler(id, tr);
			if (!r) throw regras.erro(404, `Item da NBS ${id} não encontrado.`);
			alvos.push(r);
		}
		const emUso = alvos.filter((r) => r.usos.length);
		if (emUso.length) {
			const texto = emUso.map((r) => `${r.codigo_servico_nbs} (${r.usos.join(', ')})`).join(' | ');
			throw regras.erro(409, `Nenhum item foi excluído: ${texto}. Item usado fica no histórico dos documentos.`, { em_uso: emUso.map((r) => r.id) });
		}
		for (const r of alvos) await b.executar(`DELETE FROM ${b.PUB()}.lista_servicos_nbs WHERE ID = :c`, { c: r.id }, tr);
		return alvos;
	});
}

module.exports = { gravar, excluir, proximoCodigo };
