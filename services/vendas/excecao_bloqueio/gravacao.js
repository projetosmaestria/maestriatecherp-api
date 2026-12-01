const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Gravação das exceções de bloqueio de vendas (CadRegraLiberaVenda.SpeedButton3Click e RegrasLiberaVenda.btnExcluirClick
 * do desktop), numa transação: a exceção e os itens das listas juntos. Diferenças de propósito:
 *   - o código da exceção nova vem do INSERT (o desktop relia "a última com estas aplicações");
 *   - a conferência de exceção repetida é feita regra a regra, só entre exceções ativas, e diz qual conflita e em quais
 *     listas (o desktop somava as candidatas: uma que não cruzava "liberava" a gravação);
 *   - os códigos das listas são conferidos (o desktop gravava o que estivesse na grid);
 *   - SQL com parâmetros (uma aspa na descrição quebrava a gravação);
 *   - exige ao menos uma etapa (sem nenhuma, a exceção nunca vale);
 *   - a exceção gravada em orçamentos ou notas não é excluída: fica no histórico, e dá para inativá-la.
 */

const COLUNAS = Object.keys(regras.normalizar({ descricao: 'x', etapas: { orcamento_inicio: 'S' } }).colunas);

/** Confere se os itens das listas existem. Lança ErroBaixa(422) com os que não existem. */
async function conferirItens(t, aplicacao) {
	const problemas = [];
	for (const d of regras.DIMENSOES) {
		const a = aplicacao[d.chave];
		if (a.tipo !== 'E') continue;
		const mapa = await consulta.nomes(d.chave, a.lista, a.itens, t);
		const def = d.listas[a.lista] || Object.values(d.listas)[0];
		// Série tem código único: a empresa (AUX) vem do cadastro quando a tela não mandar
		if (d.chave === 'series') {
			for (const x of a.itens) {
				const achado = [...mapa.keys()].find((k) => k.startsWith(`${x.codigo}/`));
				if (achado) x.aux = Number(achado.split('/')[1]);
			}
		}
		const faltam = a.itens.filter((x) => !mapa.has(`${x.codigo}/${x.aux}`));
		if (faltam.length) problemas.push(`${d.rotulo}: ${faltam.map((x) => (x.aux ? `${x.codigo} (${x.aux})` : x.codigo)).join(', ')} não encontrado(s) em ${def.rotulo.toLowerCase()}.`);
	}
	if (problemas.length) throw regras.erro(422, problemas.join(' '), problemas);
}

/** Exceções ativas com as mesmas aplicações (candidatas a conflito), sem a própria. As datas e os valores são conferidos em regras.conflito. */
function candidatas(t, colunas, codigo) {
	const chaves = regras.CHAVE_CONFLITO.filter((k) => !/^(DATA|VALOR)_/.test(k));
	return b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${b.PRI()}.regras_liberacao
		WHERE ${chaves.map((k) => `\`${k}\` = :${k}`).join(' AND ')} AND ATIVO = 'S' AND CODIGO <> :codigo AND CODIGO <> 0`,
	{ ...Object.fromEntries(chaves.map((k) => [k, colunas[k]])), codigo: Number(codigo) || 0 }, t);
}

/** Grava a exceção (nova sem `codigo`). Recusa (409) a exceção equivalente a outra ativa. Devolve { antes, depois } (para o log). */
async function gravar(codigo, dados) {
	const nova = regras.normalizar(dados);
	return b.emTransacao(null, async (t) => {
		const gravada = codigo ? await consulta.bruta(codigo, t, { travar: true }) : null;
		if (codigo && !gravada) throw regras.erro(404, `Exceção de bloqueio ${codigo} não encontrada.`);
		await conferirItens(t, nova.aplicacao);
		// A conferência pode completar o AUX (empresa da série): os itens gravados saem da aplicação conferida
		nova.itens = regras.DIMENSOES.flatMap((d) => nova.aplicacao[d.chave].itens.map((x) => ({ tipo: d.item, codigo: x.codigo, aux: x.aux })));
		if (nova.colunas.ATIVO === 'S') {
			for (const c of await candidatas(t, nova.colunas, codigo)) {
				const comuns = regras.conflito(nova, await consulta.bruta(c.codigo, t));
				if (comuns.length) {
					throw regras.erro(409, `A exceção ${c.codigo} - ${c.descricao} já libera as mesmas vendas (${comuns.join(', ')}). Ajuste as listas, as condições ou as etapas, ou altere aquela.`,
						{ conflito: c.codigo });
				}
			}
		}
		const antes = gravada ? await consulta.ler(codigo, t) : null;
		const valores = Object.fromEntries(COLUNAS.map((k) => [k, nova.colunas[k]]));
		let id = gravada ? Number(gravada.colunas.CODIGO) : 0;
		if (gravada) {
			await b.executar(`UPDATE ${b.PRI()}.regras_liberacao SET ${COLUNAS.map((k) => `\`${k}\` = :${k}`).join(', ')} WHERE CODIGO = :id`, { ...valores, id }, t);
		} else {
			id = Number(await b.inserir(`INSERT INTO ${b.PRI()}.regras_liberacao (${COLUNAS.map((k) => `\`${k}\``).join(', ')}) VALUES (${COLUNAS.map((k) => `:${k}`).join(', ')})`, valores, t));
		}
		await b.executar(`DELETE FROM ${b.PRI()}.itens_regra_liberacao WHERE REGRA = :id`, { id }, t);
		for (const x of nova.itens) {
			await b.executar(`INSERT INTO ${b.PRI()}.itens_regra_liberacao (TIPO, COD_ITEM, AUX, REGRA) VALUES (:tipo, :codigo, :aux, :id)`, { ...x, id }, t);
		}
		return { antes, depois: await consulta.ler(id, t) };
	});
}

/** Ativa ou inativa as exceções (tudo ou nada). Ao ativar, confere o conflito com as outras ativas. Devolve as alteradas { antes, depois }. */
async function alterarSituacao(codigos, ativo) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma exceção.');
	const situacao = ativo === 'S' ? 'S' : 'N';
	return b.emTransacao(null, async (t) => {
		const alteradas = [];
		for (const codigo of lista) {
			const antes = await consulta.ler(codigo, t);
			if (!antes) throw regras.erro(404, `Exceção de bloqueio ${codigo} não encontrada.`);
			if (antes.ativo === situacao) continue;
			if (situacao === 'S') {
				const nova = { ...(await consulta.bruta(codigo, t)) };
				nova.colunas = { ...nova.colunas, ATIVO: 'S' };
				for (const c of await candidatas(t, nova.colunas, codigo)) {
					if (regras.conflito(nova, await consulta.bruta(c.codigo, t)).length) {
						throw regras.erro(409, `A exceção ${codigo} não pode ser ativada: a exceção ${c.codigo} - ${c.descricao} já libera as mesmas vendas.`, { conflito: c.codigo });
					}
				}
			}
			await b.executar(`UPDATE ${b.PRI()}.regras_liberacao SET ATIVO = :situacao WHERE CODIGO = :codigo`, { situacao, codigo }, t);
			alteradas.push({ antes, depois: await consulta.ler(codigo, t) });
		}
		return alteradas;
	});
}

/**
 * Exclui as exceções (tudo ou nada): itens e a exceção. Recusa (409) as que estão gravadas em orçamentos ou notas (o
 * desktop excluía e o histórico ficava apontando para uma exceção que não existe). Devolve as excluídas (para o log).
 */
async function excluir(codigos) {
	const lista = [...new Set(codigos.map(Number).filter((n) => n > 0))];
	if (!lista.length) throw regras.erro(422, 'Escolha ao menos uma exceção.');
	return b.emTransacao(null, async (t) => {
		const alvos = [];
		for (const codigo of lista) {
			const r = await consulta.ler(codigo, t);
			if (!r) throw regras.erro(404, `Exceção de bloqueio ${codigo} não encontrada.`);
			alvos.push(r);
		}
		const emUso = await consulta.usos(lista, t);
		if (emUso.size) {
			const texto = alvos.filter((r) => emUso.has(r.codigo)).map((r) => `${r.codigo} - ${r.descricao} (${emUso.get(r.codigo).join(', ')})`).join('; ');
			throw regras.erro(409, `Nenhuma exceção foi excluída. Já usadas em vendas: ${texto}. Para que deixem de valer, inative-as.`, { em_uso: [...emUso.keys()] });
		}
		for (const r of alvos) {
			await b.executar(`DELETE FROM ${b.PRI()}.itens_regra_liberacao WHERE REGRA = :c`, { c: r.codigo }, t);
			await b.executar(`DELETE FROM ${b.PRI()}.regras_liberacao WHERE CODIGO = :c`, { c: r.codigo }, t);
		}
		return alvos;
	});
}

module.exports = { gravar, alterarSituacao, excluir };
