// Débitos de CBS no demo — vendas fictícias do mês emitidas pela empresa (NF-e, NFC-e, CT-e e NFS-e nacional, com a CBS
// de 2026: 0,9%), uma de cada situação da tela, com a Receita simulada (demo/receita_cbs_simulada.js, porta 3086):
//   confere (com pagamento e, na 2ª busca, quitada: histórico), valor diferente, valor diferente justificado, falta na
//   Receita, cancelada no SAX com débito, NFC-e de consumidor não identificado, inconsistência (excedente), suspensão,
//   sem XML, CT-e, NFS-e nacional, emitida hoje (ainda não consultado), uma que só a Receita tem e um ajuste da Receita.
// A leitura das notas, as duas buscas e a justificativa são feitas pela API demo.
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/debitos_cbs.js [--limpar]
const fs = require('fs');
const path = require('path');
const u = require('./util');

const BASE = '11222333';
const CNPJ_EMPRESA = '11222333000181';
const MARCA = 'Venda fictícia para Débitos de CBS';
const DADOS = process.env.RECEITA_CBS_DADOS || path.join(process.env.TMPDIR || '/tmp', 'saxweb-demo', 'receita_cbs.json');
const r2 = (v) => Math.round(v * 100) / 100;
const f2 = (v) => v.toFixed(2);

function chaveDe(cnpj, data, modelo, numero) {
	const c = `41${data.slice(2, 4)}${data.slice(5, 7)}${cnpj}${modelo}001${String(numero).padStart(9, '0')}1${String(numero * 7919).padStart(8, '0').slice(-8)}`;
	let soma = 0;
	[...c].reverse().forEach((d, i) => { soma += Number(d) * (2 + (i % 8)); });
	const resto = soma % 11;
	return c + (resto < 2 ? 0 : 11 - resto);
}
// NFS-e nacional (50 posições): município, ambiente, tipo de inscrição, CNPJ, número (13), ano e mês, código e DV
const chaveNfse = (data, numero) => `4115200${'1'}${'2'}${CNPJ_EMPRESA}${String(numero).padStart(13, '0')}${data.slice(2, 4)}${data.slice(5, 7)}${String(numero * 104729).padStart(9, '0').slice(-9)}7`;

/*
 * receita: o que a Receita tem do documento (null = nada); apurado = CBS do XML + ajuste; pago = parte extinta;
 * depois: a posição da 2ª busca (histórico). tipo: NFE, NFCE, CTE, NFSE.
 */
const DOCUMENTOS = [
	{ tipo: 'NFE', cliente: 31, dias: 12, itens: [[1, 'Cimento CP II-E 50 kg', 120, 42.9], [5, 'Tubo PVC 100 mm barra 6 m', 30, 81.5]], receita: { pago: 0.4 }, depois: { pago: 1 } },
	{ tipo: 'NFE', cliente: 28, dias: 11, itens: [[2, 'Tinta acrílica fosca 18 L', 18, 319]], receita: { ajuste: 14.2 } },
	{ tipo: 'NFE', cliente: 9009, dias: 10, itens: [[14, 'Cabo PP 2 x 2,5 mm² rolo 50 m', 12, 335]], receita: { ajuste: -8.6 }, justificar: 'Nota complementar de preço emitida no dia seguinte; a Receita juntou as duas' },
	{ tipo: 'NFE', cliente: 9093, dias: 1, itens: [[1, 'Cimento CP II-E 50 kg', 60, 42.9]], receita: null },
	{ tipo: 'NFE', cliente: 9025, dias: 9, cancelada: true, itens: [[5, 'Tubo PVC 100 mm barra 6 m', 40, 81.5]], receita: {} },
	{ tipo: 'NFCE', dias: 8, itens: [[2, 'Argamassa colante AC-I 20 kg', 10, 15.9]], receita: { pago: 1 } },
	{ tipo: 'NFCE', dias: 7, cliente: 9033, itens: [[14, 'Painel de LED 24 W', 6, 49.9]], receita: { excedente: 1.1 }, sax: 0.5 },
	{ tipo: 'NFE', cliente: 9040, dias: 6, itens: [[2, 'Tinta acrílica fosca 18 L', 25, 319]], receita: { suspenso: 1 } },
	{ tipo: 'NFE', cliente: 9048, dias: 5, semXml: true, itens: [[1, 'Cimento CP II-E 50 kg', 200, 42.9]], receita: {} },
	{ tipo: 'CTE', dias: 6, itens: [[null, 'Frete Maringá x Londrina', 1, 940]], receita: {} },
	{ tipo: 'NFSE', cliente: 31, dias: 4, itens: [[null, 'Instalação elétrica (mão de obra)', 1, 2600]], receita: { pago: 1 } },
	{ tipo: 'NFE', cliente: 28, dias: 0, itens: [[5, 'Tubo PVC 100 mm barra 6 m', 8, 81.5]], receita: null },
];
// Só na Receita: uma nota com o CNPJ da empresa que o SAX não emitiu e um ajuste (devolução recebida de um cliente)
const NAO_EMITIDA = { dias: 3, numero: 99871, valor: 4380 };
const AJUSTE = { dias: 5, numero: 2214, cnpj: '45987123000150', valor: 1230 };

async function limpar() {
	const T = (t) => u.T('principal', t);
	const notas = (await u.sql(`SELECT CODIGO FROM ${T('cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.CODIGO);
	if (notas.length) {
		const lista = notas.join(',');
		await u.sql(`DELETE I FROM ${T('mvto_produtos_ibscbs')} I JOIN ${T('mvto_produtos')} M ON M.CODIGO = I.MOVIMENTO_PRODUTO_ID WHERE M.TIPO = 'F' AND M.CHAVE_MVTO IN (${lista})`).catch(() => {});
		await u.sql(`DELETE FROM ${T('mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (${lista})`);
		await u.sql(`DELETE FROM ${T('xml_fatur')} WHERE FATUR IN (${lista})`);
		await u.sql(`DELETE FROM ${T('cad_nf')} WHERE CODIGO IN (${lista})`);
	}
	const ctes = (await u.sql(`SELECT ID_CTE FROM ${T('cad_cte')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.ID_CTE);
	if (ctes.length) {
		await u.sql(`DELETE FROM ${T('xml_cte')} WHERE LIG_ID_CTE IN (${ctes.join(',')}) AND XML_CTE LIKE '%${CNPJ_EMPRESA}%'`);
		await u.sql(`DELETE FROM ${T('cad_cte')} WHERE ID_CTE IN (${ctes.join(',')})`);
	}
	for (const t of ['debito_cbs_historico', 'debito_cbs_oficial', 'debito_cbs_documento', 'debito_cbs_consulta']) await u.sql(`DELETE FROM ${T(t)}`);
	gravarReceita(null);
}

const grupo = (i) => `<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>${f2(i.total)}</vBC><gIBSUF><pIBSUF>0.1000</pIBSUF><vIBSUF>${f2(i.ibs)}</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0.0000</pIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>${f2(i.ibs)}</vIBS><gCBS><pCBS>0.9000</pCBS><vCBS>${f2(i.cbs)}</vCBS></gCBS></gIBSCBS></IBSCBS>`;
const soma = (itens, c) => r2(itens.reduce((t, i) => t + i[c], 0));
const EMPRESA = `<emit><CNPJ>${CNPJ_EMPRESA}</CNPJ><xNome>Comercial Exemplo Ltda</xNome><CRT>3</CRT></emit>`;

function xmlNFe({ chave, numero, data, modelo, dest, itens }) {
	const destino = dest ? `<dest>${dest.doc.length === 11 ? `<CPF>${dest.doc}</CPF>` : `<CNPJ>${dest.doc}</CNPJ>`}<xNome>${dest.nome}</xNome></dest>` : '';
	return `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe versao="4.00" Id="NFe${chave}"><ide><cUF>41</cUF><natOp>Venda de mercadoria</natOp><mod>${modelo}</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>${data}T10:00:00-03:00</dhEmi><tpNF>1</tpNF><finNFe>1</finNFe></ide>${EMPRESA}${destino}
${itens.map((i, n) => `<det nItem="${n + 1}"><prod><cProd>${i.produto}</cProd><xProd>${i.nome}</xProd><qCom>${i.qtd}</qCom><vUnCom>${i.unitario}</vUnCom><vProd>${f2(i.total)}</vProd></prod><imposto>${grupo(i)}</imposto></det>`).join('')}
<total><ICMSTot><vProd>${f2(soma(itens, 'total'))}</vProd><vNF>${f2(soma(itens, 'total'))}</vNF></ICMSTot><IBSCBSTot><vBCIBSCBS>${f2(soma(itens, 'total'))}</vBCIBSCBS><gIBS><gIBSUF><vIBSUF>${f2(soma(itens, 'ibs'))}</vIBSUF></gIBSUF><vIBS>${f2(soma(itens, 'ibs'))}</vIBS></gIBS><gCBS><vCBS>${f2(soma(itens, 'cbs'))}</vCBS></gCBS></IBSCBSTot></total></infNFe></NFe><protNFe><infProt><chNFe>${chave}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}
const xmlCTe = ({ chave, numero, data, itens: [i] }) => `<?xml version="1.0" encoding="UTF-8"?><cteProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/cte"><CTe><infCte versao="4.00" Id="CTe${chave}"><ide><mod>57</mod><serie>1</serie><nCT>${numero}</nCT><dhEmi>${data}T08:00:00-03:00</dhEmi><toma3><toma>0</toma></toma3></ide>${EMPRESA}
<rem><CNPJ>33151822000122</CNPJ><xNome>Distribuidora Exemplo Norte Ltda</xNome></rem><dest><CNPJ>49831416000140</CNPJ><xNome>Construtora Fictícia Sul Ltda</xNome></dest><vPrest><vTPrest>${f2(i.total)}</vTPrest></vPrest><imp>${grupo(i)}</imp></infCte></CTe></cteProc>`;
const xmlNfse = ({ chave, numero, data, dest, itens: [i] }) => `<?xml version="1.0" encoding="UTF-8"?><NFSe versao="1.00" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${chave}"><nNFSe>${numero}</nNFSe><emit><CNPJ>${CNPJ_EMPRESA}</CNPJ></emit><valores><vLiq>${f2(i.total)}</vLiq></valores>
<DPS><infDPS><dhEmi>${data}T09:00:00-03:00</dhEmi><serie>900</serie><toma><CPF>${dest.doc}</CPF><xNome>${dest.nome}</xNome></toma><serv><cServ><xDescServ>${i.nome}</xDescServ></cServ></serv></infDPS></DPS>
<IBSCBS><valores><vBC>${f2(i.total)}</vBC></valores><totCIBS><vTotNF>${f2(r2(i.total + i.cbs + i.ibs))}</vTotNF><gIBS><vIBSTot>${f2(i.ibs)}</vIBSTot></gIBS><gCBS><vCBS>${f2(i.cbs)}</vCBS></gCBS></totCIBS></IBSCBS></infNFSe></NFSe>`;

/** Grava a parte dos débitos no arquivo da Receita simulada, sem tirar a dos créditos. */
function gravarReceita(debitos) {
	let atual = {};
	try { atual = JSON.parse(fs.readFileSync(DADOS, 'utf8')); } catch (e) { atual = {}; }
	const creditos = atual.creditos || Object.fromEntries(Object.entries(atual).filter(([k]) => k !== 'debitos'));
	fs.mkdirSync(path.dirname(DADOS), { recursive: true });
	fs.writeFileSync(DADOS, JSON.stringify({ ...creditos, ...(debitos ? { debitos: { [BASE]: debitos } } : {}) }));
}

async function gravarDocumento(d) {
	const T = (t) => u.T('principal', t);
	const total = soma(d.itens, 'total');
	if (d.tipo === 'CTE') {
		const r = await u.sql(`INSERT INTO ${T('cad_cte')} SET LIG_ID_FILIAL = 1, LIG_ID_SERIE = 1, NUMERO_CTE = ?, CHAVE_CTE = ?, DATA_EMISSAO = ?, TOTAL_PRESTACAO_SERVICO = ?, CANCELADA = 'N', OBSERVACOES = ?`,
			[d.numero, d.chave, d.data, total, MARCA]);
		await u.sql(`INSERT INTO ${T('xml_cte')} SET LIG_ID_CTE = ?, XML_CTE = ?, DATA_CADASTRO = ?`, [r.insertId, xmlCTe(d), d.data]);
		return r.insertId;
	}
	const nfse = d.tipo === 'NFSE';
	const r = await u.sql(`INSERT INTO ${T('cad_nf')} SET FILIAL = 1, SERIE = 1, NUMERO_NF = ?, CHAVE_NFE = ?, COD_VERIFICACAO_NFSE = ?, TRANSACAO = 1, CLI_FOR = ?, CODIGO_CLI_FOR = ?,
		DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?, SITUACAO_NFE = ?, SITUACAO_NFSE = ?, CANCELADA = ?, TOTAL_PRODUTOS = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?, VEND1 = 1, OBSERVACOES = ?`,
	[d.numero, nfse ? '' : d.chave, nfse ? `NFS${d.chave}` : '', d.cliente ? 'C' : 'N', d.cliente || 0, d.data, d.data, d.data, nfse ? 'N' : 'A', nfse ? 'A' : 'N', d.cancelada ? 'S' : 'N', total, total, total, MARCA]);
	for (const [n, i] of d.itens.entries()) {
		if (!i.produto) continue;
		const m = await u.sql(`INSERT INTO ${T('mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = ?, TIPO = 'F', ENT_SAI = 'S', PRODUTO = ?, UNIDADE = 'UN', CFOP = '5.102', QUANTIDADE = ?, VALOR_UNITARIO = ?, TOTAL = ?, SETOR = 1, DATA_MVTO = ?, MOV_SALDO = 'N'`,
			[r.insertId, n + 1, i.produto, i.qtd, i.unitario, i.total, d.data]);
		if (await u.existeTabela('principal', 'mvto_produtos_ibscbs')) {
			await u.sql(`INSERT INTO ${T('mvto_produtos_ibscbs')} SET MOVIMENTO_PRODUTO_ID = ?, SITUACAO_TRIBUTARIA_IBSCBS = '000', CLASSIFICACAO_TRIBUTARIA_IBSCBS = '000001', VALOR_CBS = ?, VALOR_IBS_ESTADUAL = ?`,
				[m.insertId, r2(i.cbs * (d.sax || 1)), i.ibs]);
		}
	}
	if (!d.semXml) {
		const xml = nfse ? xmlNfse(d) : xmlNFe({ ...d, modelo: d.tipo === 'NFCE' ? '65' : '55' });
		await u.sql(`INSERT INTO ${T('xml_fatur')} SET FATUR = ?, ${nfse ? 'XML_NFSE' : 'XML_NFE'} = ?`, [r.insertId, xml]);
	}
	return r.insertId;
}

async function buscar(avisar) {
	let busca;
	try { busca = await u.api('POST', '/debito_cbs/buscar', { base: BASE }); } catch (e) { return avisar(`débitos de CBS: a busca na Receita simulada não foi aceita (${e.message})`); }
	let situacao = '';
	for (let i = 0; i < 12 && !['CONCLUIDA', 'ERRO', 'EXPIRADA'].includes(situacao); i += 1) {
		await new Promise((ok) => { setTimeout(ok, 5000); });
		situacao = (await u.api('POST', `/debito_cbs/buscar/${busca.id}/verificar`, {})).situacao;
	}
	if (situacao !== 'CONCLUIDA') avisar(`débitos de CBS: a busca na Receita simulada não concluiu (${situacao}); ela está no ar com RECEITA_CBS_DADOS=${DADOS}?`);
	return situacao;
}

async function gerar(ctx) {
	const avisar = (t) => { if (ctx && ctx.avisos) ctx.avisos.push(t); else console.warn(t); return 0; };
	if (!await u.existeTabela('principal', 'debito_cbs_documento')) return avisar('débitos de CBS: o banco demo não tem as tabelas (aplique scripts_banco/script_debitos_cbs.sql)');
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA]);
	if (ja.qtd > 0) return avisar('débitos de CBS: já existem no banco demo; use --limpar para gerar de novo');
	if (!ctx) await u.prepararApi();

	const hoje = u.dia(0);
	const data = (dias) => { const d = u.dia(-dias); return d.slice(0, 7) === hoje.slice(0, 7) ? d : `${hoje.slice(0, 7)}-01`; };
	const clientes = new Map((await u.sql(`SELECT CODIGO, NOME nome, CPF doc FROM ${u.T('publico', 'cad_clie')}`)).map((c) => [Number(c.CODIGO), { nome: c.nome, doc: String(c.doc || '').replace(/\D/g, '') }]));

	let numero = 61340;
	const docs = [];
	for (const n of DOCUMENTOS) {
		numero += 89;
		const d = { ...n, data: data(n.dias), numero, dest: n.cliente ? clientes.get(n.cliente) : null };
		d.chave = d.tipo === 'NFSE' ? chaveNfse(d.data, numero) : chaveDe(CNPJ_EMPRESA, d.data, { NFE: '55', NFCE: '65', CTE: '57' }[d.tipo], numero);
		d.itens = n.itens.map(([produto, nome, qtd, unitario]) => { const total = r2(qtd * unitario); return { produto, nome, qtd, unitario, total, cbs: r2(total * 0.009), ibs: r2(total * 0.001) }; });
		d.cbs = soma(d.itens, 'cbs');
		d.id = await gravarDocumento(d);
		docs.push(d);
	}

	const MODELO = { NFE: 55, NFCE: 65, CTE: 57, NFSE: 91 };
	const [ano, mes] = hoje.split('-');
	const debito = ({ chave, documento, data: dt, origem = 0 }, { apurado, pago = 0, suspenso = 0, excedente = 0 }, atualizacao) => {
		const extinto = r2(apurado * pago);
		const susp = r2(apurado * suspenso);
		const cbs = { apurado, saldoDevedor: r2(apurado - extinto - susp) };
		if (extinto) cbs.extinto = extinto;
		if (susp) cbs.suspenso = susp;
		if (excedente) cbs.excedente = excedente;
		return { origem, documento, chave, emissao: `${dt}T13:00:00Z`, registro: `${dt}T13:05:00Z`, atualizacao: `${atualizacao}T09:00:00Z`, cbs };
	};
	const montarReceita = (segunda) => {
		const lista = docs.filter((d) => d.receita).map((d) => debito({ chave: d.chave, documento: MODELO[d.tipo], data: d.data },
			{ ...d.receita, ...(segunda && d.depois ? d.depois : {}), apurado: r2(d.cbs + (d.receita.ajuste || 0)) }, segunda && d.depois ? hoje : data(1)));
		const dn = data(NAO_EMITIDA.dias);
		lista.push(debito({ chave: chaveDe(CNPJ_EMPRESA, dn, '55', NAO_EMITIDA.numero), documento: 55, data: dn }, { apurado: r2(NAO_EMITIDA.valor * 0.009) }, data(1)));
		const da = data(AJUSTE.dias);
		lista.push(debito({ chave: chaveDe(AJUSTE.cnpj, da, '55', AJUSTE.numero), documento: 55, data: da, origem: 21 }, { apurado: r2(-AJUSTE.valor * 0.009) }, data(1)));
		return [{ pa: `${mes}/${ano}`, debitos: lista }];
	};

	// Pela API: leitura das notas, duas buscas na Receita simulada (a 2ª com a nota quitada, para o histórico) e a justificativa
	const [config] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'credito_ibscbs_configuracao')} WHERE CNPJ_BASE = ?`, [BASE]);
	if (!config.qtd) await u.api('PUT', `/credito_ibscbs/configuracoes/${BASE}`, { client_id: 'demo-comercial-exemplo', client_secret: 'segredo-demo', ambiente: 'PRODUCAO', agendado: true });
	gravarReceita(montarReceita(false));
	for (let apos = ''; ;) {
		const r = await u.api('POST', '/debito_cbs/sincronizar', { de: `${ano}-${mes}-01`, ate: hoje, apos });
		if (!r.restantes) break;
		apos = r.apos;
	}
	await buscar(avisar);
	gravarReceita(montarReceita(true));
	await buscar(avisar);
	for (const d of docs.filter((x) => x.justificar)) {
		const [l] = await u.sql(`SELECT ID FROM ${u.T('principal', 'debito_cbs_documento')} WHERE CHAVE = ?`, [d.chave]);
		if (l) await u.api('POST', '/debito_cbs/justificar', { ids: [l.ID], justificar: true, justificativa: d.justificar });
	}
	const r = await u.api('GET', `/debito_cbs?de=${ano}-${mes}-01&ate=${hoje}&limit=1`);
	if (ctx && ctx.contagem) ctx.contagem['Débitos de CBS'] = r.total;
	else console.log('Débitos de CBS:', r.total, JSON.stringify(r.totais));
	return r.total;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) { await limpar(); console.log('Débitos de CBS: dados do demo apagados'); }
			await gerar(null);
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
