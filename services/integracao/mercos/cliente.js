const { ErroBaixa } = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const { PAGINACAO, ESPERA, TEMPO_LIMITE_MS } = require('./tabelas');

/*
 * Cliente da API Mercos (inicializaHttp/getDefaultURL do desktop): a URL é a da empresa (integracao_mercos.URL_MERCOS)
 * e os tokens vão nos cabeçalhos ApplicationToken e CompanyToken. Leitura (GET) e, desde a etapa 3, envio (POST/PUT da
 * fila SAX → Mercos). A função de requisição pode ser trocada (testes usam um servidor falso; nunca a Mercos real).
 *
 * - limite de requisições (429): espera o tempo pedido (tempo_ate_permitir_novamente) e tenta de novo, até 3 vezes; entre
 *   chamadas seguidas há um intervalo curto (o desktop esperava 1 s a cada 3 chamadas);
 * - paginação: a Mercos devolve até 50 registros; com MEUSPEDIDOS_LIMITOU_REGISTROS = 1 a próxima página é pedida com
 *   alterado_apos = ultima_alteracao do último registro (o desktop lia só a primeira página).
 *
 *   const api = criarCliente();
 *   const lista = await api.listar(empresa, '/produtos');
 *   const um = await api.get(empresa, '/produtos/123');
 *   const r = await api.enviar(empresa, 'PUT', '/ajustar_estoque_em_lote', [{ produto_id: 1, novo_saldo: 5 }]);
 *   // r = { json, id } — id = cabeçalho MeusPedidosID (código do registro criado na Mercos)
 */

function criarCliente({ requisitar = globalThis.fetch, esperar = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
	let ultimaChamada = 0;

	async function chamar(url, cabecalhos, metodo = 'GET', corpo = undefined) {
		const passou = Date.now() - ultimaChamada;
		if (passou < ESPERA.intervaloMs) await esperar(ESPERA.intervaloMs - passou);
		ultimaChamada = Date.now();
		const controle = new AbortController();
		const relogio = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
		try {
			return await requisitar(url, { method: metodo, headers: cabecalhos, signal: controle.signal, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }) });
		} catch (e) {
			const motivo = e && e.name === 'AbortError' ? 'não respondeu a tempo' : 'não respondeu';
			throw new ErroBaixa(502, `A Mercos ${motivo}. Tente de novo em alguns minutos.`);
		} finally {
			clearTimeout(relogio);
		}
	}

	/**
	 * GET com espera no limite de requisições. Devolve { json, limitou }. empresa: { filial, url, application_token, company_token }.
	 * v2: troca /v1 por /v2 na URL da empresa (pedidos), como o desktop.
	 */
	async function requisicao(empresa, caminho, { v2 = false, metodo = 'GET', corpo = undefined } = {}) {
		if (!regras.texto(empresa.url)) throw new ErroBaixa(422, `A URL da API Mercos da empresa ${empresa.filial} não está configurada (Parâmetros da Integração Mercos).`);
		if (!regras.texto(empresa.application_token) || !regras.texto(empresa.company_token)) {
			throw new ErroBaixa(422, `Os tokens de acesso da API Mercos da empresa ${empresa.filial} não foram configurados (Parâmetros da Integração Mercos).`);
		}
		const cabecalhos = {
			ApplicationToken: regras.texto(empresa.application_token), CompanyToken: regras.texto(empresa.company_token),
			Accept: 'application/json', 'Content-Type': 'application/json',
		};
		for (let tentativa = 0; ; tentativa++) {
			const base = v2 ? regras.urlV2(empresa.url) : empresa.url;
			const resposta = await chamar(regras.juntarUrl(base, caminho), cabecalhos, metodo, corpo);
			const textoResposta = await resposta.text();
			if (resposta.status === 429 && tentativa < ESPERA.tentativas) {
				let segundos = 1;
				try { segundos = Number(JSON.parse(textoResposta).tempo_ate_permitir_novamente) || 1; } catch (e) { /* espera 1 s */ }
				await esperar(Math.min(Math.max(segundos, 1), ESPERA.maxSegundos) * 1000);
				continue;
			}
			if (!resposta.ok) {
				const erro = new ErroBaixa(resposta.status === 404 ? 404 : 502, `Mercos (empresa ${empresa.filial}): ${regras.mensagemErro(resposta.status, textoResposta)}`);
				erro.statusMercos = resposta.status;
				throw erro;
			}
			const cabecalho = (nome) => String(resposta.headers && resposta.headers.get ? resposta.headers.get(nome) || '' : '');
			let json = null;
			try { json = textoResposta.trim() ? JSON.parse(textoResposta) : null; } catch (e) {
				// Envio (POST/PUT): a Mercos pode responder sem JSON; vale o código do cabeçalho
				if (metodo === 'GET') throw new ErroBaixa(502, `A Mercos devolveu uma resposta que não é JSON (empresa ${empresa.filial}).`);
			}
			const limitou = cabecalho(PAGINACAO.cabecalho) === '1';
			return { json, limitou, id: Number(cabecalho('meuspedidosid')) || null };
		}
	}

	/** GET de um registro. */
	async function get(empresa, caminho, opcoes = {}) {
		return (await requisicao(empresa, caminho, opcoes)).json;
	}

	/**
	 * GET de uma lista com todas as páginas. Devolve { registros, incompleta }. opcoes: { alteradoApos (data da primeira
	 * página, AAAA-MM-DD HH:MM:SS), v2 (pedidos) }.
	 */
	async function listar(empresa, caminho, { alteradoApos: inicio = '', v2 = false } = {}) {
		const todos = [];
		let alteradoApos = inicio || '';
		for (let pagina = 0; pagina < PAGINACAO.maxPaginas; pagina++) {
			const url = alteradoApos ? `${caminho}?alterado_apos=${encodeURIComponent(alteradoApos)}` : caminho;
			const { json, limitou } = await requisicao(empresa, url, { v2 });
			const registros = Array.isArray(json) ? json : [];
			todos.push(...registros);
			const proxima = regras.proximaPagina(limitou, registros, alteradoApos);
			if (!proxima) return { registros: regras.semRepetidos(todos), incompleta: Boolean(limitou && registros.length) };
			alteradoApos = proxima;
		}
		return { registros: regras.semRepetidos(todos), incompleta: true };
	}

	/**
	 * Envio (POST/PUT) com o corpo em JSON. Devolve { json, id } (id = cabeçalho MeusPedidosID do registro criado).
	 * Erro da Mercos: ErroBaixa com statusMercos (status HTTP devolvido).
	 */
	async function enviar(empresa, metodo, caminho, corpo = {}, opcoes = {}) {
		const r = await requisicao(empresa, caminho, { ...opcoes, metodo: String(metodo).toUpperCase(), corpo });
		return { json: r.json, id: r.id };
	}

	return { get, listar, enviar };
}

module.exports = { criarCliente };
