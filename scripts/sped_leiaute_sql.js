#!/usr/bin/env node
/*
 * Gera scripts_banco/script_sped_leiaute.sql a partir de services/sped_fiscal/leiaute/registros.json (semente versionada
 * do leiaute do SPED Fiscal, decisão 2 da etapa 2 em docs/sped_fiscal/motor.md).
 *
 *   node scripts/sped_leiaute_sql.js            grava o script
 *   node scripts/sped_leiaute_sql.js --conferir sai com erro se o script estiver diferente do JSON (teste/pipeline)
 *
 * O motor lê o leiaute do banco (sped_leiaute / sped_leiaute_versao); o JSON é a semente e a fonte dos testes.
 * Alterou o JSON (leiaute novo, correção de campo)? Rode este gerador e aplique o script nas bases.
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const ARQ_JSON = path.join(RAIZ, 'services/sped_fiscal/leiaute/registros.json');
const ARQ_SQL = path.join(RAIZ, 'scripts_banco/script_sped_leiaute.sql');
const VERSAO_BASE = '020'; // primeira versão carregada: campos sem "desde" valem a partir dela

const s = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`);
const num = (v) => (v === null || v === undefined ? 'NULL' : String(Number(v)));

function gerar(dados = JSON.parse(fs.readFileSync(ARQ_JSON, 'utf8'))) {
	const regs = dados.registros;
	const linhas = [];
	linhas.push(
		'-- ==============================================================================',
		'-- SPED Fiscal (EFD ICMS/IPI): leiaute por versão para o motor da API (etapa 2, parte 2a; 12/12/2026)',
		'-- Sem chamado: Refatoração: migração do Gerar SPED Fiscal para o MaestriaTech',
		'-- Banco Alvo: MySQL 5.6+ — substitua ${DB_PREFIX} pelo prefixo do cliente (ex.: engepad)',
		'--',
		'-- ARQUIVO GERADO por scripts/sped_leiaute_sql.js a partir de services/sped_fiscal/leiaute/registros.json:',
		'-- não edite à mão (altere o JSON e rode o gerador).',
		'--',
		'--   sped_leiaute_versao (principal, nova)  código da versão do leiaute (campo COD_VER do 0000) e vigência; o motor',
		'--                                          escolhe a versão pela data inicial do período',
		'--   sped_leiaute (principal, nova)         um registro por campo de cada registro do arquivo: bloco, nível, registro',
		'--                                          pai, ordem, campo, tipo (C/N), tamanho (fixo ou máximo), decimais,',
		'--                                          obrigatoriedade (O, OC, N; nas entradas e nas saídas quando o Guia separa)',
		'--                                          e as versões em que vale (inicial e final, final nula = em vigor)',
		'--',
		`-- Fontes: ${dados.fonte}.`,
		`-- Carga: ${regs.length} registros e ${regs.reduce((t, r) => t + r.campos.length, 0)} campos (blocos 0, B, C, D, E, G e K só abertura e`,
		'-- encerramento, H, 1 e 9; escopo da decisão 1). Os campos que só existem a partir do 021 levam COD_VER_INI 021.',
		'--',
		'-- Impacto no MaestriaTech desktop: nenhum (tabelas novas, lidas só pela API). Reexecutável: as versões são atualizadas e os',
		'-- campos dos registros deste script são apagados e gravados de novo (registros de outros scripts não mudam).',
		'-- ==============================================================================',
		'',
		'SET NAMES utf8;',
		'',
		'USE `${DB_PREFIX}_principal`;',
		'',
		'CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_leiaute_versao` (',
		"  `COD_VER` CHAR(3) NOT NULL COMMENT 'Codigo da versao do leiaute (campo COD_VER do registro 0000)',",
		"  `DT_INI` DATE NOT NULL COMMENT 'Inicio da vigencia (data inicial do periodo da escrituracao)',",
		"  `DT_FIN` DATE DEFAULT NULL COMMENT 'Fim da vigencia; nulo = em vigor',",
		"  `DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Ato que instituiu a versao',",
		'  PRIMARY KEY (`COD_VER`)',
		") ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal: versoes do leiaute e vigencia';",
		'',
	);
	for (const v of dados.versoes) {
		linhas.push(
			'INSERT INTO `${DB_PREFIX}_principal`.`sped_leiaute_versao` (`COD_VER`, `DT_INI`, `DT_FIN`, `DESCRICAO`)',
			`VALUES (${s(v.cod_ver)}, ${s(v.inicio)}, ${s(v.fim)}, ${s(v.ato)})`,
			'ON DUPLICATE KEY UPDATE `DT_INI` = VALUES(`DT_INI`), `DT_FIN` = VALUES(`DT_FIN`), `DESCRICAO` = VALUES(`DESCRICAO`);',
		);
	}
	linhas.push(
		'',
		'CREATE TABLE IF NOT EXISTS `${DB_PREFIX}_principal`.`sped_leiaute` (',
		'  `ID` INT(10) NOT NULL AUTO_INCREMENT,',
		"  `REG` CHAR(4) NOT NULL COMMENT 'Registro (ex.: 0150)',",
		"  `BLOCO` CHAR(1) NOT NULL COMMENT 'Bloco do registro (0, B, C, D, E, G, H, K, 1, 9)',",
		"  `NIVEL` TINYINT(1) NOT NULL COMMENT 'Nivel hierarquico do registro',",
		"  `REG_PAI` CHAR(4) DEFAULT NULL COMMENT 'Registro pai (nivel imediatamente acima)',",
		"  `ORDEM_REG` SMALLINT(5) NOT NULL COMMENT 'Ordem do registro no arquivo',",
		"  `REG_DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Nome do registro no Guia Pratico',",
		"  `CAMPO_NUM` TINYINT(3) NOT NULL COMMENT 'Ordem do campo no registro (01 = REG)',",
		"  `CAMPO` VARCHAR(40) NOT NULL COMMENT 'Nome do campo (sem acentos; nomes repetidos no Guia recebem sufixo)',",
		"  `DESCRICAO` VARCHAR(255) DEFAULT NULL COMMENT 'Descricao do campo no Guia Pratico',",
		"  `TIPO` CHAR(1) NOT NULL COMMENT 'C alfanumerico, N numerico',",
		"  `TAMANHO` SMALLINT(5) DEFAULT NULL COMMENT 'Tamanho maximo (ou exato se TAMANHO_FIXO = S); nulo = sem limite (C: 255)',",
		"  `TAMANHO_FIXO` CHAR(1) NOT NULL DEFAULT 'N' COMMENT 'S = o campo tem exatamente TAMANHO caracteres (asterisco no Guia)',",
		"  `DECIMAIS` TINYINT(2) DEFAULT NULL COMMENT 'Casas decimais (numerico); nulo = inteiro',",
		"  `OBRIGATORIO` VARCHAR(2) NOT NULL COMMENT 'O obrigatorio, OC se houver informacao, N nao informar (nas entradas, quando o Guia separa)',",
		"  `OBRIGATORIO_SAIDA` VARCHAR(2) DEFAULT NULL COMMENT 'Obrigatoriedade nas saidas, quando o Guia separa entradas e saidas',",
		"  `COD_VER_INI` CHAR(3) NOT NULL COMMENT 'Primeira versao do leiaute em que o campo existe',",
		"  `COD_VER_FIM` CHAR(3) DEFAULT NULL COMMENT 'Ultima versao em que o campo existe; nulo = em vigor',",
		'  PRIMARY KEY (`ID`),',
		'  UNIQUE KEY `UK_SPED_LEIAUTE` (`REG`, `CAMPO_NUM`, `COD_VER_INI`),',
		'  KEY `IX_SPED_LEIAUTE_VERSAO` (`COD_VER_INI`, `COD_VER_FIM`)',
		") ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='SPED Fiscal: campos de cada registro por versao do leiaute';",
		'',
		`DELETE FROM \`\${DB_PREFIX}_principal\`.\`sped_leiaute\` WHERE \`REG\` IN (${regs.map((r) => s(r.reg)).join(', ')});`,
		'',
	);
	const colunas = '(`REG`, `BLOCO`, `NIVEL`, `REG_PAI`, `ORDEM_REG`, `REG_DESCRICAO`, `CAMPO_NUM`, `CAMPO`, `DESCRICAO`, `TIPO`, `TAMANHO`, `TAMANHO_FIXO`, `DECIMAIS`, `OBRIGATORIO`, `OBRIGATORIO_SAIDA`, `COD_VER_INI`, `COD_VER_FIM`)';
	for (const r of regs) {
		const valores = r.campos.map((c) => `(${[s(r.reg), s(r.bloco), num(r.nivel), s(r.pai), num(r.ordem), s(r.descricao), num(c.n), s(c.campo), s(c.descricao),
			s(c.tipo), num(c.tam), s(c.fixo ? 'S' : 'N'), num(c.dec), s(c.obrig), s(c.obrig_saida), s(c.desde || VERSAO_BASE), s(c.ate || null)].join(', ')})`);
		linhas.push(`-- ${r.reg} ${r.descricao}`, `INSERT INTO \`\${DB_PREFIX}_principal\`.\`sped_leiaute\` ${colunas} VALUES`, `${valores.join(',\n')};`);
	}
	return `${linhas.join('\n')}\n`;
}

if (require.main === module) {
	const sql = gerar();
	if (process.argv.includes('--conferir')) {
		const atual = fs.existsSync(ARQ_SQL) ? fs.readFileSync(ARQ_SQL, 'utf8') : '';
		if (atual !== sql) {
			console.error('scripts_banco/script_sped_leiaute.sql está diferente do leiaute em JSON: rode node scripts/sped_leiaute_sql.js');
			process.exit(1);
		}
		console.log('script_sped_leiaute.sql em dia com o JSON');
	} else {
		fs.writeFileSync(ARQ_SQL, sql);
		console.log(`gravado ${path.relative(RAIZ, ARQ_SQL)}`);
	}
}

module.exports = { gerar, ARQ_SQL, ARQ_JSON };
