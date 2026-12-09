const b = require('../baixa/banco');
const cat = require('./catalogo');
const consulta = require('./consulta');

/*
 * Gravação dos cenários (u_cadastrocenario.pas, u_consultacenario.pas, u_consultaprevisao.pas e uPrevisaoCenario.pas do
 * desktop), com as correções aprovadas em 06/12/2026 (docs/cenarios/01_levantamento.md):
 *   - repetição: sem teto, um cenário por empresa + ano + centro de custo (como o desktop); com teto, um por empresa
 *     + ano + centro + projeto + atividade entre os de teto (o desktop conferia o grupo errado);
 *   - incluir e "Atualizar contas" usam o mesmo critério: contas ativas e de resultado do plano financeiro;
 *   - tudo dentro de uma transação (a exclusão do desktop apagava em dois passos).
 * Os valores das sintéticas são gravados com a soma das analíticas (receita soma, despesa subtrai), como o desktop.
 */

class ErroCenario extends Error {
	constructor(status, mensagem, erros) {
		super(mensagem);
		this.status = status;
		this.erros = erros || [mensagem];
	}
}

const n = (v) => Number(v) || 0;
const VALOR_MAXIMO = 99999999.99; // cenario_previsao.VALOR_* é float(10,2)
const arred = (v) => Math.round(Number(v || 0) * 100) / 100;

/** Valor digitado (número ou texto "1.234,56") ou NaN. */
function valorMes(v) {
	if (v === null || v === undefined || v === '') return 0;
	if (typeof v === 'number') return v;
	const t = String(v).trim().replace(/\s/g, '');
	const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
	return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

/** Confere e normaliza os dados do cenário; devolve { dados, erros }. */
async function validar(entrada, acesso, { codigo = 0, comProjetos = false, transaction = null } = {}) {
	const erros = [];
	const d = {
		nome: String(entrada.nome || '').trim(),
		ano: parseInt(entrada.ano, 10) || 0,
		filial: Math.max(parseInt(entrada.filial, 10) || 0, 0),
		centro: Math.max(parseInt(entrada.centro, 10) || 0, 0),
		projeto: comProjetos ? Math.max(parseInt(entrada.projeto, 10) || 0, 0) : 0,
		atividade: comProjetos ? Math.max(parseInt(entrada.atividade, 10) || 0, 0) : 0,
		teto_gastos: entrada.teto_gastos === 'S' || entrada.teto_gastos === true ? 'S' : 'N',
	};
	if (!d.nome) erros.push('Informe a descrição do cenário.');
	else if (d.nome.length > 100) erros.push('A descrição do cenário tem no máximo 100 caracteres.');
	if (d.ano < 2000 || d.ano > 2100) erros.push('Informe o ano do cenário (entre 2000 e 2100).');
	if (!d.filial && !d.centro && !d.projeto && !d.atividade) erros.push('Informe a empresa (ou o centro de custo, o projeto ou a atividade do cenário de todas as empresas).');
	if (d.filial) {
		const [e] = await b.consultar(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: d.filial }, transaction);
		if (!e) erros.push(`A empresa ${d.filial} não existe.`);
		else if (!consulta.visivel(acesso, d.filial)) erros.push(`A empresa ${d.filial} não está liberada para você.`);
	}
	if (d.centro) {
		const [c] = await b.consultar(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, { c: d.centro }, transaction);
		if (!c) erros.push(`O centro de custo ${d.centro} não existe.`);
	}
	if (d.atividade && !d.projeto) erros.push('Escolha o projeto antes da atividade.');
	if (d.projeto) {
		const [p] = await b.consultar(`SELECT ID_PROJETO FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :p`, { p: d.projeto }, transaction);
		if (!p) erros.push(`O projeto ${d.projeto} não existe.`);
	}
	if (d.atividade && d.projeto) {
		const [a] = await b.consultar(`SELECT ID_ATIVIDADE FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: d.atividade, p: d.projeto }, transaction);
		if (!a) erros.push('A atividade escolhida não é do projeto do cenário.');
	}
	if (!erros.length) {
		const repetido = await repetidoDe(d, codigo, transaction);
		if (repetido) {
			erros.push(d.teto_gastos === 'S'
				? `Já existe o teto de gastos ${repetido.CODIGO} - ${String(repetido.NOME || '').trim()} para a mesma empresa, ano, centro de custo, projeto e atividade.`
				: `Já existe o cenário ${repetido.CODIGO} - ${String(repetido.NOME || '').trim()} para a mesma empresa, ano e centro de custo.`);
		}
	}
	return { dados: d, erros };
}

/** Cenário que impede a gravação (regra de repetição da decisão 6), ou null. */
async function repetidoDe(d, codigo, transaction) {
	if (d.teto_gastos === 'S') {
		const [r] = await b.consultar(`SELECT CODIGO, NOME FROM ${b.PRI()}.cenarios WHERE TETO_GASTOS = 'S' AND FILIAL = :filial AND ANO = :ano
			AND LIG_ID_CENTROCUSTO = :centro AND ID_PROJETO = :projeto AND ID_ATIVIDADE = :atividade AND CODIGO <> :codigo LIMIT 1`, { ...d, codigo: n(codigo) }, transaction);
		return r || null;
	}
	if (!d.centro) return null;
	const [r] = await b.consultar(`SELECT CODIGO, NOME FROM ${b.PRI()}.cenarios WHERE TETO_GASTOS = 'N' AND FILIAL = :filial AND ANO = :ano
		AND LIG_ID_CENTROCUSTO = :centro AND CODIGO <> :codigo LIMIT 1`, { ...d, codigo: n(codigo) }, transaction);
	return r || null;
}

/** Inclui na previsão as contas ativas e de resultado do plano que o cenário ainda não tem; devolve quantas. */
async function incluirContasFaltantes(codigo, filial, ano, transaction) {
	return b.executar(`INSERT INTO ${b.PRI()}.cenario_previsao (FILIAL, CENARIO, ID_CONTA, ANO)
		SELECT :filial, :codigo, P.CODIGO, :ano FROM ${b.PRI()}.plano_financeiro P
		WHERE P.ATIVO = 'S' AND P.TOTAL_RESULT = 'S'
		AND NOT EXISTS (SELECT 1 FROM ${b.PRI()}.cenario_previsao X WHERE X.CENARIO = :codigo AND X.ID_CONTA = P.CODIGO)
		ORDER BY P.COD_CONTABIL`, { codigo: n(codigo), filial: n(filial), ano: n(ano) }, transaction);
}

/** Grava nas sintéticas a soma das analíticas (o que o desktop faz em AtualizarSaldoSuperior). */
async function gravarSinteticas(codigo, transaction) {
	const { contas } = await consulta.previsao(codigo, transaction);
	for (const s of contas.filter((c) => c.sintetica)) {
		await b.executar(`UPDATE ${b.PRI()}.cenario_previsao SET ${cat.MESES.map((m, i) => `VALOR_${m} = :v${i}`).join(', ')} WHERE ID = :id`,
			{ id: s.id, ...Object.fromEntries(s.meses.map((v, i) => [`v${i}`, v])) }, transaction);
	}
}

/** Novo cenário (ou cópia de `duplicar_de`, com os valores dele); devolve o código. */
async function incluir(entrada, acesso, { comProjetos }) {
	return b.emTransacao(null, async (t) => {
		const { dados: d, erros } = await validar(entrada, acesso, { comProjetos, transaction: t });
		if (erros.length) throw new ErroCenario(422, erros.join('<br>'), erros);
		const origem = n(entrada.duplicar_de);
		if (origem && !(await consulta.cabecalho(origem, acesso, t))) throw new ErroCenario(404, 'O cenário a duplicar não foi encontrado.');
		const { data, hora } = b.agora();
		const codigo = await b.inserir(`INSERT INTO ${b.PRI()}.cenarios (FILIAL, ANO, NOME, LIG_ID_CENTROCUSTO, DATA_GERACAO, HORA_GERACAO, DATA_ALTERACAO, ID_PROJETO, ID_ATIVIDADE, TETO_GASTOS)
			VALUES (:filial, :ano, :nome, :centro, :data, :hora, :data, :projeto, :atividade, :teto_gastos)`, { ...d, data, hora }, t);
		if (origem) {
			// Copia uma linha por conta (a de menor ID, se a origem tiver repetidas), já com a empresa e o ano do novo cenário
			await b.executar(`INSERT INTO ${b.PRI()}.cenario_previsao (FILIAL, CENARIO, ID_CONTA, ANO, ${cat.MESES.map((m) => `VALOR_${m}`).join(', ')})
				SELECT :filial, :codigo, X.ID_CONTA, :ano, ${cat.MESES.map((m) => `X.VALOR_${m}`).join(', ')}
				FROM ${b.PRI()}.cenario_previsao X JOIN ${b.PRI()}.plano_financeiro P ON P.CODIGO = X.ID_CONTA
				WHERE X.CENARIO = :origem AND X.ID = (SELECT MIN(Y.ID) FROM ${b.PRI()}.cenario_previsao Y WHERE Y.CENARIO = :origem AND Y.ID_CONTA = X.ID_CONTA)`,
			{ codigo, origem, filial: d.filial, ano: d.ano }, t);
		} else {
			await incluirContasFaltantes(codigo, d.filial, d.ano, t);
		}
		return codigo;
	});
}

/** Altera os dados do cenário (a previsão acompanha a empresa e o ano); sem previsão nenhuma, cria a das contas do plano. */
async function alterar(codigo, entrada, acesso, { comProjetos }) {
	return b.emTransacao(null, async (t) => {
		const antes = await consulta.cabecalho(codigo, acesso, t);
		if (!antes) throw new ErroCenario(404, 'Cenário não encontrado.');
		const { dados: d, erros } = await validar({ ...entrada, ...(comProjetos ? {} : { projeto: antes.projeto, atividade: antes.atividade }) }, acesso,
			{ codigo, comProjetos: true, transaction: t });
		if (erros.length) throw new ErroCenario(422, erros.join('<br>'), erros);
		const { data } = b.agora();
		await b.executar(`UPDATE ${b.PRI()}.cenarios SET FILIAL = :filial, ANO = :ano, NOME = :nome, LIG_ID_CENTROCUSTO = :centro, ID_PROJETO = :projeto,
			ID_ATIVIDADE = :atividade, TETO_GASTOS = :teto_gastos, DATA_ALTERACAO = :data WHERE CODIGO = :codigo`, { ...d, data, codigo: antes.codigo }, t);
		// IGNORE: em base antiga com a mesma conta repetida em anos diferentes, a repetida fica como estava
		await b.executar(`UPDATE IGNORE ${b.PRI()}.cenario_previsao SET FILIAL = :filial, ANO = :ano WHERE CENARIO = :codigo AND (FILIAL <> :filial OR ANO <> :ano)`,
			{ filial: d.filial, ano: d.ano, codigo: antes.codigo }, t);
		const [qtd] = await b.consultar(`SELECT COUNT(*) AS n FROM ${b.PRI()}.cenario_previsao WHERE CENARIO = :codigo`, { codigo: antes.codigo }, t);
		if (!n(qtd.n)) await incluirContasFaltantes(antes.codigo, d.filial, d.ano, t);
		return { antes, depois: await consulta.cabecalho(antes.codigo, { filiais: null }, t) };
	});
}

/**
 * Lança a previsão: `valores` = [{ conta, meses: [12 valores] }] das contas analíticas do cenário (as sintéticas
 * são recalculadas). Devolve as mudanças { conta, cod_contabil, nome, antes: [12], depois: [12] } para o log.
 */
async function gravarPrevisao(codigo, valores, acesso) {
	if (!Array.isArray(valores) || !valores.length) throw new ErroCenario(422, 'Nenhum valor para gravar.');
	return b.emTransacao(null, async (t) => {
		const cenario = await consulta.cabecalho(codigo, acesso, t);
		if (!cenario) throw new ErroCenario(404, 'Cenário não encontrado.');
		const { contas } = await consulta.previsao(cenario.codigo, t);
		const porConta = new Map(contas.map((c) => [c.conta, c]));
		const erros = [];
		const mudancas = [];
		for (const v of valores) {
			const c = porConta.get(n(v.conta));
			if (!c) { erros.push(`A conta ${n(v.conta)} não faz parte deste cenário.`); continue; }
			if (c.sintetica) { erros.push(`A conta ${c.cod_contabil} - ${c.nome} é sintética: o valor dela é a soma das contas abaixo.`); continue; }
			const meses = Array.isArray(v.meses) ? v.meses.slice(0, 12).map(valorMes) : [];
			if (meses.length !== 12 || meses.some((x) => !Number.isFinite(x))) { erros.push(`Valores inválidos na conta ${c.cod_contabil} - ${c.nome}.`); continue; }
			if (meses.some((x) => Math.abs(x) > VALOR_MAXIMO)) { erros.push(`A conta ${c.cod_contabil} - ${c.nome} tem valor acima de 99.999.999,99 num mês.`); continue; }
			const depois = meses.map(arred);
			if (depois.every((x, i) => x === c.meses[i])) continue;
			mudancas.push({ id: c.id, conta: c.conta, cod_contabil: c.cod_contabil, nome: c.nome, antes: c.meses, depois });
		}
		if (erros.length) throw new ErroCenario(422, erros.join('<br>'), erros);
		for (const m of mudancas) {
			await b.executar(`UPDATE ${b.PRI()}.cenario_previsao SET ${cat.MESES.map((mes, i) => `VALOR_${mes} = :v${i}`).join(', ')} WHERE ID = :id`,
				{ id: m.id, ...Object.fromEntries(m.depois.map((x, i) => [`v${i}`, x])) }, t);
		}
		if (mudancas.length) {
			await gravarSinteticas(cenario.codigo, t);
			await b.executar(`UPDATE ${b.PRI()}.cenarios SET DATA_ALTERACAO = :data WHERE CODIGO = :codigo`, { data: b.agora().data, codigo: cenario.codigo }, t);
		}
		return { cenario, mudancas };
	});
}

/** "Atualizar contas": inclui as contas ativas e de resultado do plano que faltam; devolve { cenario, incluidas }. */
async function atualizarContas(codigo, acesso) {
	return b.emTransacao(null, async (t) => {
		const cenario = await consulta.cabecalho(codigo, acesso, t);
		if (!cenario) throw new ErroCenario(404, 'Cenário não encontrado.');
		const incluidas = await incluirContasFaltantes(cenario.codigo, cenario.filial, cenario.ano, t);
		return { cenario, incluidas };
	});
}

/** Tira uma conta do cenário (todas as linhas dela) e recalcula as sintéticas; devolve { cenario, conta }. */
async function removerConta(codigo, conta, acesso) {
	return b.emTransacao(null, async (t) => {
		const cenario = await consulta.cabecalho(codigo, acesso, t);
		if (!cenario) throw new ErroCenario(404, 'Cenário não encontrado.');
		const { contas } = await consulta.previsao(cenario.codigo, t);
		const c = contas.find((x) => x.conta === n(conta));
		if (!c) throw new ErroCenario(404, 'A conta não faz parte deste cenário.');
		await b.executar(`DELETE FROM ${b.PRI()}.cenario_previsao WHERE CENARIO = :codigo AND ID_CONTA = :conta`, { codigo: cenario.codigo, conta: c.conta }, t);
		await gravarSinteticas(cenario.codigo, t);
		return { cenario, conta: c };
	});
}

/** Exclui os cenários (tudo ou nada) com a previsão; devolve os cabeçalhos excluídos. */
async function excluir(codigos, acesso) {
	if (!codigos.length) throw new ErroCenario(422, 'Nenhum cenário selecionado.');
	return b.emTransacao(null, async (t) => {
		const lidos = [];
		for (const c of codigos) {
			const cab = await consulta.cabecalho(c, acesso, t);
			if (!cab) throw new ErroCenario(404, `O cenário ${c} não foi encontrado.`);
			lidos.push(cab);
		}
		const lista = lidos.map((c) => c.codigo);
		await b.executar(`DELETE FROM ${b.PRI()}.cenario_previsao WHERE CENARIO IN (:lista)`, { lista }, t);
		await b.executar(`DELETE FROM ${b.PRI()}.cenarios WHERE CODIGO IN (:lista)`, { lista }, t);
		return lidos;
	});
}

module.exports = { ErroCenario, VALOR_MAXIMO, valorMes, validar, incluir, alterar, gravarPrevisao, atualizarContas, removerConta, excluir };
