const b = require('../dfe/banco');
const configuracao = require('../credito_ibscbs/configuracao');
const { PUB, existe } = require('./estrutura');
const teste = require('./teste');
const validacao = require('./validacao');

/*
 * Configuração da credencial para a tela Configurar (GET /credito_ibscbs/configuracoes): o de sempre (paraTela) mais o
 * último teste, a validade, quem confirmou a produção e o resumo da última validação. Sem o script, esses campos vêm
 * nulos.
 */

const dia = (v) => (v instanceof Date ? configuracao.iso(v).slice(0, 10) : v ? String(v).slice(0, 10) : null);

/** lista: configuracao.listar(...). Devolve as raízes como a tela recebe. */
async function completar(lista) {
	const telas = lista.map((c) => ({ c, t: configuracao.paraTela(c) }));
	const vazio = { teste: null, validade: null, producao_confirmada_em: null, producao_confirmada_por: '', validacao: null };
	if (!(await existe())) return telas.map(({ t }) => ({ ...t, ...vazio }));
	const ids = [...new Set(lista.map((c) => Number((c.linha || {}).PRODUCAO_CONFIRMADA_POR)).filter((n) => n > 0))];
	const nomes = new Map(ids.length ? (await b.consultar(`SELECT CODIGO, TRIM(NOME) NOME FROM ${PUB}.cad_vend WHERE CODIGO IN (:ids)`, { ids })).map((l) => [Number(l.CODIGO), l.NOME || '']) : []);
	const validacoes = await validacao.resumos(lista.map((c) => c.base));
	return telas.map(({ c, t }) => {
		const l = c.linha || {};
		return {
			...t, teste: teste.ultimo(l), validade: dia(l.CREDENCIAL_VALIDADE), producao_confirmada_em: configuracao.iso(l.PRODUCAO_CONFIRMADA_EM),
			producao_confirmada_por: nomes.get(Number(l.PRODUCAO_CONFIRMADA_POR)) || '', validacao: validacoes.get(c.base) || null,
		};
	});
}

module.exports = { completar };
