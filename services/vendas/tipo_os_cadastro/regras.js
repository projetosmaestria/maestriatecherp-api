const b = require('../../financeiro/baixa/banco');

/*
 * Tipos de ordem de serviço (SAX desktop: VENDAS/TiposOS.pas e CadTipoOS.pas, permissão 058). Funções puras:
 * conferência do que a tela manda e a numeração da lista de status. Quem lê e grava é consulta.js / gravacao.js.
 *
 * "Exigir laudo": a OS só é finalizada com laudo. "Exigir status": a lista de status do tipo (publico.status_tipo_os,
 * com a ordem em ITEM e a marca de obrigatório) é copiada para cada OS desse tipo (publico.status_os) ao gravar a OS.
 */

const LIMITE_DESCRICAO = 50;
const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const sn = (v) => (v === true || v === 'S' || v === 1 || v === '1' ? 'S' : 'N');

/** Cor do Delphi (TColor: inteiro BGR) em #RRGGBB. */
const corHex = (v) => {
	const c = Number(v) || 0;
	return `#${[c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
};

/**
 * Tipo conferido a partir do corpo da tela: { colunas, status: [{ status, obrigatorio }] }. A lista só vale com
 * "Exigir status" ligado e não repete status. Lança ErroBaixa(422) com todos os problemas.
 */
function normalizar(d = {}) {
	const problemas = [];
	const descricao = String(d.descricao ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > LIMITE_DESCRICAO) problemas.push(`A descrição vai até ${LIMITE_DESCRICAO} caracteres.`);
	const colunas = { DESCRICAO: descricao, EXIGIR_LAUDO: sn(d.exigir_laudo), EXIGIR_STATUS: sn(d.exigir_status) };
	const status = [];
	if (colunas.EXIGIR_STATUS === 'S') {
		const vistos = new Set();
		for (const s of Array.isArray(d.status) ? d.status : []) {
			const codigo = Number(s && s.status);
			if (!Number.isInteger(codigo) || codigo <= 0) continue;
			if (vistos.has(codigo)) { problemas.push(`O status ${codigo} está mais de uma vez na lista.`); continue; }
			vistos.add(codigo);
			status.push({ status: codigo, obrigatorio: sn(s.obrigatorio) });
		}
		if (!status.length) problemas.push('Com "Exigir status" ligado, inclua ao menos um status na lista.');
	}
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return { colunas, status };
}

/*
 * Número (ITEM) de cada status da lista. As OS já abertas ligam a marca de obrigatório pelo ITEM (status_os.ITEM =
 * status_tipo_os.ITEM): quem continua na lista mantém o número que tinha e os novos entram depois do maior. O desktop
 * renumerava tudo a cada gravação e a marca passava para o status errado nas OS abertas.
 */
function numerar(lista, gravados = []) {
	const anterior = new Map(gravados.map((g) => [Number(g.status), Number(g.item)]));
	let proximo = Math.max(0, ...gravados.map((g) => Number(g.item) || 0));
	return lista.map((s) => ({ ...s, item: anterior.has(s.status) ? anterior.get(s.status) : ++proximo }));
}

module.exports = { LIMITE_DESCRICAO, erro, sn, corHex, normalizar, numerar };
