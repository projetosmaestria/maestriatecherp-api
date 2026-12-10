// Teste de ponta a ponta da cobrança registrada na Cresol no demo: API (DEMO_API, padrão 3030) + Cresol simulada (3092),
// nada sai da máquina. Pré-requisito: o gerador (node demo/dados/cobranca_cresol.js) já rodado.
// Confere: usuário e senha copiados do SAX desktop, nosso número no formato do desktop (09 + 11 dígitos + DV, inclusive
// "P") e id da Cresol em ct_receb (CRESOL_ID/BOLETO_API_ID), prorrogação e baixa a pedido no banco, liquidação baixada
// pela conferência com juros e tarifa, conferir de novo não baixa duas vezes, valor alterado substitui o boleto,
// falha de comunicação com nova tentativa sem duplicar, boleto antigo registrado pelo desktop baixado pela conferência,
// baixa por decurso de prazo só avisada, sem aviso de pagamento (webhook) e o teste de conexão.
// Rodar: DEMO_API=http://localhost:3031 PORTA_CRESOL=3192 node demo/testar_cobranca_cresol.js
const u = require('./dados/util');
const cresol = require('../services/financeiro/cobranca_bancaria/bancos/cresol');

const SIM = `http://127.0.0.1:${process.env.PORTA_CRESOL || 3092}`;
const simular = async (rota, corpo) => (await fetch(`${SIM}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estadoSim = async () => (await fetch(`${SIM}/_simular/estado`)).json();
const noBanco = async (nn) => (await estadoSim()).titulos.filter((t) => Number(t.nossoNumero) === Number(nn));
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
	console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
	if (!ok) falhas += 1;
}

(async () => {
	await u.prepararApi();
	const T = u.T;
	const [tipo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = 'Boleto Cresol'`);
	if (!tipo) throw new Error('Rode antes: node demo/dados/cobranca_cresol.js');
	const [conv] = await u.sql(`SELECT * FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipo.c]);
	const titulo = async (doc) => (await u.sql(`SELECT R.*, X.SITUACAO, X.NOSSO_NUMERO, X.NOSSO_NUMERO_TEXTO, X.MENSAGEM, X.ID AS BOLETO, X.ID_BANCO
		FROM ${T('financeiro', 'ct_receb')} R LEFT JOIN ${T('financeiro', 'cobranca_titulo')} X ON X.CONTA_RECEBER_ID = R.CODIGO
		WHERE R.DOCUMENTO = ? ORDER BY X.ID DESC LIMIT 1`, [doc]))[0];
	const rotina = (conferir2 = false) => u.api('POST', '/cobranca_bancaria/rotina', { conferir: conferir2 });
	await rotina(); // comandos que ficaram na fila do gerador

	// 1. Convênio: login do desktop copiado (cifrado), sem Pix
	const tela = await u.api('GET', `/cobranca_bancaria/convenio/${tipo.c}`);
	conferir('usuário e senha da API copiados do SAX desktop', !!conv.USUARIO_API_CIFRADO && tela.credenciais.login_api && tela.credenciais.login_desktop && conv.PIX === 'N', JSON.stringify(tela.credenciais));
	conferir('senha nunca volta para a tela', !JSON.stringify(tela).includes('senha-demo-cresol') && !JSON.stringify(tela).includes('usuario.demo'));

	// 2. Registro: nosso número como o desktop e id da Cresol nos campos do desktop
	const t2 = await titulo('CRE-0002');
	conferir('nosso número no formato do desktop (09 + 11 dígitos + DV)', /^09\d{11}-[0-9P]$/.test(t2.NUM_BLOQUETO) && t2.NUM_BLOQUETO === t2.NOSSO_NUMERO_TEXTO, t2.NUM_BLOQUETO);
	conferir('id da Cresol em CRESOL_ID e BOLETO_API_ID (2ª via do desktop)', !!t2.ID_BANCO && t2.CRESOL_ID === t2.ID_BANCO && String(t2.BOLETO_API_ID) === t2.ID_BANCO, `${t2.CRESOL_ID} ${t2.BOLETO_API_ID} ${t2.ID_BANCO}`);
	const t3 = await titulo('CRE-0003');
	conferir('dígito "P" aceito', /-P$/.test(t3.NUM_BLOQUETO) ? (await noBanco(t3.NOSSO_NUMERO)).length === 1 : true, t3.NUM_BLOQUETO);

	// 3. Prorrogação e baixa a pedido
	const t4 = await titulo('CRE-0004');
	const [s4] = await noBanco(t4.NOSSO_NUMERO);
	conferir('prorrogação: vencimento do título = vencimento na Cresol', s4 && s4.dtVencimento === String(t4.VENCIMENTO).slice(0, 10), `${s4 && s4.dtVencimento} x ${t4.VENCIMENTO}`);
	const t5 = await titulo('CRE-0005');
	const [s5] = await noBanco(t5.NOSSO_NUMERO);
	conferir('baixa só do boleto: baixado na Cresol, título em aberto', t5.SITUACAO === 'BAIXADO' && s5 && s5.status === 'BAIXADO_MANUALMENTE' && Number(t5.VALOR_PAGO) === 0, `${t5.SITUACAO} ${s5 && s5.status}`);

	// 4. Liquidação pela conferência (gerador pagou o CRE-0001 com juros e tarifa)
	const t1 = await titulo('CRE-0001');
	conferir('pago na Cresol: título baixado com juros', Number(t1.VALOR_PAGO) === 982.5 && t1.SITUACAO === 'LIQUIDADO', `${t1.VALOR_PAGO} ${t1.SITUACAO}`);
	await rotina(true);
	const [ev1] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'cobranca_evento')} WHERE CONVENIO_ID = ?`, [conv.ID]);
	await rotina(true);
	const [ev2] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'cobranca_evento')} WHERE CONVENIO_ID = ?`, [conv.ID]);
	const [pg] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB = ?`, [t1.CODIGO]);
	conferir('conferir de novo não baixa duas vezes', Number(ev1.q) === Number(ev2.q) && Number(pg.q) === 1, `${ev1.q}/${ev2.q} eventos, ${pg.q} baixa(s)`);
	const tarifas = await u.sql(`SELECT VALOR v FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'TAR %' AND TIPO_PAGAMENTO = ?`, [tipo.c]);
	conferir('tarifa da Cresol lançada como pagamento já baixado', tarifas.length === 1 && Number(tarifas[0].v) === 2.1, JSON.stringify(tarifas));

	// 5. Valor alterado em Contas a receber: a Cresol não altera valor → boleto baixado e um novo registrado
	const nnAntes = t2.NOSSO_NUMERO;
	await u.api('PUT', `/contas_receber/${t2.CODIGO}`, { valor: 1600 });
	await rotina();
	await rotina();
	const t2b = await titulo('CRE-0002');
	const [velho] = await noBanco(nnAntes);
	const [novo] = await noBanco(t2b.NOSSO_NUMERO);
	conferir('valor alterado: boleto antigo baixado na Cresol', velho && velho.status === 'BAIXADO_MANUALMENTE', velho && velho.status);
	conferir('valor alterado: boleto novo registrado com o valor novo', Number(t2b.NOSSO_NUMERO) !== Number(nnAntes) && t2b.SITUACAO === 'REGISTRADO' && novo && Number(novo.valorNominal) === 1600 && t2b.NUM_BLOQUETO === t2b.NOSSO_NUMERO_TEXTO,
		`${nnAntes} → ${t2b.NOSSO_NUMERO} ${t2b.SITUACAO} ${novo && novo.valorNominal}`);

	// 6. Título novo + Cresol indisponível: volta para a fila e a nova tentativa consulta antes (sem duplicar)
	await simular('/_simular/falhar', { vezes: 1, status: 503 });
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' LIMIT 1`);
	const [cli] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(CEP, '-', '')) = 8 AND TRIM(BAIRRO) <> '' AND TRIM(ENDERECO) <> ''
		AND LENGTH(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '')) IN (11, 14) ORDER BY CODIGO LIMIT 1 OFFSET 50`);
	await u.api('POST', '/contas_receber/', { filial: 1, cliente: cli.c, documento: 'CRE-0007', vendedor: 4, valor: 77.7, vencimento: u.dia(9), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: 'Teste de nova tentativa' });
	await rotina();
	const [f7] = await u.sql(`SELECT F.SITUACAO, F.TENTATIVAS FROM ${T('financeiro', 'cobranca_fila')} F JOIN ${T('financeiro', 'ct_receb')} R ON R.CODIGO = F.CONTA_RECEBER_ID WHERE R.DOCUMENTO = 'CRE-0007'`);
	conferir('Cresol indisponível: comando volta para a fila', f7 && f7.SITUACAO === 'PENDENTE' && Number(f7.TENTATIVAS) === 1, JSON.stringify(f7));
	await u.sql(`UPDATE ${T('financeiro', 'cobranca_fila')} SET PROXIMA_TENTATIVA = NOW() WHERE SITUACAO = 'PENDENTE'`);
	await rotina();
	const t7 = await titulo('CRE-0007');
	conferir('nova tentativa registra sem duplicar', t7.SITUACAO === 'REGISTRADO' && (await noBanco(t7.NOSSO_NUMERO)).length === 1 && !!t7.CRESOL_ID, `${t7.SITUACAO} ${t7.CRESOL_ID}`);

	// 7. Boleto antigo registrado pelo SAX desktop (NUM_BLOQUETO e CRESOL_ID gravados por ele), pago e lido pela conferência
	const nnDesktop = 300 + (Math.floor(Date.now() / 1000) % 190);
	const rr = await u.api('POST', '/contas_receber/', { filial: 1, cliente: cli.c, documento: `CRE-DESK${nnDesktop}`, vendedor: 4, valor: 410, vencimento: u.dia(5), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: 'Boleto registrado pelo desktop', num_bloqueto: cresol.formatarNossoNumero(nnDesktop) });
	const codDesk = u.idDe(rr);
	await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET DATA_LANCAMENTO = ?, CRESOL_ID = '9990001' WHERE CODIGO = ?`, [u.dia(-40), codDesk]);
	// Como na Cresol real (caso da estefani, 10/12/2026): a data de processamento é a do registro, 40 dias atrás;
	// a conferência acha o boleto pela consulta do id gravado pelo desktop (CRESOL_ID), não pela listagem por data
	await simular('/_simular/pagar', { id: '9990001', nossoNumero: nnDesktop, valor: 410, vencimento: u.dia(5), data: u.dia(0), registro: u.dia(-40) });
	await rotina(true);
	const [desk] = await u.sql(`SELECT VALOR_PAGO v FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO = ?`, [codDesk]);
	conferir('boleto registrado pelo desktop baixado pela conferência', Number(desk.v) === 410, desk.v);

	// 8. Baixa por decurso de prazo: o título continua em aberto e quem configurou é avisado (ação 09 = NADA)
	await simular('/_simular/vencer', { nossoNumero: t3.NOSSO_NUMERO });
	await rotina(true);
	const t3b = await titulo('CRE-0003');
	conferir('decurso de prazo: boleto baixado, título em aberto', t3b.SITUACAO === 'BAIXADO' && Number(t3b.VALOR_PAGO) === 0 && t3b.BAIXADO_API === 'S', `${t3b.SITUACAO} ${t3b.VALOR_PAGO} ${t3b.BAIXADO_API}`);

	// 9. Sem aviso de pagamento e teste de conexão
	const wh = await u.api('POST', `/cobranca_bancaria/convenio/${tipo.c}/webhook`, {}, { tolerar: true });
	conferir('aviso de pagamento recusado para a Cresol', !wh && /não tem aviso de pagamento/.test(u.falhas.slice(-1)[0] || ''), u.falhas.slice(-1)[0]);
	const teste = await u.api('POST', `/cobranca_bancaria/convenio/${tipo.c}/testar`, {});
	conferir('teste de conexão com a Cresol', teste && teste.ok, JSON.stringify(teste));

	console.log(falhas ? `\n${falhas} conferência(s) falharam.` : '\nTudo certo.');
	await u.fechar();
	process.exit(falhas ? 1 : 0);
})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
