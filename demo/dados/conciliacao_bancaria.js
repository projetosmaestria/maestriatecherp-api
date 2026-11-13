// Conciliação bancária (Financeiro > Conciliação bancária): títulos, lançamento e regras de texto fictícios e
//  - um extrato OFX da conta do Banco do Brasil (importado pela API, como a tela faz), com os casos da tela: sugestão
//    exata, diferença a maior (juros), a menor (desconto ou parcial), dois Pix iguais do mesmo CPF, lançamento já
//    existente na conta, regra de texto (tarifa com conta a pagar já baixada), rendimento e transferência sem par;
//  - a conta do Itaú no Open Finance simulado (demo/open_finance_simulado.json, sem chamar a TecnoSpeed: a API demo
//    roda com OPEN_FINANCE_SIMULADO=S), com Pix classificados certo (tipo "PIX" de entrada e de saída), título a pagar
//    pelo CNPJ e consentimento vencendo (aviso no sino).
// Pode rodar sozinho sobre um demo já gerado: node demo/dados/conciliacao_bancaria.js (não repete o que já existe).
const fs = require('fs');
const path = require('path');
const u = require('./util');

const BB = 4;
const ITAU = 7;
const PLANO = { tarifa: 36, rendimento: 10, transferencia: 42, venda: 4, compra: 13, energia: 23 };
const HASH_ITAU = 'demo-itau-0001';
const r2 = (v) => Math.round(v * 100) / 100;
const ofxData = (d) => d.replace(/-/g, '') + '120000[-3:BRT]';

async function gerar(ctx) {
	const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('financeiro', 'ct_receb')} WHERE DOCUMENTO LIKE 'DC-%'`);
	if (ja.qtd > 0) { ctx.avisos.push('Conciliação bancária: dados já gerados (títulos DC-*); nada foi repetido.'); return; }
	const D = (n) => u.dia(n);
	const clientes = await u.sql(`SELECT CODIGO, NOME, CPF FROM ${u.T('publico', 'cad_clie')} WHERE CPF <> '' ORDER BY CODIGO LIMIT 6`);
	const fornecedores = await u.sql(`SELECT CODIGO, RAZAO_SOCIAL, CNPJ FROM ${u.T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 4`);
	const [c1, c2, c3, c4, c5] = clientes;
	const [f1, f2, f3] = fornecedores;

	const receber = (doc, cliente, valor, venc) => ({
		FILIAL: 1, DOCUMENTO: doc, CLIENTE: cliente.CODIGO, VALOR: valor, VENCIMENTO: venc, HISTORICO: `Venda - ${doc}`, CENTRO_CUSTO: PLANO.venda, DEPART: 1,
		VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_RECEBIMENTO: 2, VENDEDOR: 1, DATA_LANCAMENTO: D(-40), PARCELA: '1', COMPETENCIA: venc.slice(0, 7) + '-01', PROVISAO: 'N',
	});
	const pagar = (doc, forn, valor, venc) => ({
		FILIAL: 1, DOCUMENTO: doc, FORNECEDOR: forn.CODIGO, VALOR: valor, VENCIMENTO: venc, HISTORICO: `Compra - ${doc}`, CENTRO_CUSTO: PLANO.compra, DEPART: 1,
		VALOR_PAGO: 0, DATA_PGTO: '0000-00-00', TIPO_PAGAMENTO: 2, DATA_LANCAMENTO: D(-40), PARCELA: 1, COMPETENCIA: venc.slice(0, 7) + '-01', ACEITE: 'S', LIBERADO_PAGAMENTO: 'S',
	});
	for (const t of [
		receber('DC-4136-2', c1, 1101.06, D(-12)), receber('DC-4107-1', c2, 3052.97, D(-11)), receber('DC-4210-1', c3, 500, D(-9)),
		receber('DC-5000-1', c4, 250, D(-7)), receber('DC-5000-2', c4, 250, D(23)), receber('DC-6100-1', c5, 780, D(-15)),
	]) await u.inserir('financeiro', 'ct_receb', [t]);
	for (const t of [pagar('DC-NF 88123', f1, 2340, D(-6)), pagar('DC-NF 90455', f3, 640, D(-14))]) await u.inserir('financeiro', 'ct_pagar', [t]);

	// Lançamento já existente na conta (débito automático lançado no SAX, ainda não conciliado)
	await u.inserir('financeiro', 'mv_conta', [{
		CONTA: BB, DATA_MVTO: D(-5), CREDITO_DEBITO: 'D', VALOR: 132.47, HISTORICO: 'Débito automático - energia elétrica', CENTRO_CUSTO: PLANO.energia, CONCILIADO: 'N',
		DATA_CONCILIACAO: '0000-00-00', LANCAMENTO_DIRETO: 'S', LIG_ID_CENTROCUSTO: 1, DEPART: 0, COMPETENCIA: D(-5).slice(0, 8) + '01',
	}]);
	await u.sql(`UPDATE ${u.T('financeiro', 'ct_mvto')} SET SALDO_SISTEMA = SALDO_SISTEMA - 132.47 WHERE CODIGO = ?`, [BB]);

	// Regras de texto: as três antigas do demo (criadas sem plano) dão lugar a duas completas
	await u.sql(`DELETE FROM ${u.T('publico', 'cad_extratobanco_texto')} WHERE IFNULL(CENTRO_CUSTO, 0) = 0`);
	await u.inserir('publico', 'cad_extratobanco_texto', [
		{ CT_MOVTO_ID: 0, BANCO: '', DESCRICAO: 'TARIFA', TIPO_TEXTO_ID: 1, CENTRO_CUSTO: PLANO.tarifa, LIG_ID_CENTROCUSTO: 1, HISTORICO: 'Tarifa bancária', GERA_CONTAS_A_PAGAR: 'S', FORNECEDOR_ID: f2.CODIGO, FILIAL_ID: 1, TIPO_RECEBIMENTO_ID: 6 },
		{ CT_MOVTO_ID: BB, BANCO: '001-9', DESCRICAO: 'RENDE FACIL', TIPO_TEXTO_ID: 4, CENTRO_CUSTO: PLANO.rendimento, LIG_ID_CENTROCUSTO: 1, HISTORICO: 'Rendimento da aplicação automática', GERA_CONTAS_A_PAGAR: 'N', FORNECEDOR_ID: 0, FILIAL_ID: 0, TIPO_RECEBIMENTO_ID: 0 },
	]);

	// ---------- extrato OFX do Banco do Brasil ----------
	const cpf4 = c4.CPF;
	const transacoes = [
		[D(-12), 1101.06, 'PIX RECEBIDO 4136-2'],
		[D(-12), -12.5, 'TARIFA PIX ENVIADO'],
		[D(-10), 3100, 'LIQ COBRANCA 4107-1'],
		[D(-8), 480, 'TED RECEBIDA DOC 4210-1'],
		[D(-7), 250, `PIX RECEBIDO ${cpf4}`],
		[D(-7), 250, `PIX RECEBIDO ${cpf4}`],
		[D(-6), -2340, 'PAGTO BOLETO NF 88123'],
		[D(-5), -132.47, 'DEB AUTOMATICO COPEL'],
		[D(-4), -1500, 'TRANSF ENTRE CONTAS MESMA TITULARIDADE'],
		[D(-3), -39.9, 'TARIFA MANUTENCAO CONTA'],
		[D(-2), 18.37, 'RENDIMENTO APLIC AUTOMATICA'],
		[D(-1), 64.2, 'RENDE FACIL'],
	];
	const [conc] = await u.sql(`SELECT IFNULL(SUM(IF(CREDITO_DEBITO = 'C', VALOR, -VALOR)), 0) s FROM ${u.T('financeiro', 'mv_conta')} WHERE CONTA = ? AND CONCILIADO = 'S'`, [BB]);
	const saldo = r2(Number(conc.s) + transacoes.reduce((s, t) => s + t[1], 0));
	const linhas = transacoes.map(([d, v, m], i) => ['<STMTTRN>', `<TRNTYPE>${v < 0 ? 'DEBIT' : 'CREDIT'}`, `<DTPOSTED>${ofxData(d)}`, `<TRNAMT>${v.toFixed(2)}`,
		`<FITID>DC${d.replace(/-/g, '')}${String(i + 1).padStart(3, '0')}`, `<MEMO>${m}`, '</STMTTRN>'].join('\n')).join('\n');
	const ofx = ['OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252', 'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '',
		'<OFX>', '<BANKMSGSRSV1>', '<STMTTRNRS>', '<STMTRS>', '<CURDEF>BRL', '<BANKACCTFROM>', '<BANKID>001', '<BRANCHID>3456-7', '<ACCTID>45678-9', '<ACCTTYPE>CHECKING', '</BANKACCTFROM>',
		'<BANKTRANLIST>', `<DTSTART>${ofxData(D(-12))}`, `<DTEND>${ofxData(D(-1))}`, linhas, '</BANKTRANLIST>',
		'<LEDGERBAL>', `<BALAMT>${saldo.toFixed(2)}`, `<DTASOF>${ofxData(D(-1))}`, '</LEDGERBAL>', '</STMTRS>', '</STMTTRNRS>', '</BANKMSGSRSV1>', '</OFX>', ''].join('\n');
	const arqOfx = path.join(__dirname, '..', 'extrato_conciliacao.ofx');
	fs.writeFileSync(arqOfx, ofx);
	await u.api('POST', '/conciliacao_bancaria/importar_ofx', { conteudo: ofx, arquivo: 'extrato_conciliacao.ofx' });

	// ---------- Open Finance simulado (Itaú) ----------
	const cnpjF3 = String(f3.CNPJ || '').replace(/\D/g, '');
	const cpf5 = String(c5.CPF || '').replace(/\D/g, '');
	const simulado = {
		[HASH_ITAU]: {
			consentimento_ate: D(10),
			// Saldo disponível do banco (GET /balance/openfinance/realtime no simulado: aba Saldos)
			saldo: { balance: 18341.2 },
			data: {
				credit: [
					{ transactionId: 'itau-c-001', date: D(-15), amount: 780, description: `PIX RECEBIDO ${c5.NOME.split(' ')[0].toUpperCase()}`, type: 'PIX', documentNumber: { value: cpf5 } },
					{ transactionId: 'itau-c-002', date: D(-9), amount: 1200, description: 'TED RECEBIDA CLIENTE', type: 'CREDIT' },
				],
				debit: [
					{ transactionId: 'itau-d-001', date: D(-14), amount: 640, description: 'PIX ENVIADO FORNECEDOR', type: 'PIX', participantReceiver: { documentNumber: { value: cnpjF3 } } },
					{ transactionId: 'itau-d-002', date: D(-10), amount: 8.9, description: 'TARIFA PIX', type: 'DEBIT' },
					{ transactionId: 'itau-d-003', date: D(-3), amount: 89.9, description: 'TARIFA PACOTE SERVICOS', type: 'DEBIT' },
				],
			},
		},
	};
	fs.writeFileSync(path.join(__dirname, '..', 'open_finance_simulado.json'), JSON.stringify(simulado, null, 2));
	await u.sql(`UPDATE ${u.T('financeiro', 'ct_mvto')} SET OPEN_FINANCE = 1, OPENFINANCE_HASH = ?, OPENFINANCE_ID = 'demo-consentimento', OPENFINANCE_SINCRONIZADO_ATE = NULL WHERE CODIGO = ?`, [HASH_ITAU, ITAU]);
	await u.api('POST', '/conciliacao_bancaria/open_finance/sincronizar', { conta: ITAU });
	for (let i = 0; i < 20; i++) {
		const [s] = await u.sql(`SELECT OPENFINANCE_SITUACAO s FROM ${u.T('financeiro', 'ct_mvto')} WHERE CODIGO = ?`, [ITAU]);
		if (s.s !== 'P') break;
		await new Promise((r) => setTimeout(r, 500));
	}
	ctx.contagem['conciliação bancária'] = `${transacoes.length} linhas OFX + ${simulado[HASH_ITAU].data.credit.length + simulado[HASH_ITAU].data.debit.length} Open Finance`;
}

module.exports = { gerar };

if (require.main === module) {
	(async () => {
		const ctx = { avisos: [], contagem: {} };
		await u.prepararApi();
		await gerar(ctx);
		console.log('Conciliação bancária:', ctx.contagem, ctx.avisos, u.falhas);
		await u.fechar();
	})().catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
