#!/usr/bin/env node
// Comparação com o SAX desktop: cenários de referência, preparo do banco em que o desktop grava as baixas de referência,
// exportação do que ele gravou (test/integracao/referencias/<cenario>.json) e a normalização usada pelo teste
// comparacao_desktop.integracao.js (que repete o cenário pela API e compara campo a campo). Roteiro no README.md.
//
//   node test/integracao/referencia.js preparar                 recria os bancos itdesk_* (mesma base dos testes) com um
//                                                               título REF-<cenario> por cenário, para baixar no desktop
//   node test/integracao/referencia.js listar                   cenários, títulos e o que fazer no desktop em cada um
//   node test/integracao/referencia.js exportar <cenario|todos> [--estorno]
//                                                               lê do itdesk_* o que o desktop gravou e grava/atualiza
//                                                               referencias/<cenario>.json (depois_baixa ou depois_estorno)
// Só lê o banco do desktop na exportação. Prefixo do banco do desktop: REFERENCIA_PREFIXO (padrão itdesk).
const fs = require('fs');
const path = require('path');

const PASTA = path.join(__dirname, 'referencias');
const PREFIXO_DESKTOP = process.env.REFERENCIA_PREFIXO || 'itdesk';

/*
 * Cenários: títulos iniciais (valor, vencimento em dias a partir da baixa, tipo de recebimento da base dos testes),
 * se a baixa é no caixa (colaborador 4 com o caixa 20 aberto) ou na conta 10 (colaborador 1, sem caixa), o pedido
 * equivalente na API (formas) e o que fazer na janela de baixa do desktop.
 */
const CENARIOS = [
	{ nome: 'dinheiro_conta_juros', caixa: false, titulos: [{ valor: 200, vencimento: -10, tipo: 2 }],
		pedido: (c) => ({ titulos: [{ codigo: c[0], desconto: 5 }], conta: 10, troco: 10, formas: { dinheiro: 211 } }),
		desktop: 'Sem caixa aberto, conta 10. Juros 2,00 e multa 4,00 sugeridos; desconto 5,00; dinheiro 211,00; troco 10,00.' },
	{ nome: 'dinheiro_caixa', caixa: true, titulos: [{ valor: 150, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], formas: { dinheiro: 150 } }), desktop: 'Caixa 20 aberto pelo colaborador 4. Dinheiro 150,00.' },
	{ nome: 'pix_caixa', caixa: true, titulos: [{ valor: 120, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], formas: { pix: { valor: 120, conta: 11 } } }), desktop: 'Caixa 20 aberto. Pix 120,00 na conta 11 (Banco Pix).' },
	{ nome: 'cheque_conta', caixa: false, titulos: [{ valor: 250, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], conta: 10, formas: { cheques: [{ banco: '001', agencia: '4321', conta: '9999-1', numero: 'REF001', valor: 250, juros: 0, vencimento: '+20', emitente: 'Emitente de referencia' }] } }),
		desktop: 'Sem caixa, conta 10. Cheque banco 001, agência 4321, conta 9999-1, número REF001, 250,00, vencimento em 20 dias, emitente "Emitente de referencia".' },
	{ nome: 'cheque_caixa', caixa: true, titulos: [{ valor: 300, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], formas: { cheques: [{ banco: '001', agencia: '4321', conta: '9999-1', numero: 'REF002', valor: 300, juros: 0, vencimento: '+20', emitente: 'Emitente de referencia' }] } }),
		desktop: 'Caixa 20 aberto. Cheque banco 001, agência 4321, conta 9999-1, número REF002, 300,00, vencimento em 20 dias.' },
	{ nome: 'cartao_loja_caixa', caixa: true, titulos: [{ valor: 300, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], formas: { cartoes: [{ cartao: 3, valor: 300, parcelas: 3, doc: 'REF3', autorizacao: 'AUT3' }] } }),
		desktop: 'Caixa 20 aberto. Cartão "Visa crédito parcelado loja", 300,00 em 3 parcelas, DOC REF3, autorização AUT3, vencimento sugerido.' },
	{ nome: 'cartao_debito_conta', caixa: false, titulos: [{ valor: 200, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], conta: 10, formas: { cartoes: [{ cartao: 1, valor: 200, doc: 'REF1', autorizacao: 'AUT1' }] } }),
		desktop: 'Sem caixa, conta 10. Cartão "Débito teste", 200,00, DOC REF1, autorização AUT1.' },
	{ nome: 'credito_conta', caixa: false, credito: 500, titulos: [{ valor: 300, vencimento: 0, tipo: 1 }],
		pedido: (c, cliente) => ({ titulos: [c[0]], conta: 10, formas: { dinheiro: 200, credito: { cliente, valor: 100 } } }),
		desktop: 'Sem caixa, conta 10. Cliente com 500,00 de crédito: usar 100,00 do crédito e 200,00 em dinheiro.' },
	{ nome: 'a_mais_credito_caixa', caixa: true, titulos: [{ valor: 100, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], formas: { dinheiro: 130 } }), desktop: 'Caixa 20 aberto. Dinheiro 130,00, sem troco: os 30,00 a mais viram crédito do cliente.' },
	{ nome: 'parcial_conta', caixa: false, titulos: [{ valor: 100, vencimento: 0, tipo: 1 }],
		pedido: (c) => ({ titulos: [c[0]], conta: 10, parcial: true, formas: { dinheiro: 60 } }), desktop: 'Sem caixa, conta 10. Dinheiro 60,00 e confirmar a baixa parcial (restante 40,00).' },
];

// ------------------------------------------------------------------------------------------------- extração

/** Linhas gravadas para os títulos (e os títulos novos com o mesmo documento: restante da parcial). Só leitura. */
async function extrair(con, prefixo, codigos) {
	const F = (t) => `\`${prefixo}_financeiro\`.\`${t}\``;
	const q = async (sql, v) => (await con.query(sql, v))[0];
	const docs = (await q(`SELECT DISTINCT DOCUMENTO d FROM ${F('ct_receb')} WHERE CODIGO IN (?)`, [codigos])).map((x) => x.d);
	const titulos = await q(`SELECT * FROM ${F('ct_receb')} WHERE CODIGO IN (?) OR DOCUMENTO IN (?) ORDER BY CODIGO`, [codigos, docs.length ? docs : ['']]);
	const lista = titulos.map((t) => t.CODIGO);
	const vinc = async (tab) => q(`SELECT * FROM ${F(tab)} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?) ORDER BY CODIGO`, [lista]);
	const r = {
		ct_receb: titulos,
		caixas_mvtos: await vinc('caixas_mvtos'), contas_mvtos: await vinc('contas_mvtos'), contas_cheques: await vinc('contas_cheques'),
		contas_cred: await vinc('contas_cred'), caixas_cred: await vinc('caixas_cred'),
		contas_cartoes: await q(`SELECT * FROM ${F('contas_cartoes')} WHERE CT_RECEB IN (?) ORDER BY CODIGO`, [lista]),
	};
	const ids = (linhas, col) => [...new Set(linhas.map((x) => x[col]))].concat([0]);
	r.mv_caixa = await q(`SELECT * FROM ${F('mv_caixa')} WHERE CODIGO IN (?) ORDER BY CODIGO`, [ids(r.caixas_mvtos, 'MVTO_CAIXA')]);
	r.mv_conta = await q(`SELECT * FROM ${F('mv_conta')} WHERE CODIGO IN (?) ORDER BY CODIGO`, [ids(r.contas_mvtos, 'MVTO_CONTA')]);
	r.cheques = await q(`SELECT * FROM ${F('cheques')} WHERE CODIGO IN (?) ORDER BY CODIGO`, [ids(r.contas_cheques, 'CHEQ_EMIT_RECEB')]);
	r.cartao_mvtos = await q(`SELECT * FROM ${F('cartao_mvtos')} WHERE CODIGO IN (?) ORDER BY PARCELA`, [ids(r.contas_cartoes, 'CARTAO')]);
	const clientes = [...new Set(titulos.map((t) => t.CLIENTE))].concat([0]);
	// Crédito: todos os lançamentos dos clientes dos títulos (fora o saldo inicial), que pegam também o Antecipar e o estorno
	r.cred_clie = (await q(`SELECT * FROM ${F('cred_clie')} WHERE CLIENTE IN (?) ORDER BY CODIGO`, [clientes])).filter((x) => !/^Saldo inicial/.test(String(x.HISTORICO)));
	r.cad_clie = await q(`SELECT CODIGO, CREDITO, CRED_LIBERADO FROM \`${prefixo}_publico\`.cad_clie WHERE CODIGO IN (?)`, [clientes]);
	const sessoes = [...new Set([...titulos.map((t) => t.COD_CAIXA), ...r.mv_caixa.map((m) => m.COD_MOVCAIXA)].filter((s) => s > 0))].concat([0]);
	r.mov_caixa = await q(`SELECT CODIGO, STATUS, SALDO_DINHEIRO, SALDO_CHEQUE, SALDO_CARTAO, SALDO_CREDITO, SALDO_PIX FROM ${F('mov_caixa')} WHERE CODIGO IN (?)`, [sessoes]);
	return r;
}

// ------------------------------------------------------------------------------------------------- normalização

// Ignorados: códigos automáticos e chaves de ligação (outro número em cada banco), usuário, horas, textos livres e o
// cliente; as datas viram dias a partir da data da baixa ("D+30"), para comparar baixas feitas em dias diferentes.
const IGNORAR = new Set(['CODIGO', 'SINCRONIZADO', 'COD_BAIXA', 'CT_PAGAR_RECEB', 'CT_RECEB', 'MVTO_CAIXA', 'MVTO_CONTA', 'CHEQ_EMIT_RECEB', 'COD_MOVCAIXA', 'COD_CAIXA',
	'CONTA_ORIGEM', 'CLIENTE', 'CLIENTE_CREDITO_ID', 'DOCUMENTO', 'HISTORICO', 'DATA_LANCAMENTO', 'HR_ABERTURA', 'DT_ABERTURA', 'VENDEDOR', 'COMPETENCIA', 'ID_INTERNA',
	'SAXWEB_ID', 'MERCOS_ID', 'AGRUP_ORIGEM', 'AGRUP_DESTINO', 'NOTA_ID']);
const IGNORAR_TABELA = { contas_cartoes: new Set(['CARTAO']), contas_cred: new Set(['CREDITO']), caixas_cred: new Set(['CREDITO']), mov_caixa: new Set(['STATUS']) };

function normalizar(extraido, dataBase) {
	const base = Date.parse(`${dataBase}T00:00:00Z`);
	const valor = (v) => {
		if (v === null || v === undefined) return null;
		if (Buffer.isBuffer(v)) return v.toString('latin1');
		const s = String(v);
		if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s <= '1900-01-01' ? 'sem data' : `D${(Date.parse(`${s}T00:00:00Z`) - base) / 86400000 >= 0 ? '+' : ''}${(Date.parse(`${s}T00:00:00Z`) - base) / 86400000}`;
		if (/^-?\d+\.\d+$/.test(s)) return Number(s).toFixed(2);
		return s;
	};
	const r = {};
	for (const [tabela, linhas] of Object.entries(extraido)) {
		const fora = IGNORAR_TABELA[tabela] || new Set();
		r[tabela] = linhas.map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => !IGNORAR.has(k) && !fora.has(k)).map(([k, v]) => [k, valor(v)])))
			.map((l) => JSON.stringify(l)).sort().map((l) => JSON.parse(l));
	}
	return r;
}

/** Diferenças campo a campo entre duas extrações normalizadas: lista de frases. */
function diferencas(desktop, web) {
	const r = [];
	for (const tabela of new Set([...Object.keys(desktop), ...Object.keys(web)])) {
		const a = desktop[tabela] || [];
		const b = web[tabela] || [];
		if (a.length !== b.length) r.push(`${tabela}: desktop gravou ${a.length} linha(s), a web ${b.length}`);
		for (let i = 0; i < Math.min(a.length, b.length); i++) {
			for (const col of new Set([...Object.keys(a[i]), ...Object.keys(b[i])])) {
				if (JSON.stringify(a[i][col]) !== JSON.stringify(b[i][col])) r.push(`${tabela}[${i}].${col}: desktop ${JSON.stringify(a[i][col])} × web ${JSON.stringify(b[i][col])}`);
			}
		}
	}
	return r;
}

const arquivo = (nome) => path.join(PASTA, `${nome}.json`);
const referencias = () => (fs.existsSync(PASTA) ? fs.readdirSync(PASTA).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(PASTA, f), 'utf8'))) : []);

module.exports = { CENARIOS, extrair, normalizar, diferencas, referencias, PREFIXO_DESKTOP };

// ------------------------------------------------------------------------------------------------- linha de comando
if (require.main === module) {
	const [acao, ...resto] = process.argv.slice(2);
	(async () => {
		if (acao === 'listar') {
			for (const c of CENARIOS) console.log(`REF-${c.nome}\n  ${c.desktop}\n`);
			return;
		}
		process.env.INTEGRACAO_PREFIXO = PREFIXO_DESKTOP;
		const { conectar, T } = require('./banco/conexao');
		if (acao === 'preparar') {
			const estrutura = require('./banco/estrutura');
			const cenario = require('./banco/cenario');
			const r = await estrutura.criar();
			await cenario.gravarBase();
			const con = await conectar();
			try {
				for (const c of CENARIOS) {
					const cliente = await cenario.novoCliente({ nome: `Cliente REF ${c.nome}`, credito: c.credito || 0 });
					for (const [i, t] of c.titulos.entries()) {
						const codigo = await cenario.novoTitulo({ cliente, valor: t.valor, tipo: t.tipo, vencimento: cenario.hoje(t.vencimento) });
						await con.query(`UPDATE ${T('financeiro', 'ct_receb')} SET DOCUMENTO = ? WHERE CODIGO = ?`, [`REF-${c.nome}${c.titulos.length > 1 ? `-${i + 1}` : ''}`, codigo]);
					}
				}
			} finally { await con.end(); }
			console.log(`Bancos ${r.prefixo}_* prontos (${r.tabela} tabelas). Aponte o SAX desktop para eles e faça as baixas de "node test/integracao/referencia.js listar".`);
			return;
		}
		if (acao === 'exportar') {
			const estorno = resto.includes('--estorno');
			const nomes = resto.filter((x) => !x.startsWith('--'));
			const lista = nomes.includes('todos') || !nomes.length ? CENARIOS : CENARIOS.filter((c) => nomes.includes(c.nome));
			const con = await conectar();
			try {
				fs.mkdirSync(PASTA, { recursive: true });
				for (const c of lista) {
					const titulos = (await con.query(`SELECT CODIGO, DATA_PGTO FROM ${T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE ? ORDER BY CODIGO`, [`REF-${c.nome}%`]))[0];
					if (!titulos.length) { console.log(`${c.nome}: título REF-${c.nome} não encontrado — ignorado.`); continue; }
					const atual = fs.existsSync(arquivo(c.nome)) ? JSON.parse(fs.readFileSync(arquivo(c.nome), 'utf8')) : { cenario: c.nome, descricao: c.desktop };
					const data = titulos[0].DATA_PGTO > '1900-01-01' ? titulos[0].DATA_PGTO : atual.data_baixa;
					if (!estorno && !(titulos[0].DATA_PGTO > '1900-01-01')) { console.log(`${c.nome}: ainda não baixado no desktop — ignorado.`); continue; }
					const linhas = normalizar(await extrair(con, PREFIXO_DESKTOP, titulos.map((t) => t.CODIGO)), data);
					Object.assign(atual, { origem: 'SAX desktop', exportado_em: new Date().toISOString(), data_baixa: data, [estorno ? 'depois_estorno' : 'depois_baixa']: linhas });
					fs.writeFileSync(arquivo(c.nome), `${JSON.stringify(atual, null, '\t')}\n`);
					console.log(`${c.nome}: ${estorno ? 'estorno' : 'baixa'} exportada para ${path.relative(process.cwd(), arquivo(c.nome))}`);
				}
			} finally { await con.end(); }
			return;
		}
		console.error('Uso: node test/integracao/referencia.js preparar | listar | exportar <cenario|todos> [--estorno]');
		process.exit(2);
	})().catch((e) => { console.error(e.message); process.exit(1); });
}
