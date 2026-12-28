const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const rf = require('../regras_filiais');

/*
 * Gravação das regras de IBS e CBS (uFrmCadastroRegraIBSCBS.btnGravarClick/setRegra e uFrmConsultaRegraIBSCBS.btnExcluirClick
 * do desktop), numa transação: a regra, os itens, as UFs, os CNAEs e as UFs do CT-e juntos. Diferenças de propósito:
 *   - tudo ou nada: o desktop gravava a regra e depois apagava e regravava cada lista sem transação; com o banco em modo
 *     estrito, uma lista de grupos ou de CEST (TIPO fora do ENUM em 77 bancos) parava a gravação no meio, com a regra
 *     gravada e as listas apagadas. Aqui a tela avisa antes e nada é gravado;
 *   - só os CSTs que a coluna aceita (221, 222, 400 e 820 não estão no ENUM e quebravam a gravação no desktop);
 *   - a alíquota efetiva é sempre recalculada (o desktop só a calculava ao mexer no campo: 70 regras reais estão com
 *     CBS 0,90% e efetiva 0,00%; o cálculo do imposto recalcula, então nada muda no valor das notas);
 *   - a tributação regular é exigida quando a classificação a exige (a conferência do desktop estava vazia) e zerada
 *     quando não (o desktop gravava sempre a primeira classificação do combo);
 *   - só as listas da aplicação escolhida são gravadas (o desktop gravava os serviços e os CNAEs mesmo com a aplicação
 *     geral), e as transações precisam ser da empresa da regra;
 *   - regra equivalente a outra (o cálculo ficaria sempre com a de menor código) é recusada com o código da outra;
 *   - código da regra nova acima de qualquer código já gravado nos documentos (o desktop usava o AUTO_INCREMENT, que o
 *     MySQL reaproveita depois de excluir e reiniciar: a regra nova herdava as notas da excluída) e lido sem
 *     GetLastId; empresa pelo código (o desktop lia os 2 primeiros caracteres do combo);
 *   - a exclusão leva os itens, UFs, CNAEs e UFs do CT-e (o desktop apagava só a regra e deixava as listas órfãs) e
 *     recusa a regra gravada em vendas, orçamentos, pré-notas ou CT-e.
 */

/** Confere a empresa e os itens das listas (e acerta a empresa de cada transação pela do cadastro). Lança 422. */
async function conferir(tr, nova, ocultas = []) {
	const jaEstava = new Set(ocultas.map((x) => x.codigo));
	const problemas = [];
	const c = nova.colunas;
	if (c.EMPRESA_ID) {
		const [e] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: c.EMPRESA_ID }, tr);
		if (!e) problemas.push(`Empresa ${c.EMPRESA_ID} não encontrada.`);
	}
	const listas = [
		['L', ['L'], 'Cidades'], ['T', ['T'], 'Transações'], [c.SUBAPLICACAO_PRODUTO, [c.SUBAPLICACAO_PRODUTO], `Produtos (${(t.LISTAS_PRODUTO[c.SUBAPLICACAO_PRODUTO] || '').toLowerCase()})`],
		['S', ['S'], 'Serviços'], ['I', ['I'], 'Itens da lista de serviços'], ['B', ['B'], 'NBS'],
	];
	for (const [lista, tipos, rotulo] of listas) {
		const itens = nova.itens.filter((x) => tipos.includes(x.tipo) && !(lista === 'T' && jaEstava.has(x.codigo)));
		if (!itens.length) continue;
		const mapa = await consulta.nomes(lista, itens, tr);
		const faltam = itens.filter((x) => !mapa.has(x.codigo));
		if (faltam.length) problemas.push(`${rotulo}: ${faltam.map((x) => x.codigo).join(', ')} não encontrado(s).`);
		if (lista === 'T') {
			itens.forEach((x) => { if (mapa.has(x.codigo)) x.filial = mapa.get(x.codigo).filial; });
			if (c.EMPRESA_ID && itens.some((x) => x.filial !== c.EMPRESA_ID)) problemas.push(`Transações: a regra é da empresa ${c.EMPRESA_ID}; todas as transações precisam ser dela.`);
		}
	}
	if (nova.atividades.length) {
		const mapa = await consulta.nomes('A', nova.atividades, tr);
		const faltam = nova.atividades.filter((x) => !mapa.has(x.codigo));
		if (faltam.length) problemas.push(`Atividades (CNAE): ${faltam.map((x) => x.codigo).join(', ')} não encontrada(s).`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Regras do mesmo documento, empresa e contribuinte (candidatas a conflito), sem a própria. */
function candidatas(tr, colunas, id) {
	return b.consultar(`SELECT ID AS codigo, DESCRICAO AS descricao FROM ${b.PRI()}.regra_ibscbs
		WHERE DOCUMENTO_FISCAL = :doc AND EMPRESA_ID = :empresa AND CONTRIBUINTE = :contribuinte AND ID <> :id ORDER BY ID`,
	{ doc: colunas.DOCUMENTO_FISCAL, empresa: colunas.EMPRESA_ID, contribuinte: colunas.CONTRIBUINTE, id: Number(id) || 0 }, tr);
}

/** Grava as listas da regra (apaga e regrava, dentro da transação). */
/** Tabelas das listas da regra (as do CT-e só onde existem). */
async function tabelasDasListas(tr) {
	const e = await consulta.estrutura(tr);
	return ['itens_regra_ibscbs', 'itens_regra_ibscbs_uf', 'atividades_regra_ibscbs', ...(e.cte ? ['regra_ibscbs_cte_uf_origem', 'regra_ibscbs_cte_uf_destino'] : [])];
}

async function gravarListas(tr, id, nova) {
	const PRI = b.PRI();
	for (const tabela of await tabelasDasListas(tr)) {
		await b.executar(`DELETE FROM ${PRI}.${tabela} WHERE REGRA_IBSCBS_ID = :id`, { id }, tr);
	}
	for (const x of nova.itens) {
		await b.executar(`INSERT INTO ${PRI}.itens_regra_ibscbs (REGRA_IBSCBS_ID, TIPO, ITEM_ID, PAUTA_SUBST, EMPRESA_ID) VALUES (:id, :tipo, :codigo, :pauta, :filial)`, { ...x, id }, tr);
	}
	for (const [i, uf] of nova.ufs.entries()) {
		await b.executar(`INSERT INTO ${PRI}.itens_regra_ibscbs_uf (REGRA_IBSCBS_ID, ITEM_ID, UF_DEST) VALUES (:id, :item, :uf)`, { id, uf, item: i + 1 }, tr);
	}
	for (const x of nova.atividades) {
		await b.executar(`INSERT INTO ${PRI}.atividades_regra_ibscbs (REGRA_IBSCBS_ID, CNAE_ID, CTM) VALUES (:id, :codigo, :ctm)`, { ...x, id }, tr);
	}
	for (const [tabela, ufs] of [['regra_ibscbs_cte_uf_origem', nova.cte.origem], ['regra_ibscbs_cte_uf_destino', nova.cte.destino]]) {
		for (const uf of ufs) await b.executar(`INSERT INTO ${PRI}.${tabela} (REGRA_IBSCBS_ID, UF) VALUES (:id, :uf)`, { id, uf }, tr);
	}
}

/**
 * Corpo com a empresa de cada transação pelo cadastro: a que a tela manda não serve para conferir a liberação, porque o
 * item é gravado pelo ID da transação. Só para usuário com restrição de empresas.
 */
async function comEmpresaDasTransacoes(dados, filiais, tr) {
	const trans = dados.transacoes;
	if (!rf.restrito(filiais) || !trans || !Array.isArray(trans.itens)) return dados;
	const codigoDe = (x) => regras.inteiro(x && typeof x === 'object' ? x.codigo : x);
	const mapa = await consulta.nomes('T', trans.itens.map((x) => ({ codigo: codigoDe(x) })), tr);
	return { ...dados, transacoes: { ...trans, itens: trans.itens.map((x) => ({ codigo: codigoDe(x), filial: (mapa.get(codigoDe(x)) || { filial: 0 }).filial })) } };
}

/** Regra pronta para gravar a partir do corpo da tela: { gravada, ocultas, nova, ctx }. As transações que o usuário não vê voltam para a lista. */
async function montar(id, dados, { filiais = null, tr = null, travar = false } = {}) {
	const gravada = id ? await consulta.bruta(id, tr, { travar }) : null;
	if (id && !consulta.visivel(gravada, filiais)) throw regras.erro(404, `Regra de IBS e CBS ${id} não encontrada.`);
	const ctx = await consulta.contexto(tr);
	const corpo = await comEmpresaDasTransacoes(dados && typeof dados === 'object' ? dados : {}, filiais, tr);
	rf.conferirEmpresa(regras.inteiro(corpo.empresa), filiais, regras.erro);
	const ocultas = await consulta.transacoesOcultas(gravada, filiais, tr);
	return { gravada, ocultas, ctx, nova: regras.normalizar(rf.aplicarTransacoes(corpo, { ocultas, filiais, erro: regras.erro }), ctx, gravada && gravada.colunas) };
}

/** Grava a regra (nova sem `id`). Recusa (409) a regra equivalente a outra, dizendo qual. Devolve { antes, depois } (para o log). */
async function gravar(id, dados, { filiais = null, transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { gravada, ocultas, nova, ctx } = await montar(id, dados, { filiais, tr, travar: true });
		await conferir(tr, nova, ocultas);
		for (const c of await candidatas(tr, nova.colunas, id)) {
			const comuns = regras.conflito(nova, await consulta.bruta(c.codigo, tr));
			if (comuns.length) {
				throw regras.erro(409, `A regra ${c.codigo} - ${c.descricao} já vale para as mesmas operações (${comuns.join(', ')}) com a mesma prioridade: o cálculo ficaria sempre com uma delas. Ajuste esta regra ou altere aquela.`,
					{ conflito: c.codigo });
			}
		}
		const antes = gravada ? await consulta.ler(id, tr) : null;
		// Banco antigo: só as colunas que a tabela tem (sem DOCUMENTO_FISCAL ou a aplicação por serviços)
		const colunas = Object.keys(nova.colunas).filter((k) => !ctx.colunas || ctx.colunas.has(k));
		const valores = nova.colunas;
		let codigo = gravada ? Number(gravada.colunas.ID) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PRI()}.regra_ibscbs SET ${colunas.map((k) => `\`${k}\` = :${k}`).join(', ')}, DATA_RECADASTRO = NOW() WHERE ID = :codigo`, { ...valores, codigo }, tr);
		} else {
			codigo = await consulta.proximoCodigo(tr);
			await b.executar(`INSERT INTO ${b.PRI()}.regra_ibscbs (ID, ${colunas.map((k) => `\`${k}\``).join(', ')}, DATA_CADASTRO)
				VALUES (:codigo, ${colunas.map((k) => `:${k}`).join(', ')}, NOW())`, { ...valores, codigo }, tr);
		}
		await gravarListas(tr, codigo, nova);
		return { antes, depois: await consulta.ler(codigo, tr) };
	});
}

/**
 * Exclui as regras (tudo ou nada) com as listas. Recusa (409) as gravadas em vendas, orçamentos, pré-notas ou CT-e.
 * Devolve as excluídas (para o log).
 */
async function excluir(ids, { filiais = null } = {}) {
	const lista = [...new Set(ids.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		const deOutras = [];
		for (const id of lista) {
			const g = await consulta.bruta(id, tr);
			const r = consulta.visivel(g, filiais) ? await consulta.ler(id, tr) : null;
			if (!r) throw regras.erro(404, `Regra de IBS e CBS ${id} não encontrada.`);
			if ((await consulta.transacoesOcultas(g, filiais, tr)).length) deOutras.push(`${r.codigo} - ${r.descricao}`);
			alvos.push(r);
		}
		rf.recusarExclusao(deOutras, regras.erro);
		const emUso = await consulta.usos(lista, tr);
		if (emUso.size) {
			const texto = [...emUso.entries()].map(([c, usos]) => `regra ${c} (${usos.join(', ')})`).join('; ');
			throw regras.erro(409, `Nenhuma regra foi excluída: ${texto}. Regra já usada fica no histórico dos documentos; para deixar de usá-la, altere as condições.`,
				{ em_uso: [...emUso.keys()] });
		}
		for (const r of alvos) {
			for (const tabela of await tabelasDasListas(tr)) {
				await b.executar(`DELETE FROM ${b.PRI()}.${tabela} WHERE REGRA_IBSCBS_ID = :c`, { c: r.codigo }, tr);
			}
			await b.executar(`DELETE FROM ${b.PRI()}.regra_ibscbs WHERE ID = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { montar, gravar, excluir };
