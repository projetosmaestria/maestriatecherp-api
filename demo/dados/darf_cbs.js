// DARF da CBS no demo — o fornecedor "Receita Federal", a conta "CBS" do plano financeiro e os parâmetros da empresa
// (Empresas > Parâmetros da empresa > Contábil: DARF da CBS), mais DARFs gerados pela API contra a Receita simulada
// (demo/receita_cbs_simulada.js, que precisa estar no ar com RECEITA_CBS_DADOS):
//   - saldo do período (PCONT): um DARF parcial substituído pelo total ("Gerar de novo" com motivo), com título a pagar;
//   - notas do fornecedor (RAD): um DARF de duas notas "Aguardando o fornecedor", abatendo o título aberto de uma delas.
// Depende de demo/dados/creditos_ibscbs.js e demo/dados/debitos_cbs.js (rodam antes no gerar_dados.js).
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/darf_cbs.js [--limpar]
const fs = require('fs');
const path = require('path');
const u = require('./util');

const BASE = '11222333';
const DADOS = process.env.RECEITA_CBS_DADOS || path.join(process.env.TMPDIR || '/tmp', 'saxweb-demo', 'receita_cbs.json');
const RECEITA = { RAZAO_SOCIAL: 'Secretaria da Receita Federal do Brasil', NOME_FANTASIA: 'Receita Federal', CNPJ: '00.394.460/0058-87' };
const PLANO = 'CBS (Contribuição sobre Bens e Serviços)';
const MARCA_TITULO = 'Título fictício para o DARF da CBS';

async function limpar() {
	const T = u.T;
	if (!await u.existeTabela('principal', 'cbs_darf')) return;
	const darfs = await u.sql(`SELECT ID, PAGAR_ID, ANEXO_ID FROM ${T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ?`, [BASE]);
	for (const d of darfs) {
		if (d.ANEXO_ID) await u.sql(`DELETE FROM ${T('principal', 'anexo')} WHERE ID = ?`, [d.ANEXO_ID]).catch(() => {});
		if (d.PAGAR_ID) await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO = ? AND VALOR_PAGO = 0`, [d.PAGAR_ID]).catch(() => {});
	}
	await u.sql(`DELETE FROM ${T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ?`, [BASE]);
	await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE HISTORICO = ?`, [MARCA_TITULO]).catch(() => {});
}

/** Cadastro com o modelo de outro registro (as colunas que faltam vêm dele). */
async function clonar(banco, tabela, chave, modelo, campos) {
	const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND EXTRA NOT LIKE '%auto_increment%'`, [`${u.PREFIXO}_${banco}`, tabela])).map((x) => x.c);
	const valores = cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``));
	const params = cols.filter((c) => campos[c] !== undefined).map((c) => campos[c]);
	const r = await u.sql(`INSERT INTO ${u.T(banco, tabela)} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${valores.join(', ')} FROM ${u.T(banco, tabela)} WHERE ${chave} = ?`, [...params, modelo]);
	return r.insertId || campos[chave];
}

async function cadastros() {
	const T = u.T;
	let [forn] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE CNPJ = ?`, [RECEITA.CNPJ]);
	const fornecedor = forn ? forn.CODIGO : await clonar('publico', 'cad_forn', 'CODIGO', 1, { ...RECEITA, TELEFONE: '', CELULAR: '', email: '', ATIVO: 'S' });
	let [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE NOME = ?`, [PLANO]);
	if (!plano) {
		// Ao lado de "Simples Nacional" (40), com o próximo código contábil do mesmo grupo
		const [irmao] = await u.sql(`SELECT COD_CONTABIL c FROM ${T('principal', 'plano_financeiro')} WHERE CODIGO = 40`);
		const grupo = String(irmao.c).replace(/\.\d+$/, '');
		const [m] = await u.sql(`SELECT MAX(CAST(SUBSTRING_INDEX(COD_CONTABIL, '.', -1) AS UNSIGNED)) n FROM ${T('principal', 'plano_financeiro')} WHERE COD_CONTABIL LIKE ?`, [`${grupo}.%`]);
		plano = { CODIGO: await clonar('principal', 'plano_financeiro', 'CODIGO', 40, { NOME: PLANO, ATIVO: 'S', COD_CONTABIL: `${grupo}.${String(Number(m.n) + 1).padStart(3, '0')}`, SAXWEB_ID: null, IMPORTACAO_ID: null, RECEITA_ID: null, PROJURIS_ID: null }) };
	}
	const [centro] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'centro_custo')} WHERE NOME = 'Administrativo'`);
	const [forma] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE NOME = 'PIX'`);
	// Pela API (a tela Parâmetros da empresa), para conferir as listas
	await u.api('PUT', '/parametros_sistema/empresa/1', {
		darf_cbs_fornecedor: fornecedor, darf_cbs_plano_financeiro: plano.CODIGO, darf_cbs_centro_custo: centro ? centro.CODIGO : 0, darf_cbs_forma_pagamento: forma ? forma.CODIGO : 0,
	});
	return { fornecedor: Number(fornecedor) };
}

/** A Receita simulada precisa do crédito "a apropriar" das notas (os créditos podem ter sido gerados com outro arquivo). */
function completarCreditos(notas) {
	let atual = {};
	try { atual = JSON.parse(fs.readFileSync(DADOS, 'utf8')); } catch (e) { atual = {}; }
	const raiz = atual.creditos || atual;
	const periodos = raiz[BASE] || [];
	const existentes = new Set(periodos.flatMap((p) => (p.creditos || []).map((c) => c.chave)));
	const faltam = notas.filter((n) => !existentes.has(n.chave));
	if (!faltam.length) return;
	periodos.push({ pa: 'demo', creditos: faltam.map((n) => ({ chave: n.chave, cbs: { apurado: n.aApropriar, apropriacao: { aApropriar: n.aApropriar } } })) });
	raiz[BASE] = periodos;
	fs.mkdirSync(path.dirname(DADOS), { recursive: true });
	fs.writeFileSync(DADOS, JSON.stringify(atual.creditos ? { ...atual, creditos: raiz } : raiz));
}

async function esperar(id, avisar) {
	let r = {};
	for (let i = 0; i < 12; i += 1) {
		await new Promise((ok) => { setTimeout(ok, 5000); });
		r = await u.api('POST', `/darf_cbs/${id}/verificar`, {});
		if (['GERADO', 'ERRO'].includes(r.situacao)) break;
	}
	if (r.situacao !== 'GERADO') avisar(`DARF da CBS: o DARF ${id} não foi gerado (${r.situacao || '?'} ${r.mensagem || ''}); a Receita simulada está no ar com RECEITA_CBS_DADOS=${DADOS}?`);
	return r;
}

async function gerar(ctx) {
	const avisar = (t) => { if (ctx && ctx.avisos) ctx.avisos.push(t); else console.warn(t); return 0; };
	if (!await u.existeTabela('principal', 'cbs_darf')) return avisar('DARF da CBS: o banco demo não tem as tabelas (aplique scripts_banco/script_darf_cbs.sql)');
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'cbs_darf')} WHERE CNPJ_BASE = ?`, [BASE]);
	if (ja.qtd > 0) return avisar('DARF da CBS: já existem no banco demo; use --limpar para gerar de novo');
	if (!ctx) await u.prepararApi();
	const { fornecedor } = await cadastros();

	// Saldo do período (PCONT): parcial e depois o total, substituindo o primeiro
	const periodo = u.dia(0).slice(0, 7);
	const previa = await u.api('GET', `/darf_cbs/previa?base=${BASE}&periodo=${periodo}`);
	if (!(previa.saldo > 0)) return avisar('DARF da CBS: o período não tem saldo devedor (rode demo/dados/debitos_cbs.js antes)');
	const parcial = await u.api('POST', '/darf_cbs', { tipo: 'CONTRIBUINTE', base: BASE, periodo, opcao: 'PAGAMENTO_PARCIAL', valor: Math.round(previa.saldo * 50) / 100, conferido: true, filial: 1, criar_titulo: true });
	await esperar(parcial.id, avisar);
	const total = await u.api('POST', '/darf_cbs', { tipo: 'CONTRIBUINTE', base: BASE, periodo, opcao: 'PAGAMENTO_TOTAL', conferido: true, filial: 1, criar_titulo: true, substituir_id: parcial.id, motivo: 'O contador pediu o pagamento do saldo inteiro do mês' });
	await esperar(total.id, avisar);

	// Notas do fornecedor (RAD): as duas maiores "Aguardando o fornecedor", com um título aberto para abater
	const ids = (await u.sql(`SELECT ID FROM ${u.T('principal', 'credito_ibscbs_documento')} WHERE CNPJ_BASE = ? AND NOTA > 0`, [BASE])).map((x) => x.ID);
	const notas = (await u.api('POST', '/darf_cbs/previa_notas', { ids })).notas.filter((n) => n.aApropriar > 0 && n.chave).sort((a, b) => b.aApropriar - a.aApropriar).slice(0, 2);
	if (notas.length) {
		completarCreditos(notas);
		const [nf] = await u.sql(`SELECT CODIGO, CODIGO_CLI_FOR FORNECEDOR, FILIAL FROM ${u.T('principal', 'cad_nf')} WHERE CODIGO = ?`, [notas[0].nota]);
		const [abertos] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('financeiro', 'ct_pagar')} WHERE CHAVE_MVTO = ? AND VALOR_PAGO = 0`, [notas[0].nota]);
		if (nf && !abertos.qtd) {
			const [modelo] = await u.sql(`SELECT CODIGO FROM ${u.T('financeiro', 'ct_pagar')} WHERE VALOR_PAGO = 0 ORDER BY CODIGO LIMIT 1`);
			if (modelo) {
				await clonar('financeiro', 'ct_pagar', 'CODIGO', modelo.CODIGO, {
					FORNECEDOR: nf.FORNECEDOR, FILIAL: nf.FILIAL, CHAVE_MVTO: nf.CODIGO, DOCUMENTO: `NF ${notas[0].numero}`, VALOR: 4890.75, DESCONTO: 0, VALOR_PAGO: 0,
					DATA_PGTO: '0000-00-00', VENCIMENTO: u.dia(20), DATA_LANCAMENTO: notas[0].emissao, HISTORICO: MARCA_TITULO, PARCELA: 1, AGRUP_DESTINO: 0, CENTRO_CUSTO: 13, DEPART: 0, TIPO_PAGAMENTO: 2,
				});
			}
		}
		const rad = await u.api('POST', '/darf_cbs', { tipo: 'ADQUIRENTE', ids: notas.map((n) => n.id), opcao: 'PAGAMENTO_TOTAL', abater: true, criar_titulo: true, filial: 1 });
		await esperar(rad.id, avisar);
	} else avisar('DARF da CBS: nenhuma nota "Aguardando o fornecedor" (rode demo/dados/creditos_ibscbs.js antes)');

	const r = await u.api('GET', `/darf_cbs?limit=1`);
	if (ctx && ctx.contagem) ctx.contagem['DARF da CBS'] = r.total;
	else console.log('DARF da CBS:', r.total, 'fornecedor Receita', fornecedor);
	return r.total;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) { await limpar(); console.log('DARF da CBS: dados do demo apagados'); }
			await gerar(null);
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
