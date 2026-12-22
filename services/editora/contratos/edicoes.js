const c = require('../comum');
const lista = require('./lista');
const { edicoes } = require('./detalhe');

/*
 * Inserir/trocar edições da assinatura (SAX desktop: FrmTrocaEdicaoAssinatura, permissão 017.63): escolhe quais edições
 * do periódico o assinante recebe. A quantidade continua a contratada, a edição já enviada não sai e a que entra copia
 * da assinatura o preço, a mídia, a periodicidade e a tributação. Diferença de propósito: a edição escolhida precisa ser
 * do mesmo periódico e o total do contrato não muda.
 */

const PRI = c.PRI;

/** Assinatura (periódico) do contrato com as edições de hoje e as que podem entrar. */
async function opcoes(id, periodico, { restricao } = {}) {
	const contrato = await lista.ler(id, { restricao });
	const atuais = (await edicoes(contrato.codigo)).filter((e) => e.periodico === Number(periodico));
	if (!atuais.length) throw c.erro(404, 'O contrato não tem assinatura desse periódico.');
	const disponiveis = await c.b.consultar(`SELECT e.id AS produto, TRIM(COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), e.nomeEdicao)) AS nome, ${c.DATA('e.dataLancamento')} AS lancamento, e.nroedicao AS numero, e.volume AS volume
		FROM ${PRI()}.editora_edicao e JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = e.id WHERE e.id_periodico = :periodico ORDER BY e.dataLancamento DESC, e.id DESC LIMIT 1000`, { periodico: Number(periodico) });
	return { contrato: contrato.codigo, cliente_nome: contrato.cliente_nome, periodico: Number(periodico), periodico_nome: atuais[0].periodico_nome, quantidade: quantidadeContratada(atuais), atuais, disponiveis: disponiveis.map((d) => ({ ...d, produto: Number(d.produto), numero: Number(d.numero) || 0, volume: Number(d.volume) || 0 })) };
}

/** Edições contratadas (QUANTIDADE_EDICOES); contrato antigo sem o campo vale o que já tem de itens. */
const quantidadeContratada = (itens) => Math.max(0, ...itens.map((i) => i.quantidade_edicoes)) || itens.length;

/**
 * O que muda entre as edições de hoje e as escolhidas (puro): { sair: [item], entrar: [produto], erros }.
 * @param {Array} atuais itens do contrato no periódico { produto, nome, faturada, ... }
 * @param {number[]} escolhidas produtos (edições) que devem ficar
 */
function planejar(atuais, escolhidas, quantidade) {
	const erros = [];
	const pedidas = escolhidas.map(Number).filter((x) => x > 0);
	if (new Set(pedidas).size !== pedidas.length) erros.push('A mesma edição foi escolhida mais de uma vez.');
	if (pedidas.length !== quantidade) erros.push(`A assinatura deve conter ${quantidade} ${quantidade === 1 ? 'edição' : 'edições'} (foram escolhidas ${pedidas.length}).`);
	const sair = atuais.filter((a) => !pedidas.includes(a.produto));
	const enviadas = sair.filter((a) => a.faturada > 0);
	if (enviadas.length) erros.push(`Edição já enviada não pode ser trocada: ${enviadas.map((a) => a.nome).join(', ')}.`);
	return { sair, entrar: pedidas.filter((x) => !atuais.some((a) => a.produto === x)), erros };
}

/** Colunas que a edição nova não copia do item modelo. */
const PROPRIAS = ['CODIGO', 'SEQUENCIA', 'PRODUTO', 'QTDE_SEPARADA', 'QTDE_MOV', 'QTDE_FATURADA', 'APROVADO', 'SINCRONIZADO'];

async function colunasDoItem(t) {
	const l = await c.b.consultar(`SELECT COLUMN_NAME AS nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = 'pro_orca'`, { schema: String(PRI()).replace(/`/g, '') }, t);
	return l.map((x) => x.nome).filter((x) => !PROPRIAS.includes(x));
}

async function trocar(id, periodico, escolhidas, { restricao } = {}) {
	if (!Array.isArray(escolhidas)) throw c.erro(422, 'Escolha as edições da assinatura.');
	return c.b.emTransacao(null, async (t) => {
		const contrato = await lista.ler(id, { restricao, transaction: t });
		if (['CA', 'RE', 'BM'].includes(contrato.situacao)) throw c.erro(409, `O contrato está ${contrato.situacao_nome.toLowerCase()}: as edições não podem ser trocadas.`);
		await c.b.consultar(`SELECT CODIGO FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :contrato FOR UPDATE`, { contrato: contrato.codigo }, t);
		const atuais = (await edicoes(contrato.codigo, t)).filter((e) => e.periodico === Number(periodico));
		if (!atuais.length) throw c.erro(404, 'O contrato não tem assinatura desse periódico.');
		const plano = planejar(atuais, escolhidas, quantidadeContratada(atuais));
		if (plano.entrar.length) {
			const validas = await c.b.consultar(`SELECT e.id FROM ${PRI()}.editora_edicao e JOIN ${c.PUB()}.cad_prod p ON p.CODIGO = e.id WHERE e.id_periodico = :periodico AND e.id IN (:entrar)`, { periodico: Number(periodico), entrar: plano.entrar }, t);
			const fora = plano.entrar.filter((x) => !validas.some((v) => Number(v.id) === x));
			if (fora.length) plano.erros.push(`Edição que não é deste periódico: ${fora.join(', ')}.`);
		}
		if (plano.erros.length) throw c.erro(422, plano.erros.join(' '), plano.erros);
		if (!plano.sair.length && !plano.entrar.length) return { contrato, sairam: [], entraram: [] };

		const colunas = await colunasDoItem(t);
		// Cada edição nova entra no lugar de uma que saiu (mesmo preço e desconto); a que só completa a assinatura copia a primeira
		for (const [n, produto] of plano.entrar.entries()) {
			const modelo = plano.sair[n] || atuais[0];
			await c.b.executar(`INSERT INTO ${PRI()}.pro_orca (${colunas.join(', ')}, SEQUENCIA, PRODUTO, QTDE_SEPARADA, QTDE_MOV, QTDE_FATURADA, APROVADO)
				SELECT ${colunas.join(', ')}, (SELECT MAX(x.SEQUENCIA) + 1 FROM ${PRI()}.pro_orca x WHERE x.ORCAMENTO = :contrato), :produto, 0, 0, 0, :aprovado
				FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :contrato AND SEQUENCIA = :sequencia`, { contrato: contrato.codigo, produto, sequencia: modelo.sequencia, aprovado: modelo.tipo || 'A' }, t);
		}
		if (plano.sair.length) await c.b.executar(`DELETE FROM ${PRI()}.pro_orca WHERE ORCAMENTO = :contrato AND SEQUENCIA IN (:sair) AND QTDE_FATURADA = 0`, { contrato: contrato.codigo, sair: plano.sair.map((x) => x.sequencia) }, t);
		const depois = (await edicoes(contrato.codigo, t)).filter((e) => e.periodico === Number(periodico));
		return { contrato, sairam: plano.sair.map((x) => x.nome), entraram: depois.filter((x) => plano.entrar.includes(x.produto)).map((x) => x.nome), antes: atuais.map((x) => x.nome), depois: depois.map((x) => x.nome) };
	});
}

module.exports = { opcoes, planejar, quantidadeContratada, trocar };
