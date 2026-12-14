const { QueryTypes } = require('sequelize');
const publico = require('../databases/sq_publico');
const bancoEmpresa = require('./banco_empresa');

/*
 * Reforma tributária (IBS/CBS): opção do optante do Simples Nacional, coluna OPCAO_SIMPLES_IBSCBS de cad_clie e cad_forn
 * (scripts_banco/script_reforma_tributaria_cadastros.sql). Só tem efeito quando REGIME_TRIBUT é S ou SE.
 *
 *   SIMPLES_DENTRO_DAS  IBS/CBS dentro do DAS (padrão)
 *   SIMPLES_FORA_DAS    IBS/CBS fora do DAS, pelo regime regular
 *   SIMPLES_MEI         MEI
 *
 * A coluna depende do script: sem ela na base da empresa, nada é lido nem gravado e a tela esconde o campo.
 * O cadastro de clientes usa OPCOES em controllers/geral/cliente_dados_adicionais.js; o de fornecedores usa ler/gravar.
 */

const COLUNA = 'OPCAO_SIMPLES_IBSCBS';
const PADRAO = 'SIMPLES_DENTRO_DAS';
const OPCOES = { SIMPLES_DENTRO_DAS: 'No DAS (tradicional)', SIMPLES_FORA_DAS: 'Fora do DAS (híbrido)', SIMPLES_MEI: 'MEI' };
const ROTULO = 'Simples: IBS/CBS';
const TABELAS = ['cad_clie', 'cad_forn'];

const temColuna = (...args) => require('../services/ppcp/roteiro').temColuna(...args);

/** A coluna existe na tabela (cad_clie ou cad_forn) da empresa da requisição? */
async function disponivel(tabela) {
	if (!TABELAS.includes(tabela)) return false;
	return temColuna(`${bancoEmpresa.banco('publico')}.${tabela}`, COLUNA);
}

/** Valor normalizado (maiúsculo) ou null quando não é uma das opções. */
function normalizar(valor) {
	const v = String(valor ?? '').trim().toUpperCase();
	return Object.prototype.hasOwnProperty.call(OPCOES, v) ? v : null;
}

/** Mensagem de erro do valor enviado (undefined = não veio, não valida). */
function validar(valor) {
	if (valor === undefined) return null;
	return normalizar(valor) ? null : `${ROTULO} inválido`;
}

/** Opção gravada; o padrão quando a coluna não existe ou está vazia. */
async function ler(tabela, codigo) {
	if (!(await disponivel(tabela))) return PADRAO;
	const [linha] = await publico.query(`SELECT ${COLUNA} v FROM ${tabela} WHERE CODIGO = :codigo`,
		{ replacements: { codigo: Number(codigo) || 0 }, type: QueryTypes.SELECT });
	return normalizar(linha && linha.v) || PADRAO;
}

/** Grava a opção (não faz nada se o valor não veio, é inválido ou a coluna não existe). */
async function gravar(tabela, codigo, valor) {
	const v = normalizar(valor);
	if (valor === undefined || !v || !Number(codigo) || !(await disponivel(tabela))) return false;
	await publico.query(`UPDATE ${tabela} SET ${COLUNA} = :v WHERE CODIGO = :codigo`, { replacements: { v, codigo: Number(codigo) } });
	return true;
}

module.exports = { COLUNA, PADRAO, OPCOES, ROTULO, disponivel, normalizar, validar, ler, gravar };
