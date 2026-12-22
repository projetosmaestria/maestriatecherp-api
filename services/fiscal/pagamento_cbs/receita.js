const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const { exigir, ErroPagamento, PRI, PUB } = require('./estrutura');
const configuracao = require('../credito_ibscbs/configuracao');
const cliente = require('../credito_ibscbs/cliente');
const licenca = require('../credito_ibscbs/licenca');
const { esperaInicial } = require('../credito_ibscbs/espera');
const { cobertura } = require('../debito_cbs/receita');
const oficial = require('../debito_cbs/oficial');
const arquivos = require('./arquivos');
const gravacao = require('./gravacao');
const regras = require('./regras');

/*
 * Busca dos pagamentos e dos recolhimentos da CBS na Receita, com a credencial dos créditos (credito_ibscbs_configuracao).
 * Assíncrona como os débitos: tíquete → situação → arquivo, gravado e ligado ao DARF. A cota da Receita é por API: 4
 * solicitações de pagamentos e 4 de recolhimentos por dia (tentativa com erro também conta), separadas das de débitos e
 * créditos. Janela: o que mudou desde a última busca concluída nos últimos 3 meses, no máximo 8 dias; sem ela, desde o
 * dia 1º do mês.
 */

const ABERTAS = "('PENDENTE', 'EM_PROCESSAMENTO')";
const LINK = 'accounting/cbs_payments';
const APIS = Object.keys(regras.APIS);
const SOLICITAR = { PAGAMENTOS: cliente.solicitarPagamentos, RECOLHIMENTOS: cliente.solicitarRecolhimentos };
const rotuloApi = (api) => (api === 'RECOLHIMENTOS' ? 'recolhimentos' : 'pagamentos');

const ultimaConcluida = (base, api, ambiente) => b.consultar(`SELECT ID, DATE_FORMAT(COALESCE(GERADO_EM, CONCLUIDA_EM), '%Y-%m-%d') dia FROM ${PRI}.cbs_pagamento_consulta
	WHERE CNPJ_BASE = :base AND API = :api AND SITUACAO = 'CONCLUIDA' AND AMBIENTE = :ambiente AND COBRE_ATE IS NOT NULL ORDER BY COALESCE(GERADO_EM, CONCLUIDA_EM) DESC LIMIT 1`,
{ base, api, ambiente }).then((l) => l[0] || null);

/** Solicitações de hoje para a raiz do CNPJ e a API. */
async function usadasHoje(base, api) {
	const [l] = await b.consultar(`SELECT COUNT(*) n FROM ${PRI}.cbs_pagamento_consulta WHERE CNPJ_BASE = :base AND API = :api AND SOLICITADA_EM >= CURDATE()`, { base, api });
	return Number(l.n);
}

/** Pede uma API à Receita. Devolve { id, api, segundos }. */
async function solicitarApi(base, api, { req = null, origem = 'USUARIO', opcoes = {} } = {}) {
	await exigir();
	if (!APIS.includes(api)) throw new ErroPagamento(422, 'Escolha pagamentos ou recolhimentos.');
	const c = await configuracao.ler(req, base);
	const credencial = configuracao.credencial(c);
	if (!cliente.liberado(opcoes.env)) throw new ErroPagamento(409, 'A busca na Receita está desligada neste servidor. Fale com o suporte da MaestriaTech para liberar (CBS_LIBERADO).');
	await licenca.exigir(base, { env: opcoes.env, Erro: ErroPagamento });
	if (!await configuracao.travar(base)) throw new ErroPagamento(409, 'Já há uma solicitação sendo enviada à Receita. Aguarde um instante.');
	try {
		const [aberta] = await b.consultar(`SELECT ID FROM ${PRI}.cbs_pagamento_consulta WHERE CNPJ_BASE = :base AND API = :api AND SITUACAO IN ${ABERTAS} LIMIT 1`, { base, api });
		if (aberta) throw new ErroPagamento(409, `A Receita ainda está preparando a busca anterior de ${rotuloApi(api)}. Aguarde a conclusão.`, { aberta: Number(aberta.ID) });
		if (await usadasHoje(base, api) >= regras.BUSCAS_POR_DIA) throw new ErroPagamento(409, `As ${regras.BUSCAS_POR_DIA} buscas de ${rotuloApi(api)} de hoje já foram usadas. O limite da Receita volta à meia-noite.`);
		const id = await b.inserir(`INSERT INTO ${PRI}.cbs_pagamento_consulta (CNPJ_BASE, API, ORIGEM, SITUACAO, AMBIENTE, SOLICITADA_EM, USUARIO_ID)
			VALUES (:base, :api, :origem, 'PENDENTE', :ambiente, NOW(), :usuario)`, { base, api, origem, ambiente: credencial.ambiente, usuario: req ? Number(req.userId) || null : null });
		try {
			const r = await SOLICITAR[api](credencial, base, opcoes);
			await b.executar(`UPDATE ${PRI}.cbs_pagamento_consulta SET TIQUETE = :tiquete, PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL :s SECOND) WHERE ID = :id`,
				{ tiquete: r.tiquete, s: esperaInicial(r.segundos), id });
			return { id: Number(id), api, segundos: r.segundos };
		} catch (e) {
			await falhar(id, 'ERRO', e.codigo, e.message);
			throw e;
		}
	} finally {
		await configuracao.soltar(base);
	}
}

/**
 * "Buscar na Receita": as duas APIs (ou a indicada), cada uma na sua cota. Devolve { buscas: [{ api, id, segundos }],
 * erros: [{ api, mensagem }] }; quando nenhuma foi aceita, lança o primeiro erro.
 */
async function solicitar(base, { api = null, req = null, origem = 'USUARIO', opcoes = {} } = {}) {
	await exigir();
	if (api && !APIS.includes(api)) throw new ErroPagamento(422, 'Escolha pagamentos ou recolhimentos.');
	const buscas = [];
	const erros = [];
	let primeiro = null;
	for (const a of api ? [api] : APIS) {
		try { buscas.push(await solicitarApi(base, a, { req, origem, opcoes })); } catch (e) {
			if (!(e.status >= 400 && e.status < 500) && !(e instanceof cliente.ErroReceita)) throw e;
			primeiro = primeiro || e;
			erros.push({ api: a, mensagem: e.message });
		}
	}
	if (!buscas.length) throw primeiro;
	return { buscas, erros };
}

const falhar = (id, situacao, codigo, mensagem) => b.executar(`UPDATE ${PRI}.cbs_pagamento_consulta SET SITUACAO = :situacao, CODIGO_ERRO = :codigo, MENSAGEM = :mensagem, PROXIMA_VERIFICACAO = NULL WHERE ID = :id`,
	{ id, situacao, codigo: codigo || null, mensagem: String(mensagem || '').slice(0, 500) });

/** Confere uma solicitação aberta e, concluída, baixa, grava, liga e recalcula. Devolve a situação desta conferência. */
async function verificar(id, { opcoes = {} } = {}) {
	await exigir();
	// Só uma conferência por vez: quem reserva empurra a próxima em 5 minutos
	const reservou = await b.executar(`UPDATE ${PRI}.cbs_pagamento_consulta SET PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL 5 MINUTE)
		WHERE ID = :id AND SITUACAO IN ${ABERTAS} AND TIQUETE IS NOT NULL AND (PROXIMA_VERIFICACAO IS NULL OR PROXIMA_VERIFICACAO <= NOW())`, { id });
	const [q] = await b.consultar(`SELECT *, TIMESTAMPDIFF(HOUR, SOLICITADA_EM, NOW()) HORAS FROM ${PRI}.cbs_pagamento_consulta WHERE ID = :id`, { id });
	if (!q) throw new ErroPagamento(404, 'Busca não encontrada.');
	if (!reservou) return { situacao: q.SITUACAO, api: q.API, mensagem: q.MENSAGEM };
	const base = q.CNPJ_BASE;
	let credencial;
	try { credencial = configuracao.credencial(await configuracao.ler(null, base)); } catch (e) {
		await falhar(id, 'ERRO', null, e.message);
		return { situacao: 'ERRO', api: q.API, mensagem: e.message };
	}
	let conteudo;
	try {
		const s = await cliente.situacao(credencial, q.TIQUETE, opcoes);
		if (s.situacao === 'ERRO' || s.situacao === 'EXPIRADA') {
			await falhar(id, s.situacao, s.codigo, s.mensagem || 'A Receita não conseguiu preparar o arquivo.');
			return { situacao: s.situacao, api: q.API, mensagem: s.mensagem };
		}
		if (s.situacao !== 'CONCLUIDA') {
			// O arquivo fica 48 horas na Receita; depois disso não há o que esperar
			if (Number(q.HORAS) >= 48) { await falhar(id, 'EXPIRADA', null, 'A Receita não concluiu a busca em 48 horas.'); return { situacao: 'EXPIRADA', api: q.API }; }
			await b.executar(`UPDATE ${PRI}.cbs_pagamento_consulta SET SITUACAO = :s, PROXIMA_VERIFICACAO = DATE_ADD(NOW(), INTERVAL 1 MINUTE) WHERE ID = :id`, { s: s.situacao, id });
			return { situacao: s.situacao, api: q.API };
		}
		conteudo = await cliente.baixar(credencial, q.TIQUETE, opcoes);
	} catch (e) {
		if (!(e instanceof cliente.ErroReceita)) throw e;
		if (Number(q.HORAS) >= 48) await falhar(id, 'EXPIRADA', e.codigo, e.message);
		else await b.executar(`UPDATE ${PRI}.cbs_pagamento_consulta SET MENSAGEM = :m WHERE ID = :id`, { m: e.message.slice(0, 500), id });
		throw e;
	}
	let r;
	try {
		// Campo ou tipo que o SAX não conhece: segue com o que conhece e avisa (painel da CBS)
		await require('../painel_cbs/formato_novo').conferir(q.API, conteudo);
		const lido = arquivos.lerPagamentos(conteudo, base, q.API);
		const anterior = await ultimaConcluida(base, q.API, q.AMBIENTE);
		r = await gravacao.gravar(base, q.API, q.AMBIENTE, lido.pagamentos, id);
		const gerado = oficial.dia(lido.geradoEm) || new Date().toISOString().slice(0, 10);
		const cob = cobertura(gerado, anterior && anterior.dia);
		await b.executar(`UPDATE ${PRI}.cbs_pagamento_consulta SET SITUACAO = 'CONCLUIDA', CONCLUIDA_EM = NOW(), GERADO_EM = :gerado, PAGAMENTOS = :n, COBRE_DE = :de, COBRE_ATE = :ate,
			MENSAGEM = NULL, CODIGO_ERRO = NULL, PROXIMA_VERIFICACAO = NULL WHERE ID = :id`, { gerado: lido.geradoEm, n: r.pagamentos, de: cob.de, ate: cob.ate, id });
	} catch (e) {
		if (!(e instanceof arquivos.ErroArquivo)) throw e;
		await falhar(id, 'ERRO', null, `O arquivo da Receita não pôde ser lido: ${e.message}`);
		return { situacao: 'ERRO', api: q.API, mensagem: e.message };
	}
	const processado = await require('./ligacao').processar(r.ids);
	return { situacao: 'CONCLUIDA', api: q.API, pagamentos: r.pagamentos, novos: r.novos, mudaram: r.mudaram, ligados: processado.ligados, base, usuario: q.USUARIO_ID };
}

/** Solicitações abertas com a hora da conferência vencida (rotina). Avisa quem pediu e, na falha automática, quem consulta. */
async function verificarPendentes(opcoes = {}) {
	const linhas = await b.consultar(`SELECT ID, USUARIO_ID FROM ${PRI}.cbs_pagamento_consulta WHERE SITUACAO IN ${ABERTAS} AND TIQUETE IS NOT NULL
		AND (PROXIMA_VERIFICACAO IS NULL OR PROXIMA_VERIFICACAO <= NOW()) LIMIT 20`);
	for (const l of linhas) {
		try {
			const r = await verificar(Number(l.ID), { opcoes });
			if (['PENDENTE', 'EM_PROCESSAMENTO'].includes(r.situacao)) continue;
			await aoTerminar(Number(l.ID), l.USUARIO_ID, r);
		} catch (e) { console.error(`[pagamentos CBS] busca ${l.ID}:`, e.message); }
	}
	return linhas.length;
}

/** Aviso a quem pediu (busca manual) ou, na busca automática que falhou, a quem consulta os pagamentos. */
async function aoTerminar(id, usuario, r) {
	const ok = r.situacao === 'CONCLUIDA';
	const nome = rotuloApi(r.api);
	const aviso = {
		tipo: 'AVISO', titulo: ok ? `Pagamentos de CBS: ${nome} atualizados` : `A busca de ${nome} da CBS falhou`, link: LINK, registroTabela: 'cbs_pagamento_consulta', registroId: id,
		situacao: ok ? 'C' : 'E', mensagem: ok ? `A Receita informou ${r.pagamentos} ${nome === 'recolhimentos' ? 'recolhimento(s)' : 'pagamento(s)'}.` : (r.mensagem || 'A Receita não conseguiu preparar o arquivo.'),
	};
	if (usuario) await notificacao.criar(Number(usuario), aviso).catch(() => {});
	else if (!ok) await require('./avisos').avisarQuemConsulta(aviso, { base: r.base });
}

/** Situação das buscas para o topo da tela, por raiz e por API: última concluída, aberta, falha, usadas hoje e lacuna. */
async function estado(req) {
	await exigir();
	const bases = [];
	for (const c of await configuracao.listar(req)) {
		const t = configuracao.paraTela(c);
		const apis = {};
		for (const api of APIS) {
			const ultimas = await b.consultar(`SELECT ID, SITUACAO, PAGAMENTOS, MENSAGEM, DATE_FORMAT(SOLICITADA_EM, '%Y-%m-%d %H:%i:%s') SOLICITADA, DATE_FORMAT(CONCLUIDA_EM, '%Y-%m-%d %H:%i:%s') CONCLUIDA,
					DATEDIFF(NOW(), COALESCE(GERADO_EM, CONCLUIDA_EM)) DIAS, GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), PROXIMA_VERIFICACAO)) ESPERA
				FROM ${PRI}.cbs_pagamento_consulta WHERE CNPJ_BASE = :base AND API = :api AND ID IN (
					SELECT MAX(ID) FROM ${PRI}.cbs_pagamento_consulta WHERE CNPJ_BASE = :base AND API = :api GROUP BY SITUACAO = 'CONCLUIDA')`, { base: c.base, api });
			const achar = (concluida) => {
				const l = ultimas.find((x) => (x.SITUACAO === 'CONCLUIDA') === concluida);
				return l ? {
					id: Number(l.ID), situacao: l.SITUACAO, pagamentos: Number(l.PAGAMENTOS), mensagem: l.MENSAGEM || '', solicitada_em: l.SOLICITADA, concluida_em: l.CONCLUIDA,
					dias: l.DIAS === null ? null : Number(l.DIAS), espera: Number(l.ESPERA) || 0,
				} : null;
			};
			const ultima = achar(true);
			const outra = achar(false);
			const aberta = outra && ['PENDENTE', 'EM_PROCESSAMENTO'].includes(outra.situacao) ? outra : null;
			apis[api] = {
				api, rotulo: regras.APIS[api], ultima, aberta, falha: !aberta && outra && (!ultima || outra.id > ultima.id) ? outra : null,
				usadas_hoje: await usadasHoje(c.base, api), limite_dia: regras.BUSCAS_POR_DIA, lacuna: !!ultima && ultima.dias > regras.DIAS_JANELA_RECEITA,
			};
		}
		bases.push({
			base: c.base, nome: c.nome, filiais: c.filiais, possui_credencial: t.possui_credencial, ambiente: t.ambiente, ambiente_rotulo: t.ambiente_rotulo, agendado: t.agendado, apis,
		});
	}
	return bases;
}

/** Histórico das buscas das empresas liberadas. */
async function historico(req, limite = 30) {
	await exigir();
	const bases = (await configuracao.listar(req)).map((c) => c.base);
	if (!bases.length) return [];
	const linhas = await b.consultar(`SELECT C.ID id, C.CNPJ_BASE base, C.API api, C.ORIGEM origem, C.SITUACAO situacao, C.AMBIENTE ambiente, C.PAGAMENTOS pagamentos, C.MENSAGEM mensagem,
			TRIM(V.NOME) usuario, DATE_FORMAT(C.SOLICITADA_EM, '%Y-%m-%d %H:%i:%s') solicitada_em, DATE_FORMAT(C.CONCLUIDA_EM, '%Y-%m-%d %H:%i:%s') concluida_em,
			DATE_FORMAT(C.COBRE_DE, '%Y-%m-%d') cobre_de, DATE_FORMAT(C.COBRE_ATE, '%Y-%m-%d') cobre_ate
		FROM ${PRI}.cbs_pagamento_consulta C LEFT JOIN ${PUB}.cad_vend V ON V.CODIGO = C.USUARIO_ID WHERE C.CNPJ_BASE IN (:bases) ORDER BY C.ID DESC LIMIT ${Math.min(Number(limite) || 30, 200)}`, { bases });
	return linhas.map((l) => ({ ...l, api_rotulo: regras.APIS[l.api] || l.api }));
}

/** A busca é de uma empresa liberada ao usuário? */
async function pertence(req, id) {
	const [l] = await b.consultar(`SELECT CNPJ_BASE base FROM ${PRI}.cbs_pagamento_consulta WHERE ID = :id`, { id: Number(id) || 0 });
	return !!l && (await configuracao.listar(req)).some((c) => c.base === l.base);
}

/**
 * Na troca de ambiente da credencial (decisão 5): os pagamentos recebidos saem (os da produção restrita são fictícios) e
 * os DARFs que eles deixaram PAGO voltam a GERADO ou VENCIDO.
 */
async function limparAmbiente(base, t) {
	await b.executar(`UPDATE ${PRI}.cbs_darf D JOIN ${PRI}.cbs_pagamento P ON P.DARF_ID = D.ID SET D.SITUACAO = IF(D.VENCIMENTO < CURDATE(), 'VENCIDO', 'GERADO'), D.PAGO_RECEITA_EM = NULL
		WHERE P.CNPJ_BASE = :base AND D.SITUACAO = 'PAGO'`, { base }, t);
	await b.executar(`DELETE FROM ${PRI}.cbs_pagamento WHERE CNPJ_BASE = :base`, { base }, t);
	await b.executar(`UPDATE ${PRI}.cbs_pagamento_consulta SET COBRE_DE = NULL, COBRE_ATE = NULL, SITUACAO = IF(SITUACAO IN ('PENDENTE', 'EM_PROCESSAMENTO'), 'ERRO', SITUACAO),
		MENSAGEM = IFNULL(MENSAGEM, 'Descartada: o ambiente da Receita foi trocado.') WHERE CNPJ_BASE = :base`, { base }, t);
}

module.exports = { solicitar, solicitarApi, verificar, verificarPendentes, aoTerminar, estado, historico, pertence, limparAmbiente, usadasHoje, LINK, APIS };
