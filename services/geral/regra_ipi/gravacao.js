const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação das regras de IPI e II (CadRegraIPIeII.btnGravarClick e RegrasIPIeII.btnExcluirClick do desktop), numa
 * transação: a regra, os itens das listas e as UFs juntos. Diferenças de propósito:
 *   - o código da regra nova vem do INSERT (o desktop relia "a última com estas condições" filtrando pelo livro fiscal
 *     e pelo crédito, que o INSERT não gravava: com valores fora do padrão os itens iam para outra regra ou para a 0);
 *   - a empresa gravada é o código da empresa (o INSERT do desktop gravava a posição dela na lista);
 *   - a conferência de regra repetida é feita regra a regra, com as UFs ("*" cruza com todas) e sem o livro fiscal e
 *     o crédito, que não entram na escolha da regra no cálculo;
 *   - os códigos das listas e a empresa são conferidos, e todas as transações precisam ser da empresa da regra (o
 *     desktop pulava a primeira linha da grid nessa conferência);
 *   - SQL com parâmetros (uma aspa na descrição ou na justificativa quebrava a gravação);
 *   - o usuário só grava regra e transação das empresas liberadas a ele (utils/filiais_usuario.js; o desktop não conferia);
 *   - a regra gravada em vendas, espelhos, compras ou orçamentos não é excluída, e a exclusão leva as UFs junto.
 */

const COLUNAS = Object.keys(regras.normalizar({ descricao: 'x', ipi: { cst: '53' } }).colunas);

const nTransacoes = (n) => (n === 1 ? '1 transação de empresa não liberada' : `${n} transações de empresas não liberadas`);

/**
 * Empresas liberadas ao usuário (`filiais`: null = todas): a regra e as transações que ele inclui precisam ser delas
 * (422). As transações de outras empresas que a regra já tinha (`ocultas`) continuam nela; enquanto existirem, a regra
 * segue de todas as empresas e por transações específicas. Devolve os dados com as ocultas de volta na lista.
 */
function aplicarFiliais(dados, ocultas, filiais) {
	if (filiais === null || filiais === undefined) return dados;
	const d = dados && typeof dados === 'object' ? dados : {};
	const filial = regras.inteiro(d.filial);
	if (!consulta.liberada(filial, filiais)) throw regras.erro(422, `Empresa ${filial} não liberada para você.`, [`Empresa ${filial} não liberada para você.`]);
	const trans = d.transacoes || {};
	const itens = Array.isArray(trans.itens) ? trans.itens : [];
	const recusadas = trans.tipo === 'E' ? itens.filter((x) => x && typeof x === 'object' && !consulta.liberada(regras.inteiro(x.filial), filiais)) : [];
	if (recusadas.length) {
		const texto = `Transações: ${recusadas.map((x) => `${regras.inteiro(x.codigo)} (empresa ${regras.inteiro(x.filial)})`).join(', ')} de empresa não liberada para você.`;
		throw regras.erro(422, texto, [texto]);
	}
	if (!ocultas.length) return dados;
	if (filial || trans.tipo !== 'E') {
		const texto = `A regra tem ${nTransacoes(ocultas.length)} para você: mantenha "Todas as empresas" e as transações específicas, ou peça a alteração a quem tem acesso a essas empresas.`;
		throw regras.erro(422, texto, [texto]);
	}
	return { ...d, transacoes: { ...trans, itens: [...itens, ...ocultas.map((x) => ({ codigo: x.codigo, filial: x.filial }))] } };
}

/**
 * A tabela guarda cada código de transação uma vez por regra (índice único REGRA, TIPO, COD_ITEM, sem a empresa): o
 * mesmo código de duas empresas não cabe na mesma regra. Devolve os problemas, sem dizer a empresa das `jaEstava`.
 */
function repetidas(itens, jaEstava) {
	const porCodigo = new Map();
	for (const x of itens.filter((i) => i.tipo === 'T')) porCodigo.set(x.codigo, [...(porCodigo.get(x.codigo) || []), x.filial]);
	return [...porCodigo].filter(([, filiais]) => filiais.length > 1).map(([codigo, filiais]) => (filiais.some((f) => jaEstava.has(`${codigo}/${f}`))
		? `Transação ${codigo}: o código já está nesta regra por uma empresa não liberada para você. Crie outra regra para a sua empresa.`
		: `Transação ${codigo}: escolha só uma empresa (${filiais.join(', ')}). Para usar o mesmo código em outra empresa, crie outra regra.`));
}

/** Confere a empresa e os itens das listas (menos as transações `ocultas`, que já estavam na regra). Lança ErroBaixa(422) com o que não existe. */
async function conferir(tr, nova, ocultas = []) {
	const jaEstava = new Set(ocultas.map((x) => `${x.codigo}/${x.filial}`));
	const problemas = repetidas(nova.itens, jaEstava);
	const c = nova.colunas;
	if (c.FILIAL) {
		const [e] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: c.FILIAL }, tr);
		if (!e) problemas.push(`Empresa ${c.FILIAL} não encontrada.`);
	}
	const listas = [
		['L', ['L'], 'Cidades'], ['T', ['T'], 'Transações'],
		[c.SUBAPLIC_PROD, ['P', 'O'], `Produtos (${t.LISTAS_PRODUTO[c.SUBAPLIC_PROD].rotulo.toLowerCase()})`],
	];
	for (const [lista, tipos, rotulo] of listas) {
		const itens = nova.itens.filter((x) => tipos.includes(x.tipo) && !(x.tipo === 'T' && jaEstava.has(`${x.codigo}/${x.filial}`)));
		if (!itens.length) continue;
		const mapa = await consulta.nomes(lista, itens, tr);
		const faltam = itens.filter((x) => !mapa.has(`${x.codigo}/${x.filial || 0}`));
		if (faltam.length) problemas.push(`${rotulo}: ${faltam.map((x) => (x.filial ? `${x.codigo} (empresa ${x.filial})` : x.codigo)).join(', ')} não encontrado(s).`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Regras com as mesmas condições (candidatas a conflito), sem a própria. */
function candidatas(tr, colunas, codigo) {
	const chaves = regras.CHAVE_CONFLITO;
	return b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${b.PUB()}.regras_ipi_ii WHERE ${chaves.map((k) => `\`${k}\` = :${k}`).join(' AND ')} AND CODIGO <> :codigo`,
		{ ...Object.fromEntries(chaves.map((k) => [k, colunas[k]])), codigo: Number(codigo) || 0 }, tr);
}

/** Regra pronta para gravar a partir do corpo da tela: { gravada, ocultas, nova }. As transações que o usuário não vê voltam para a lista. Regra que ele não vê responde 404. */
async function montar(codigo, dados, { filiais = null, tr = null, travar = false } = {}) {
	const gravada = codigo ? await consulta.bruta(codigo, tr, { travar }) : null;
	if (codigo && !consulta.visivel(gravada, filiais)) throw regras.erro(404, `Regra de IPI ${codigo} não encontrada.`);
	const ocultas = consulta.transacoesOcultas(gravada, filiais);
	return { gravada, ocultas, nova: regras.normalizar(aplicarFiliais(dados, ocultas, filiais)) };
}

/** Grava a regra (nova sem `codigo`). Recusa (409) a regra equivalente a outra, dizendo qual. Devolve { antes, depois } (para o log, com todas as transações). */
async function gravar(codigo, dados, { filiais = null, transaction = null } = {}) {
	return b.emTransacao(transaction, async (tr) => {
		const { gravada, ocultas, nova } = await montar(codigo, dados, { filiais, tr, travar: true });
		await conferir(tr, nova, ocultas);
		for (const c of await candidatas(tr, nova.colunas, codigo)) {
			const comuns = regras.conflito(nova, await consulta.bruta(c.codigo, tr));
			if (comuns.length) {
				throw regras.erro(409, `A regra ${c.codigo} - ${c.descricao} já tem condições de aplicação equivalentes a estas (${comuns.join(', ')}). Ajuste a regra ou altere aquela.`,
					{ conflito: c.codigo });
			}
		}
		const antes = gravada ? await consulta.ler(codigo, tr) : null;
		const valores = Object.fromEntries(COLUNAS.map((k) => [k, nova.colunas[k]]));
		let id = gravada ? Number(gravada.colunas.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PUB()}.regras_ipi_ii SET ${COLUNAS.map((k) => `\`${k}\` = :${k}`).join(', ')}, DATA_REGRA = NOW() WHERE CODIGO = :id`, { ...valores, id }, tr);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${b.PUB()}.regras_ipi_ii (${COLUNAS.map((k) => `\`${k}\``).join(', ')}, DATA_REGRA)
				VALUES (${COLUNAS.map((k) => `:${k}`).join(', ')}, NOW())`, valores, tr));
		}
		await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_ipi_ii WHERE REGRA = :id`, { id }, tr);
		for (const x of nova.itens) {
			await b.executar(`INSERT INTO ${b.PUB()}.itens_regra_ipi_ii (TIPO, REGRA, COD_ITEM, FILIAL) VALUES (:tipo, :id, :codigo, :filial)`, { ...x, id }, tr);
		}
		await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_ipi_ii_uf WHERE REGRA_IPI_II_ID = :id`, { id }, tr);
		for (const [i, uf] of nova.ufs.entries()) {
			await b.executar(`INSERT INTO ${b.PUB()}.itens_regra_ipi_ii_uf (REGRA_IPI_II_ID, UF, ITEM) VALUES (:id, :uf, :item)`, { id, uf, item: i + 1 }, tr);
		}
		return { antes, depois: await consulta.ler(id, tr) };
	});
}

/**
 * Exclui as regras (tudo ou nada): itens, UFs e a regra. Recusa (409) as que estão gravadas em vendas, espelhos,
 * compras ou orçamentos. Devolve as excluídas (para o log). Com `filiais`, a regra que o usuário não vê é "não
 * encontrada" e a que tem transações de empresa não liberada a ele não é excluída (422), como nas regras de desconto.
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
			if (!r) throw regras.erro(404, `Regra de IPI ${codigo} não encontrada.`);
			if (consulta.transacoesOcultas(g, filiais).length) deOutras.push(`${r.codigo} - ${r.descricao}`);
			alvos.push(r);
		}
		if (deOutras.length) {
			throw regras.erro(422, `Nenhuma regra foi excluída: ${deOutras.join('; ')} também tem transações de empresas não liberadas para você. Peça a exclusão a quem tem acesso a essas empresas.`, { bloqueados: deOutras });
		}
		const emUso = await consulta.usos(lista, tr);
		if (emUso.size) {
			const texto = [...emUso.entries()].map(([c, usos]) => `regra ${c} (${usos.join(', ')})`).join('; ');
			throw regras.erro(409, `Nenhuma regra foi excluída: ${texto}. Regra já usada fica no histórico das notas; para deixar de usá-la, altere as condições.`,
				{ em_uso: [...emUso.keys()] });
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_ipi_ii WHERE REGRA = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PUB()}.itens_regra_ipi_ii_uf WHERE REGRA_IPI_II_ID = :c`, { c: r.codigo }, tr);
			await b.executar(`DELETE FROM ${b.PUB()}.regras_ipi_ii WHERE CODIGO = :c`, { c: r.codigo }, tr);
		}
		return alvos;
	});
}

module.exports = { montar, gravar, excluir, aplicarFiliais };
