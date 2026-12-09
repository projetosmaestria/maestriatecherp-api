const helper = require('../../../utils/helper.util');

/*
 * Regras puras do cadastro de vencimentos/descontos de holerite (SAX desktop: FINANCEIRO/CadVencDesc.pas), sem banco:
 * leitura do formulário e conferência dos campos e das referências (códigos do evento em cada sistema de folha).
 *   - textos em maiúsculas, como os campos do desktop (CharCase = ecUpperCase);
 *   - descrição obrigatória até 50 caracteres; referência até 10 (tamanho da coluna);
 *   - tipo V (vencimento) ou D (desconto);
 *   - referência: código no sistema (até 10), descrição (até 50) e sistema de folha obrigatórios; o mesmo código
 *     não pode repetir no mesmo sistema (a importação da planilha acha o evento por código + sistema).
 */

const TIPOS = { V: 'Vencimento', D: 'Desconto' };
const LIMITES = { descricao: 50, referencia: 10, codigoReferencia: 10, descricaoReferencia: 50, referencias: 200 };

class ErroVencDesc extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const texto = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
const codigoReal = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
/** Chave da referência para comparar código + sistema. */
const chaveReferencia = (r) => `${r.sistema}|${r.codigo}`;

/** Lê o formulário: { descricao, referencia, tipo, referencias: [{ codigo, descricao, sistema }] }. */
function normalizar(corpo = {}) {
	const tipo = String(corpo.tipo ?? 'V').trim().toUpperCase();
	return {
		descricao: texto(corpo.descricao),
		referencia: texto(corpo.referencia),
		tipo: tipo === '' ? 'V' : tipo,
		referencias: (Array.isArray(corpo.referencias) ? corpo.referencias : []).map((r) => ({
			codigo: texto(r && r.codigo),
			descricao: texto(r && r.descricao),
			sistema: codigoReal(r && r.sistema),
		})),
	};
}

/** Problemas que não dependem do banco (lista vazia = ok). */
function validar(d) {
	const erros = [];
	if (!d.descricao) erros.push('Informe a descrição do vencimento/desconto.');
	else if (d.descricao.length > LIMITES.descricao) erros.push(`A descrição deve ter até ${LIMITES.descricao} caracteres.`);
	if (d.referencia.length > LIMITES.referencia) erros.push(`A referência deve ter até ${LIMITES.referencia} caracteres.`);
	if (!TIPOS[d.tipo]) erros.push('Escolha se é vencimento ou desconto.');
	if (d.referencias.length > LIMITES.referencias) erros.push(`No máximo ${LIMITES.referencias} códigos de sistemas de folha.`);

	const vistas = new Set();
	d.referencias.forEach((r, i) => {
		const linha = `Código de sistema da linha ${i + 1}`;
		if (!r.codigo) erros.push(`${linha}: informe o código no sistema de folha.`);
		else if (r.codigo.length > LIMITES.codigoReferencia) erros.push(`${linha}: o código deve ter até ${LIMITES.codigoReferencia} caracteres.`);
		if (!r.descricao) erros.push(`${linha}: informe a descrição no sistema de folha.`);
		else if (r.descricao.length > LIMITES.descricaoReferencia) erros.push(`${linha}: a descrição deve ter até ${LIMITES.descricaoReferencia} caracteres.`);
		if (!r.sistema) erros.push(`${linha}: escolha o sistema de folha.`);
		if (r.codigo && r.sistema) {
			const chave = chaveReferencia(r);
			if (vistas.has(chave)) erros.push(`O código ${r.codigo} aparece duas vezes para o mesmo sistema de folha.`);
			vistas.add(chave);
		}
	});
	return erros;
}

module.exports = { TIPOS, LIMITES, ErroVencDesc, normalizar, validar, chaveReferencia, codigoReal };
