const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, dataIso, isoLocal } = require('../../../utils/valores');

/*
 * Regras puras dos cadastros do Xkey Marketplace, guiadas pela definição de cada cadastro (definicoes.js): os dados
 * gravados (com os padrões e as obrigatoriedades do desktop) e a busca por texto (cada palavra na descrição; número
 * também no código, como a busca do desktop, que aceitava até 10 palavras).
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);

/** Valor de um campo a partir do que a tela mandou; undefined quando inválido. */
function valorDoCampo(campo, bruto, hoje) {
	const vazio = bruto === undefined || bruto === null || texto(bruto) === '';
	switch (campo.tipo) {
		case 'texto': return vazio ? '' : texto(bruto);
		case 'inteiro': {
			if (vazio) return null;
			const n = Number(texto(bruto));
			return Number.isInteger(n) && n >= 0 ? n : undefined;
		}
		case 'referencia': {
			if (vazio || Number(bruto) === 0) return null;
			const n = Number(texto(bruto));
			return Number.isInteger(n) && n > 0 ? n : undefined;
		}
		case 'data': return vazio ? (campo.padrao === 'hoje' ? isoLocal(hoje) : null) : (dataIso(bruto) || undefined);
		case 'sn': {
			if (vazio) return campo.padrao || 'N';
			const v = texto(bruto).toUpperCase();
			if (['S', 'SIM', 'TRUE', '1'].includes(v) || bruto === true) return 'S';
			if (['N', 'NAO', 'NÃO', 'FALSE', '0'].includes(v) || bruto === false) return 'N';
			return undefined;
		}
		case 'opcao': {
			if (vazio) return campo.padrao || null;
			const v = texto(bruto).toUpperCase();
			return campo.opcoes[v] ? v : undefined;
		}
		default: return undefined;
	}
}

/**
 * Normaliza os dados de um cadastro. Devolve { valores: { COLUNA: valor }, referencias: [{ chave, campo, valor }] }.
 * Lança 422 com todos os problemas de uma vez.
 */
function normalizar(def, dados = {}, { hoje = new Date() } = {}) {
	const valores = {};
	const referencias = [];
	const faltas = [];
	const invalidos = [];
	for (const [chave, campo] of Object.entries(def.campos)) {
		const v = valorDoCampo(campo, dados[chave], hoje);
		if (v === undefined) { invalidos.push(campo.rotulo); continue; }
		if (campo.obrigatorio && (v === null || v === '' || (campo.tipo === 'inteiro' && v === 0))) { faltas.push(campo.rotulo.toLowerCase()); continue; }
		if (campo.max && typeof v === 'string' && v.length > campo.max) { invalidos.push(`${campo.rotulo} (no máximo ${campo.max} caracteres)`); continue; }
		valores[campo.coluna] = v;
		if (campo.tipo === 'referencia' && v) referencias.push({ chave, campo, valor: v });
	}
	const problemas = [];
	if (faltas.length) problemas.push(`Informe ${faltas.join(', ')}.`);
	if (invalidos.length) problemas.push(`Confira: ${invalidos.join(', ')}.`);
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return { valores, referencias };
}

/** Condições da busca por texto (apelido x): { sql, params }. Até 10 palavras, todas precisam aparecer. */
function condicoesTexto(def, valorTexto) {
	const palavras = texto(valorTexto).split(/\s+/).filter(Boolean).slice(0, 10);
	const c = [];
	const p = {};
	palavras.forEach((palavra, i) => {
		p[`t${i}`] = `%${palavra.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
		const ou = def.busca.texto.map((col) => `${col} LIKE :t${i}`);
		if (/^\d+$/.test(palavra)) { p[`n${i}`] = Number(palavra); ou.push(...def.busca.numero.map((col) => `${col} = :n${i}`)); }
		c.push(`(${ou.join(' OR ')})`);
	});
	return { sql: c.join(' AND '), params: p };
}

/** Códigos de uma lista "1,2,3" (sem repetidos e sem zeros). */
const codigos = (v) => [...new Set(String(v ?? '').split(',').map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];

module.exports = { normalizar, valorDoCampo, condicoesTexto, codigos, erro };
