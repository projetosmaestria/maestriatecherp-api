const { ErroBaixa } = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const { TEMPO_LIMITE_MS, FOTOS } = require('./tabelas');

/*
 * Cliente da API Precode (inicializaHTTP/GetDefaultURL do desktop): a URL é a da empresa (empresas.URL_PRECODE) e o
 * token vai no cabeçalho Authorization (TOKEN_INTEGRACAO_PRECODE). Só leitura (GET): estas telas não enviam nada à
 * Precode. A função de requisição pode ser trocada (testes usam um servidor falso; nunca a Precode real).
 *
 *   const api = criarCliente();               // fetch global
 *   const json = await api.get(empresa, '/erp/transportadora');
 *   const json3 = await api.get(empresa, '/products/query/123/sku', { v3: true });
 */

function criarCliente({ requisitar = globalThis.fetch } = {}) {
	async function chamar(url, cabecalhos) {
		const controle = new AbortController();
		const relogio = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
		try {
			return await requisitar(url, { method: 'GET', headers: cabecalhos, signal: controle.signal });
		} catch (e) {
			const motivo = e && e.name === 'AbortError' ? 'não respondeu a tempo' : 'não respondeu';
			throw new ErroBaixa(502, `A Precode ${motivo}. Tente de novo em alguns minutos.`);
		} finally {
			clearTimeout(relogio);
		}
	}

	/** GET em JSON. empresa: { filial, url, token }. */
	async function get(empresa, caminho, { v3 = false } = {}) {
		if (!regras.texto(empresa.url)) throw new ErroBaixa(422, `A URL de integração Precode da empresa ${empresa.filial} não está configurada (Parâmetros da empresa).`);
		if (!regras.texto(empresa.token)) throw new ErroBaixa(422, `O token de acesso da API Precode da empresa ${empresa.filial} não está configurado (Parâmetros da empresa).`);
		const base = v3 ? regras.urlV3(empresa.url) : empresa.url;
		const resposta = await chamar(regras.juntarUrl(base, caminho), { Authorization: regras.texto(empresa.token), Accept: 'application/json', 'Content-Type': 'application/json' });
		const corpo = await resposta.text();
		if (!resposta.ok) {
			const status = resposta.status === 404 ? 404 : 502;
			throw new ErroBaixa(status, `Precode (empresa ${empresa.filial}): ${regras.mensagemErro(resposta.status, corpo)}`);
		}
		if (!corpo.trim()) return {};
		try {
			return JSON.parse(corpo);
		} catch (e) {
			throw new ErroBaixa(502, `A Precode devolveu uma resposta que não é JSON (empresa ${empresa.filial}).`);
		}
	}

	/** Baixa uma imagem (foto do produto). Devolve o Buffer ou null quando falha (a foto é pulada, como no desktop). */
	async function baixar(url) {
		if (!/^https?:\/\//i.test(regras.texto(url))) return null;
		try {
			const r = await chamar(url, { Accept: 'image/*' });
			if (!r.ok) return null;
			const buffer = Buffer.from(await r.arrayBuffer());
			return buffer.length && buffer.length <= FOTOS.bytes ? buffer : null;
		} catch (e) {
			return null;
		}
	}

	return { get, baixar };
}

module.exports = { criarCliente };
