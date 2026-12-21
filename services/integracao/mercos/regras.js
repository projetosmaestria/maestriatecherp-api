/*
 * Regras puras da Integração Mercos (sem banco nem rede).
 */

const texto = (v) => String(v ?? '').trim();
const numero = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };

/** Junta a URL base da empresa (ex.: https://app.mercos.com/api/v1) com o caminho, sem barra dobrada. */
const juntarUrl = (base, caminho) => `${texto(base).replace(/\/+$/, '')}/${texto(caminho).replace(/^\/+/, '')}`;

/** URL da API v2 (pedidos): troca /v1 por /v2, como o desktop; sem /v1 na URL, acrescenta /v2 no lugar. */
const urlV2 = (base) => {
	const t = texto(base).replace(/\/+$/, '');
	return /\/v1(\/|$)/.test(t) ? t.replace(/\/v1(\/|$)/, '/v2$1') : t;
};

/** Mensagem de erro da Mercos (getMensagemErroMercos do desktop): JSON com "mensagem"/"erros" ou o texto. */
function mensagemErro(status, corpo) {
	let detalhe = '';
	try {
		const j = JSON.parse(corpo);
		if (status === 429 && j.tempo_ate_permitir_novamente !== undefined) {
			return `limite de requisições atingido; tente de novo em ${j.tempo_ate_permitir_novamente} segundo(s).`;
		}
		detalhe = texto(j.mensagem || j.message || (Array.isArray(j.erros) ? j.erros.map((e) => e.mensagem || e).join('; ') : ''));
	} catch (e) { detalhe = texto(corpo).slice(0, 200); }
	if (status === 401 || status === 403) return 'os tokens de acesso (ApplicationToken/CompanyToken) foram recusados.';
	return `HTTP ${status}${detalhe ? `: ${detalhe}` : ''}`;
}

/** Produto da Mercos para a tela (campos usados pelo desktop e a situação). */
function produtoDaMercos(p, empresa) {
	return {
		empresa, mercos_id: texto(p.id), codigo: texto(p.codigo), descricao: texto(p.nome), estoque: numero(p.saldo_estoque), valor: numero(p.preco_tabela),
		unidade: texto(p.unidade), ativo: p.ativo !== false, excluido: p.excluido === true, ultima_alteracao: texto(p.ultima_alteracao),
	};
}

/**
 * Próxima página: alterado_apos = ultima_alteracao do último registro. Devolve null quando não há mais páginas ou
 * quando a data não avança (evita repetir a mesma página para sempre).
 */
function proximaPagina(limitou, registros, anterior) {
	if (!limitou || !registros.length) return null;
	const ultima = texto(registros[registros.length - 1].ultima_alteracao);
	if (!ultima || ultima === anterior) return null;
	return ultima;
}

/** Remove repetidos pelo id da Mercos (registros com a mesma data na virada de página vêm de novo). */
function semRepetidos(lista) {
	const vistos = new Set();
	return lista.filter((p) => { const k = texto(p.id); if (vistos.has(k)) return false; vistos.add(k); return true; });
}

module.exports = { texto, numero, juntarUrl, urlV2, mensagemErro, produtoDaMercos, proximaPagina, semRepetidos };
