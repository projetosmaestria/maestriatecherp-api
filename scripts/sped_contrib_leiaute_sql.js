#!/usr/bin/env node
/*
 * Gera scripts_banco/script_sped_contrib_leiaute.sql e a versão do desktop em versao_sax/ a partir de
 * services/sped_contribuicoes/leiaute/registros.json (leiaute do SPED PIS/COFINS), com o gerador do SPED Fiscal
 * (scripts/sped_leiaute_sql.js).
 *
 *   node scripts/sped_contrib_leiaute_sql.js            grava os scripts
 *   node scripts/sped_contrib_leiaute_sql.js --conferir sai com erro se estiverem diferentes do JSON
 */
const fs = require('fs');
const path = require('path');
const gerador = require('./sped_leiaute_sql');

const RAIZ = path.join(__dirname, '..');
const NOME = 'script_sped_contrib_leiaute.sql';
const ARQ_JSON = path.join(RAIZ, 'services/sped_contribuicoes/leiaute/registros.json');
const ARQ_SQL = path.join(RAIZ, 'scripts_banco', NOME);
const ARQ_SQL_SAX = path.join(RAIZ, 'scripts_banco/versao_sax', NOME);

const cabecalho = (dados, regs) => [
	'-- ==============================================================================',
	'-- SPED PIS/COFINS (EFD-Contribuições): leiaute por versão para o motor da API (etapa 5, entregas 1 e 2; 23/12/2026)',
	'-- Sem chamado: Refatoração: migração do Gerar SPED PIS/COFINS para o MaestriaTech',
	'-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)',
	'--',
	'-- ARQUIVO GERADO por scripts/sped_contrib_leiaute_sql.js a partir de services/sped_contribuicoes/leiaute/registros.json:',
	'-- não edite à mão (altere o JSON e rode o gerador).',
	'--',
	'--   sped_contrib_leiaute_versao (principal, nova)  versão do leiaute (campo COD_VER do 0000) e vigência; o motor escolhe',
	'--                                                  a versão pela data final do período. O fim da última versão é o',
	'--                                                  último dia do PIS e da COFINS',
	'--   sped_contrib_leiaute (principal, nova)         um registro por campo de cada registro do arquivo, com as mesmas',
	'--                                                  colunas de sped_leiaute (SPED Fiscal)',
	'--',
	`-- Fonte: ${dados.fonte}.`,
	`-- Carga: ${regs.length} registros e ${regs.reduce((t, r) => t + r.campos.length, 0)} campos (blocos 0, A, C, D, F, M, 1 e 9; do bloco I, só a abertura e o encerramento).`,
	'--',
	'-- Impacto no MaestriaTech desktop: nenhum (tabelas novas, lidas só pela API). Reexecutável: as versões são atualizadas e os',
	'-- campos dos registros deste script são apagados e gravados de novo.',
	'-- ==============================================================================',
];

const CFG = {
	tabela: 'sped_contrib_leiaute', chave: 'SPED_CONTRIB_LEIAUTE', nome: 'SPED PIS/COFINS', versaoBase: '006', script: NOME,
	inicioVigencia: 'data final do periodo da escrituracao', blocos: '0, A, C, D, F, I, M, P, 1, 9', cabecalho,
};

const gerar = (dados = JSON.parse(fs.readFileSync(ARQ_JSON, 'utf8'))) => gerador.gerar(dados, CFG);
const gerarSax = (sql = gerar()) => gerador.gerarSax(sql, CFG);

if (require.main === module) {
	const sql = gerar();
	gerador.executar([[ARQ_SQL, sql], [ARQ_SQL_SAX, gerarSax(sql)]], 'scripts/sped_contrib_leiaute_sql.js');
}

module.exports = { gerar, gerarSax, ARQ_SQL, ARQ_SQL_SAX, ARQ_JSON };
