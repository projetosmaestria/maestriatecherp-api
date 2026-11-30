// Teste de ponta a ponta da cobrança registrada no demo: API (DEMO_API, padrão 3030) + Sicoob simulado (3091), nada sai
// da máquina. Pré-requisito: o gerador (node demo/dados/cobranca_bancaria.js) já rodado.
// Confere: boletos registrados com o nosso número com dígito em ct_receb, rejeitado antes do banco, prorrogação no banco,
// liquidações baixadas pela conferência (valor, conta do convênio, tarifa), conferir de novo não baixa duas vezes,
// baixa manual pela web de boleto do SAX Web liberada e comunicada ao banco, alteração de valor por outra tela enviada
// ao banco, falha de comunicação com nova tentativa, título novo de qualquer origem registrado sozinho, boleto antigo da
// remessa do desktop baixado pela movimentação da API e o aviso do webhook.
// Rodar: DEMO_API=http://localhost:3031 node demo/testar_cobranca.js
const u = require('./dados/util');

const SIM = `http://127.0.0.1:${process.env.PORTA_SICOOB || 3091}`;
const simular = async (rota, corpo) => (await fetch(`${SIM}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const estadoSim = async () => (await fetch(`${SIM}/_simular/estado`)).json();
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
	console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
	if (!ok) falhas += 1;
}

(async () => {
	await u.prepararApi();
	const T = u.T;
	const [tipo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = 'Boleto Sicoob'`);
	if (!tipo) throw new Error('Rode antes: node demo/dados/cobranca_bancaria.js');
	const [conv] = await u.sql(`SELECT * FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipo.c]);
	const titulo = async (doc) => (await u.sql(`SELECT R.*, X.SITUACAO, X.NOSSO_NUMERO, X.NOSSO_NUMERO_TEXTO, X.MENSAGEM, X.ID AS BOLETO, X.PAGAMENTO_AVISADO
		FROM ${T('financeiro', 'ct_receb')} R LEFT JOIN ${T('financeiro', 'cobranca_titulo')} X ON X.CONTA_RECEBER_ID = R.CODIGO
		WHERE R.DOCUMENTO = ? ORDER BY X.ID DESC LIMIT 1`, [doc]))[0];
	const rotina = (conferir2 = false) => u.api('POST', '/cobranca_bancaria/rotina', { conferir: conferir2 });

	// 1. Registro automático (gerador)
	const t1 = await titulo('BOL-0001');
	const t3 = await titulo('BOL-0003');
	conferir('boleto registrado grava o nosso número com dígito em ct_receb', /^\d{7}-\d$/.test(t3.NUM_BLOQUETO) && t3.NUM_BLOQUETO === t3.NOSSO_NUMERO_TEXTO, `${t3.NUM_BLOQUETO} / ${t3.NOSSO_NUMERO_TEXTO}`);
	conferir('linha digitável e data do registro no título (o desktop enxerga)', !!t3.LINHA_DIGITAVEL && !!t3.DATA_REGISTRO_BOLETO_API && String(t3.BOLETO_API_ID) === String(t3.NOSSO_NUMERO));
	const t5 = await titulo('BOL-0005');
	conferir('cliente com CEP incompleto: rejeitado sem ir ao banco', t5.SITUACAO === 'REJEITADO' && !t5.NUM_BLOQUETO && /CEP/.test(t5.MENSAGEM), t5.MENSAGEM);
	const sim = await estadoSim();
	conferir('o banco recebeu só os 5 válidos', sim.boletos.length === 5, `${sim.boletos.length}`);

	// 2. Prorrogação e baixa a pedido
	const t4 = await titulo('BOL-0004');
	const b4 = sim.boletos.find((b) => b.nossoNumero === Number(t4.NOSSO_NUMERO));
	conferir('prorrogação: vencimento do título = vencimento no banco', b4 && b4.dataVencimento === t4.VENCIMENTO, `${b4 && b4.dataVencimento} x ${t4.VENCIMENTO}`);
	const t6 = await titulo('BOL-0006');
	conferir('baixa só do boleto: banco baixado, título em aberto', t6.SITUACAO === 'BAIXADO' && Number(t6.VALOR_PAGO) === 0 && t6.BAIXADO_API === 'S');

	// 3. Liquidação pela conferência
	conferir('pago no banco: título baixado com o valor e a data', Number(t1.VALOR_PAGO) === 1250 && t1.DATA_PGTO === u.dia(0) && t1.SITUACAO === 'LIQUIDADO', `${t1.VALOR_PAGO} ${t1.DATA_PGTO} ${t1.SITUACAO}`);
	const lanc = await u.sql(`SELECT M.CONTA, M.VALOR, M.CREDITO_DEBITO FROM ${T('financeiro', 'contas_mvtos')} V JOIN ${T('financeiro', 'mv_conta')} M ON M.CODIGO = V.MVTO_CONTA WHERE V.CT_PAGAR_RECEB = ? AND V.PAGAR_RECEB = 'R'`, [t1.CODIGO]).catch((e) => [{ erro: e.message }]);
	conferir('lançamento de crédito na conta do convênio (Sicoob)', lanc.length === 1 && Number(lanc[0].VALOR) === 1250 && Number(lanc[0].CONTA) === 10 && lanc[0].CREDITO_DEBITO === 'C', JSON.stringify(lanc));
	const tarifas = await u.sql(`SELECT VALOR FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'TAR %' AND VALOR_PAGO > 0 ORDER BY CODIGO DESC LIMIT 2`);
	conferir('tarifa do banco lançada como pagamento já baixado', tarifas.length === 2, JSON.stringify(tarifas));
	const [ev1] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'cobranca_evento')} WHERE CONVENIO_ID = ? AND TIPO = 'LIQUIDACAO' AND SITUACAO = 'PROCESSADO'`, [conv.ID]);
	const [mv1] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'mv_conta')} WHERE CONTA = 10`);
	await rotina(true);
	const [ev2] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'cobranca_evento')} WHERE CONVENIO_ID = ? AND TIPO = 'LIQUIDACAO'`, [conv.ID]);
	const [mv2] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'mv_conta')} WHERE CONTA = 10`);
	conferir('conferir de novo não baixa duas vezes', Number(ev1.q) === 2 && Number(ev2.q) === 2 && Number(mv1.q) === Number(mv2.q), `${ev1.q}/${ev2.q} eventos, ${mv1.q}/${mv2.q} lançamentos`);

	// 4. Baixa manual pela web de boleto do SAX Web: liberada e comunicada ao banco
	const r = await u.api('POST', '/baixa_titulos', { tipo: 'R', titulos: [{ codigo: t3.CODIGO }], data: u.dia(0), conta: 10, formas: { dinheiro: Number(t3.VALOR) } }, { tolerar: true });
	conferir('baixa pela web de boleto do SAX Web é aceita', !!r, u.falhas.slice(-1)[0]);
	await rotina();
	const s3 = (await estadoSim()).boletos.find((b) => b.nossoNumero === Number(t3.NOSSO_NUMERO));
	conferir('a varredura mandou a baixa ao banco', s3 && s3.situacaoBoleto === 'Baixado', s3 && s3.situacaoBoleto);

	// 5. Alteração de valor por outra tela (PUT contas_receber) → ALTERAR no banco
	await u.api('PUT', `/contas_receber/${t4.CODIGO}`, { valor: 3300 });
	await rotina();
	const s4 = (await estadoSim()).boletos.find((b) => b.nossoNumero === Number(t4.NOSSO_NUMERO));
	conferir('valor alterado em Contas a receber chega ao banco', s4 && Number(s4.valor) === 3300, s4 && s4.valor);

	// 6. Título novo de qualquer origem + falha de comunicação com nova tentativa
	await simular('/_simular/falhar', { vezes: 1, status: 503 });
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' LIMIT 1`);
	const [cli] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(CEP, '-', '')) = 8 AND TRIM(BAIRRO) <> '' AND TRIM(ENDERECO) <> ''
		AND LENGTH(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '')) IN (11, 14) ORDER BY CODIGO LIMIT 1 OFFSET 30`);
	await u.api('POST', '/contas_receber/', { filial: 1, cliente: cli.c, documento: 'BOL-0007', vendedor: 4, valor: 99.9, vencimento: u.dia(9), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: 'Teste de nova tentativa' });
	await rotina();
	let [f7] = await u.sql(`SELECT F.SITUACAO, F.TENTATIVAS FROM ${T('financeiro', 'cobranca_fila')} F JOIN ${T('financeiro', 'ct_receb')} R ON R.CODIGO = F.CONTA_RECEBER_ID WHERE R.DOCUMENTO = 'BOL-0007'`);
	conferir('banco indisponível: comando volta para a fila', f7 && f7.SITUACAO === 'PENDENTE' && Number(f7.TENTATIVAS) === 1, JSON.stringify(f7));
	await u.sql(`UPDATE ${T('financeiro', 'cobranca_fila')} SET PROXIMA_TENTATIVA = NOW() WHERE SITUACAO = 'PENDENTE'`);
	await rotina();
	const t7 = await titulo('BOL-0007');
	conferir('nova tentativa registra (consulta antes, sem duplicar)', t7.SITUACAO === 'REGISTRADO' && (await estadoSim()).boletos.filter((b) => b.nossoNumero === Number(t7.NOSSO_NUMERO)).length === 1, t7.SITUACAO);

	// 7. Boleto antigo da remessa do desktop (NUM_BLOQUETO gravado pelo desktop) pago e lido pela movimentação da API
	const [ag] = await u.sql(`SELECT AGENCIA a FROM ${T('financeiro', 'ct_mvto')} WHERE CODIGO = 10`);
	const sicoob = require('../services/financeiro/cobranca_bancaria/bancos/sicoob');
	const nnDesktop = 700 + (Math.floor(Date.now() / 1000) % 290); // número livre a cada rodada (o pago de uma rodada anterior continua no demo)
	const nb = sicoob.formatarNossoNumero(nnDesktop, { agencia: ag.a, numeroCliente: conv.NUMERO_CLIENTE });
	const rr = await u.api('POST', '/contas_receber/', { filial: 1, cliente: cli.c, documento: `BOL-REM${nnDesktop}`, vendedor: 4, valor: 320, vencimento: u.dia(5), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: 'Boleto da remessa antiga', num_bloqueto: nb });
	const codRem = u.idDe(rr);
	await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET EM_REMESSA = 'S', DATA_LANCAMENTO = ? WHERE CODIGO = ?`, [u.dia(-40), codRem]);
	await simular('/_simular/pagar', { nossoNumero: nnDesktop, valor: 320, vencimento: u.dia(5), data: u.dia(0), tarifa: 0 });
	await rotina(true);
	const [rem] = await u.sql(`SELECT VALOR_PAGO v FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO = ?`, [codRem]);
	conferir('boleto da remessa do desktop baixado pela movimentação da API', Number(rem.v) === 320, rem.v);

	// 8. Webhook: aviso marca o boleto como "pagamento avisado"
	const resp = await fetch(`${u.API}/cobranca_bancaria/webhook/${conv.WEBHOOK_CHAVE}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ evento: { nossoNumero: Number(t7.NOSSO_NUMERO) } }) });
	await new Promise((ok) => setTimeout(ok, 1500));
	const t7b = await titulo('BOL-0007');
	conferir('webhook responde 200 e marca o pagamento avisado', resp.status === 200 && !!t7b.PAGAMENTO_AVISADO, `${resp.status} ${t7b.PAGAMENTO_AVISADO}`);
	const outra = await fetch(`${u.API}/cobranca_bancaria/webhook/${'0'.repeat(48)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
	conferir('webhook com chave desconhecida: 404', outra.status === 404, outra.status);

	// 9. Situação para as telas
	const sit = await u.api('GET', `/cobranca_bancaria/situacoes?codigos=${t1.CODIGO},${t5.CODIGO},${t7.CODIGO}`);
	conferir('situações para as listagens', sit[t1.CODIGO].situacao === 'LIQUIDADO' && sit[t5.CODIGO].situacao === 'REJEITADO' && sit[t7.CODIGO].situacao === 'REGISTRADO', JSON.stringify(sit));

	console.log(falhas ? `\n${falhas} conferência(s) falharam.` : '\nTudo certo.');
	await u.fechar();
	process.exit(falhas ? 1 : 0);
})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
