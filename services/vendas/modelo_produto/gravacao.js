const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Gravação dos modelos de produto (u_cadastroModeloProduto.btnGravarClick e a exclusão da u_consultaModeloProduto).
 * Diferenças de propósito:
 *   - a situação (ativo/inativo) é gravada; o desktop não gravava;
 *   - a data de cadastro não muda ao alterar (o desktop gravava a data do dia a cada alteração);
 *   - a descrição não se repete;
 *   - a exclusão confere o uso: o desktop apagava o modelo e os produtos ficavam apontando para um modelo que não
 *     existe mais. Para tirar um modelo de uso sem perder o vínculo, a saída é inativar.
 */

const PUB = () => cat.PUB();

/** Grava (novo sem `id`). Devolve { antes, depois }. */
async function gravar(id, dados) {
	const c = regras.normalizar(dados);
	return b.emTransacao(null, async (t) => {
		const gravado = id ? await consulta.bruta(id, t, { travar: true }) : null;
		if (id && !gravado) throw regras.erro(404, `Modelo ${id} não encontrado.`);
		const [repetido] = await b.consultar(`SELECT ID FROM ${PUB()}.modelo_produto WHERE DESCRICAO = :d AND ID <> :id LIMIT 1`, { d: c.DESCRICAO, id: Number(id) || 0 }, t);
		if (repetido) throw regras.erro(409, `Já existe o modelo ${repetido.ID} com a descrição ${c.DESCRICAO}.`, { repetido: Number(repetido.ID) });
		let codigo = Number(id) || 0;
		if (gravado) await b.executar(`UPDATE ${PUB()}.modelo_produto SET DESCRICAO = :DESCRICAO, ATIVO = :ATIVO WHERE ID = :id`, { ...c, id: codigo }, t);
		else codigo = Number(await b.inserir(`INSERT INTO ${PUB()}.modelo_produto (DESCRICAO, ATIVO, DATA_CADASTRO) VALUES (:DESCRICAO, :ATIVO, CURDATE())`, c, t));
		return { antes: gravado ? consulta.basico(gravado) : null, depois: consulta.basico(await consulta.bruta(codigo, t)) };
	});
}

async function alvos(ids, t) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um modelo.');
	const saida = [];
	for (const id of lista) {
		const l = await consulta.bruta(id, t, { travar: true });
		if (!l) throw regras.erro(404, `Modelo ${id} não encontrado.`);
		saida.push(l);
	}
	return saida;
}

/** Exclui (tudo ou nada): recusa os usados em produtos. Devolve os excluídos (para o log). */
async function excluir(ids) {
	return b.emTransacao(null, async (t) => {
		const lista = await alvos(ids, t);
		const problemas = [];
		for (const l of lista) {
			const [u] = await b.consultar(`SELECT COUNT(*) AS n FROM ${PUB()}.cad_prod WHERE ID_MODELO = :id`, { id: l.ID }, t);
			if (Number(u.n)) problemas.push(`${l.ID} - ${l.DESCRICAO}: está em ${Number(u.n).toLocaleString('pt-BR')} produto(s). Para tirá-lo de uso, inative-o.`);
		}
		if (problemas.length) throw regras.erro(409, problemas.length === 1 ? `Não é possível excluir o modelo ${problemas[0]}` : 'Nenhum modelo foi excluído: alguns estão em uso.', problemas);
		for (const l of lista) await b.executar(`DELETE FROM ${PUB()}.modelo_produto WHERE ID = :id`, { id: l.ID }, t);
		return lista.map(consulta.basico);
	});
}

/** Inativa ou reativa (tudo ou nada). Devolve [{ antes, depois }] dos que mudaram. */
async function mudarSituacao(ids, ativo) {
	return b.emTransacao(null, async (t) => {
		const lista = await alvos(ids, t);
		const feitas = [];
		for (const l of lista) {
			if ((l.ATIVO === 'N' ? 'N' : 'S') === ativo) continue;
			await b.executar(`UPDATE ${PUB()}.modelo_produto SET ATIVO = :ativo WHERE ID = :id`, { ativo, id: l.ID }, t);
			feitas.push({ antes: consulta.basico(l), depois: { ...consulta.basico(l), ativo } });
		}
		return feitas;
	});
}

module.exports = { gravar, excluir, mudarSituacao };
