/*
 * Peças comuns das malas diretas: erro de regra, leitura dos filtros que chegam da tela, listas de valores e o que se
 * repete entre elas (documentos de origem, cópias, busca por palavras). Puras, testadas sem banco.
 */

class ErroMalaDireta extends Error {
	constructor(message, status = 422, detalhes) {
		super(message);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const texto = (v, max = 100) => String(v ?? '').trim().slice(0, max);
const inteiro = (v) => {
	const n = Number(String(v ?? '').trim());
	return Number.isInteger(n) && n > 0 ? n : 0;
};
const sn = (v) => ['S', 'SIM', '1', 'TRUE'].includes(String(v ?? '').trim().toUpperCase());

/** Lista de códigos ("1,2,3" ou array), sem repetir; `decodificar` desfaz o código da tela (hash). */
function listaCodigos(v, decodificar = (x) => x) {
	const bruto = Array.isArray(v) ? v : String(v ?? '').split(',');
	return [...new Set(bruto.map((x) => inteiro(decodificar(String(x).trim()))).filter(Boolean))];
}

/** Valor de um enum (chave do mapa); vazio = padrão; inválido acrescenta o problema e fica no padrão. */
function opcao(v, mapa, padrao, invalido, problemas) {
	const t = String(v ?? '').trim().toUpperCase();
	if (!t) return padrao;
	if (mapa[t]) return t;
	problemas.push(`${invalido}: use ${Object.keys(mapa).join(', ')}`);
	return padrao;
}

/** "dd/mm/aaaa" ou "aaaa-mm-dd" → "aaaa-mm-dd"; '' vazio; null inválido. */
function data(v) {
	const t = String(v ?? '').trim();
	if (!t) return '';
	let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
	const [a, me, d] = m ? [m[3], m[2], m[1]] : ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t)) ? [m[1], m[2], m[3]] : []);
	if (!a) return null;
	const dt = new Date(Date.UTC(Number(a), Number(me) - 1, Number(d)));
	if (dt.getUTCFullYear() !== Number(a) || dt.getUTCMonth() !== Number(me) - 1 || dt.getUTCDate() !== Number(d)) return null;
	return `${a}-${String(me).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Texto do cadastro sem os valores de preenchimento do desktop ("(  )    -", "00000-000", só símbolos). */
function limpo(v) {
	if (v === null || v === undefined) return '';
	const t = String(v).trim();
	return /[1-9a-zà-ú]/i.test(t) ? t : '';
}

/** Quantidade digitada ("1,5" ou 1.5); vazia, negativa ou inválida = `padrao`. */
function decimal(v, padrao = 1) {
	const t = String(v ?? '').trim();
	const n = Number(t.replace(',', '.'));
	return t !== '' && Number.isFinite(n) && n >= 0 ? n : padrao;
}

/**
 * Condição da busca por palavras: cada palavra precisa aparecer em alguma das colunas (e, sendo número, pode ser um dos
 * códigos). Devolve as condições do WHERE e os parâmetros (nada do texto entra no SQL).
 */
function condicaoTexto(busca, colunas, codigos = []) {
	const where = [];
	const replacements = {};
	String(busca || '').split(/\s+/).filter(Boolean).slice(0, 8).forEach((palavra, i) => {
		const partes = colunas.map((c) => `${c} LIKE :t${i}`);
		replacements[`t${i}`] = `%${palavra}%`;
		if (codigos.length && /^\d{1,9}$/.test(palavra)) {
			partes.push(...codigos.map((c) => `${c} = :c${i}`));
			replacements[`c${i}`] = Number(palavra);
		}
		where.push(`(${partes.join(' OR ')})`);
	});
	return { where, replacements };
}

// ------------------------------------------------------------------ linhas de documento (grades e séries/lotes)
const MAX_COPIAS = 999;
const MAX_DADOS = 200;
const COPIAS = { QUANTIDADE_ITEM: 'Quantidade do item', FIXO: 'Número fixo' };

/**
 * Cópias por linha: um número fixo ou, nos documentos, a quantidade do item. Sem escolha, como o desktop: a quantidade no
 * faturamento e uma cópia nas demais origens.
 */
function lerCopias(q, origem, problemas) {
	const copias = opcao(q.copias, COPIAS, origem === 'FATURAMENTO' ? 'QUANTIDADE_ITEM' : 'FIXO', 'Cópias inválidas', problemas);
	const fixo = String(q.copias_fixo ?? '').trim() === '' ? 1 : inteiro(q.copias_fixo);
	if (copias === 'QUANTIDADE_ITEM' && origem === 'CADASTRO') problemas.push('Cópias pela quantidade do item só valem para as linhas de um documento');
	if (copias === 'FIXO' && (!fixo || fixo > MAX_COPIAS)) problemas.push(`Número de cópias entre 1 e ${MAX_COPIAS}`);
	return { copias, copias_fixo: fixo };
}

/** Cópias de uma linha listada: o número fixo ou a quantidade arredondada (no mínimo 1: o item existe no documento). */
const copiasDaLinha = (f, quantidade) => (f.copias === 'FIXO' ? f.copias_fixo : Math.min(Math.max(Math.round(Number(quantidade) || 0), 1), MAX_COPIAS));

// Teto das listagens (a geração aceita até 2.000 linhas por vez)
const MAX_LISTAGEM = 5000;

/** Corta a consulta feita com LIMIT MAX_LISTAGEM + 1 e avisa quando havia mais. */
function limitar(linhas, nome) {
	const truncado = linhas.length > MAX_LISTAGEM;
	return {
		linhas: truncado ? linhas.slice(0, MAX_LISTAGEM) : linhas,
		truncado,
		avisos: truncado ? [`Mais de ${MAX_LISTAGEM.toLocaleString('pt-BR')} ${nome}: só os primeiros foram listados. Refine os filtros.`] : [],
	};
}

/** Interrompe com todos os problemas de preenchimento juntos (422 com `erros`). */
function conferirProblemas(problemas) {
	if (problemas.length) throw new ErroMalaDireta(problemas.join('; '), 422, { erros: problemas });
}

/** Enum no formato das opções da tela: [{ valor, rotulo }]. */
const enumParaTela = (mapa) => Object.entries(mapa).map(([valor, rotulo]) => ({ valor, rotulo }));

module.exports = {
	ErroMalaDireta, texto, inteiro, sn, listaCodigos, opcao, data, limpo, decimal, enumParaTela, condicaoTexto,
	MAX_COPIAS, MAX_DADOS, MAX_LISTAGEM, COPIAS, lerCopias, copiasDaLinha, limitar, conferirProblemas,
};
