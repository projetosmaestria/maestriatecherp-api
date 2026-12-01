const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const cat = require('./catalogo');

/*
 * Gravação dos tipos de OS (CadTipoOS.SpeedButton3Click e TiposOS.SpeedButton1Click do desktop), em transação.
 * Diferenças de propósito:
 *   - a lista de status mantém o número (ITEM) de quem continua nela (ver regras.numerar) e não repete status;
 *   - os status da lista precisam existir no cadastro de status;
 *   - o código do novo vem do INSERT (o desktop relia "o último com esta descrição");
 *   - a exclusão leva a lista de status junto (o desktop a deixava órfã) e é tudo ou nada.
 */

const PUB = () => cat.PUB();

async function conferirStatus(t, lista) {
	if (!lista.length) return;
	const codigos = lista.map((s) => s.status);
	const achados = new Set((await b.consultar(`SELECT CODIGO FROM ${PUB()}.cad_status WHERE CODIGO IN (:codigos)`, { codigos }, t)).map((x) => Number(x.CODIGO)));
	const faltam = codigos.filter((c) => !achados.has(c));
	if (faltam.length) throw regras.erro(422, `Status não encontrado(s) no cadastro de status: ${faltam.join(', ')}.`);
}

/** Grava (novo sem `codigo`). Devolve { antes, depois } no formato da tela (para o log). */
async function gravar(codigo, dados) {
	const { colunas, status } = regras.normalizar(dados);
	return b.emTransacao(null, async (t) => {
		const gravado = codigo ? await consulta.bruta(codigo, t, { travar: true }) : null;
		if (codigo && !gravado) throw regras.erro(404, `Tipo de OS ${codigo} não encontrado.`);
		const [repetido] = await b.consultar(`SELECT CODIGO FROM ${PUB()}.tipos_os WHERE DESCRICAO = :d AND CODIGO <> :c LIMIT 1`, { d: colunas.DESCRICAO, c: Number(codigo) || 0 }, t);
		if (repetido) throw regras.erro(409, `O tipo de OS ${colunas.DESCRICAO} já está cadastrado com o código ${repetido.CODIGO}.`, { repetido: Number(repetido.CODIGO) });
		await conferirStatus(t, status);
		const antes = gravado ? await consulta.ler(codigo, t) : null;
		let id = Number(codigo) || 0;
		if (gravado) {
			await b.executar(`UPDATE ${PUB()}.tipos_os SET DESCRICAO = :DESCRICAO, EXIGIR_LAUDO = :EXIGIR_LAUDO, EXIGIR_STATUS = :EXIGIR_STATUS, SINCRONIZADO = 0 WHERE CODIGO = :id`, { ...colunas, id }, t);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${PUB()}.tipos_os (DESCRICAO, EXIGIR_LAUDO, EXIGIR_STATUS) VALUES (:DESCRICAO, :EXIGIR_LAUDO, :EXIGIR_STATUS)`, colunas, t));
		}
		const numerados = regras.numerar(status, antes ? antes.status : []);
		await b.executar(`DELETE FROM ${PUB()}.status_tipo_os WHERE TIPO_OS = :id`, { id }, t);
		for (const s of numerados) {
			await b.executar(`INSERT INTO ${PUB()}.status_tipo_os (TIPO_OS, ITEM, STATUS, OBRIGATORIO) VALUES (:id, :item, :status, :obrigatorio)`, { id, ...s }, t);
		}
		return { antes, depois: await consulta.ler(id, t) };
	});
}

/** Exclui (tudo ou nada): recusa os que têm OS. Devolve os excluídos (para o log). */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos um tipo de OS.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		const problemas = [];
		for (const codigo of lista) {
			const tipo = await consulta.ler(codigo, t);
			if (!tipo) throw regras.erro(404, `Tipo de OS ${codigo} não encontrado.`);
			if (tipo.uso.os) problemas.push(`${tipo.codigo} - ${tipo.descricao}: usado em ${tipo.uso.os.toLocaleString('pt-BR')} ordem(ns) de serviço.`);
			alvos.push(tipo);
		}
		if (problemas.length) throw regras.erro(409, problemas.length === 1 ? `Não é possível excluir o tipo de OS ${problemas[0]}` : 'Nenhum tipo de OS foi excluído: alguns já foram usados.', problemas);
		for (const tipo of alvos) {
			await b.executar(`DELETE FROM ${PUB()}.status_tipo_os WHERE TIPO_OS = :c`, { c: tipo.codigo }, t);
			await b.executar(`DELETE FROM ${PUB()}.tipos_os WHERE CODIGO = :c`, { c: tipo.codigo }, t);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir };
