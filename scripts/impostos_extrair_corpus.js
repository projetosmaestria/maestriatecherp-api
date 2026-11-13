#!/usr/bin/env node
/*
 * Fase 0 do plano de impostos (docs/plano_calculo_impostos.md): extrai o CORPUS de casos de teste a partir de documentos
 * REAIS já gravados pelo SAX desktop (mvto_produtos = entrada e regra aplicada; mvto_tributos = valores esperados).
 *
 *   node scripts/impostos_extrair_corpus.js <prefixo> [<prefixo> ...] [--por-grupo=6] [--entrada-todas]
 *
 * SOMENTE LEITURA: só emite SELECT (nenhum INSERT/UPDATE/DELETE/DDL). Conecta com DB_HOST/DB_USER/DB_PASSWORD do .env
 * (use DB_LOCAL_HOST/DB_HOST apontando para o servidor de TESTE) e grava em test/impostos/golden/:
 *   - <alias>.json            casos de um cliente (versionado). Sem nome, CNPJ/CPF, código de cliente ou de produto.
 *   - _mapa_local.json        alias -> prefixo real (NÃO versionar; está no .gitignore).
 *
 * Os valores esperados vêm da tela de NF/faturamento do desktop (RecalcTributos / uFaturamentoUtils) e têm 2 casas; o
 * serviço /sax/imposto (que o Node substitui) devolve até 4 casas. Compare em 2 casas e classifique as diferenças
 * (docs/plano_calculo_impostos_anexo_d.md, D.8).
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const SAIDA = path.join(__dirname, '..', 'test', 'impostos', 'golden');

// Cenários fiscais (condições sobre mvto_produtos p). Cada item entra nos grupos em que se encaixa.
const GRUPOS = {
	icms_basico: "p.ALIQ_ICMS>0 AND p.ALIQ_SUBST=0 AND p.DIFER=0 AND p.INCI_ICMS=100 AND p.ALIQ_COFINS>0 AND (p.CST_IPI='' OR p.ALIQ_VAL_IPI=0)",
	diferimento: 'p.DIFER>0 AND p.ALIQ_ICMS>0',
	base_reduzida: 'p.INCI_ICMS>0 AND p.INCI_ICMS<100',
	st_mva: 'p.ALIQ_SUBST>0 AND p.PAUTA_SUBST=0 AND p.ALIQ_SUBTR=0',
	st_pauta: 'p.ALIQ_SUBST>0 AND p.PAUTA_SUBST>0',
	st_subtracao: 'p.ALIQ_SUBST>0 AND p.ALIQ_SUBTR>0',
	ipi_aliquota: "p.CST_IPI<>'' AND p.TIPO_TRIBUT_IPI='A' AND p.ALIQ_VAL_IPI>0",
	ipi_valor: "p.TIPO_TRIBUT_IPI='V' AND p.ALIQ_VAL_IPI>0",
	ipi_lei400: "p.LEI_400_IPI='S'",
	ipi_com_st: "p.ALIQ_SUBST>0 AND p.CST_IPI<>'' AND p.ALIQ_VAL_IPI>0",
	difal: "p.CALCULAR_ALIQUOTA_DIFAL='S'",
	difal_dupla: "p.BASE_CALCULO_ALIQUOTA_DIFAL='DUPLA'",
	fcp: 'p.REGRA_FCP>0',
	pis_cofins_incidencia: '(p.INCIDENCIA_PIS<>0 OR p.INCIDENCIA_COFINS<>0)',
	desconto: 'p.VALOR_DESCONTO>0 AND p.ALIQ_ICMS>0',
	frete_seguro_outras: '(p.FRETE>0 OR p.SEGURO>0 OR p.OUTRAS_DESP>0) AND p.ALIQ_ICMS>0',
	sem_imposto: 'p.ALIQ_ICMS=0 AND p.ALIQ_COFINS=0 AND p.ALIQ_PIS=0',
};

// Colunas de mvto_produtos que alimentam o cálculo (entrada + regra aplicada na época)
const COLS_ITEM = [
	'QUANTIDADE', 'FATOR_QTDE', 'FATOR_VAL', 'VALOR_UNITARIO', 'VALOR_DESCONTO', 'TOTAL', 'FRETE', 'SEGURO', 'OUTRAS_DESP',
	'REGRA_IPI', 'CST_IPI', 'TIPO_TRIBUT_IPI', 'ALIQ_VAL_IPI', 'FRETE_IPI', 'LEI_400_IPI', 'INC_LEI_400_IPI', 'SUBTRAI_DESCONTO_BASE_IPI',
	'REGRA_ICMS', 'CST', 'ALIQ_ICMS', 'REC_ICMS', 'INCI_ICMS', 'DIFER', 'ALIQ_SUBST', 'INCID_SUBST', 'MARG_SUBST', 'APLIC_MVA', 'ALIQ_SUBTR', 'INCID_SUBTR',
	'PAUTA_SUBST', 'SOMAR_TOTAL_IPI_BASE_ICMSST', 'SOMAR_IPI_BASE_ICMS_PRESUMIDO', 'CALCULAR_ALIQUOTA_DIFAL', 'ALIQUOTA_DIFAL', 'INCIDENCIA_DIFAL',
	'BASE_CALCULO_ALIQUOTA_DIFAL', 'BASE_CALCULO_ALIQUOTA_ICMSST', 'SOMAR_FCP_BASE_CALCULO_ICMSST', 'USAR_DESONERACAO_ICMS',
	// Opções da regra de ICMS que a TELA usa na base e que o serviço /sax/imposto ignora (Anexo D, D.8 item 6)
	'SOMA_FRETE_BASE_ICMS', 'SUBTRAIR_DESCONTO_BASE_ICMS', 'SOMA_PIS_BASE_ICMS', 'SOMA_COFINS_BASE_ICMS', 'SOMA_II_BASE_ICMS', 'CALCULO_IMPORTACAO_BASE_ICMS',
	'REGRA_COFINS', 'ALIQ_COFINS', 'ALIQ_PIS', 'INCIDENCIA_PIS', 'INCIDENCIA_COFINS', 'FRETE_COFINS', 'INCIDENCIA_IPI_PIS', 'INCIDENCIA_IPI_COFINS',
	'SUBTRAIR_ICMSST_BASE_COFINS', 'SUBTRAIR_ICMSST_BASE_PIS', 'REGRA_FCP', 'ALIQ_FCP', 'CFOP',
];
// Valores esperados (gravados pelo desktop)
const COLS_ESPERADO = ['BASE_IPI', 'VALOR_IPI', 'BASE_ICMS', 'VALOR_ICMS', 'VALOR_REC_ICMS', 'BASE_SUBST', 'VALOR_SUBST', 'BASE_PIS', 'VALOR_PIS', 'BASE_COFINS', 'VALOR_COFINS', 'BASE_FCP', 'VALOR_FCP'];

const so = (sql) => { if (!/^\s*select\b/i.test(sql)) throw new Error('somente SELECT'); return sql; };
const minusculas = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));

async function extrair(conn, prefixo, alias, porGrupo, todasEntradas) {
	const P = `\`${prefixo}_principal\``;
	const U = `\`${prefixo}_publico\``;
	const q = async (sql, p = []) => (await conn.query(so(sql), p))[0];

	// Entrada: por padrão só entram itens cuja TRANSAÇÃO é de saída ou é de entrada que RECALCULA pelas regras
	// (VALIDAR_REGRAS_*_XML_ENTRADA = 'S'). Nota de entrada importada de XML traz os valores do fornecedor e não serve de
	// gabarito (docs/plano_calculo_impostos_fase0_resultado.md, 3.2). O filtro olha a transação, não o tipo do movimento.
	const SEM_ENTRADA_DE_XML = `AND NOT EXISTS (SELECT 1 FROM ${P}.cad_nf nn JOIN ${P}.transacoes tt ON tt.FILIAL=nn.FILIAL AND tt.CODIGO=nn.TRANSACAO
	   WHERE nn.CODIGO=p.CHAVE_MVTO AND tt.ENT_SAI='E' AND NOT (tt.TRIBUT='S' AND (tt.VALIDAR_REGRAS_IPI_XML_ENTRADA='S' OR tt.VALIDAR_REGRAS_ICMS_XML_ENTRADA='S' OR tt.VALIDA_REGRA_PIS_COFINS_XML_ENT='S')))`;
	const escolhidos = new Map(); // "chave:item" -> { grupos:Set, ent_sai }
	for (const ent of ['S', 'E', 'X']) {
		for (const [grupo, cond] of Object.entries(GRUPOS)) {
			const linhas = await q(
				`SELECT p.CHAVE_MVTO c, p.ITEM i FROM ${P}.mvto_produtos p
				  JOIN ${P}.mvto_tributos t ON t.CHAVE_MVTO=p.CHAVE_MVTO AND t.ITEM=p.ITEM AND t.PROD_SERV='P'
				  WHERE p.ENT_SAI=? AND p.CANCELADA='N' AND p.TOTAL>0 AND (${cond}) ${todasEntradas ? '' : SEM_ENTRADA_DE_XML}
				  ORDER BY p.CHAVE_MVTO DESC, p.ITEM LIMIT ?`, [ent, porGrupo]);
			for (const l of linhas) {
				const k = `${l.c}:${l.i}`;
				if (!escolhidos.has(k)) escolhidos.set(k, { chave: l.c, item: l.i, grupos: new Set(), ent_sai: ent });
				escolhidos.get(k).grupos.add(grupo);
			}
		}
	}
	console.log(`${alias}: ${escolhidos.size} itens escolhidos`);

	const cacheDoc = new Map(); const cacheEmp = new Map(); const cacheTrans = new Map(); const cacheDest = new Map(); const cacheRegra = new Map();
	const casos = [];
	for (const e of escolhidos.values()) {
		const [it] = await q(`SELECT ${COLS_ITEM.map((c) => `p.${c}`).join(',')}, p.PRODUTO FROM ${P}.mvto_produtos p WHERE p.CHAVE_MVTO=? AND p.ITEM=?`, [e.chave, e.item]);
		const [tr] = await q(`SELECT ${COLS_ESPERADO.map((c) => `t.${c}`).join(',')} FROM ${P}.mvto_tributos t WHERE t.CHAVE_MVTO=? AND t.ITEM=? AND t.PROD_SERV='P' LIMIT 1`, [e.chave, e.item]);
		const [dif] = await q(`SELECT VALOR_DIFAL FROM ${P}.mvto_produtos WHERE CHAVE_MVTO=? AND ITEM=?`, [e.chave, e.item]);

		if (!cacheDoc.has(e.chave)) {
			const [nf] = await q(`SELECT FILIAL,TRANSACAO,CLI_FOR,CODIGO_CLI_FOR,ESTADO_CLI_FOR,INDICADOR_PRESENCA,FRETE,DATA_EMISSAO,SOMAR_OUTRAS_DESPESAS_BASE_ICMS,PARA_CONSUMO FROM ${P}.cad_nf WHERE CODIGO=? LIMIT 1`, [e.chave]);
			cacheDoc.set(e.chave, nf || null);
		}
		const nf = cacheDoc.get(e.chave);
		if (!nf) continue;

		const kEmp = nf.FILIAL;
		if (!cacheEmp.has(kEmp)) cacheEmp.set(kEmp, (await q(`SELECT ESTADO,REGIME_TRIBUT,ATIV_EMPR,TIPO_DESC_TRIBUT,SUFRAMA FROM ${P}.empresas WHERE FILIAL=? LIMIT 1`, [kEmp]))[0] || {});
		const kTr = `${nf.FILIAL}:${nf.TRANSACAO}`;
		if (!cacheTrans.has(kTr)) cacheTrans.set(kTr, (await q(`SELECT ENT_SAI,TIPO,TRIBUT,VALIDAR_REGRAS_IPI_XML_ENTRADA,VALIDAR_REGRAS_ICMS_XML_ENTRADA,VALIDA_REGRA_PIS_COFINS_XML_ENT FROM ${P}.transacoes WHERE FILIAL=? AND CODIGO=? LIMIT 1`, [nf.FILIAL, nf.TRANSACAO]))[0] || {});
		const kDest = `${nf.CLI_FOR}:${nf.CODIGO_CLI_FOR}`;
		if (!cacheDest.has(kDest)) {
			const tab = nf.CLI_FOR === 'F' ? 'cad_forn' : 'cad_clie';
			const colConsumo = nf.CLI_FOR === 'F' ? "PARA_CONSUMO='S'" : "CONSUMIDOR_FINAL='S'";
			cacheDest.set(kDest, (await q(`SELECT ${colConsumo} AS consumidor_final, CONTRIB, REGIME_TRIBUT, ATIV_EMPR, SUFRAMA FROM ${U}.${tab} WHERE CODIGO=? LIMIT 1`, [nf.CODIGO_CLI_FOR]))[0] || {});
		}
		const emp = cacheEmp.get(kEmp); const trn = cacheTrans.get(kTr); const dst = cacheDest.get(kDest);

		// CTM da regra de ICMS (não é gravado no item): lido da regra atual
		const regraIcms = it.REGRA_ICMS;
		if (regraIcms && !cacheRegra.has(regraIcms)) cacheRegra.set(regraIcms, (await q(`SELECT CTM FROM ${U}.regras_icms WHERE CODIGO=? LIMIT 1`, [regraIcms]))[0] || {});

		casos.push({
			ref: `${alias}:${e.chave}:${e.item}`,
			grupos: [...e.grupos],
			documento: {
				ent_sai: trn.ENT_SAI || null, tipo_transacao: trn.TIPO || null, transacao_aplica_tributos: trn.TRIBUT === 'S',
				transacao_valida_regras_entrada: trn.VALIDAR_REGRAS_IPI_XML_ENTRADA === 'S' || trn.VALIDAR_REGRAS_ICMS_XML_ENTRADA === 'S' || trn.VALIDA_REGRA_PIS_COFINS_XML_ENT === 'S',
				indicador_presenca: nf.INDICADOR_PRESENCA, modalidade_frete: nf.FRETE, data_emissao: nf.DATA_EMISSAO,
				somar_outras_despesas_base_icms: nf.SOMAR_OUTRAS_DESPESAS_BASE_ICMS === 'S',
				nf_para_consumo: nf.PARA_CONSUMO === 'S', // consumo marcado NA NOTA (o cadastro do cliente pode ter mudado depois)
				emitente: { uf: emp.ESTADO, regime: emp.REGIME_TRIBUT, atividade: emp.ATIV_EMPR, tipo_desconto_tributos: emp.TIPO_DESC_TRIBUT, suframa: !!emp.SUFRAMA },
				destinatario: { tipo: nf.CLI_FOR, uf: nf.ESTADO_CLI_FOR, consumidor_final: !!dst.consumidor_final, contribuinte: dst.CONTRIB, regime: dst.REGIME_TRIBUT, atividade: dst.ATIV_EMPR, suframa: !!dst.SUFRAMA },
			},
			item: minusculas(Object.fromEntries(COLS_ITEM.map((c) => [c, it[c]]))),
			regra_extra: { ctm: (cacheRegra.get(regraIcms) || {}).CTM || '' },
			esperado: { ...minusculas(tr || {}), valor_difal: dif ? dif.VALOR_DIFAL : null },
		});
	}
	return casos;
}

(async () => {
	const args = process.argv.slice(2);
	const porGrupo = Number((args.find((a) => a.startsWith('--por-grupo=')) || '--por-grupo=6').split('=')[1]);
	const todasEntradas = args.includes('--entrada-todas');
	const prefixos = args.filter((a) => !a.startsWith('--'));
	if (!prefixos.length) { console.error('uso: node scripts/impostos_extrair_corpus.js <prefixo> [...] [--por-grupo=6]'); process.exit(1); }
	fs.mkdirSync(SAIDA, { recursive: true });
	const arqMapa = path.join(SAIDA, '_mapa_local.json');
	const mapa = fs.existsSync(arqMapa) ? JSON.parse(fs.readFileSync(arqMapa, 'utf8')) : {};
	const conn = await mysql.createConnection({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, decimalNumbers: true, dateStrings: true, connectTimeout: 15000 });
	for (const prefixo of prefixos) {
		let alias = Object.keys(mapa).find((a) => mapa[a] === prefixo);
		if (!alias) { alias = `c${String(Object.keys(mapa).length + 1).padStart(2, '0')}`; mapa[alias] = prefixo; }
		const casos = await extrair(conn, prefixo, alias, porGrupo, todasEntradas);
		fs.writeFileSync(path.join(SAIDA, `${alias}.json`), JSON.stringify({ alias, gerado_em: new Date().toISOString().slice(0, 10), fonte: 'mvto_produtos/mvto_tributos gravados pelo SAX desktop', casos }, null, 1));
		console.log(`${alias}: ${casos.length} casos gravados`);
	}
	fs.writeFileSync(arqMapa, JSON.stringify(mapa, null, 1));
	await conn.end();
})().catch((e) => { console.error('ERRO:', e.code || e.message); process.exit(1); });
