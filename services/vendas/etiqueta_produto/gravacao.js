const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Gravação das etiquetas do produto (u_cadastroImagem.btnGravarClick e a exclusão da u_consultaImagem do desktop).
 * Diferenças de propósito:
 *   - só aceita bitmap monocromático de até 64 KB (o desktop aceitava qualquer imagem e cortava as maiores);
 *   - a descrição não se repete;
 *   - a exclusão confere o uso: o desktop apagava a imagem usada em produtos e os vínculos ficavam órfãos (a etiqueta
 *     sumia da impressão sem aviso).
 */

const PUB = () => cat.PUB();

/** Grava (nova sem `id`). Devolve { antes, depois } no formato da tela (para o log). */
async function gravar(id, dados) {
	const novo = !id;
	const { colunas } = regras.normalizar(dados, { novo });
	return b.emTransacao(null, async (t) => {
		const gravada = novo ? null : await consulta.bruta(id, t, { travar: true });
		if (!novo && !gravada) throw regras.erro(404, `Etiqueta ${id} não encontrada.`);
		const [repetida] = await b.consultar(`SELECT ID FROM ${PUB()}.imagem WHERE DESCRICAO = :d AND ID <> :id LIMIT 1`, { d: colunas.DESCRICAO, id: Number(id) || 0 }, t);
		if (repetida) throw regras.erro(409, `Já existe a etiqueta ${repetida.ID} com a descrição ${colunas.DESCRICAO}.`, { repetida: Number(repetida.ID) });
		let codigo = Number(id) || 0;
		if (gravada) {
			const campos = Object.keys(colunas);
			await b.executar(`UPDATE ${PUB()}.imagem SET ${campos.map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { ...colunas, id: codigo }, t);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${PUB()}.imagem (ARQUIVO, NOME_ARQUIVO, DESCRICAO, DATA_CADASTRO) VALUES (:ARQUIVO, :NOME_ARQUIVO, :DESCRICAO, CURDATE())`, colunas, t));
		}
		return {
			antes: gravada ? consulta.basico(gravada, { comImagem: false }) : null,
			depois: consulta.basico(await consulta.bruta(codigo, t), { comImagem: false }),
			imagem_trocada: !!colunas.ARQUIVO && !!gravada,
		};
	});
}

/** Exclui (tudo ou nada): recusa as usadas em produtos. Devolve as excluídas (para o log). */
async function excluir(ids) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma etiqueta.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		const problemas = [];
		for (const id of lista) {
			const l = await consulta.bruta(id, t, { travar: true });
			if (!l) throw regras.erro(404, `Etiqueta ${id} não encontrada.`);
			const [u] = await b.consultar(`SELECT COUNT(DISTINCT ID_PRODUTO) AS n FROM ${PUB()}.produto_imagem WHERE ID_IMAGEM = :id`, { id }, t);
			if (Number(u.n)) problemas.push(`${l.ID} - ${l.DESCRICAO}: está em ${Number(u.n).toLocaleString('pt-BR')} produto(s). Tire-a dos produtos antes (cadastro de produtos › Etiquetas).`);
			alvos.push(consulta.basico(l, { comImagem: false }));
		}
		if (problemas.length) throw regras.erro(409, problemas.length === 1 ? `Não é possível excluir a etiqueta ${problemas[0]}` : 'Nenhuma etiqueta foi excluída: algumas estão em uso.', problemas);
		for (const l of alvos) await b.executar(`DELETE FROM ${PUB()}.imagem WHERE ID = :id`, { id: l.id }, t);
		return alvos;
	});
}

module.exports = { gravar, excluir };
