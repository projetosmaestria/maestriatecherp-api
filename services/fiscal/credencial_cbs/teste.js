const b = require('../dfe/banco');
const configuracao = require('../credito_ibscbs/configuracao');
const cliente = require('../credito_ibscbs/cliente');
const licenca = require('../credito_ibscbs/licenca');
const { PRI, exigir, existe, ErroCredencial } = require('./estrutura');
const regras = require('./regras');

/*
 * Testar credencial (decisão 3): pede só o token à Receita (não gasta a cota do dia), sempre de novo (sem o token
 * guardado). Resultado ACEITA, RECUSADA (status e corpo confirmados, credito_ibscbs/recusa_token.js) ou SEM_RESPOSTA
 * (rede, tempo esgotado, 5xx, 429, página HTML, 4xx desconhecido ou busca desligada no servidor).
 *
 * O teste da credencial gravada grava o resultado e passa pela recusa do painel da CBS (aceita limpa a recusa; recusada
 * registra e avisa, como nas buscas). O teste da credencial digitada (ainda não gravada) não grava nada e não mexe na
 * recusa gravada.
 */

const agoraIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' '); };

/** Testa { id, segredo, base? } e devolve { resultado, rotulo, mensagem, em, validade }. */
async function testar(credencial, opcoes = {}) {
	let erro = null;
	let validade = null;
	try { ({ validade } = await cliente.obterToken(credencial, { ...opcoes, forcar: true })); } catch (e) {
		if (!(e instanceof cliente.ErroReceita)) throw e;
		erro = e;
	}
	const c = regras.classificar(erro);
	return { resultado: c.resultado, rotulo: regras.RESULTADOS[c.resultado], mensagem: c.mensagem, em: agoraIso(), validade, http: erro ? erro.http || null : 200 };
}

/** Grava o resultado do teste da credencial gravada (e a validade, quando a Receita informou). t: transação. */
async function registrar(base, r, t = null) {
	await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_TESTADA_EM = NOW(), CREDENCIAL_TESTE = :resultado, CREDENCIAL_TESTE_MENSAGEM = :mensagem
		WHERE CNPJ_BASE = :base`, { base, resultado: r.resultado, mensagem: regras.corte(r.mensagem) || null }, t);
	if (r.validade) {
		await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_VALIDADE = :validade WHERE CNPJ_BASE = :base`, { base, validade: r.validade }, t);
	}
}

/**
 * POST .../testar. corpo { client_id, client_secret }: testa sem gravar; sem corpo: testa a gravada e grava o resultado.
 * Devolve { gravada, antes, resultado: { resultado, rotulo, mensagem, em } }.
 */
async function testarRaiz(req, base, corpo = {}, opcoes = {}) {
	await exigir();
	const c = await configuracao.ler(req, base);
	// O teste pede o token à Receita: só com a Apuração CBS contratada para a raiz (docs/fiscal/fase3_cbs.md)
	await licenca.exigir(c.base, { env: opcoes.env, Erro: ErroCredencial });
	const id = String(corpo.client_id || '').trim();
	const segredo = String(corpo.client_secret || '').trim();
	if (id || segredo) {
		if (!id || !segredo) throw new ErroCredencial(422, 'Informe o ClientId e o ClientSecret juntos.');
		if (id.length > 300 || segredo.length > 500) throw new ErroCredencial(422, 'ClientId ou ClientSecret grande demais. Confira o que foi colado.');
		// Sem base e sem chave: não guarda o token e não toca na recusa gravada
		const r = await testar({ id, segredo }, opcoes);
		return { gravada: false, resultado: publico(r) };
	}
	const credencial = configuracao.credencial(c);
	const antes = ultimo(c.linha);
	const r = await testar(credencial, opcoes);
	await registrar(c.base, r);
	return { gravada: true, antes, resultado: publico(r), nome: c.nome };
}

/** Credencial removida: o último teste e a validade saem junto. */
async function limpar(base) {
	if (!(await existe())) return 0;
	return b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_TESTADA_EM = NULL, CREDENCIAL_TESTE = NULL, CREDENCIAL_TESTE_MENSAGEM = NULL,
		CREDENCIAL_VALIDADE = NULL, CREDENCIAL_VALIDADE_AVISADA = NULL WHERE CNPJ_BASE = :base`, { base });
}

const publico = (r) => ({ resultado: r.resultado, rotulo: r.rotulo, mensagem: r.mensagem, em: r.em });

/** Último teste gravado na linha da configuração ({ resultado, rotulo, mensagem, em } ou null). */
function ultimo(l) {
	if (!l || !l.CREDENCIAL_TESTE) return null;
	return { resultado: l.CREDENCIAL_TESTE, rotulo: regras.RESULTADOS[l.CREDENCIAL_TESTE], mensagem: l.CREDENCIAL_TESTE_MENSAGEM || '', em: configuracao.iso(l.CREDENCIAL_TESTADA_EM) };
}

module.exports = { testar, registrar, testarRaiz, ultimo, publico, limpar };
