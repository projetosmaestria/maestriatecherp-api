const crypto = require('crypto');
const { b, T, ErroCobranca, texto, digitos, n, hoje, somarDias, agoraTexto } = require('./comum');
const convenios = require('./convenio');
const eventos = require('./eventos');

/*
 * Conferência pelas movimentações do banco (fonte segura da liquidação) + webhook (aviso na hora) + teste de conexão.
 *
 * Movimentações (Sicoob): pede liquidações (5) e baixas (6) em janelas de até 2 dias, desde CONFERIDO_ATE (relê o
 * último dia, que ainda pode receber movimento) até hoje; espera o arquivo ficar pronto, lê os registros, grava os
 * eventos (repetidos são ignorados pela chave) e processa. CONFERIDO_ATE só avança quando todas as janelas foram lidas.
 * Webhook: guarda o aviso, marca o boleto como "pagamento avisado" e antecipa a conferência daquele convênio.
 * Banco sem movimentações nem webhook (Cresol): a API lista os títulos liquidados e baixados no período
 * (api.listarMovimentos), de uma vez só desde CONFERIDO_ATE (no máximo 31 dias por conferência).
 * Banco com consulta por título (capacidades.conferenciaPorTitulo, Cresol): o filtro de data da listagem da Cresol
 * (dt_processamento) é a data de REGISTRO do boleto (o desktop chama o mesmo filtro de "Data registro"), e boleto pago
 * meses depois de registrado nunca aparecia. Então a conferência consulta, um a um pelo id do banco (GET /titulos/{id}),
 * os boletos dos títulos em aberto do tipo de recebimento: na conferência de hora em hora, os que vencem até
 * VENCIMENTO_ATE_DIAS à frente; na completa ("Conferir agora" e a das 5h30), todos.
 * Primeira conferência (sem CONFERIDO_ATE nem "registrar a partir de"): olha PRIMEIRA_CONFERENCIA_DIAS para trás, para
 * pegar boletos do desktop pagos antes de ligar o convênio. "Conferir a partir de" (tela): a data informada substitui
 * CONFERIDO_ATE nessa conferência (até MAX_DIAS_ATRAS), para buscar de novo um período que ficou para trás.
 */

const TIPOS_MOVIMENTO = [5, 6];
const MAX_JANELAS = 15;
const MAX_DIAS_ATRAS = 31;
const PRIMEIRA_CONFERENCIA_DIAS = 30;
const VENCIMENTO_ATE_DIAS = 40;
const MAX_TITULOS_CONSULTA = 3000;
const ESPERA_MS = Number(process.env.COBRANCA_MOVIMENTO_ESPERA_MS) || 3000;
const TENTATIVAS_ARQUIVO = Number(process.env.COBRANCA_MOVIMENTO_TENTATIVAS) || 20;

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function janelas(desde, ate) {
	const lista = [];
	let ini = desde;
	while (ini <= ate && lista.length < MAX_JANELAS) {
		const fim = somarDias(ini, 1) < ate ? somarDias(ini, 1) : ate;
		lista.push([ini, fim]);
		ini = somarDias(fim, 1);
	}
	return lista;
}

async function lerMovimento(api, tipo, ini, fim) {
	const cod = await api.solicitarMovimentacao(tipo, ini, fim);
	for (let i = 0; i < TENTATIVAS_ARQUIVO; i++) {
		const s = await api.situacaoMovimentacao(cod);
		if (s.pronto) {
			const registros = [];
			for (const id of s.arquivos) registros.push(...await api.arquivoMovimentacao(cod, id));
			return registros;
		}
		await dormir(ESPERA_MS);
	}
	return null; // ainda não ficou pronto: a próxima conferência tenta de novo
}

/** Data "conferir a partir de" da tela: '' sem data; erro 422 se inválida, futura ou além de MAX_DIAS_ATRAS. */
function validarDesde(valor, ate = hoje()) {
	const t = texto(valor);
	if (!t) return '';
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(new Date(`${t}T12:00:00Z`).getTime())) throw new ErroCobranca(422, 'Informe uma data válida para conferir a partir dela.');
	if (t > ate) throw new ErroCobranca(422, 'A data para conferir não pode ser futura.');
	if (t < somarDias(ate, -MAX_DIAS_ATRAS)) throw new ErroCobranca(422, `O banco só é conferido até ${MAX_DIAS_ATRAS} dias para trás por vez: informe uma data a partir de ${somarDias(ate, -MAX_DIAS_ATRAS).split('-').reverse().join('/')}.`);
	return t;
}

/** Início da conferência: a data pedida, a última conferida, a de início do registro ou PRIMEIRA_CONFERENCIA_DIAS atrás. */
function inicioConferencia(conv, ate, desde = '') {
	return desde || conv.conferido_ate || conv.registrar_a_partir_de || somarDias(ate, -PRIMEIRA_CONFERENCIA_DIAS);
}

/**
 * Boletos dos títulos em aberto do tipo do convênio com id no banco (coluna do desktop, ex.: ct_receb.CRESOL_ID, ou
 * BOLETO_API_ID), sem os já baixados no banco e os agrupados em outro título. completa = false: só os que vencem até
 * VENCIMENTO_ATE_DIAS à frente.
 */
async function boletosEmAberto(conv, perfil, { completa = false } = {}) {
	const colunas = [perfil.colunaIdReceber, 'BOLETO_API_ID'].filter(Boolean).map((c) => `NULLIF(TRIM(R.${c}), '')`);
	const idBanco = colunas.length > 1 ? `COALESCE(${colunas.join(', ')})` : colunas[0];
	const linhas = await b.consultar(`SELECT R.CODIGO AS titulo, TRIM(R.NUM_BLOQUETO) AS bloqueto, ${idBanco} AS id_banco, R.VENCIMENTO AS vencimento
		FROM ${T.receber()} R
		WHERE R.TIPO_RECEBIMENTO = :tipo AND IFNULL(R.VALOR_PAGO, 0) = 0 AND IFNULL(R.AGRUP_DESTINO, 0) = 0
			AND TRIM(IFNULL(R.NUM_BLOQUETO, '')) <> '' AND IFNULL(R.BAIXADO_API, 'N') <> 'S' AND ${idBanco} IS NOT NULL
			${completa ? '' : 'AND (R.VENCIMENTO IS NULL OR R.VENCIMENTO <= :limite)'}
		ORDER BY R.VENCIMENTO, R.CODIGO LIMIT ${MAX_TITULOS_CONSULTA}`, { tipo: conv.tipo, limite: somarDias(hoje(), VENCIMENTO_ATE_DIAS) });
	const vistos = new Set();
	return linhas.filter((l) => !vistos.has(l.id_banco) && vistos.add(l.id_banco));
}

/** Consulta no banco, pelo id, os boletos em aberto e grava as liquidações e baixas encontradas. */
async function conferirPorTitulo(conv, perfil, api, r, { completa = false } = {}) {
	const lista = await boletosEmAberto(conv, perfil, { completa });
	r.consultados = 0;
	for (const bol of lista) {
		let reg;
		try {
			const nossoNumero = perfil.lerNossoNumero ? perfil.lerNossoNumero(bol.bloqueto) : n(digitos(bol.bloqueto));
			reg = await api.consultar(nossoNumero, { idBanco: String(bol.id_banco) });
		} catch (e) {
			if (e.transitorio) { r.completo = false; break; } // banco fora do ar: tenta de novo na próxima conferência
			r.erros += 1;
			continue;
		}
		r.consultados += 1;
		const ev = reg && perfil.traduzirMovimento(reg);
		if (ev && await eventos.gravar(conv, ev, 'CONSULTA', reg)) r.eventos += 1;
	}
}

/** Conferência de um convênio. Devolve { eventos, baixados, ignorados, erros, completo }. */
async function conferir(conv, { desde: pedido = '', completa = false } = {}) {
	const { perfil, api } = await convenios.cliente(conv);
	const ate = hoje();
	const desde = inicioConferencia(conv, ate, validarDesde(pedido, ate));
	const r = { eventos: 0, baixados: 0, ignorados: 0, erros: 0, completo: true, desde, ate };
	let lidoAte = null;
	const porTitulo = !!(perfil.capacidades && perfil.capacidades.conferenciaPorTitulo && api.consultar);
	if (porTitulo) {
		await conferirPorTitulo(conv, perfil, api, r, { completa: completa || !!pedido });
		if (r.completo) lidoAte = ate;
	} else if (api.listarMovimentos) {
		const ini = desde > ate ? ate : (desde < somarDias(ate, -31) ? somarDias(ate, -31) : desde);
		for (const reg of await api.listarMovimentos(ini, ate)) {
			const ev = perfil.traduzirMovimento(reg);
			if (ev && await eventos.gravar(conv, ev, 'CONSULTA', reg)) r.eventos += 1;
		}
		lidoAte = ate;
	}
	for (const [ini, fim] of porTitulo || api.listarMovimentos ? [] : janelas(desde > ate ? ate : desde, ate)) {
		let ok = true;
		for (const tipo of TIPOS_MOVIMENTO) {
			const registros = await lerMovimento(api, tipo, ini, fim);
			if (registros === null) { ok = false; break; }
			for (const reg of registros) {
				const ev = perfil.traduzirMovimento(reg);
				if (ev && await eventos.gravar(conv, ev, 'MOVIMENTACAO', reg)) r.eventos += 1;
			}
		}
		if (!ok) { r.completo = false; break; }
		lidoAte = fim;
	}
	const p = await eventos.processar(conv, perfil);
	Object.assign(r, { baixados: p.baixados, ignorados: p.ignorados, erros: r.erros + p.erros }); // erros da consulta ao banco + do processamento
	// O dia de hoje (e o de ontem, que ainda pode ter movimento de compensação) é relido na próxima conferência
	const novoConferido = lidoAte ? (lidoAte >= ate ? somarDias(ate, -1) : lidoAte) : conv.conferido_ate;
	await convenios.anotar(conv.id, {
		CONFERIDO_ATE: novoConferido && novoConferido > (conv.conferido_ate || '') ? novoConferido : (conv.conferido_ate || null),
		ULTIMA_CONFERENCIA: agoraTexto(),
		ULTIMA_MENSAGEM: `Conferência${porTitulo ? ` (${r.consultados} boleto(s) consultado(s))` : ''}: ${r.eventos} ocorrência(s) nova(s), ${r.baixados} título(s) baixado(s)${r.erros ? `, ${r.erros} com erro` : ''}${r.completo ? '' : ' (arquivo do banco ainda não ficou pronto)'}.`.slice(0, 500),
	});
	return r;
}

/** Teste de conexão (tela do convênio): token, faixa de nosso número e webhook. */
async function testar(conv) {
	const resultado = { ok: false, etapas: [] };
	const etapa = (nome, ok, mensagem) => resultado.etapas.push({ nome, ok, mensagem });
	try {
		const { api, perfil } = await convenios.cliente(conv);
		if (api.testar) {
			for (const x of await api.testar()) etapa(x.nome, x.ok, x.mensagem);
			resultado.ok = resultado.etapas.every((x) => x.ok);
			await convenios.anotar(conv.id, { ULTIMO_TESTE: agoraTexto(), ULTIMA_MENSAGEM: resultado.etapas.map((x) => `${x.nome}: ${x.mensagem}`).join(' | ').slice(0, 500) });
			return resultado;
		}
		if (perfil.capacidades && perfil.capacidades.webhook === false) throw new ErroCobranca(422, 'Teste de conexão indisponível para este banco.');
		await api.token(true);
		etapa('Autenticação', true, 'Token obtido com o client_id e o certificado.');
		try {
			const faixas = await api.faixasNossoNumero(1);
			const f = faixas[0];
			etapa('Contrato de cobrança', true, f ? `Contrato ${f.numeroCliente || conv.numero_cliente}${f.nomeCliente ? ` (${texto(f.nomeCliente)})` : ''}: faixa de nosso número ${f.numeroInicial} a ${f.numeroFinal}${f.validaDigitoVerificadorNossoNumero ? ', o banco confere o dígito' : ''}.`
				: 'O banco respondeu sem faixa de nosso número disponível.');
			if (f && conv.quem_nosso_numero === 'C' && (conv.proximo_nosso_numero < n(f.numeroInicial) || conv.proximo_nosso_numero > n(f.numeroFinal))) {
				etapa('Nosso número', false, `O próximo nosso número (${conv.proximo_nosso_numero}) está fora da faixa liberada pelo banco (${f.numeroInicial} a ${f.numeroFinal}).`);
			}
		} catch (e) {
			etapa('Contrato de cobrança', false, e.message);
		}
		try {
			const hooks = await api.consultarWebhooks();
			const meu = hooks.find((h) => String(h.idWebhook) === conv.webhook.id) || null;
			etapa('Aviso de pagamento (webhook)', !!meu, meu ? `${texto(meu.descricaoSituacao) || 'Cadastrado'}.` : 'Ainda não cadastrado no banco (use "Ativar aviso de pagamento").');
		} catch (e) {
			etapa('Aviso de pagamento (webhook)', false, e.message);
		}
		resultado.ok = resultado.etapas.every((x) => x.ok || x.nome === 'Aviso de pagamento (webhook)');
	} catch (e) {
		etapa('Autenticação', false, e.message);
	}
	await convenios.anotar(conv.id, {
		ULTIMO_TESTE: agoraTexto(),
		ULTIMA_MENSAGEM: resultado.etapas.map((x) => `${x.nome}: ${x.mensagem}`).join(' | ').slice(0, 500),
	});
	return resultado;
}

/** Cadastra (ou atualiza/reativa) o webhook de pagamento no banco com o endereço público da API. */
async function ativarWebhook(conv, cnpj) {
	const perfil = require('./bancos').perfil(conv.banco);
	if (perfil.capacidades && perfil.capacidades.webhook === false) {
		throw new ErroCobranca(422, `O ${perfil.nome} não tem aviso de pagamento: os pagamentos são conferidos de hora em hora pelo MaestriaTech.`);
	}
	const url = convenios.urlWebhook(conv, cnpj);
	if (!url) throw new ErroCobranca(422, 'O endereço público da API não está configurado (API_URL_PUBLICA). Fale com o suporte da Xkey.');
	if (!/^https:\/\//i.test(url)) throw new ErroCobranca(422, 'O banco só aceita aviso em endereço https.');
	const { api } = await convenios.cliente(conv);
	let id = conv.webhook.id;
	const existentes = await api.consultarWebhooks();
	const atual = existentes.find((h) => String(h.idWebhook) === id) || existentes.find((h) => texto(h.url) === url);
	if (atual) {
		id = String(atual.idWebhook);
		if (texto(atual.url) !== url) await api.alterarWebhook(id, url);
		else if (n(atual.codigoSituacao) === 3) await api.reativarWebhook(id);
	} else {
		id = await api.cadastrarWebhook(url);
	}
	const depois = (await api.consultarWebhooks()).find((h) => String(h.idWebhook) === id);
	const situacao = depois ? texto(depois.descricaoSituacao) : 'Aguardando validação';
	await convenios.anotar(conv.id, { WEBHOOK_ID: id, WEBHOOK_SITUACAO: situacao.slice(0, 30) });
	return { id, situacao, url };
}

// Conferência antecipada pelo webhook: no máximo uma a cada 2 minutos por convênio
const ultimaAntecipada = new Map();

/** Webhook recebido (já com o convênio identificado pela chave da URL). */
async function receberWebhook(conv, corpo) {
	const { perfil } = { perfil: require('./bancos').perfil(conv.banco) };
	const achado = perfil.lerWebhook ? perfil.lerWebhook(corpo) : { nossoNumero: null };
	const hash = crypto.createHash('sha1').update(JSON.stringify(corpo || {})).digest('hex');
	await eventos.gravar(conv, { chave: `WH:${hash}`, tipo: 'AVISO', nossoNumero: achado.nossoNumero, dataOcorrencia: hoje() }, 'WEBHOOK', corpo);
	await b.executar(`UPDATE ${T.evento()} SET SITUACAO = 'PROCESSADO', PROCESSADO_EM = NOW(), MENSAGEM = 'Aviso do banco; a baixa vem pela conferência das movimentações.' WHERE CONVENIO_ID = :c AND CHAVE = :k`,
		{ c: conv.id, k: `WH:${hash}` });
	if (achado.nossoNumero) await eventos.marcarAvisado(conv, achado.nossoNumero);
	const k = `${conv.id}`;
	if ((ultimaAntecipada.get(k) || 0) + 120000 < Date.now()) {
		ultimaAntecipada.set(k, Date.now());
		setTimeout(() => conferir(conv).catch((e) => console.error('[Cobrança registrada] Conferência pelo webhook:', e.message)), 15000);
	}
	return achado;
}

module.exports = { conferir, testar, ativarWebhook, receberWebhook, janelas, validarDesde, inicioConferencia, boletosEmAberto, MAX_DIAS_ATRAS, PRIMEIRA_CONFERENCIA_DIAS, VENCIMENTO_ATE_DIAS };
