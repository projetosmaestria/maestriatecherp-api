/*
 * Limite de tentativas em memória (janela fixa por chave), para rotas sem login como a página pública da cotação
 * (controllers/compra/cotacao_publica.js). Cada limitador conta as chamadas de uma chave (IP, link...) numa janela;
 * passando do limite, a chave fica bloqueada até o fim da janela ou, com `bloqueioMs`, por esse tempo.
 *
 *   const porIp = criar({ limite: 120, janelaMs: 10 * 60000 });
 *   if (!porIp.consumir(ip)) return res.status(429)...
 *   porIp.bloqueado(ip)        // sem consumir
 *   porIp.segundosRestantes(ip) // para o Retry-After
 *
 * Fica na memória do processo (uma API com vários processos tem um contador por processo — o front também limita).
 * `agora` pode ser trocado nos testes.
 */

const MAX_CHAVES = 50000;

function criar({ limite, janelaMs, bloqueioMs = 0, agora = () => Date.now() }) {
	if (!(limite > 0) || !(janelaMs > 0)) throw new Error('Limitador: informe limite e janelaMs.');
	const contadores = new Map(); // chave -> { inicio, total, bloqueadoAte }

	function limpar(t = agora()) {
		for (const [chave, c] of contadores) {
			if (c.inicio + janelaMs <= t && c.bloqueadoAte <= t) contadores.delete(chave);
		}
	}

	function estado(chave, t) {
		let c = contadores.get(chave);
		if (c && c.inicio + janelaMs <= t && c.bloqueadoAte <= t) c = null;
		if (!c) {
			if (contadores.size >= MAX_CHAVES) limpar(t);
			c = { inicio: t, total: 0, bloqueadoAte: 0 };
			contadores.set(chave, c);
		}
		return c;
	}

	/** Conta uma chamada; devolve false se a chave passou do limite (ou está bloqueada). */
	function consumir(chave, custo = 1) {
		const t = agora();
		const c = estado(String(chave), t);
		if (c.bloqueadoAte > t) return false;
		c.total += custo;
		if (c.total > limite) {
			c.bloqueadoAte = bloqueioMs > 0 ? t + bloqueioMs : c.inicio + janelaMs;
			return false;
		}
		return true;
	}

	function bloqueado(chave) {
		const c = contadores.get(String(chave));
		return !!c && c.bloqueadoAte > agora();
	}

	function segundosRestantes(chave) {
		const c = contadores.get(String(chave));
		if (!c) return 0;
		const t = agora();
		const fim = c.bloqueadoAte > t ? c.bloqueadoAte : c.inicio + janelaMs;
		return Math.max(0, Math.ceil((fim - t) / 1000));
	}

	return { consumir, bloqueado, segundosRestantes, limpar, tamanho: () => contadores.size, zerar: () => contadores.clear() };
}

module.exports = { criar };
