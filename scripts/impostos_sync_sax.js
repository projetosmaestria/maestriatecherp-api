#!/usr/bin/env node
/*
 * Vigia de sincronia SAX desktop -> Node (plano de impostos, docs/plano_calculo_impostos.md, seção 7.3).
 *
 * SAX e Node convivem: qualquer alteração fiscal no SAX precisa ser replicada em services/impostos/. Este script guarda uma
 * "impressão digital" (SHA-256 do texto normalizado) dos arquivos e rotinas do SAX que contêm cálculo de imposto e avisa
 * quando algum mudou desde a última sincronia.
 *
 *   node scripts/impostos_sync_sax.js              confere (código de saída 1 se algo mudou ou sumiu)
 *   node scripts/impostos_sync_sax.js --gravar     grava a nova linha de base (rode DEPOIS de replicar a mudança no Node)
 *   node scripts/impostos_sync_sax.js --lista      só lista o que é vigiado e o módulo do Node correspondente
 *
 * SOMENTE LEITURA no SAX. Fontes do SAX: variável SAX_FONTES ou <repo>/../sax/Forms And Units.
 * Linha de base: docs/impostos_sax_baseline.json (versionada junto do código do Node).
 * Normalização: lê em ISO-8859-1, troca CRLF por LF, apara espaços no fim das linhas e linhas vazias no fim — mudança só de
 * fim de linha ou de espaço não dispara aviso.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const SAX = process.env.SAX_FONTES || path.join(RAIZ, '..', 'sax', 'Forms And Units');
const SAX_RAIZ = path.join(SAX, '..');
const BASELINE = path.join(RAIZ, 'docs', 'impostos_sax_baseline.json');

// arquivo: caminho relativo a "Forms And Units". rotinas: vigia só essas (no = módulo do Node que as replica).
const VIGIADOS = [
	// --- Núcleo que o serviço /sax/imposto usa (fonte direta da conversão) ---
	{ arquivo: '_Shared/objetos/uImpostosPedido.pas', no: 'services/impostos/calculadora.js (calcularItem, calcularDocumento)', espelho: 'ServiceAPI/api-sax/Forms And Units/_Shared/objetos/uImpostosPedido.pas' },
	{ arquivo: '_Shared/uFuncoesRegrasImpostos.pas', no: 'services/impostos/regras/*.js e calculo/difal.js, calculo/icms_st.js' },
	{ arquivo: '_Shared/Classes/uCalculadoraIBSCBS.pas', no: 'services/impostos/calculo/ibs_cbs.js' },
	{ arquivo: '_Shared/entidade/uRegraIBSCBS.pas', no: 'services/impostos/regras/ibs_cbs.js' },
	{ arquivo: '_Shared/entidade/uSituacaoTributariaIBSCBS.pas', no: 'services/impostos/regras/ibs_cbs.js' },
	{ arquivo: '_Shared/entidade/uClassificacaoTributariaIBSCBS.pas', no: 'services/impostos/regras/ibs_cbs.js' },
	{ arquivo: 'VENDAS/entidades/uPedidoProduto.pas', rotinas: ['TPedidoProduto.CreateJSON'], no: 'services/impostos/entrada.js' },
	{ arquivo: '_Shared/Funcoes.pas', rotinas: ['RoundDec'], no: 'services/impostos/dinheiro.js' },
	{ arquivo: 'VENDAS/FuncoesVendas.pas', rotinas: ['getValorDIFAL', 'getValorUnitarioICMSSTUltimaNotaEntrada'], no: 'services/impostos/calculo/difal.js, calculo/pis_cofins.js' },
	// --- Telas e rotinas que calculam por conta própria (referência de paridade com a NF) ---
	{ arquivo: 'VENDAS/NF.pas', no: 'services/impostos/ (paridade com a tela de NF)', rotinas: [
		'TForm_NF.RecalcTributos', 'TForm_NF.getValorDIFAL', 'TForm_NF.getBaseCalculoICMSST', 'TForm_NF.getValorICMSST',
		'TForm_NF.calcularIBSCBS', 'TForm_NF.calcularIBSCBSServico', 'TForm_NF.totalizaIBSCBS', 'TForm_NF.totalizaIBSCBSServico',
		'TForm_NF.TotalizaServ', 'TForm_NF.DadosCliente', 'TForm_NF.DadosFornecedor'] },
	{ arquivo: 'VENDAS/CadOrcamentos.pas', no: 'services/impostos/ (paridade com a tela de orçamento)', rotinas: [
		'TCad_Orcamentos.RecalcTributos', 'TCad_Orcamentos.RecalcularNEW', 'TCad_Orcamentos.Recalcular_',
		'TCad_Orcamentos.calcularIBSCBSServicos', 'TCad_Orcamentos.totalizarIBSCBSServicos'] },
	{ arquivo: '_Shared/uFaturamentoUtils.pas', no: 'services/impostos/ (faturamento; a rotina é enorme: qualquer mudança nela pede revisão)', rotinas: ['TFaturamentoUtils.Faturar'] },
];

const normalizar = (texto) => texto.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '');
const sha = (texto) => crypto.createHash('sha256').update(normalizar(texto), 'utf8').digest('hex');

/** Trecho de uma rotina do nível 0 (depois de "implementation") até a próxima declaração do nível 0. */
function extrairRotina(texto, nome) {
	const impl = texto.search(/^implementation\b/im);
	const base = impl >= 0 ? texto.slice(impl) : texto;
	const esc = nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const ini = base.search(new RegExp(`^(procedure|function|constructor|destructor)[ \\t]+${esc}\\b`, 'im'));
	if (ini < 0) return null;
	const resto = base.slice(ini);
	const prox = resto.slice(1).search(/^(procedure|function|constructor|destructor)[ \t]+[A-Za-z_]/im);
	return prox < 0 ? resto : resto.slice(0, prox + 1);
}

function medir() {
	const medidas = {};
	for (const item of VIGIADOS) {
		const caminho = path.join(SAX, item.arquivo);
		if (!fs.existsSync(caminho)) { medidas[item.arquivo] = { erro: 'arquivo não encontrado' }; continue; }
		const texto = fs.readFileSync(caminho, 'latin1');
		if (!item.rotinas) {
			medidas[item.arquivo] = { hash: sha(texto), linhas: texto.split('\n').length };
			if (item.espelho) {
				const esp = path.join(SAX_RAIZ, item.espelho);
				medidas[item.arquivo].espelho_igual = fs.existsSync(esp) ? sha(fs.readFileSync(esp, 'latin1')) === medidas[item.arquivo].hash : null;
			}
		} else {
			const por = {};
			for (const r of item.rotinas) {
				const trecho = extrairRotina(texto, r);
				por[r] = trecho === null ? { erro: 'rotina não encontrada' } : { hash: sha(trecho), linhas: trecho.split('\n').length };
			}
			medidas[item.arquivo] = { rotinas: por };
		}
	}
	return medidas;
}

function comparar(atual, base) {
	const dif = [];
	for (const item of VIGIADOS) {
		const a = atual[item.arquivo]; const b = base[item.arquivo];
		if (a.erro) { dif.push({ item, motivo: a.erro }); continue; }
		if (!b) { dif.push({ item, motivo: 'novo na vigia (sem linha de base)' }); continue; }
		if (!item.rotinas) {
			if (a.hash !== b.hash) dif.push({ item, motivo: `alterado (${b.linhas} -> ${a.linhas} linhas)` });
			if (a.espelho_igual === false) dif.push({ item, motivo: 'a cópia em ServiceAPI/api-sax difere da principal' });
		} else {
			for (const [r, m] of Object.entries(a.rotinas)) {
				const o = (b.rotinas || {})[r];
				if (m.erro) dif.push({ item, motivo: `${r}: ${m.erro}` });
				else if (!o) dif.push({ item, motivo: `${r}: nova na vigia` });
				else if (m.hash !== o.hash) dif.push({ item, motivo: `${r}: alterada (${o.linhas} -> ${m.linhas} linhas)` });
			}
		}
	}
	return dif;
}

(function principal() {
	const arg = process.argv[2];
	if (arg === '--lista') {
		for (const i of VIGIADOS) console.log(`${i.arquivo}${i.rotinas ? ` [${i.rotinas.length} rotinas]` : ''}\n    -> ${i.no}`);
		return;
	}
	if (!fs.existsSync(SAX)) { console.error(`Fontes do SAX não encontradas em: ${SAX} (defina SAX_FONTES)`); process.exit(2); }
	const atual = medir();
	if (arg === '--gravar') {
		const erros = Object.entries(atual).filter(([, v]) => v.erro || Object.values(v.rotinas || {}).some((r) => r.erro));
		if (erros.length) { console.error('Há itens não encontrados; corrija a lista antes de gravar:', JSON.stringify(erros)); process.exit(2); }
		fs.writeFileSync(BASELINE, JSON.stringify({ gravado_em: new Date().toISOString().slice(0, 10), itens: atual }, null, 1) + '\n');
		console.log(`Linha de base gravada: ${path.relative(RAIZ, BASELINE)} (${VIGIADOS.length} arquivos vigiados).`);
		return;
	}
	if (!fs.existsSync(BASELINE)) { console.error('Sem linha de base. Rode com --gravar depois de conferir que o Node está sincronizado.'); process.exit(2); }
	const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
	const dif = comparar(atual, base.itens);
	if (!dif.length) { console.log(`SAX e Node em sincronia (linha de base de ${base.gravado_em}).`); return; }
	console.log(`ATENÇÃO: ${dif.length} mudança(s) no SAX desde ${base.gravado_em}. Replique no Node e depois rode --gravar:\n`);
	for (const d of dif) console.log(`- ${d.item.arquivo}: ${d.motivo}\n    replicar em: ${d.item.no}`);
	process.exit(1);
})();
