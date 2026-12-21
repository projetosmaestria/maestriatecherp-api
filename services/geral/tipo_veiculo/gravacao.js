const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação dos tipos de veículo (CadTipoVeiculos.btGravarClick e TipoVeiculo.btnExcluirClick do desktop). Diferenças
 * de propósito:
 *   - descrição repetida é recusada (o desktop deixava dois tipos com o mesmo nome);
 *   - o tipo usado em veículos não é excluído (no desktop, cad_veic não tem chave estrangeira e o veículo ficava com
 *     um tipo que não existe; a previsão de viagem e a carga do produto já eram barradas pela chave do banco);
 *   - exclusão de vários tipos de uma vez, tudo ou nada.
 */

/** Recusa (409) a descrição que outro tipo já tem. */
async function conferirRepetido(t, descricao, id) {
	const [outro] = await b.consultar(`SELECT ID AS codigo FROM ${b.PUB()}.cad_tipoveiculo WHERE UPPER(TRIM(DESCRICAO)) = :d AND ID <> :id AND ID <> 0 LIMIT 1`,
		{ d: descricao, id: Number(id) || 0 }, t);
	if (outro) throw regras.erro(409, `Já existe o tipo de veículo ${outro.codigo} - ${descricao}.`, { conflito: Number(outro.codigo) });
}

/** Grava o tipo (novo sem `id`). Devolve { antes, depois } no formato da tela (para o log). */
async function gravar(id, dados) {
	const novo = regras.normalizar(dados);
	const est = await consulta.estrutura();
	return b.emTransacao(null, async (t) => {
		const gravado = id ? await consulta.bruto(id, t, { travar: true }) : null;
		if (id && !gravado) throw regras.erro(404, `Tipo de veículo ${id} não encontrado.`);
		await conferirRepetido(t, novo.DESCRICAO, id);
		const antes = gravado ? await consulta.ler(id, t) : null;
		const campos = { DESCRICAO: novo.DESCRICAO, ...(est.valorKm ? { VALOR_KM: novo.VALOR_KM } : {}), ...(est.ativo ? { ATIVO: novo.ATIVO } : {}) };
		const colunas = Object.keys(campos);
		let codigo = gravado ? Number(gravado.ID) : 0;
		if (gravado) {
			await b.executar(`UPDATE ${b.PUB()}.cad_tipoveiculo SET ${colunas.map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :codigo`, { ...campos, codigo }, t);
		} else {
			codigo = Number(await b.inserir(`INSERT INTO ${b.PUB()}.cad_tipoveiculo (${colunas.join(', ')}) VALUES (${colunas.map((k) => `:${k}`).join(', ')})`, campos, t));
		}
		return { antes, depois: await consulta.ler(codigo, t) };
	});
}

/** Exclui os tipos (tudo ou nada). Recusa (409) os que estão em uso. Devolve os excluídos (para o log). */
async function excluir(ids) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um tipo de veículo.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		for (const id of lista) {
			const r = await consulta.ler(id, t);
			if (!r) throw regras.erro(404, `Tipo de veículo ${id} não encontrado.`);
			alvos.push(r);
		}
		const emUso = await consulta.usos(lista, t);
		if (emUso.size) {
			const texto = alvos.filter((r) => emUso.has(r.codigo)).map((r) => `${r.codigo} - ${r.descricao} (${emUso.get(r.codigo)})`).join('; ');
			throw regras.erro(409, `Nenhum tipo foi excluído. Em uso: ${texto}. Troque o tipo nesses cadastros antes de excluir.`, { em_uso: [...emUso.keys()] });
		}
		await b.executar(`DELETE FROM ${b.PUB()}.cad_tipoveiculo WHERE ID IN (:ids) AND ID <> 0`, { ids: lista }, t);
		return alvos;
	});
}

module.exports = { gravar, excluir };
