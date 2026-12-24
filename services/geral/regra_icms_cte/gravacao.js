const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const rf = require('../regras_filiais');

/*
 * Gravação das regras de ICMS do CT-e (TRegraICMSCTe.salvar / excluir e TFrmCadastroRegraICMSCTe.setRegra do
 * desktop), numa transação: a regra e as UFs de início e de fim juntas. Diferenças de propósito:
 *   - o desktop gravava a regra, depois apagava e regravava as UFs sem transação (uma falha no meio deixava a regra sem
 *     UF, e ela nunca mais era escolhida); aqui é tudo ou nada;
 *   - descrição, UFs, alíquota e incidência conferidas (o desktop só conferia a empresa) e a empresa precisa existir;
 *   - regra equivalente recusada: o desktop aceitava duas regras para a mesma empresa e o mesmo par de UFs, e o CT-e
 *     ficava com qualquer uma; o conflito que a regra já tinha não impede alterá-la, só o novo;
 *   - código da regra nova acima dos gravados nos conhecimentos; regra usada em conhecimento não é excluída (o desktop
 *     excluía, e o conhecimento ficava apontando para regra inexistente);
 *   - grava só as colunas que o banco tem (um banco não tem CST, benefício fiscal e destinatário contribuinte).
 *   - com `filiais` (as empresas liberadas ao usuário), a regra de outra empresa é "não encontrada" e a regra só pode
 *     ser de todas as empresas ou de uma liberada (o desktop não conferia).
 */

const titulo = (r) => `${r.codigo} - ${r.descricao}`;

/** Grava a regra (nova sem `id`). Recusa (409) a regra equivalente a outra. Devolve { antes, depois } (para o log). */
async function gravar(id, dados, { filiais = null, transaction = null } = {}) {
	const nova = regras.normalizar(dados);
	const c = nova.colunas;
	return b.emTransacao(transaction, async (tr) => {
		const gravada = id ? await consulta.bruta(id, tr, { travar: true }) : null;
		if (id && !consulta.visivel(gravada, filiais)) throw regras.erro(404, `Regra de ICMS do CT-e ${id} não encontrada.`);
		rf.conferirEmpresa(c.EMPRESA_ID, filiais, regras.erro);
		if (c.EMPRESA_ID) {
			const [emp] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: c.EMPRESA_ID }, tr);
			if (!emp) throw regras.erro(422, `Empresa ${c.EMPRESA_ID} não encontrada.`);
		}
		const e = await consulta.estrutura(tr);
		for (const o of await consulta.candidatas(tr, c, id)) {
			const outra = await consulta.bruta(o.codigo, tr);
			const comuns = regras.conflito(nova, outra);
			if (comuns.length && !(gravada && regras.conflito(gravada, outra).length)) {
				const pares = `${comuns.slice(0, 5).join(', ')}${comuns.length > 5 ? ` e mais ${comuns.length - 5}` : ''}`;
				throw regras.erro(409, `A regra ${o.codigo} - ${o.descricao} já vale para ${pares}, na mesma empresa e para o mesmo destinatário: o conhecimento ficaria com qualquer uma das duas. Ajuste as UFs ou o destinatário, ou altere aquela regra.`,
					{ conflito: o.codigo });
			}
		}
		const antes = gravada ? await consulta.ler(id, tr) : null;
		const colunas = Object.keys(c).filter((k) => e.colunas.has(k));
		const valores = Object.fromEntries(colunas.map((k) => [k, c[k]]));
		let codigo = gravada ? Number(gravada.colunas.ID) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PRI()}.regra_icms_cte SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')}, DATA_RECADASTRO = NOW() WHERE ID = :codigo`, { ...valores, codigo }, tr);
		} else {
			codigo = await consulta.proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PRI()}.regra_icms_cte (ID, ${colunas.map((k) => `\`${k}\``).join(', ')}, DATA_CADASTRO) VALUES (:codigo, ${colunas.map((k) => `:${k}`).join(', ')}, NOW())`,
				{ ...valores, codigo }, tr);
		}
		for (const [tabela, ufs] of [['regra_icms_cte_uf_origem', nova.ufsOrigem], ['regra_icms_cte_uf_destino', nova.ufsDestino]]) {
			await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE REGRA_ICMS_CTE_ID = :codigo`, { codigo }, tr);
			for (const uf of ufs) await b.executar(`INSERT INTO ${b.PRI()}.${tabela} (REGRA_ICMS_CTE_ID, UF) VALUES (:codigo, :uf)`, { codigo, uf }, tr);
		}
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
			if (!r) throw regras.erro(404, `Regra de ICMS do CT-e ${id} não encontrada.`);
			alvos.push(r);
		}
		const emUso = alvos.filter((r) => r.usos.length);
		if (emUso.length) {
			const texto = emUso.map((r) => `regra ${titulo(r)} (${r.usos.join(', ')})`).join('; ');
			throw regras.erro(409, `Nenhuma regra foi excluída: ${texto}. Regra usada fica no histórico dos conhecimentos; para deixar de usá-la, ajuste as UFs ou crie outra regra.`,
				{ em_uso: emUso.map((r) => r.codigo) });
		}
		for (const r of alvos) {
			for (const tabela of ['regra_icms_cte_uf_origem', 'regra_icms_cte_uf_destino']) {
				await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE REGRA_ICMS_CTE_ID = :c`, { c: r.codigo }, tr);
			}
			await b.executar(`DELETE FROM ${b.PRI()}.regra_icms_cte WHERE ID = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir };
