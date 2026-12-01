/*
 * Memória das consultas à Qive (por processo da API), comum às telas da Qive: a lista vem da Qive uma vez e a grid
 * (busca, ordem, páginas), a exportação e a prévia trabalham sobre ela durante `minutos`, sem chamar a Qive de novo.
 * "Consultar a Qive" na tela renova a consulta.
 */

const MAX_CONSULTAS = 200;

function criarMemoria({ minutos, agora = () => Date.now() }) {
	const itens = new Map();
	const validade = minutos * 60000;

	function limparVencidos() {
		const instante = agora();
		for (const [chave, item] of itens) if (item.expira <= instante) itens.delete(chave);
	}

	return {
		ler(chave) {
			const item = itens.get(chave);
			if (!item) return null;
			if (item.expira <= agora()) { itens.delete(chave); return null; }
			return item.valor;
		},
		gravar(chave, valor) {
			limparVencidos();
			if (itens.size >= MAX_CONSULTAS) itens.delete(itens.keys().next().value); // a mais antiga
			itens.set(chave, { valor, expira: agora() + validade });
			return valor;
		},
		/** Procura em todas as consultas guardadas (ex.: a nota de uma chave). */
		procurar(filtro) {
			const instante = agora();
			for (const item of itens.values()) {
				if (item.expira <= instante) continue;
				const achado = filtro(item.valor);
				if (achado) return achado;
			}
			return null;
		},
		limpar() { itens.clear(); },
	};
}

module.exports = { criarMemoria };
