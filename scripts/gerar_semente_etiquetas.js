#!/usr/bin/env node
/*
 * Gera o bloco "<semente-modelos>" de scripts_banco/script_etiquetas.sql a partir de services/etiquetas/modelos_sistema.js
 * (os modelos prontos, iguais em todos os clientes). Cada modelo é validado antes (a mesma validação da API).
 *
 *   node scripts/gerar_semente_etiquetas.js            reescreve o bloco no script
 *   node scripts/gerar_semente_etiquetas.js --conferir sai com erro se o script estiver diferente (usado no teste)
 *
 * Reexecutável no banco: o modelo é incluído uma vez (pela CHAVE_SISTEMA); nas próximas execuções só o layout, a mídia,
 * o gabarito e a descrição são atualizados (quando mudaram). Nome já usado por um modelo do cliente na mesma origem:
 * o pronto entra com " (sistema)" no fim. Padrão: só quando a origem ainda não tem modelo padrão para todas as empresas.
 */
const fs = require('fs');
const path = require('path');
const { MODELOS } = require('../services/etiquetas/modelos_sistema');
const layout = require('../services/etiquetas/layout');

const ARQUIVO = path.join(__dirname, '..', 'scripts_banco', 'script_etiquetas.sql');
const INICIO = '-- <semente-modelos> (gerado por scripts/gerar_semente_etiquetas.js - não editar à mão)';
const FIM = '-- </semente-modelos>';

// Texto SQL entre aspas simples (com o modo padrão do MySQL, a barra invertida também escapa)
const q = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

function bloco() {
	const linhas = [INICIO];
	for (const m of MODELOS) {
		const { dados, problemas } = layout.validarModelo({ nome: m.nome, descricao: m.descricao, origem: m.origem, unidade: m.unidade, gabarito: m.gabarito, layout: m.layout });
		if (problemas.length) throw new Error(`Modelo pronto ${m.chave} inválido: ${problemas.join('; ')}`);
		const midia = q(JSON.stringify(dados.midia));
		const lay = q(JSON.stringify(dados.layout));
		linhas.push(`-- ${m.nome}`);
		linhas.push(`UPDATE \`etiqueta_modelo\` SET LAYOUT = ${lay}, MIDIA = ${midia}, GABARITO = ${q(m.gabarito)}, DESCRICAO = ${q(m.descricao)}, UNIDADE = ${q(m.unidade)}, ORIGEM = ${q(m.origem)}, SISTEMA = 'S', DATA_ALTERACAO = NOW()`
			+ ` WHERE CHAVE_SISTEMA = ${q(m.chave)} AND (LAYOUT <> ${lay} OR MIDIA <> ${midia} OR COALESCE(GABARITO, '') <> ${q(m.gabarito)} OR DESCRICAO <> ${q(m.descricao)} OR UNIDADE <> ${q(m.unidade)} OR SISTEMA <> 'S');`);
		linhas.push('INSERT INTO `etiqueta_modelo` (NOME, DESCRICAO, ORIGEM, UNIDADE, GABARITO, MIDIA, LAYOUT, PADRAO, SISTEMA, CHAVE_SISTEMA, ATIVO, DATA_CADASTRO, DATA_ALTERACAO)'
			+ ` SELECT IF(EXISTS (SELECT 1 FROM \`etiqueta_modelo\` n WHERE n.NOME = ${q(m.nome)} AND n.ORIGEM = ${q(m.origem)}), CONCAT(${q(m.nome)}, ' (sistema)'), ${q(m.nome)}),`
			+ ` ${q(m.descricao)}, ${q(m.origem)}, ${q(m.unidade)}, ${q(m.gabarito)}, ${midia}, ${lay},`
			+ ` ${m.padrao ? `IF(EXISTS (SELECT 1 FROM \`etiqueta_modelo\` p WHERE p.ORIGEM = ${q(m.origem)} AND p.PADRAO = 'S' AND p.FILIAL IS NULL), 'N', 'S')` : "'N'"},`
			+ ` 'S', ${q(m.chave)}, 'S', NOW(), NOW() FROM DUAL`
			+ ` WHERE NOT EXISTS (SELECT 1 FROM \`etiqueta_modelo\` s WHERE s.CHAVE_SISTEMA = ${q(m.chave)});`);
	}
	linhas.push(FIM);
	return linhas.join('\n');
}

function scriptComBloco(texto) {
	const i = texto.indexOf(INICIO);
	const f = texto.indexOf(FIM);
	if (i < 0 || f < i) throw new Error('Marcadores <semente-modelos> não encontrados em script_etiquetas.sql');
	return texto.slice(0, i) + bloco() + texto.slice(f + FIM.length);
}

if (require.main === module) {
	const atual = fs.readFileSync(ARQUIVO, 'utf8');
	const novo = scriptComBloco(atual);
	if (process.argv.includes('--conferir')) {
		if (novo !== atual) { console.error('script_etiquetas.sql está diferente de modelos_sistema.js: rode node scripts/gerar_semente_etiquetas.js'); process.exit(1); }
		console.log('Semente em dia.');
	} else {
		fs.writeFileSync(ARQUIVO, novo);
		console.log(`Semente gravada: ${MODELOS.length} modelos prontos.`);
	}
}

module.exports = { bloco, scriptComBloco, ARQUIVO };
