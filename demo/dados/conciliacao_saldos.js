// Conciliação bancária, aba "Saldos" (saldo do banco x sistema dia a dia), com dados fictícios:
//  - conta do Bradesco (8): lançamentos no sistema e dois extratos OFX importados pela API com um buraco de três dias
//    entre eles (uma TED que ficou de fora), saldo contábil e disponível no OFX, saldo informado à mão no buraco (e
//    alterado uma vez, para o histórico), linhas conciliadas pela API, uma conciliada dois dias depois da data do banco
//    (data trocada, como no desktop), uma com o lançamento alterado depois (valor diferente: deixa o saldo conciliado
//    gravado divergente, para o aviso de "Recalcular saldos"), linha ignorada, linha sem par, cheque sem compensar
//    (no sistema e não no banco) e lançamento conciliado sem linha do extrato;
//  - conta do Itaú (7) no Open Finance simulado: saldo disponível do banco e uma transação pendente (PENDING).
// Pode rodar sozinho sobre um demo já gerado: node demo/dados/conciliacao_saldos.js (não repete o que já existe).
const fs = require('fs');
const path = require('path');
const u = require('./util');

const BRADESCO = 8;
const ITAU = 7;
const HASH_ITAU = 'demo-itau-0001';
const PLANO = { venda: 4, compra: 13, energia: 23, tarifa: 36, frete: 13 };
const ofxData = (d) => d.replace(/-/g, '') + '120000[-3:BRT]';
const r2 = (v) => Math.round(v * 100) / 100;

function ofx(inicio, fim, transacoes, saldo, disponivel) {
	const linhas = transacoes.map(([d, v, m, id]) => ['<STMTTRN>', `<TRNTYPE>${v < 0 ? 'DEBIT' : 'CREDIT'}`, `<DTPOSTED>${ofxData(d)}`, `<TRNAMT>${v.toFixed(2)}`,
		`<FITID>${id}`, `<MEMO>${m}`, '</STMTTRN>'].join('\n')).join('\n');
	return ['OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252', 'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '',
		'<OFX>', '<BANKMSGSRSV1>', '<STMTTRNRS>', '<STMTRS>', '<CURDEF>BRL', '<BANKACCTFROM>', '<BANKID>237', '<BRANCHID>2211-3', '<ACCTID>0076543-2', '<ACCTTYPE>CHECKING', '</BANKACCTFROM>',
		'<BANKTRANLIST>', `<DTSTART>${ofxData(inicio)}`, `<DTEND>${ofxData(fim)}`, linhas, '</BANKTRANLIST>',
		'<LEDGERBAL>', `<BALAMT>${saldo.toFixed(2)}`, `<DTASOF>${ofxData(fim)}`, '</LEDGERBAL>',
		'<AVAILBAL>', `<BALAMT>${disponivel.toFixed(2)}`, `<DTASOF>${ofxData(fim)}`, '</AVAILBAL>', '</STMTRS>', '</STMTTRNRS>', '</BANKMSGSRSV1>', '</OFX>', ''].join('\n');
}

async function gerar(ctx) {
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('financeiro', 'mv_conta')} WHERE CONTA = ? AND HISTORICO LIKE 'DS %'`, [BRADESCO]);
	if (ja.qtd > 0) { ctx.avisos.push('Conciliação - saldos: dados já gerados (lançamentos "DS" no Bradesco); nada foi repetido.'); return; }
	const D = (n) => u.dia(n);

	// ---------- lançamentos do sistema (Bradesco) ----------
	const lanc = [
		['A', D(-18), 'C', 4200, 'DS Recebimento - obra Jardim Alvorada', PLANO.venda],
		['B', D(-16), 'D', 1350, 'DS Pagamento - cimento e argamassa', PLANO.compra],
		['C', D(-14), 'C', 980, 'DS Recebimento Pix - cliente balcão', PLANO.venda],
		['D', D(-13), 'D', 615.4, 'DS Conta de energia da loja', PLANO.energia],
		['E', D(-6), 'C', 2300, 'DS Recebimento - construtora', PLANO.venda],
		['F', D(-5), 'D', 89.9, 'DS Tarifa do pacote de serviços', PLANO.tarifa],
		['G', D(-4), 'D', 450, 'DS Cheque 000123 - frete', PLANO.frete],
		['H', D(-3), 'C', 120, 'DS Depósito em dinheiro', PLANO.venda],
	];
	const mv = {};
	let saldoSistema = 0;
	for (const [k, data, tipo, valor, historico, plano] of lanc) {
		await u.inserir('financeiro', 'mv_conta', [{
			CONTA: BRADESCO, DATA_MVTO: data, CREDITO_DEBITO: tipo, VALOR: valor, HISTORICO: historico, CENTRO_CUSTO: plano, CONCILIADO: 'N',
			DATA_CONCILIACAO: '0000-00-00', LANCAMENTO_DIRETO: 'S', LIG_ID_CENTROCUSTO: 1, DEPART: 0, COMPETENCIA: `${data.slice(0, 8)}01`,
		}]);
		const [x] = await u.sql(`SELECT MAX(CODIGO) id FROM ${u.T('financeiro', 'mv_conta')} WHERE CONTA = ?`, [BRADESCO]);
		mv[k] = x.id;
		saldoSistema += tipo === 'C' ? valor : -valor;
	}
	// Saldo de abertura já conciliado (como se viesse de antes): 10.000,00 no dia D(-25)
	await u.inserir('financeiro', 'mv_conta', [{
		CONTA: BRADESCO, DATA_MVTO: D(-25), CREDITO_DEBITO: 'C', VALOR: 10000, HISTORICO: 'DS Saldo inicial da conta', CENTRO_CUSTO: PLANO.venda, CONCILIADO: 'S',
		DATA_CONCILIACAO: D(-25), LANCAMENTO_DIRETO: 'S', LIG_ID_CENTROCUSTO: 1, DEPART: 0, COMPETENCIA: `${D(-25).slice(0, 8)}01`,
	}]);
	await u.sql(`UPDATE ${u.T('financeiro', 'ct_mvto')} SET SALDO_SISTEMA = SALDO_SISTEMA + ?, SALDO_CONCILIADO = SALDO_CONCILIADO + 10000, ACCTID = '0076543-2' WHERE CODIGO = ?`, [r2(saldoSistema + 10000), BRADESCO]);

	// ---------- extratos OFX (buraco de D(-11) a D(-9): a TED de 700,00 de D(-10) ficou de fora) ----------
	const abertura = 10000;
	const t1 = [[D(-18), 4200, 'TED RECEBIDA OBRA JARDIM ALVORADA', 'DS1'], [D(-16), -1350, 'PAGTO BOLETO CIMENTO', 'DS2'], [D(-14), 980, 'PIX RECEBIDO CLIENTE BALCAO', 'DS3'],
		[D(-13), -615.4, 'DEB AUTOMATICO ENERGIA', 'DS4'], [D(-12), -25, 'IOF CONTA CORRENTE', 'DS5']];
	const s1 = r2(abertura + t1.reduce((s, t) => s + t[1], 0));
	const ted = 700;
	const t2 = [[D(-7), 35, 'DEVOLUCAO PIX DUPLICADO', 'DS6'], [D(-6), 2300, 'TED RECEBIDA CONSTRUTORA', 'DS7'], [D(-5), -89.9, 'TARIFA PACOTE SERVICOS', 'DS8'], [D(-2), -300, 'PIX ENVIADO', 'DS9']];
	const s2 = r2(s1 + ted + t2.reduce((s, t) => s + t[1], 0));
	await u.api('POST', '/conciliacao_bancaria/importar_ofx', { conteudo: ofx(D(-18), D(-12), t1, s1, s1 - 500), arquivo: 'bradesco_parte1.ofx', conta: BRADESCO });
	await u.api('POST', '/conciliacao_bancaria/importar_ofx', { conteudo: ofx(D(-8), D(-2), t2, s2, s2), arquivo: 'bradesco_parte2.ofx', conta: BRADESCO });

	// ---------- conciliação pela API ----------
	const linhas = await u.sql(`SELECT CODIGO, ID_REGISTRO FROM ${u.T('publico', 'cad_extratobanco_linhas')} WHERE CT_MOVTO_ID = ? AND ID_REGISTRO LIKE 'DS%'`, [BRADESCO]);
	const linha = Object.fromEntries(linhas.map((l) => [l.ID_REGISTRO, l.CODIGO]));
	const itens = [['DS1', 'A'], ['DS2', 'B'], ['DS3', 'C'], ['DS4', 'D'], ['DS7', 'E'], ['DS8', 'F']].map(([f, k]) => ({ linha: linha[f], acao: 'lancamento', lancamento: mv[k] }));
	await u.api('POST', '/conciliacao_bancaria/confirmar', { conta: BRADESCO, itens });
	await u.api('POST', '/conciliacao_bancaria/ignorar', { conta: BRADESCO, linhas: [linha.DS6], motivo: 'Pix devolvido pelo banco (duplicado)' });
	await u.api('POST', '/conciliacao_bancaria/lancamentos/conciliar', { lancamentos: [mv.H], data: D(-3) });
	// Como no desktop: o Pix do dia D(-14) conciliado dois dias depois e a conta de energia alterada depois de conciliada
	await u.sql(`UPDATE ${u.T('financeiro', 'mv_conta')} SET DATA_CONCILIACAO = ? WHERE CODIGO = ?`, [D(-12), mv.C]);
	await u.sql(`UPDATE ${u.T('financeiro', 'mv_conta')} SET VALOR = 605.4 WHERE CODIGO = ?`, [mv.D]);

	// ---------- saldo informado à mão no buraco (conferido no internet banking), alterado uma vez ----------
	await u.api('POST', '/conciliacao_bancaria/saldos', { conta: BRADESCO, data: D(-9), saldo: r2(s1 + 600), tipo: 'C', observacao: 'Internet banking' });
	await u.api('POST', '/conciliacao_bancaria/saldos', { conta: BRADESCO, data: D(-9), saldo: r2(s1 + ted), tipo: 'C', observacao: 'Internet banking (conferido de novo)' });

	// ---------- Open Finance simulado (Itaú): saldo e uma transação pendente ----------
	const arq = path.join(__dirname, '..', 'open_finance_simulado.json');
	const simulado = fs.existsSync(arq) ? JSON.parse(fs.readFileSync(arq, 'utf8')) : {};
	if (simulado[HASH_ITAU]) {
		const dados = simulado[HASH_ITAU];
		dados.data.debit = (dados.data.debit || []).filter((t) => t.transactionId !== 'itau-d-pend');
		dados.data.debit.push({ transactionId: 'itau-d-pend', date: D(0), amount: 250, description: 'PIX AGENDADO FORNECEDOR', type: 'PIX', status: 'PENDING' });
		dados.saldo = { balance: 18341.2 };
		fs.writeFileSync(arq, JSON.stringify(simulado, null, 2));
		await u.sql(`DELETE FROM ${u.T('publico', 'cad_extratobanco_saldo')} WHERE CT_MOVTO_ID = ? AND ORIGEM = 'F'`, [ITAU]);
		await u.sql(`UPDATE ${u.T('financeiro', 'ct_mvto')} SET OPENFINANCE_SITUACAO = 'O' WHERE CODIGO = ?`, [ITAU]);
		await u.api('POST', '/conciliacao_bancaria/open_finance/sincronizar', { conta: ITAU });
		for (let i = 0; i < 20; i++) {
			const [s] = await u.sql(`SELECT OPENFINANCE_SITUACAO s FROM ${u.T('financeiro', 'ct_mvto')} WHERE CODIGO = ?`, [ITAU]);
			if (s.s !== 'P') break;
			await new Promise((r) => setTimeout(r, 500));
		}
	} else ctx.avisos.push('Conciliação - saldos: Open Finance simulado sem a conta do Itaú (rode antes dados/conciliacao_bancaria.js).');
	ctx.contagem['conciliação - saldos'] = `Bradesco: ${lanc.length} lançamentos, ${t1.length + t2.length} linhas OFX (buraco de 3 dias), 1 saldo à mão; Itaú: saldo do Open Finance e 1 pendente`;
}

module.exports = { gerar };

if (require.main === module) {
	(async () => {
		const ctx = { avisos: [], contagem: {} };
		await u.prepararApi();
		await gerar(ctx);
		console.log('Conciliação - saldos:', ctx.contagem, ctx.avisos, u.falhas);
		await u.fechar();
	})().catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
