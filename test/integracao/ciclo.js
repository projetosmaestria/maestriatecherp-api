// Passos comuns dos cenários: baixa e estorno pela API em processo, conferindo os invariantes depois de cada passo e,
// no fim, que baixar + estornar devolveu as tabelas da baixa ao estado anterior (com as diferenças toleradas).
const api = require('./api');
const inv = require('./invariantes');

/**
 * Colunas do título que a baixa grava e o estorno (como o desktop, ver receber.estornar/titulo.limparBaixaReceber)
 * não volta: VALOR_MULTA (o estorno zera desconto e juros, não a multa), VALOR_ORIGINAL e CLIENTE_CREDITO_ID
 * (informativos da última baixa) e RECEBIMENTO_ANTECIPADO. Ficam fora da comparação "voltou ao estado anterior";
 * a multa fica no título depois do estorno, como no desktop (teste próprio em baixa_receber).
 */
const COLUNAS_TOLERADAS = new Set(['VALOR_MULTA', 'VALOR_ORIGINAL', 'CLIENTE_CREDITO_ID', 'RECEBIMENTO_ANTECIPADO']);
const toleradaPadrao = (d) => d.tabela === 'ct_receb' && d.tipo === 'alterado' && COLUNAS_TOLERADAS.has(d.coluna);

function esperarStatus(r, status, contexto = '') {
	if (r.status !== status) {
		throw new Error(`${contexto} esperava HTTP ${status} e veio ${r.status}: ${JSON.stringify(r.body).slice(0, 800)}`);
	}
	return r.body;
}

async function semViolacoes(momento) {
	const erros = await inv.invariantes();
	if (erros.length) throw new Error(`Invariantes violados ${momento}:\n  ${erros.join('\n  ')}`);
}

/** Baixa (espera 201) e confere os invariantes. Devolve o corpo da resposta. */
async function baixar(usuario, corpo, contexto = 'baixa') {
	const body = esperarStatus(await api.baixar(usuario, corpo), 201, contexto);
	await semViolacoes(`depois da ${contexto}`);
	return body;
}

/** Estorno (espera 200) e confere os invariantes. */
async function estornar(usuario, codigo, contexto = 'estorno') {
	const body = esperarStatus(await api.estornar(usuario, codigo), 200, contexto);
	await semViolacoes(`depois do ${contexto}`);
	return body;
}

/**
 * Ciclo completo: foto → baixa → (conferir) → estorno → foto; o banco tem de voltar ao estado anterior (fora as
 * diferenças toleradas). Devolve { baixa, estorno, diferencas } (diferencas = as toleradas que aconteceram).
 */
async function ciclo({ usuario, corpo, conferir, estornarComo, tolerar = () => false, titulo }) {
	const antes = await inv.foto();
	const baixa = await baixar(usuario, corpo, 'baixa');
	if (conferir) await conferir(baixa);
	const codigo = titulo || [].concat(corpo.titulos)[0].codigo || [].concat(corpo.titulos)[0];
	const estorno = await estornar(estornarComo || usuario, codigo, 'estorno');
	const depois = await inv.foto();
	const restantes = inv.comparar(antes, depois, { tolerar: (d) => toleradaPadrao(d) || tolerar(d) });
	if (restantes.length) throw new Error(`Baixar + estornar não devolveu o banco ao estado anterior:\n  ${inv.descrever(restantes).join('\n  ')}`);
	const diferencas = inv.comparar(antes, depois);
	// INTEGRACAO_DIFERENCAS=1 mostra as diferenças toleradas de cada ciclo (para revisar o que o estorno deixa)
	if (process.env.INTEGRACAO_DIFERENCAS === '1' && diferencas.length) console.log(`Diferenças toleradas (${expect.getState().currentTestName}):\n  ${inv.descrever(diferencas).join('\n  ')}`);
	return { baixa, estorno, diferencas };
}

module.exports = { COLUNAS_TOLERADAS, toleradaPadrao, esperarStatus, semViolacoes, baixar, estornar, ciclo };
