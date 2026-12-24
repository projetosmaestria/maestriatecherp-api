const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const rf = require('../regras_filiais');

/*
 * Gravação das regras de PIS/COFINS do CT-e (TRegraPISCOFINSCTe.salvar / excluir e TFrmCadastroRegraPISCOFINSCTe.setRegra
 * do desktop), numa transação: a regra e as UFs de fim juntas. Diferenças de propósito:
 *   - ao abrir uma regra, o desktop invertia "consumidor final" e "SUFRAMA" do destinatário (lia S como Não e N como
 *     Sim) e gravava assim: cada alteração trocava os dois; aqui o valor gravado é o da tela;
 *   - o desktop gravava a regra e depois apagava e regravava as UFs sem transação; aqui é tudo ou nada;
 *   - descrição, UFs e alíquotas conferidas (o desktop só conferia a empresa) e a empresa precisa existir;
 *   - regra equivalente recusada: o desktop aceitava duas regras que valem para o mesmo conhecimento, e o CT-e ficava
 *     com qualquer uma; o conflito que a regra já tinha não impede alterá-la, só o novo;
 *   - código da regra nova acima dos gravados nos conhecimentos; regra usada em conhecimento não é excluída.
 *   - com `filiais` (as empresas liberadas ao usuário), a regra de outra empresa é "não encontrada" e a regra só pode
 *     ser de todas as empresas ou de uma liberada (o desktop não conferia).
 */

/** Grava a regra (nova sem `id`). Recusa (409) a regra equivalente a outra. Devolve { antes, depois } (para o log). */
async function gravar(id, dados, { filiais = null, transaction = null } = {}) {
	const nova = regras.normalizar(dados);
	const c = nova.colunas;
	return b.emTransacao(transaction, async (tr) => {
		const gravada = id ? await consulta.bruta(id, tr, { travar: true }) : null;
		if (id && !consulta.visivel(gravada, filiais)) throw regras.erro(404, `Regra de PIS/COFINS do CT-e ${id} não encontrada.`);
		rf.conferirEmpresa(c.EMPRESA_EMITENTE_ID, filiais, regras.erro);
		if (c.EMPRESA_EMITENTE_ID) {
			const [emp] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: c.EMPRESA_EMITENTE_ID }, tr);
			if (!emp) throw regras.erro(422, `Empresa ${c.EMPRESA_EMITENTE_ID} não encontrada.`);
		}
		for (const o of await consulta.candidatas(tr, c, id)) {
			const outra = await consulta.bruta(o.codigo, tr);
			const comuns = regras.conflito(nova, outra);
			if (comuns.length && !(gravada && regras.conflito(gravada, outra).length)) {
				const ufs = `${comuns.slice(0, 8).join(', ')}${comuns.length > 8 ? ` e mais ${comuns.length - 8}` : ''}`;
				throw regras.erro(409, `A regra ${o.codigo} - ${o.descricao} também vale para conhecimentos com fim em ${ufs}, com condições que se cruzam com estas: o CT-e ficaria com qualquer uma das duas (ele não prefere a regra mais específica). Ajuste as condições ou as UFs, ou altere aquela regra.`,
					{ conflito: o.codigo });
			}
		}
		const antes = gravada ? await consulta.ler(id, tr) : null;
		const colunas = Object.keys(c);
		let codigo = gravada ? Number(gravada.colunas.ID) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PRI()}.regra_pis_cofins_cte SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE ID = :codigo`, { ...c, codigo }, tr);
		} else {
			codigo = await consulta.proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PRI()}.regra_pis_cofins_cte (ID, ${colunas.map((k) => `\`${k}\``).join(', ')}) VALUES (:codigo, ${colunas.map((k) => `:${k}`).join(', ')})`, { ...c, codigo }, tr);
		}
		await b.executar(`DELETE FROM ${b.PRI()}.regra_pis_cofins_cte_uf_destino WHERE REGRA_PIS_COFINS_CTE_ID = :codigo`, { codigo }, tr);
		for (const uf of nova.ufsDestino) await b.executar(`INSERT INTO ${b.PRI()}.regra_pis_cofins_cte_uf_destino (REGRA_PIS_COFINS_CTE_ID, UF) VALUES (:codigo, :uf)`, { codigo, uf }, tr);
		return { antes, depois: await consulta.ler(codigo, tr) };
	});
}

/** Exclui as regras (tudo ou nada) com as UFs. Recusa (409) as usadas em conhecimentos. Devolve as excluídas (para o log). */
async function excluir(ids, { filiais = null } = {}) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		for (const id of lista) {
			const r = await consulta.ler(id, tr, { filiais });
			if (!r) throw regras.erro(404, `Regra de PIS/COFINS do CT-e ${id} não encontrada.`);
			alvos.push(r);
		}
		const emUso = alvos.filter((r) => r.usos.length);
		if (emUso.length) {
			const texto = emUso.map((r) => `regra ${r.codigo} - ${r.descricao} (${r.usos.join(', ')})`).join('; ');
			throw regras.erro(409, `Nenhuma regra foi excluída: ${texto}. Regra usada fica no histórico dos conhecimentos; para deixar de usá-la, ajuste as condições ou as UFs.`,
				{ em_uso: emUso.map((r) => r.codigo) });
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PRI()}.regra_pis_cofins_cte_uf_destino WHERE REGRA_PIS_COFINS_CTE_ID = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PRI()}.regra_pis_cofins_cte WHERE ID = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir };
