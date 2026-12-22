// Pagamentos de CBS no demo — pagamentos e recolhimentos que a Receita simulada (demo/receita_cbs_simulada.js, no ar com
// RECEITA_CBS_DADOS) informa, buscados pela própria API (POST /pagamento_cbs/buscar), um de cada situação:
//   - DARF do saldo do período (PCONT) do SAX pago e ligado pelo número, com o título baixado pela API ("Conciliado");
//   - PCONT pago fora do SAX ("Sem DARF no SAX");
//   - o DARF parcial substituído, pago com juros ("Valor diferente");
//   - dois DARFs do mês anterior com o mesmo valor e sem número ("A conferir");
//   - DARF das notas do fornecedor (RAD) com abatimento e título baixado ("Conciliado") e o de duas notas, com uma sem
//     abatimento ("Recolhido e não abatido");
//   - CBS de duas vendas recolhida pelo cliente: uma com o título a receber em aberto e outra já recebida.
// Depende de demo/dados/debitos_cbs.js e demo/dados/darf_cbs.js (rodam antes no gerar_dados.js).
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/pagamentos_cbs.js [--limpar]
const fs = require('fs');
const path = require('path');
const u = require('./util');
const { numeroDoCodigo } = require('../../services/fiscal/darf_cbs/regras');

const BASE = '11222333';
const CNPJ_EMPRESA = '11222333000181';
const DADOS = process.env.RECEITA_CBS_DADOS || path.join(process.env.TMPDIR || '/tmp', 'saxweb-demo', 'receita_cbs.json');
const MARCA_VENDA = 'Venda fictícia para Débitos de CBS';
const MARCA = 'Título fictício para os pagamentos de CBS';
const MOTIVO_DARF = 'DARF fictício do demo (pagamentos de CBS)';
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const mesAno = (iso) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const numeroFicticio = (n) => `0799${String(n).padStart(13, '0')}`;

async function limpar() {
	const T = u.T;
	if (!await u.existeTabela('principal', 'cbs_pagamento')) return;
	// Os DARFs que os pagamentos deixaram pagos voltam (o darf_cbs.js --limpar apaga os DARFs de vez)
	await u.sql(`UPDATE ${T('principal', 'cbs_darf')} D JOIN ${T('principal', 'cbs_pagamento')} P ON P.DARF_ID = D.ID
		SET D.SITUACAO = IF(D.VENCIMENTO < CURDATE(), 'VENCIDO', 'GERADO'), D.PAGO_RECEITA_EM = NULL WHERE P.CNPJ_BASE = ? AND D.SITUACAO = 'PAGO'`, [BASE]);
	await u.sql(`DELETE FROM ${T('principal', 'cbs_pagamento')} WHERE CNPJ_BASE = ?`, [BASE]);
	// O número do DARF volta a ser o da geração (o código de barras do simulador traz o número nas posições 20 a 36)
	for (const d of await u.sql(`SELECT ID, CODIGO_BARRAS FROM ${T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ? AND CODIGO_BARRAS <> ''`, [BASE])) {
		await u.sql(`UPDATE ${T('principal', 'cbs_darf')} SET NUMERO_DARF = ? WHERE ID = ?`, [numeroDoCodigo(d.CODIGO_BARRAS), d.ID]);
	}
	await u.sql(`DELETE FROM ${T('principal', 'cbs_pagamento_consulta')} WHERE CNPJ_BASE = ?`, [BASE]);
	await u.sql(`DELETE FROM ${T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ? AND MOTIVO_SUBSTITUICAO = ?`, [BASE, MOTIVO_DARF]);
	// O DARF de uma nota com abatimento: abateu o título fictício deste script (ou um que já foi apagado); e os que deram erro
	const rads = await u.sql(`SELECT DISTINCT D.ID, D.PAGAR_ID FROM ${T('principal', 'cbs_darf')} D JOIN ${T('principal', 'cbs_darf_documento')} X ON X.DARF_ID = D.ID
		LEFT JOIN ${T('financeiro', 'ct_pagar')} F ON F.CODIGO = X.ABATIDO_PAGAR_ID WHERE D.CNPJ_BASE = ? AND D.TIPO = 'ADQUIRENTE'
			AND ((X.ABATIDO_PAGAR_ID IS NOT NULL AND (F.CODIGO IS NULL OR F.HISTORICO = ?)) OR D.SITUACAO = 'ERRO')`, [BASE, MARCA]);
	for (const d of rads) {
		if (d.PAGAR_ID) await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO = ? AND VALOR_PAGO = 0`, [d.PAGAR_ID]).catch(() => {});
		await u.sql(`DELETE FROM ${T('principal', 'cbs_darf')} WHERE ID = ?`, [d.ID]);
	}
	await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE HISTORICO = ?`, [MARCA]).catch(() => {});
	await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE HISTORICO = ? AND VALOR_PAGO = 0`, [MARCA]).catch(() => {});
	let dados = {};
	try { dados = JSON.parse(fs.readFileSync(DADOS, 'utf8')); } catch (e) { return; }
	for (const k of ['pagamentos', 'recolhimentos']) if (dados[k]) delete dados[k][BASE];
	fs.writeFileSync(DADOS, JSON.stringify(dados));
}

/** Cadastro com o modelo de outro registro (as colunas que faltam vêm dele). */
async function clonar(banco, tabela, chave, modelo, campos) {
	const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND EXTRA NOT LIKE '%auto_increment%'`, [`${u.PREFIXO}_${banco}`, tabela])).map((x) => x.c);
	const valores = cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``));
	const params = cols.filter((c) => campos[c] !== undefined).map((c) => campos[c]);
	const r = await u.sql(`INSERT INTO ${u.T(banco, tabela)} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${valores.join(', ')} FROM ${u.T(banco, tabela)} WHERE ${chave} = ?`, [...params, modelo]);
	return r.insertId || campos[chave];
}

/** Baixa o título a pagar pela API (PIX na conta 4), como o usuário faz na tela. */
async function baixar(codigo, avisar) {
	const [t] = await u.sql(`SELECT VALOR - DESCONTO v FROM ${u.T('financeiro', 'ct_pagar')} WHERE CODIGO = ? AND VALOR_PAGO = 0`, [codigo]);
	if (!t) return false;
	const r = await u.api('POST', '/baixa_titulos', { tipo: 'P', data: u.dia(-2), titulos: [{ codigo }], historico: 'Pagamento do DARF da CBS (demo)', especie: 'D', conta: 4, valor: r2(t.v) }, { tolerar: true });
	if (!r) avisar(`Pagamentos de CBS: o título ${codigo} não foi baixado pela API (fica em aberto): ${u.falhas[u.falhas.length - 1] || ''}`);
	return !!r;
}

/** Dois DARFs do mês anterior com o mesmo valor e sem número (um vencido, outro gerado), para o "A conferir". */
async function darfsIguais(modelo, periodo) {
	const ids = [];
	for (const [situacao, vencimento] of [['VENCIDO', u.dia(-5)], ['GERADO', u.dia(10)]]) {
		ids.push(await clonar('principal', 'cbs_darf', 'ID', modelo, {
			SITUACAO: situacao, PERIODO: periodo, OPCAO: 'PAGAMENTO_TOTAL', VALOR_PEDIDO: 0, VENCIMENTO: vencimento, VALOR_PRINCIPAL: 312.5, VALOR_MULTA: 0, VALOR_JUROS: 0, VALOR_TOTAL: 312.5,
			NUMERO_DARF: null, PAGAR_ID: null, ANEXO_ID: null, SUBSTITUI_ID: null, PAGO_RECEITA_EM: null, ALERTA_EM: null, TIQUETE: null, MOTIVO_SUBSTITUICAO: MOTIVO_DARF, PDF: null,
		}));
	}
	return ids;
}

/** A Receita simulada precisa do crédito "a apropriar" da nota para gerar o DARF (como em demo/dados/darf_cbs.js). */
function completarCreditos(nota) {
	let atual = {};
	try { atual = JSON.parse(fs.readFileSync(DADOS, 'utf8')); } catch (e) { atual = {}; }
	const raiz = atual.creditos || atual;
	const periodos = raiz[BASE] || [];
	if (periodos.some((p) => (p.creditos || []).some((c) => c.chave === nota.chave))) return;
	periodos.push({ pa: 'demo', creditos: [{ chave: nota.chave, cbs: { apurado: nota.aApropriar, apropriacao: { aApropriar: nota.aApropriar } } }] });
	raiz[BASE] = periodos;
	fs.mkdirSync(path.dirname(DADOS), { recursive: true });
	fs.writeFileSync(DADOS, JSON.stringify(atual.creditos ? { ...atual, creditos: raiz } : raiz));
}

/** Recolhimento de uma nota (RAD) no formato da Receita. */
const itemRad = (seq, nota, valor, extra = {}) => ({ sequencial: seq, pa: mesAno(nota.emissao), vencimento: u.dia(3), chaveDFE: nota.chave, principal: r2(valor), multa: 0, juros: 0, total: r2(valor), ...extra });

async function esperarBusca(ids, avisar) {
	const pendentes = new Set(ids);
	for (let i = 0; i < 12 && pendentes.size; i += 1) {
		await new Promise((ok) => { setTimeout(ok, 5000); });
		for (const id of [...pendentes]) {
			const r = await u.api('POST', `/pagamento_cbs/buscar/${id}/verificar`, {}, { tolerar: true });
			if (r && ['CONCLUIDA', 'ERRO', 'EXPIRADA'].includes(r.situacao)) {
				pendentes.delete(id);
				if (r.situacao !== 'CONCLUIDA') avisar(`Pagamentos de CBS: a busca ${id} terminou em ${r.situacao} (${r.mensagem || ''})`);
			}
		}
	}
	if (pendentes.size) avisar(`Pagamentos de CBS: as buscas ${[...pendentes].join(', ')} não terminaram; a Receita simulada está no ar com RECEITA_CBS_DADOS=${DADOS}?`);
}

async function gerar(ctx) {
	const avisar = (t) => { if (ctx && ctx.avisos) ctx.avisos.push(t); else console.warn(t); return 0; };
	const T = u.T;
	if (!await u.existeTabela('principal', 'cbs_pagamento')) return avisar('Pagamentos de CBS: o banco demo não tem as tabelas (aplique scripts_banco/script_pagamentos_cbs.sql)');
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cbs_pagamento')} WHERE CNPJ_BASE = ?`, [BASE]);
	if (ja.qtd > 0) return avisar('Pagamentos de CBS: já existem no banco demo; use --limpar para gerar de novo');
	if (!ctx) await u.prepararApi();

	const darfs = await u.sql(`SELECT ID, TIPO, SITUACAO, NUMERO_DARF, VALOR_TOTAL, PAGAR_ID, DATE_FORMAT(PERIODO, '%Y-%m-%d') PERIODO, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') VENCIMENTO
		FROM ${T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ? ORDER BY ID`, [BASE]);
	const total = darfs.find((d) => d.TIPO === 'CONTRIBUINTE' && ['GERADO', 'VENCIDO'].includes(d.SITUACAO));
	const parcial = darfs.find((d) => d.TIPO === 'CONTRIBUINTE' && d.SITUACAO === 'SUBSTITUIDO');
	const radDuas = darfs.find((d) => d.TIPO === 'ADQUIRENTE' && ['GERADO', 'VENCIDO'].includes(d.SITUACAO));
	if (!total || !radDuas) return avisar('Pagamentos de CBS: faltam os DARFs do demo (rode demo/dados/darf_cbs.js --limpar antes, com a Receita simulada no ar)');
	if (!total.NUMERO_DARF) avisar('Pagamentos de CBS: o DARF do período não tem número (gerado antes do simulador novo?); a ligação fica pela comparação');

	const pagamentos = [];
	const recolhimentos = [];
	const arrecadacao = u.dia(-1);
	const pcont = (numero, pa, principal, extra = {}) => ({ numeroDARF: numero, tipo: 2, niContribuinte: CNPJ_EMPRESA,
		composicao: [{ sequencial: 1, pa, vencimento: extra.vencimento || u.dia(5), niContribuinte: CNPJ_EMPRESA, principal: r2(principal), multa: r2(extra.multa), juros: r2(extra.juros), total: r2(principal + (extra.multa || 0) + (extra.juros || 0)) }] });

	// 1. PCONT do SAX pago e ligado pelo número, com o título baixado
	if (total.PAGAR_ID) await baixar(total.PAGAR_ID, avisar);
	pagamentos.push({ dataArrecadacao: arrecadacao, pagamentos: [pcont(total.NUMERO_DARF || numeroFicticio(1), mesAno(total.PERIODO), total.VALOR_TOTAL, { vencimento: total.VENCIMENTO })] });
	// 2. PCONT pago fora do SAX (dois meses antes)
	pagamentos.push({ dataArrecadacao: u.dia(-40), pagamentos: [pcont(numeroFicticio(2), mesAno(u.dia(-65)), 87.4)] });
	// 3. O DARF parcial substituído, pago com juros
	if (parcial) pagamentos.push({ dataArrecadacao: u.dia(-3), pagamentos: [pcont(parcial.NUMERO_DARF || numeroFicticio(3), mesAno(parcial.PERIODO), r2(parcial.VALOR_TOTAL), { juros: 1.37, vencimento: parcial.VENCIMENTO })] });
	// 4. Dois DARFs iguais do mês anterior: "A conferir"
	const anterior = `${u.dia(-35).slice(0, 7)}-01`;
	await darfsIguais(total.ID, anterior);
	pagamentos.push({ dataArrecadacao: u.dia(-10), pagamentos: [pcont(numeroFicticio(4), mesAno(anterior), 312.5)] });

	// 5. RAD de duas notas (uma sem abatimento): ligado pela comparação, título baixado → "Recolhido e não abatido"
	const notasRad = await u.sql(`SELECT X.CHAVE chave, IFNULL(X.VALOR_INFORMADO, X.VALOR_ESTIMADO) valor, C.EMITENTE_DOC doc, DATE_FORMAT(C.EMISSAO, '%Y-%m-%d') emissao
		FROM ${T('principal', 'cbs_darf_documento')} X LEFT JOIN ${T('principal', 'credito_ibscbs_documento')} C ON C.ID = X.CREDITO_DOCUMENTO_ID WHERE X.DARF_ID = ? ORDER BY X.ID`, [radDuas.ID]);
	if (radDuas.PAGAR_ID) await baixar(radDuas.PAGAR_ID, avisar);
	recolhimentos.push({ dataArrecadacao: arrecadacao, pagamentos: [{ numeroDARF: numeroFicticio(5), tipo: 1, niAdquirente: CNPJ_EMPRESA,
		composicao: notasRad.map((n, i) => itemRad(i + 1, { ...n, emissao: n.emissao || u.dia(-10) }, n.valor, { niFornecedor: String(n.doc || '').replace(/\D/g, '') })) }] });

	// 6. RAD de uma nota com o título do fornecedor aberto, abatido ao gerar e baixado → "Conciliado"
	const usadas = new Set(notasRad.map((n) => n.chave));
	const ids = (await u.sql(`SELECT ID FROM ${T('principal', 'credito_ibscbs_documento')} WHERE CNPJ_BASE = ? AND NOTA > 0`, [BASE])).map((x) => x.ID);
	const previa = ids.length ? await u.api('POST', '/darf_cbs/previa_notas', { ids }, { tolerar: true }) : null;
	const livre = ((previa && previa.notas) || []).filter((n) => n.aApropriar >= 10 && n.chave && !usadas.has(n.chave) && !n.darf_aberto).sort((a, b) => b.aApropriar - a.aApropriar)[0];
	if (livre) {
		completarCreditos(livre);
		const [nf] = await u.sql(`SELECT CODIGO, CODIGO_CLI_FOR FORNECEDOR, FILIAL FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?`, [livre.nota]);
		const [modelo] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_pagar')} WHERE VALOR_PAGO = 0 ORDER BY CODIGO LIMIT 1`);
		if (nf && modelo) {
			await clonar('financeiro', 'ct_pagar', 'CODIGO', modelo.CODIGO, {
				FORNECEDOR: nf.FORNECEDOR, FILIAL: nf.FILIAL, CHAVE_MVTO: nf.CODIGO, DOCUMENTO: `NF ${livre.numero}`, VALOR: 3150.4, DESCONTO: 0, VALOR_PAGO: 0, DATA_PGTO: '0000-00-00',
				VENCIMENTO: u.dia(25), DATA_LANCAMENTO: livre.emissao, HISTORICO: MARCA, PARCELA: 1, AGRUP_DESTINO: 0, CENTRO_CUSTO: 13, DEPART: 0, TIPO_PAGAMENTO: 2,
			});
		}
		const rad = await u.api('POST', '/darf_cbs', { tipo: 'ADQUIRENTE', ids: [livre.id], opcao: 'PAGAMENTO_TOTAL', abater: true, criar_titulo: true, filial: 1 }, { tolerar: true });
		let gerado = null;
		for (let i = 0; rad && i < 12; i += 1) {
			await new Promise((ok) => { setTimeout(ok, 5000); });
			const r = await u.api('POST', `/darf_cbs/${rad.id}/verificar`, {});
			if (['GERADO', 'ERRO'].includes(r.situacao)) { gerado = r.situacao === 'GERADO' ? r.darf : null; break; }
		}
		if (gerado) {
			const [d] = await u.sql(`SELECT NUMERO_DARF, PAGAR_ID, VALOR_TOTAL FROM ${T('principal', 'cbs_darf')} WHERE ID = ?`, [rad.id]);
			if (d.PAGAR_ID) await baixar(d.PAGAR_ID, avisar);
			recolhimentos.push({ dataArrecadacao: arrecadacao, pagamentos: [{ numeroDARF: d.NUMERO_DARF || numeroFicticio(6), tipo: 1, niAdquirente: CNPJ_EMPRESA,
				composicao: [itemRad(1, { chave: livre.chave, emissao: livre.emissao || u.dia(-10) }, d.VALOR_TOTAL, { niFornecedor: String(livre.fornecedor_doc || '').replace(/\D/g, '') })] }] });
		} else avisar('Pagamentos de CBS: o DARF de uma nota com abatimento não foi gerado');
	} else avisar('Pagamentos de CBS: nenhuma nota livre para o DARF com abatimento (rode demo/dados/creditos_ibscbs.js antes)');

	// 7 e 8. CBS de duas vendas recolhida pelo cliente: título a receber em aberto e já recebido
	const vendas = await u.sql(`SELECT N.CODIGO nota, N.CHAVE_NFE chave, N.FILIAL filial, N.CODIGO_CLI_FOR cliente, N.TOTAL_NF valor, DATE_FORMAT(N.DATA_EMISSAO, '%Y-%m-%d') emissao, D.DESTINATARIO_DOC doc, D.DESTACADO_CBS cbs
		FROM ${T('principal', 'cad_nf')} N JOIN ${T('principal', 'debito_cbs_documento')} D ON D.CHAVE = N.CHAVE_NFE
		WHERE N.OBSERVACOES = ? AND N.CLI_FOR = 'C' AND N.CANCELADA = 'N' AND N.CHAVE_NFE <> '' AND SUBSTRING(N.CHAVE_NFE, 21, 2) = '55' AND LENGTH(D.DESTINATARIO_DOC) >= 11 AND D.DESTACADO_CBS > 0
		ORDER BY N.CODIGO`, [MARCA_VENDA]);
	const escolhidas = [];
	for (const v of vendas) if (!escolhidas.some((e) => e.cliente === v.cliente) && escolhidas.length < 2) escolhidas.push(v);
	const [modeloReceb] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'ct_receb')} ORDER BY CODIGO LIMIT 1`);
	escolhidas.forEach((v, i) => { v.recebido = i === 1; });
	for (const v of escolhidas) {
		if (modeloReceb) {
			await clonar('financeiro', 'ct_receb', 'CODIGO', modeloReceb.CODIGO, {
				CLIENTE: v.cliente, FILIAL: v.filial, CHAVE_MVTO: v.nota, DOCUMENTO: `NF ${v.nota}`, VALOR: r2(v.valor), DESCONTO: 0, PARCELA: 1, HISTORICO: MARCA,
				VALOR_PAGO: v.recebido ? r2(v.valor - v.cbs) : 0, DATA_PGTO: v.recebido ? u.dia(-2) : '0000-00-00', VENCIMENTO: u.dia(v.recebido ? -2 : 20), DATA_LANCAMENTO: v.emissao,
			});
		}
		pagamentos.push({ dataArrecadacao: u.dia(-4), pagamentos: [{ numeroDARF: numeroFicticio(7 + escolhidas.indexOf(v)), tipo: 1, niAdquirente: v.doc,
			composicao: [itemRad(1, v, v.cbs, { niContribuinte: CNPJ_EMPRESA })] }] });
	}
	if (escolhidas.length < 2) avisar('Pagamentos de CBS: faltam vendas com CBS para o recolhimento pelo cliente (rode demo/dados/debitos_cbs.js antes)');

	// Arquivo da Receita simulada e a busca pela própria API
	let dados = {};
	try { dados = JSON.parse(fs.readFileSync(DADOS, 'utf8')); } catch (e) { dados = {}; }
	dados.pagamentos = { ...(dados.pagamentos || {}), [BASE]: pagamentos };
	dados.recolhimentos = { ...(dados.recolhimentos || {}), [BASE]: recolhimentos };
	fs.mkdirSync(path.dirname(DADOS), { recursive: true });
	fs.writeFileSync(DADOS, JSON.stringify(dados));
	const busca = await u.api('POST', '/pagamento_cbs/buscar', { base: BASE });
	(busca.erros || []).forEach((e) => avisar(`Pagamentos de CBS: busca de ${e.api} recusada (${e.mensagem})`));
	await esperarBusca((busca.buscas || []).map((b) => b.id), avisar);

	const r = await u.api('GET', '/pagamento_cbs?limit=50');
	if (ctx && ctx.contagem) ctx.contagem['Pagamentos de CBS'] = r.total;
	else console.log('Pagamentos de CBS:', r.total, r.data.map((p) => `${p.id} ${p.origem} ${p.numero_darf} ${p.total} ${p.situacao}${p.darf_id ? ` (DARF ${p.darf_id})` : ''}`));
	return r.total;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) { await limpar(); console.log('Pagamentos de CBS: dados do demo apagados'); }
			await gerar(null);
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
