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
 *   - a regra gravada em vendas, espelhos, compras ou orçamentos não é excluída, e a exclusão leva as UFs junto.
 */

const COLUNAS = Object.keys(regras.normalizar({ descricao: 'x', ipi: { cst: '53' } }).colunas);

/** Confere a empresa e os itens das listas. Lança ErroBaixa(422) com o que não existe. */
async function conferir(tr, nova) {
	const problemas = [];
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
		const itens = nova.itens.filter((x) => tipos.includes(x.tipo));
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

/** Grava a regra (nova sem `codigo`). Recusa (409) a regra equivalente a outra, dizendo qual. Devolve { antes, depois } (para o log). */
async function gravar(codigo, dados) {
	const nova = regras.normalizar(dados);
	return b.emTransacao(null, async (tr) => {
		const gravada = codigo ? await consulta.bruta(codigo, tr, { travar: true }) : null;
		if (codigo && !gravada) throw regras.erro(404, `Regra de IPI ${codigo} não encontrada.`);
		await conferir(tr, nova);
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
 * compras ou orçamentos. Devolve as excluídas (para o log).
 */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma regra.');
	return b.emTransacao(null, async (tr) => {
		const alvos = [];
		for (const codigo of lista) {
			const r = await consulta.ler(codigo, tr);
			if (!r) throw regras.erro(404, `Regra de IPI ${codigo} não encontrada.`);
			alvos.push(r);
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

module.exports = { gravar, excluir };
