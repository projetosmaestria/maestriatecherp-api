const b = require('../../financeiro/baixa/banco');

/*
 * Características de produtos (SAX desktop: _Shared/Caracteristicas.pas e CadCaracteristica.pas, permissão 079).
 * Funções puras: conferência e normalização do que a tela manda e a regra de "valor numérico" usada na troca de tipo.
 * Quem lê e grava é consulta.js / gravacao.js.
 */

const TIPOS = { NUMERO: 'Numérico', TEXTO: 'Texto' };
const LIMITES = { descricao: 50, descricao_reduzida: 50, unidade: 3 };

/*
 * Valor numérico como o desktop grava nos produtos e padronizados ("15,000", "1.190,000", "0"). Na troca do tipo para
 * numérico, os valores que não seguem este formato quebrariam o cálculo de peso e volume.
 */
const REGEX_NUMERO = '^-?[0-9.]*[0-9](,[0-9]+)?$';
const ehNumero = (v) => {
	const t = String(v ?? '').trim();
	return !t || new RegExp(REGEX_NUMERO).test(t);
};

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Característica conferida a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas. */
function normalizar(d = {}) {
	const problemas = [];
	const descricao = texto(d.descricao).toUpperCase();
	const reduzida = texto(d.descricao_reduzida).toUpperCase();
	// Descrições em maiúsculas como no desktop (CharCase); a unidade fica como digitada ("cm", "KG")
	const unidade = texto(d.unidade);
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > LIMITES.descricao) problemas.push(`A descrição vai até ${LIMITES.descricao} caracteres.`);
	// O desktop não deixa digitar ";" nem "=" na descrição (são separadores nos textos montados com as características)
	if (/[;=]/.test(descricao)) problemas.push('A descrição não pode ter ";" nem "=".');
	if (reduzida.length > LIMITES.descricao_reduzida) problemas.push(`A descrição reduzida vai até ${LIMITES.descricao_reduzida} caracteres.`);
	if (!unidade) problemas.push('Informe a unidade.');
	else if (unidade.length > LIMITES.unidade) problemas.push(`A unidade vai até ${LIMITES.unidade} caracteres (ex.: CM, KG, MM).`);
	const tipo = d.tipo === undefined || d.tipo === '' ? 'NUMERO' : String(d.tipo).toUpperCase();
	if (!TIPOS[tipo]) problemas.push('Escolha o tipo: numérico ou texto.');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return { DESCRICAO: descricao, DESCRICAO_REDUZIDA: reduzida || null, UNIDADE: unidade, TIPO: tipo };
}

module.exports = { TIPOS, LIMITES, REGEX_NUMERO, ehNumero, erro, normalizar };
