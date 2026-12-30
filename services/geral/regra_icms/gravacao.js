const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const rf = require('../regras_filiais');

/*
 * Gravação das regras de ICMS (CadRegraICMS.btnGravarClick/GravaRegraCTM e u_consultaRegraIcms.btnExcluirClick do
 * desktop), numa transação: a regra, os itens, as UFs e os CNAEs juntos. Diferenças de propósito:
 *   - CNAEs: o desktop, ao alterar, só incluía ou atualizava (o CNAE tirado da lista continuava valendo) e não os
 *     apagava ao excluir a regra (ficavam órfãos); aqui a lista gravada é a da tela, e a exclusão leva os CNAEs;
 *   - código da regra nova acima de qualquer código já gravado nos documentos (o desktop relia "a última com estas
 *     condições" depois do INSERT e o MySQL reaproveita o código de regra excluída);
 *   - regra repetida conferida regra a regra com o desempate do cálculo (o desktop comparava também o crédito do ICMS,
 *     que não escolhe a regra, e não percebia duas regras com "todas as UFs"); o conflito que a regra já tinha não
 *     impede alterá-la, só o novo;
 *   - grava só as colunas que o banco tem (bancos antigos não têm as do DIFAL, da importação, do monofásico...) e só
 *     os valores que as colunas aceitam (base do ST "dupla 1 a 4" e várias origens não existem em bancos antigos);
 *   - regime e tipos de empresa pelo valor (o desktop gravava a posição do combo); SQL com parâmetros (uma aspa na
 *     descrição ou na justificativa quebrava a gravação);
 *   - a regra gravada em vendas, espelhos, compras, orçamentos ou no PDV não é excluída.
 */

/** Confere a estrutura do banco, a empresa e os itens das listas. Lança ErroBaixa(422) com o que não cabe ou não existe. */
async function conferir(tr, nova, e, ocultas = []) {
	const jaEstava = new Set(ocultas.map((x) => `${x.codigo}/${x.filial}`));
	const problemas = [];
	const c = nova.colunas;
	if (e.colunas.has('BASE_CALCULO_ALIQUOTA_ICMSST') && !e.basesSt.includes(c.BASE_CALCULO_ALIQUOTA_ICMSST)) {
		problemas.push(`Este banco ainda não aceita a base do ICMS/ST "${t.BASES_ST[c.BASE_CALCULO_ALIQUOTA_ICMSST]}". Atualize o MaestriaTech desktop ou use outra base.`);
	}
	if (c.CODIGO_CREDITO_PRESUMIDO && !e.creditoPresumido) problemas.push('Este banco ainda não guarda o crédito presumido na regra. Atualize o MaestriaTech desktop ou deixe o código e o percentual em branco.');
	if (c.ORIGEM_CST.length > e.tamanhoOrigem) problemas.push('Este banco só guarda uma origem da mercadoria por regra. Escolha uma origem ou todas.');
	if (c.FILIAL) {
		const [emp] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: c.FILIAL }, tr);
		if (!emp) problemas.push(`Empresa ${c.FILIAL} não encontrada.`);
	}
	const listas = [['L', 'L', 'Cidades'], ['T', 'T', 'Transações'], ['P', c.SUBAPLIC_PROD, `Produtos (${(t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] || '').toLowerCase()})`]];
	for (const [tipo, fonte, rotulo] of listas) {
		const itens = nova.itens.filter((x) => x.tipo === tipo && !(tipo === 'T' && jaEstava.has(`${x.codigo}/${x.filial}`)));
		if (!itens.length) continue;
		const mapa = await consulta.nomes(fonte, itens, tr);
		const faltam = itens.filter((x) => !mapa.has(`${x.codigo}/${x.filial || 0}`));
		if (faltam.length) problemas.push(`${rotulo}: ${faltam.map((x) => (x.filial ? `${x.codigo} (empresa ${x.filial})` : x.codigo)).join(', ')} não encontrado(s).`);
	}
	if (nova.atividades.length) {
		const mapa = await consulta.nomes('A', nova.atividades, tr);
		const faltam = nova.atividades.filter((x) => !mapa.has(`${x.codigo}/0`));
		if (faltam.length) problemas.push(`Atividades (CNAE): ${faltam.map((x) => x.codigo).join(', ')} não encontrada(s).`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Regras com as mesmas condições principais (candidatas a conflito), sem a própria. */
function candidatas(tr, colunas, codigo) {
	return b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${b.PUB()}.regras_icms
		WHERE FILIAL = :filial AND TIPO_TRANS = :tipo AND REGIME_EMIT = :regime AND APLIC_PROD = :prod AND CODIGO <> :codigo ORDER BY CODIGO`,
	{ filial: colunas.FILIAL, tipo: colunas.TIPO_TRANS, regime: colunas.REGIME_EMIT, prod: colunas.APLIC_PROD, codigo: Number(codigo) || 0 }, tr);
}

/** Grava as listas da regra (apaga e regrava, dentro da transação). */
async function gravarListas(tr, codigo, nova) {
	const PUB = b.PUB();
	await b.executar(`DELETE FROM ${PUB}.itens_regra_icms WHERE REGRA = :codigo`, { codigo }, tr);
	await b.executar(`DELETE FROM ${PUB}.itens_regra_icms_uf WHERE REGRA = :codigo`, { codigo }, tr);
	await b.executar(`DELETE FROM ${PUB}.regras_ativ WHERE REGRA = :codigo`, { codigo }, tr);
	for (const x of nova.itens) {
		await b.executar(`INSERT INTO ${PUB}.itens_regra_icms (TIPO, REGRA, COD_ITEM, PAUTA_SUBST, FILIAL) VALUES (:tipo, :codigo, :item, :pauta, :filial)`,
			{ tipo: x.tipo, codigo, item: x.codigo, pauta: x.pauta, filial: x.filial }, tr);
	}
	for (const [i, uf] of nova.ufs.entries()) {
		await b.executar(`INSERT INTO ${PUB}.itens_regra_icms_uf (REGRA, UF_DEST, COD_ITEM) VALUES (:codigo, :uf, :item)`, { codigo, uf, item: i + 1 }, tr);
	}
	for (const x of nova.atividades) {
		await b.executar(`INSERT INTO ${PUB}.regras_ativ (REGRA, CNAE, CTM) VALUES (:codigo, :cnae, :ctm)`, { codigo, cnae: x.codigo, ctm: x.ctm }, tr);
	}
}

/** Regra pronta para gravar a partir do corpo da tela: { gravada, ocultas, nova }. As transações que o usuário não vê voltam para a lista. */
async function montar(codigo, dados, { filiais = null, tr = null, travar = false } = {}) {
	const gravada = codigo ? await consulta.bruta(codigo, tr, { travar }) : null;
	if (codigo && !consulta.visivel(gravada, filiais)) throw regras.erro(404, `Regra de ICMS ${codigo} não encontrada.`);
	let corpo = dados && typeof dados === 'object' ? dados : {};
	// Quem não conhece o crédito presumido (tela aberta antes da atualização, alteração já programada, integração) não o apaga
	if (gravada && corpo.credito_presumido === undefined) corpo = { ...corpo, credito_presumido: consulta.creditoDaRegra(gravada.colunas) };
	rf.conferirEmpresa(regras.inteiro(corpo.empresa), filiais, regras.erro);
	const ocultas = consulta.transacoesOcultas(gravada, filiais);
	return { gravada, ocultas, nova: regras.normalizar(rf.aplicarTransacoes(corpo, { ocultas, filiais, erro: regras.erro })) };
}

/** Grava a regra (nova sem `codigo`). Recusa (409) a regra equivalente a outra, dizendo qual. Devolve { antes, depois } (para o log). */
async function gravar(codigo, dados, { filiais = null, transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { gravada, ocultas, nova } = await montar(codigo, dados, { filiais, tr, travar: true });
		const e = await consulta.estrutura(tr);
		await conferir(tr, nova, e, ocultas);
		for (const c of await candidatas(tr, nova.colunas, codigo)) {
			const outra = await consulta.bruta(c.codigo, tr);
			const comuns = regras.conflito(nova, outra);
			// Conflito que a regra gravada já tinha não impede alterá-la (há 391 pares assim nos bancos reais, de antes da
			// conferência certa): só o conflito novo é recusado
			if (comuns.length && !(gravada && regras.conflito(gravada, outra).length)) {
				throw regras.erro(409, `A regra ${c.codigo} - ${c.descricao} já tem condições de aplicação equivalentes a estas (${comuns.join(', ')}): o cálculo ficaria sempre com uma delas. Ajuste esta regra ou altere aquela.`,
					{ conflito: c.codigo });
			}
		}
		const antes = gravada ? await consulta.ler(codigo, tr) : null;
		// Banco antigo: só as colunas que a tabela tem
		const colunas = Object.keys(nova.colunas).filter((k) => e.colunas.has(k));
		const valores = Object.fromEntries(colunas.map((k) => [k, nova.colunas[k]]));
		let id = gravada ? Number(gravada.colunas.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PUB()}.regras_icms SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')}, DATA_REGRA = NOW() WHERE CODIGO = :id`, { ...valores, id }, tr);
		} else {
			id = await consulta.proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PUB()}.regras_icms (CODIGO, ${colunas.map((k) => `\`${k}\``).join(', ')}, DATA_REGRA)
				VALUES (:id, ${colunas.map((k) => `:${k}`).join(', ')}, NOW())`, { ...valores, id }, tr);
		}
		await gravarListas(tr, id, nova);
		return { antes, depois: await consulta.ler(id, tr) };
	});
}

/**
 * Exclui as regras (tudo ou nada): itens, UFs, CNAEs e a regra. Recusa (409) as gravadas em vendas, espelhos,
 * compras, orçamentos ou no PDV. Devolve as excluídas (para o log).
 */
async function excluir(codigos, { filiais = null } = {}) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		const deOutras = [];
		for (const codigo of lista) {
			const g = await consulta.bruta(codigo, tr);
			const r = consulta.visivel(g, filiais) ? await consulta.ler(codigo, tr) : null;
			if (!r) throw regras.erro(404, `Regra de ICMS ${codigo} não encontrada.`);
			if ((consulta.transacoesOcultas(g, filiais)).length) deOutras.push(`${r.codigo} - ${r.descricao}`);
			alvos.push(r);
		}
		rf.recusarExclusao(deOutras, regras.erro);
		const emUso = await consulta.usos(lista, tr);
		if (emUso.size) {
			const texto = [...emUso.entries()].map(([c, usos]) => `regra ${c} (${usos.join(', ')})`).join('; ');
			throw regras.erro(409, `Nenhuma regra foi excluída: ${texto}. Regra já usada fica no histórico das notas; para deixar de usá-la, altere as condições.`,
				{ em_uso: [...emUso.keys()] });
		}
		for (const r of alvos) {
			for (const tabela of ['itens_regra_icms', 'itens_regra_icms_uf', 'regras_ativ']) {
				await b.executar(`DELETE FROM ${b.PUB()}.${tabela} WHERE REGRA = :c`, { c: r.codigo }, tr);
			}
			await b.executar(`DELETE FROM ${b.PUB()}.regras_icms WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { montar, gravar, excluir };
