// Créditos de CBS/IBS no demo — compras fictícias do mês com o XML do fornecedor (IBS/CBS pelas alíquotas de 2026: 0,9% e
// 0,1%), uma de cada situação da tela, com a Receita simulada (demo/receita_cbs_simulada.js, porta 3086) e o extrato do IBS:
//   confere, aguardando o fornecedor, valor diferente, falta na Receita, nota não lançada no SAX, devolução parcial de compra,
//   item isento, item de uso pessoal, CT-e, fornecedor do Simples, SAX diferente do XML e uma marcada sem direito pela API.
// A busca, a importação e a marcação são feitas pela API demo. As notas das outras etapas, sem XML, aparecem como "Sem XML".
// Sozinho: DEMO_API=http://localhost:3030 node demo/dados/creditos_ibscbs.js [--limpar]
const fs = require('fs');
const path = require('path');
const u = require('./util');

const BASE = '11222333';
const CNPJ_EMPRESA = '11222333000181';
const MARCA = 'Compra fictícia para Créditos de CBS/IBS';
const DADOS = process.env.RECEITA_CBS_DADOS || path.join(process.env.TMPDIR || '/tmp', 'saxweb-demo', 'receita_cbs.json');
const r2 = (v) => Math.round(v * 100) / 100;
const f2 = (v) => v.toFixed(2);
const digitos = (v) => String(v).replace(/\D/g, '');

function chaveDe(cnpj, data, modelo, numero) {
	const c = `41${data.slice(2, 4)}${data.slice(5, 7)}${cnpj}${modelo}001${String(numero).padStart(9, '0')}1${String(numero * 7919).padStart(8, '0').slice(-8)}`;
	let soma = 0;
	[...c].reverse().forEach((d, i) => { soma += Number(d) * (2 + (i % 8)); });
	const resto = soma % 11;
	return c + (resto < 2 ? 0 : 11 - resto);
}

// receita: fração apropriada do apurado; ajuste: diferença no apurado; null = a Receita não tem a nota
const NOTAS = [
	{ forn: 1, dias: 14, itens: [[1, 'Cimento CP II-E 50 kg', 480, 38.9]], receita: { apropriado: 1, usado: 0.6 } },
	{ forn: 3, dias: 12, itens: [[2, 'Tinta acrílica fosca 18 L', 60, 289.5], [3, 'Selador acrílico 18 L', 25, 142]], receita: { apropriado: 0 } },
	{ forn: 2, dias: 11, itens: [[5, 'Tubo PVC 100 mm barra 6 m', 200, 74.3]], receita: { apropriado: 1, ajuste: -26.74 } },
	{ forn: 4, dias: 9, itens: [[14, 'Cabo PP 2 x 2,5 mm² rolo 50 m', 40, 312]], receita: null },
	{ forn: 5, dias: 10, itens: [[21, 'Alicate universal 8"', 150, 46.8]], receita: { apropriado: 1 }, devolver: 30 },
	{ forn: 16, dias: 8, itens: [[6, 'Muda de grama (bandeja)', 80, 21.5, '410'], [8, 'Adubo mineral 10 kg', 60, 58.9]], receita: { apropriado: 0.5 } },
	{ forn: 12, dias: 7, itens: [[98, 'Botina de segurança com biqueira - 38', 45, 96.4], ['pessoal', 'Cesta de café da manhã', 4, 185]], receita: { apropriado: 1 } },
	{ forn: 14, dias: 6, crt: 1, itens: [[30, 'Bucha de nylon nº 8 (pacote 100)', 220, 11.9]], receita: { apropriado: 0 } },
	{ forn: 7, dias: 5, itens: [[2, 'Argamassa colante AC-I 20 kg', 600, 13.4]], receita: { apropriado: 1 }, sax: 0.5 },
	{ forn: 13, dias: 4, itens: [[14, 'Painel de LED 24 W', 90, 44.7]], receita: { apropriado: 0 } },
	{ forn: 25, dias: 3, itens: [[5, 'Convite impresso para festa', 300, 6.8]], receita: { apropriado: 1 }, semDireito: 'Impressos para a festa particular de um sócio' },
	{ forn: 19, dias: 13, cte: true, itens: [[null, 'Frete Curitiba x Maringá', 1, 1860]], receita: { apropriado: 1 } },
];
// Só na Receita: compra que ninguém lançou no SAX
const NAO_LANCADA = { forn: 6, dias: 6, valor: 6240 };

async function limpar() {
	const T = (t) => u.T('principal', t);
	const notas = (await u.sql(`SELECT CODIGO FROM ${T('cad_nf')} WHERE OBSERVACOES = ?`, [MARCA])).map((l) => l.CODIGO);
	if (notas.length) {
		const lista = notas.join(',');
		await u.sql(`DELETE I FROM ${T('mvto_produtos_ibscbs')} I JOIN ${T('mvto_produtos')} M ON M.CODIGO = I.MOVIMENTO_PRODUTO_ID WHERE M.TIPO = 'F' AND M.CHAVE_MVTO IN (${lista})`);
		await u.sql(`DELETE FROM ${T('mvto_produtos')} WHERE TIPO = 'F' AND CHAVE_MVTO IN (${lista})`);
		await u.sql(`DELETE FROM ${T('xml_fatur')} WHERE FATUR IN (${lista})`);
		await u.sql(`DELETE FROM ${T('xml_cte')} WHERE LIG_ID_CTE IN (${lista})`);
		await u.sql(`DELETE FROM ${T('cad_nf')} WHERE CODIGO IN (${lista})`);
	}
	for (const t of ['credito_ibscbs_oficial', 'credito_ibscbs_documento_item', 'credito_ibscbs_documento', 'credito_ibscbs_consulta', 'credito_ibscbs_configuracao']) await u.sql(`DELETE FROM ${T(t)}`);
}

const grupo = (i) => `<IBSCBS><CST>${i.cst}</CST><cClassTrib>${i.cst}001</cClassTrib>${i.cst === '410' ? '' : `<gIBSCBS><vBC>${f2(i.total)}</vBC><gIBSUF><pIBSUF>0.1000</pIBSUF><vIBSUF>${f2(i.ibs)}</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0.0000</pIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>${f2(i.ibs)}</vIBS><gCBS><pCBS>0.9000</pCBS><vCBS>${f2(i.cbs)}</vCBS></gCBS></gIBSCBS>`}</IBSCBS>`;
function xmlNFe({ chave, numero, data, emit, dest, crt = 3, fin = 1, ref = null, itens }) {
	const s = (c) => r2(itens.reduce((t, i) => t + i[c], 0));
	return `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe versao="4.00" Id="NFe${chave}"><ide><cUF>41</cUF><natOp>${fin === 4 ? 'Devolucao de compra' : 'Venda de mercadoria'}</natOp><mod>55</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>${data}T10:00:00-03:00</dhEmi><tpNF>1</tpNF><finNFe>${fin}</finNFe>${ref ? `<NFref><refNFe>${ref}</refNFe></NFref>` : ''}</ide>
<emit><CNPJ>${emit.doc}</CNPJ><xNome>${emit.nome}</xNome><CRT>${crt}</CRT></emit><dest><CNPJ>${dest.doc}</CNPJ><xNome>${dest.nome}</xNome></dest>
${itens.map((i, n) => `<det nItem="${n + 1}"><prod><cProd>${i.produto}</cProd><xProd>${i.nome.replace(/"/g, '&quot;')}</xProd><qCom>${i.qtd}</qCom><vUnCom>${i.unitario}</vUnCom><vProd>${f2(i.total)}</vProd></prod><imposto>${grupo(i)}</imposto></det>`).join('')}
<total><ICMSTot><vProd>${f2(s('total'))}</vProd><vNF>${f2(s('total'))}</vNF></ICMSTot><IBSCBSTot><vBCIBSCBS>${f2(r2(itens.filter((i) => i.cst !== '410').reduce((t, i) => t + i.total, 0)))}</vBCIBSCBS><gIBS><gIBSUF><vIBSUF>${f2(s('ibs'))}</vIBSUF></gIBSUF><gIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>${f2(s('ibs'))}</vIBS></gIBS><gCBS><vCBS>${f2(s('cbs'))}</vCBS></gCBS></IBSCBSTot></total></infNFe></NFe><protNFe><infProt><chNFe>${chave}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}
const xmlCTe = ({ chave, numero, data, emit, itens: [i] }) => `<?xml version="1.0" encoding="UTF-8"?><cteProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/cte"><CTe><infCte versao="4.00" Id="CTe${chave}"><ide><mod>57</mod><serie>1</serie><nCT>${numero}</nCT><dhEmi>${data}T08:00:00-03:00</dhEmi></ide><emit><CNPJ>${emit.doc}</CNPJ><xNome>${emit.nome}</xNome></emit><vPrest><vTPrest>${f2(i.total)}</vTPrest></vPrest><imp>${grupo(i)}</imp></infCte></CTe></cteProc>`;

async function gravarNota({ chave, numero, data, forn, transacao, entSai, itens, xml, cte, fatorSax = 1 }) {
	const T = (t) => u.T('principal', t);
	const total = r2(itens.reduce((s, i) => s + i.total, 0));
	const r = await u.sql(`INSERT INTO ${T('cad_nf')} SET FILIAL = 1, SERIE = 1, NUMERO_NF = ?, CHAVE_NFE = ?, TRANSACAO = ?, CLI_FOR = 'F', CODIGO_CLI_FOR = ?, DATA_EMISSAO = ?, DATA_SAIDA_ENTRADA = ?, DATA_CADASTRO = ?,
		SITUACAO_NFE = 'A', TOTAL_PRODUTOS = ?, TOTAL_NF = ?, VAL_PROD_MANIP = ?, VEND1 = 1, OBSERVACOES = ?`, [numero, chave, transacao, forn, data, data, data, total, total, total, MARCA]);
	for (const [n, i] of itens.entries()) {
		if (!i.produto) continue;
		const m = await u.sql(`INSERT INTO ${T('mvto_produtos')} SET CHAVE_MVTO = ?, ITEM = ?, TIPO = 'F', ENT_SAI = ?, PRODUTO = ?, UNIDADE = 'UN', CFOP = ?, QUANTIDADE = ?, VALOR_UNITARIO = ?, TOTAL = ?, SETOR = 1, DATA_MVTO = ?, MOV_SALDO = 'N'`,
			[r.insertId, n + 1, entSai, i.produto, entSai === 'E' ? '1.102' : '5.202', i.qtd, i.unitario, i.total, data]);
		if (await u.existeTabela('principal', 'mvto_produtos_ibscbs')) {
			await u.sql(`INSERT INTO ${T('mvto_produtos_ibscbs')} SET MOVIMENTO_PRODUTO_ID = ?, SITUACAO_TRIBUTARIA_IBSCBS = ?, CLASSIFICACAO_TRIBUTARIA_IBSCBS = ?, VALOR_CBS = ?, VALOR_IBS_ESTADUAL = ?`,
				[m.insertId, i.cst, `${i.cst}001`, r2(i.cbs * fatorSax), r2(i.ibs * fatorSax)]);
		}
	}
	if (cte) await u.sql(`INSERT INTO ${T('xml_cte')} SET LIG_ID_CTE = ?, XML_CTE = ?, DATA_CADASTRO = ?`, [r.insertId, xml, data]);
	else await u.sql(`INSERT INTO ${T('xml_fatur')} SET FATUR = ?, XML_NFE = ?`, [r.insertId, xml]);
	return r.insertId;
}

async function gerar(ctx) {
	const avisar = (t) => { if (ctx && ctx.avisos) ctx.avisos.push(t); else console.warn(t); return 0; };
	if (!await u.existeTabela('principal', 'credito_ibscbs_documento')) return avisar('créditos de CBS/IBS: o banco demo não tem as tabelas (aplique scripts_banco/script_creditos_ibscbs.sql)');
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('principal', 'cad_nf')} WHERE OBSERVACOES = ?`, [MARCA]);
	if (ja.qtd > 0) return avisar('créditos de CBS/IBS: já existem no banco demo; use --limpar para gerar de novo');
	if (!ctx) await u.prepararApi();

	// Notas do mês corrente e de até ontem: é o período que a primeira busca na Receita cobre
	const hoje = u.dia(0);
	const data = (dias) => { const d = u.dia(-dias); return d.slice(0, 7) === hoje.slice(0, 7) ? d : `${hoje.slice(0, 7)}-01`; };
	const fornecedores = new Map((await u.sql(`SELECT CODIGO, RAZAO_SOCIAL nome, CNPJ doc FROM ${u.T('publico', 'cad_forn')}`)).map((f) => [Number(f.CODIGO), { nome: f.nome, doc: digitos(f.doc) }]));
	const empresa = { doc: CNPJ_EMPRESA, nome: 'Comercial Exemplo Ltda' };
	const [pessoal] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_prod')} WHERE DESCRICAO = 'Cesta de café da manhã'`);
	const produtoPessoal = pessoal ? pessoal.CODIGO : (await u.sql(`INSERT INTO ${u.T('publico', 'cad_prod')} (DESCRICAO, ATIVO, USO_CONSUMO_PESSOAL, GRUPO, SUBGRUPO, MARCA)
		SELECT 'Cesta de café da manhã', 'S', 'S', GRUPO, SUBGRUPO, MARCA FROM ${u.T('publico', 'cad_prod')} WHERE CODIGO = 98`)).insertId;

	const creditos = [];
	const operacoes = [];
	let lancamento = 7000;
	/** O mesmo crédito nos dois arquivos do fisco. */
	const informar = (d, { cbs, ibs }, { apropriado = 1, ajuste = 0, usado = 0 }) => {
		const c = r2(cbs + ajuste);
		const ap = r2(c * apropriado);
		const ut = r2(ap * usado);
		creditos.push({ origem: 0, documento: d.cte ? 57 : 55, chave: d.chave, emissao: `${d.data}T10:00:00-03:00`, registro: `${d.data}T10:05:00-03:00`, atualizacao: `${data(1)}T06:00:00-03:00`,
			cbs: { excedente: 0, apurado: c, apropriacao: { inapropriavel: 0, suspenso: 0, prescrito: 0, aApropriar: r2(c - ap), apropriado: ap, utilizacao: { inutilizavel: 0, utilizado: ut, restabelecido: 0, naoUtilizado: { saldoCredor: r2(ap - ut), pedidoRessarcimento: 0 } } } } });
		if (!ibs) return;
		const iAp = r2(ibs * apropriado);
		const lista = [{ ID: lancamento += 1, DTH_LANCTO: `${d.data} 13:00:00.000 +00:00`, MOV: 'Emissão do documento fiscal', CREDITO_A_PROPRIAR: ibs }];
		if (iAp) lista.push({ ID: lancamento += 1, DTH_LANCTO: `${data(1)} 13:00:00.000 +00:00`, MOV: 'Pagamento do débito pelo fornecedor', CREDITO_A_PROPRIAR: -iAp, CREDITO_NAO_UTILIZADO: iAp });
		operacoes.push({ ID: operacoes.length + 1, CHAVE_ACESSO: d.chave, DTH_EMISSAO: `${d.data} 13:00:00.000 +00:00`, CNPJ_FORNECEDOR: d.chave.slice(6, 14), CNPJ_ADQUIRENTE: BASE, extrato_cc: { hash: 'demo', lista } });
	};

	const marcar = [];
	let numero = 48210;
	for (const n of NOTAS) {
		const emit = fornecedores.get(n.forn);
		numero += 137;
		const d = { data: data(n.dias), numero, cte: n.cte };
		d.chave = chaveDe(emit.doc, d.data, n.cte ? '57' : '55', numero);
		const itens = n.itens.map(([produto, nome, qtd, unitario, cst = '000']) => {
			const total = r2(qtd * unitario);
			return { produto: produto === 'pessoal' ? produtoPessoal : produto, nome, qtd, unitario, total, cst, cbs: cst === '410' ? 0 : r2(total * 0.009), ibs: cst === '410' ? 0 : r2(total * 0.001) };
		});
		const xml = (n.cte ? xmlCTe : xmlNFe)({ ...d, emit, dest: empresa, crt: n.crt, itens });
		const nota = await gravarNota({ ...d, forn: n.forn, transacao: n.cte ? 12 : 2, entSai: 'E', itens, xml, fatorSax: n.sax });
		if (n.semDireito) marcar.push([nota, n.semDireito]);
		let cbs = r2(itens.reduce((s, i) => s + i.cbs, 0));
		let ibs = r2(itens.reduce((s, i) => s + i.ibs, 0));
		if (n.devolver) {
			const [i] = itens;
			const total = r2(n.devolver * i.unitario);
			const dev = { data: data(n.dias - 4), numero: 3071 };
			dev.chave = chaveDe(CNPJ_EMPRESA, dev.data, '55', dev.numero);
			const itensDev = [{ ...i, qtd: n.devolver, total, cbs: r2(total * 0.009), ibs: r2(total * 0.001) }];
			await gravarNota({ ...dev, forn: n.forn, transacao: 11, entSai: 'S', itens: itensDev, xml: xmlNFe({ ...dev, emit: empresa, dest: emit, fin: 4, ref: d.chave, itens: itensDev }) });
			cbs = r2(cbs - itensDev[0].cbs); ibs = r2(ibs - itensDev[0].ibs);
		}
		if (n.receita) informar(d, { cbs, ibs }, n.receita);
	}
	const naoLancada = { data: data(NAO_LANCADA.dias) };
	naoLancada.chave = chaveDe(fornecedores.get(NAO_LANCADA.forn).doc, naoLancada.data, '55', 90412);
	informar(naoLancada, { cbs: r2(NAO_LANCADA.valor * 0.009), ibs: r2(NAO_LANCADA.valor * 0.001) }, { apropriado: 0 });

	const [ano, mes] = hoje.split('-');
	fs.mkdirSync(path.dirname(DADOS), { recursive: true });
	// Mantém os débitos que demo/dados/debitos_cbs.js gravou no mesmo arquivo
	let debitos;
	try { ({ debitos } = JSON.parse(fs.readFileSync(DADOS, 'utf8'))); } catch (e) { debitos = undefined; }
	fs.writeFileSync(DADOS, JSON.stringify({ [BASE]: [{ pa: `${mes}/${ano}`, creditos }], ...(debitos ? { debitos } : {}) }));

	// Pela API: credencial, leitura das notas, busca na Receita simulada, extrato do IBS e a marcação
	await u.api('PUT', `/credito_ibscbs/configuracoes/${BASE}`, { client_id: 'demo-comercial-exemplo', client_secret: 'segredo-demo', ambiente: 'PRODUCAO', agendado: true });
	for (let apos = 0; ;) {
		const r = await u.api('POST', '/credito_ibscbs/sincronizar', { de: `${ano}-${mes}-01`, ate: hoje, apos });
		if (!r.restantes) break;
		apos = r.apos;
	}
	const busca = await u.api('POST', '/credito_ibscbs/buscar', { base: BASE });
	let situacao = '';
	for (let i = 0; i < 12 && !['CONCLUIDA', 'ERRO', 'EXPIRADA'].includes(situacao); i += 1) {
		await new Promise((ok) => { setTimeout(ok, 5000); });
		situacao = (await u.api('POST', `/credito_ibscbs/buscar/${busca.id}/verificar`, {})).situacao;
	}
	if (situacao !== 'CONCLUIDA') avisar(`créditos de CBS/IBS: a busca na Receita simulada não concluiu (${situacao}); ela está no ar com RECEITA_CBS_DADOS=${DADOS}?`);
	const extrato = { header: { datageracao: `${hoje} 08:00:00`, parametrosgeracao: { datainicial: `${ano}-${mes}-01 00:00:00`, datafinal: `${u.dia(-1)} 23:59:59` }, operacoes } };
	fs.writeFileSync(path.join(path.dirname(DADOS), 'extrato_ibs.json'), JSON.stringify(extrato));
	await u.api('POST', '/credito_ibscbs/importar', { base: BASE, nome: 'extrato_ibs.json', conteudo: Buffer.from(JSON.stringify(extrato)).toString('base64') });
	for (const [nota, motivo] of marcar) {
		const [l] = await u.sql(`SELECT ID FROM ${u.T('principal', 'credito_ibscbs_documento')} WHERE NOTA = ?`, [nota]);
		await u.api('POST', '/credito_ibscbs/sem_direito', { ids: [l.ID], marcar: true, motivo });
	}
	const r = await u.api('GET', `/credito_ibscbs?tributo=CBS&de=${ano}-${mes}-01&ate=${hoje}&limit=1`);
	if (ctx && ctx.contagem) ctx.contagem['Créditos de CBS/IBS'] = r.total;
	else console.log('Créditos de CBS/IBS:', r.total, JSON.stringify(r.totais));
	return r.total;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		try {
			if (process.argv.includes('--limpar')) { await limpar(); console.log('Créditos de CBS/IBS: dados do demo apagados'); }
			await gerar(null);
		} catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
	})();
}
