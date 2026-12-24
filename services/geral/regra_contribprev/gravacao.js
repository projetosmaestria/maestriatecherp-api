const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação das regras de contribuição previdenciária (CadRegraContribPrev.btnGravarClick e RegrasContribPrev
 * "Excluir" do desktop), numa transação: a regra e os itens das listas juntos. Diferenças de propósito:
 *   - alíquota zero recusada (o desktop avisava e gravava assim mesmo) e vigência conferida no servidor;
 *   - ao alterar, a vigência gravada vem para a tela (o desktop não a carregava e gravava a data vazia por cima);
 *   - CNAE específico grava a lista em itens TIPO "C" (o desktop nunca deixava gravar a específica, lia a lista da
 *     tabela de CNAEs das regras de ICMS e, ao tirar um CNAE, apagava o CNAE da regra de ICMS de mesmo código);
 *   - "não se aplica" no CNAE não existe mais: o cálculo só aceita geral ou específico, e a regra nunca valeria;
 *   - regra repetida conferida com o desempate do cálculo e só no mesmo período de vigência (o desktop recusava duas
 *     alíquotas em períodos diferentes e trocava as listas de grupos e de classificações na comparação);
 *   - padronizados conferidos como padronizados (o desktop conferia a lista de classificações no lugar);
 *   - itens das listas e cadastros da condicional conferidos; SQL com parâmetros (uma aspa na descrição quebrava).
 */

/** Confere os itens das listas e os cadastros da condicional. Lança ErroBaixa(422) com o que não existe. */
async function conferir(tr, nova) {
	const problemas = [];
	const c = nova.colunas;
	const listas = [
		['P', c.SUBAPLIC_PROD, `Produtos (${(t.LISTAS_PRODUTO[c.SUBAPLIC_PROD] || '').toLowerCase()})`],
		['S', c.SUBAPLIC_SERV, `Serviços (${(t.LISTAS_SERVICO[c.SUBAPLIC_SERV] || '').toLowerCase()})`],
		['C', '', 'Atividades (CNAE)'],
	];
	for (const [tipo, lista, rotulo] of listas) {
		const codigos = nova.itens.filter((x) => x.tipo === tipo).map((x) => x.codigo);
		if (!codigos.length) continue;
		const mapa = await consulta.nomes(consulta.fonteDaLista(tipo, lista), codigos, tr);
		const faltam = codigos.filter((x) => !mapa.has(x));
		if (faltam.length) problemas.push(`${rotulo}: ${faltam.join(', ')} não encontrado(s).`);
	}
	if (c.APLIC_PROD === 'C') {
		const PUB = b.PUB();
		const [n] = await b.consultar(`SELECT (SELECT COUNT(*) FROM ${PUB}.cad_pgru WHERE CODIGO = :g) AS grupo,
			(SELECT COUNT(*) FROM ${PUB}.subgrupos WHERE COD_GRUPO = :g AND CODIGO = :s) AS subgrupo, (SELECT COUNT(*) FROM ${PUB}.cad_pmar WHERE CODIGO = :m) AS marca,
			(SELECT COUNT(*) FROM ${PUB}.class_fiscal WHERE CODIGO = :c) AS classificacao, (SELECT COUNT(*) FROM ${PUB}.cad_forn WHERE CODIGO = :f) AS fornecedor`,
		{ g: c.GRUPO, s: c.SUBGRUPO, m: c.MARCA, c: c.CLASS_FISCAL, f: c.FORNECEDOR }, tr);
		[['GRUPO', 'grupo', 'grupo'], ['SUBGRUPO', 'subgrupo', 'subgrupo (no grupo escolhido)'], ['MARCA', 'marca', 'marca'], ['CLASS_FISCAL', 'classificacao', 'classificação fiscal'],
			['FORNECEDOR', 'fornecedor', 'fornecedor']].forEach(([coluna, campo, rotulo]) => {
			if (c[coluna] && !Number(n[campo])) problemas.push(`Produtos (condicional): ${rotulo} ${c[coluna]} não encontrado(a).`);
		});
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Grava a regra (nova sem `codigo`). Recusa (409) a regra equivalente a outra no mesmo período. Devolve { antes, depois } (para o log). */
async function gravar(codigo, dados, { transaction = null } = {}) {
	const nova = regras.normalizar(dados);
	const c = nova.colunas;
	return b.emTransacao(transaction, async (tr) => {
		const gravada = codigo ? await consulta.bruta(codigo, tr, { travar: true }) : null;
		if (codigo && !gravada) throw regras.erro(404, `Regra de contribuição previdenciária ${codigo} não encontrada.`);
		await conferir(tr, nova);
		for (const o of await consulta.candidatas(tr, c, codigo)) {
			const outra = await consulta.bruta(o.codigo, tr);
			const comuns = regras.conflito(nova, outra);
			// O conflito que a regra gravada já tinha não impede alterá-la, só o novo
			if (comuns.length && !(gravada && regras.conflito(gravada, outra).length)) {
				throw regras.erro(409, `A regra ${o.codigo} - ${o.descricao} já vale para ${comuns.join(', ')} com as mesmas condições, num período que se cruza com este: o cálculo ficaria sempre com uma delas. Ajuste as condições ou a vigência, ou altere aquela regra.`,
					{ conflito: o.codigo });
			}
		}
		const antes = gravada ? await consulta.ler(codigo, tr) : null;
		const colunas = Object.keys(c);
		let id = gravada ? Number(gravada.colunas.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PUB()}.regras_contribprev SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...c, id }, tr);
		} else {
			id = await consulta.proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PUB()}.regras_contribprev (CODIGO, ${colunas.map((k) => `\`${k}\``).join(', ')}) VALUES (:id, ${colunas.map((k) => `:${k}`).join(', ')})`, { ...c, id }, tr);
		}
		await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_contribprev WHERE REGRA = :id`, { id }, tr);
		for (const x of nova.itens) {
			await b.executar(`INSERT INTO ${b.PUB()}.itens_regra_contribprev (TIPO, REGRA, COD_ITEM) VALUES (:tipo, :id, :item)`, { tipo: x.tipo, item: x.codigo, id }, tr);
		}
		return { antes, depois: await consulta.ler(id, tr) };
	});
}

/** Exclui as regras (tudo ou nada) com os itens. A regra não fica gravada nas notas: não há uso a conferir. Devolve as excluídas (para o log). */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		for (const codigo of lista) {
			const r = await consulta.ler(codigo, tr);
			if (!r) throw regras.erro(404, `Regra de contribuição previdenciária ${codigo} não encontrada.`);
			alvos.push(r);
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_contribprev WHERE REGRA = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PUB()}.regras_contribprev WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { gravar, excluir };
