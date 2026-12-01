// Teste de ponta a ponta da cobrança registrada por REMESSA CNAB 240 no demo (Caixa SIGCB e Sicoob), contra a API do
// ramo (DEMO_API, padrão 3030) e o retorno simulado de cada banco (demo/retorno_simulado/<banco>.js). Nada sai da
// máquina e tudo é fictício. Cria (ou reaproveita) os tipos "Boleto CEF remessa" e "Boleto Sicoob remessa".
// Confere: boleto já nasce com nosso número e linha digitável válida; prorrogação antes da remessa só refaz o boleto;
// remessa com o número do desktop, títulos "em remessa" e boletos enviados; baixar o arquivo; retorno confirmando,
// rejeitando e liquidando (baixa única na conta do convênio); o mesmo retorno não é importado duas vezes; alteração de
// valor e baixa manual indo na remessa seguinte; descartar devolve à fila; boleto antigo do desktop baixado pelo retorno.
// Rodar: DEMO_API=http://localhost:3031 node demo/testar_cobranca_cnab.js [caixa|sicoob]
const u = require('./dados/util');
const { validarCodigoBarras, linhaDigitavelParaCodigoBarras } = require('../services/financeiro/remessa_pagamento/boleto');

const BANCOS = {
	caixa: { banco: '104', conta: (T) => u.sql(`SELECT CODIGO c, AGENCIA a FROM ${T('financeiro', 'ct_mvto')} WHERE BANCO LIKE '104%' AND TIPO_CONTA = 'B' ORDER BY CODIGO LIMIT 1`), nome: 'Boleto CEF remessa', cedente: '123456', proximo: 5001, prefixo: 'CEF' },
	sicoob: { banco: '756', conta: (T) => u.sql(`SELECT CODIGO c, AGENCIA a FROM ${T('financeiro', 'ct_mvto')} WHERE BANCO LIKE '756%' AND TIPO_CONTA = 'B' ORDER BY CODIGO LIMIT 1`), nome: 'Boleto Sicoob remessa', cedente: '0000054321', proximo: 2001, prefixo: 'SCB' },
};
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
	console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
	if (!ok) falhas += 1;
}
const baixarArquivo = async (id) => {
	const r = await fetch(`${u.API}/cobranca_bancaria/remessa/${id}/arquivo`, { headers: (await cab()) });
	return { status: r.status, texto: Buffer.from(await r.arrayBuffer()).toString('latin1') };
};
let cabecalhos = null;
async function cab() {
	if (!cabecalhos) {
		const { gerar, tokenAplicacao } = require('./token');
		cabecalhos = { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(1) };
	}
	return cabecalhos;
}

async function testar(chave) {
	const cfg = BANCOS[chave];
	const sim = require(`./retorno_simulado/${chave}`);
	const T = u.T;
	console.log(`\n=== ${cfg.nome} (${cfg.banco}) ===`);
	const [conta] = await cfg.conta(T);
	if (!conta) throw new Error(`O demo não tem conta do banco ${cfg.banco}.`);
	// 1. Tipo de recebimento (limpa a rodada anterior: títulos, boletos, remessas e retornos)
	let [tipo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = ?`, [cfg.nome]);
	if (tipo) {
		const [cv] = await u.sql(`SELECT ID i FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipo.c]);
		if (cv) {
			const rem = (await u.sql(`SELECT ID i FROM ${T('financeiro', 'cobranca_remessa')} WHERE CONVENIO_ID = ?`, [cv.i])).map((x) => x.i);
			if (rem.length) await u.sql(`DELETE FROM ${T('financeiro', 'cobranca_remessa_item')} WHERE REMESSA_ID IN (?)`, [rem]);
			for (const t of ['cobranca_remessa', 'cobranca_retorno', 'cobranca_evento', 'cobranca_fila', 'cobranca_titulo']) await u.sql(`DELETE FROM ${T('financeiro', t)} WHERE CONVENIO_ID = ?`, [cv.i]);
		}
		const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE TIPO_RECEBIMENTO = ?`, [tipo.c])).map((x) => x.c);
		if (antigos.length) {
			const mvs = (await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos])).map((x) => x.m);
			await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos]);
			if (mvs.length) await u.sql(`DELETE FROM ${T('financeiro', 'mv_conta')} WHERE CODIGO IN (?)`, [mvs]);
			await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);
		}
		await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET COBRANCA_SAXWEB = 'N', PROX_NOSSO_NUM = ?, SEQ_REMESSA = 41, CEDENTE = ? WHERE CODIGO = ?`, [cfg.proximo, cfg.cedente, tipo.c]);
	} else {
		const id = await u.inserir('financeiro', 'tip_rece', [{
			NOME: cfg.nome, FILIAL: 1, COBRANCA: 'S', CONTA: conta.c, CEDENTE: cfg.cedente, JUROS: 0.033, MULTA: 2, DIAS_MULTA: 0, TIPO_JUROS: 'S', INSTRUCOES_JUROS: '',
			CONFIGURACAO: '', QUEM_NOSSONUM: 'C', PROX_NOSSO_NUM: cfg.proximo, SEQ_REMESSA: 41, BAIXAR_DEVOLVER: 'S', DIAS_BAIXA_DEVOLUCAO: 30, ATIVO: 'S', DATA_CADASTRO: u.dia(-30),
		}]);
		tipo = { c: id };
	}
	// 2. Convênio por remessa CNAB (sem credenciais)
	await u.api('PUT', `/cobranca_bancaria/convenio/${tipo.c}`, {
		banco: cfg.banco, canal: 'CNAB240', numero_cliente: cfg.cedente.replace(/^0+/, ''), modalidade: 1, conta_corrente: '556678', registro: 'A', registrar_a_partir_de: u.dia(-1),
		quem_nosso_numero: 'C', proximo_nosso_numero: cfg.proximo, ativo: 'S',
	});
	const [conv] = await u.sql(`SELECT * FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipo.c]);
	conferir('convênio CNAB gravado sem Pix e ativo', conv.CANAL === 'CNAB240' && conv.PIX === 'N' && conv.ATIVO === 'S', JSON.stringify({ c: conv.CANAL, p: conv.PIX }));

	// 3. Títulos (lançamento manual pela API = "qualquer origem")
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' LIMIT 1`);
	const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(CEP, '-', '')) = 8 AND TRIM(BAIRRO) <> '' AND TRIM(ENDERECO) <> ''
		AND LENGTH(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '')) IN (11, 14) ORDER BY CODIGO LIMIT 4 OFFSET 10`)).map((x) => x.c);
	const docs = ['1', '2', '3', '4'].map((x) => `${cfg.prefixo}-000${x}`);
	const valores = [520, 1310.5, 89.9, 2400];
	const cod = {};
	for (const [i, d] of docs.entries()) {
		const r = await u.api('POST', '/contas_receber/', { filial: 1, cliente: clientes[i], documento: d, vendedor: 4, valor: valores[i], vencimento: u.dia(10 + i * 5), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: `Teste CNAB ${d}` });
		cod[d] = u.idDe(r);
	}
	await u.api('POST', '/cobranca_bancaria/rotina', {});
	const tit = async (d) => (await u.sql(`SELECT R.*, X.ID AS BOLETO, X.SITUACAO, X.NOSSO_NUMERO, X.NOSSO_NUMERO_TEXTO, X.MENSAGEM, X.REMESSA_ID
		FROM ${T('financeiro', 'ct_receb')} R LEFT JOIN ${T('financeiro', 'cobranca_titulo')} X ON X.CONTA_RECEBER_ID = R.CODIGO WHERE R.CODIGO = ? ORDER BY X.ID DESC LIMIT 1`, [cod[d]]))[0];
	let t1 = await tit(docs[0]);
	const ld = String(t1.LINHA_DIGITAVEL || '');
	conferir('boleto nasce com nosso número e linha digitável válida (antes da remessa)', t1.SITUACAO === 'PENDENTE' && t1.NUM_BLOQUETO === t1.NOSSO_NUMERO_TEXTO && ld.length === 47
		&& validarCodigoBarras(linhaDigitavelParaCodigoBarras(ld).codigoBarras).valido, `${t1.SITUACAO} ${t1.NUM_BLOQUETO} ${ld}`);
	conferir('nosso número começa no próximo do tipo', Number(t1.NOSSO_NUMERO) === cfg.proximo, t1.NOSSO_NUMERO);

	// 4. Prorrogação antes da remessa: só refaz o boleto (sem comando na fila)
	const t2a = await tit(docs[1]);
	await u.api('POST', `/cobranca_bancaria/titulo/${cod[docs[1]]}/prorrogar`, { vencimento: u.dia(40) });
	const t2b = await tit(docs[1]);
	const [alt] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'cobranca_fila')} WHERE CONTA_RECEBER_ID = ? AND OPERACAO = 'ALTERAR'`, [cod[docs[1]]]);
	conferir('prorrogar antes da remessa refaz a linha digitável sem comando ao banco', t2b.LINHA_DIGITAVEL !== t2a.LINHA_DIGITAVEL && Number(alt.q) === 0, `${alt.q}`);

	// 5. Remessa
	const prev = await u.api('GET', `/cobranca_bancaria/convenio/${tipo.c}/remessa`);
	conferir('prévia com as 4 entradas e o próximo número 41', prev.itens.length === 4 && Number(prev.proxima_remessa) === 41, JSON.stringify({ n: prev.itens.length, p: prev.proxima_remessa }));
	const rem = await u.api('POST', `/cobranca_bancaria/convenio/${tipo.c}/remessa`, {});
	const [seq] = await u.sql(`SELECT SEQ_REMESSA s FROM ${T('financeiro', 'tip_rece')} WHERE CODIGO = ?`, [tipo.c]);
	conferir('remessa 41 com 4 títulos e a sequência do tipo avança', rem.nsa === 41 && rem.titulos === 4 && Number(seq.s) === 42 && /^cb\d{4}\d{2}\.rem$/i.test(rem.nome), JSON.stringify(rem));
	t1 = await tit(docs[0]);
	conferir('título "em remessa" e boleto enviado', t1.EM_REMESSA === 'S' && t1.NOME_REMESSA === rem.nome && t1.SITUACAO === 'ENVIADO', `${t1.EM_REMESSA} ${t1.NOME_REMESSA} ${t1.SITUACAO}`);
	const arq = await baixarArquivo(rem.id);
	const linhas = arq.texto.split('\r\n').filter(Boolean);
	conferir('arquivo com linhas de 240 colunas e CRLF', arq.status === 200 && linhas.length >= 6 && linhas.every((l) => l.length === 240) && arq.texto.endsWith('\r\n'), `${arq.status} ${linhas.length}`);
	const [r1] = await u.sql(`SELECT SITUACAO s FROM ${T('financeiro', 'cobranca_remessa')} WHERE ID = ?`, [rem.id]);
	conferir('remessa marcada como baixada', r1.s === 'BAIXADA', r1.s);

	// 6. Retorno: confirma 1, 2 e 4, rejeita 3, liquida 1 com juros e tarifa
	const nn = {};
	for (const d of docs) nn[d] = Number((await tit(d)).NOSSO_NUMERO);
	const ret1 = sim.gerar({ remessa: arq.texto, data: u.dia(0), ocorrencias: [
		{ nossoNumero: nn[docs[0]], ocorrencia: '02' }, { nossoNumero: nn[docs[1]], ocorrencia: '02' }, { nossoNumero: nn[docs[3]], ocorrencia: '02' },
		{ nossoNumero: nn[docs[2]], ocorrencia: '03', motivos: chave === 'caixa' ? ['48'] : ['16'] },
		{ nossoNumero: nn[docs[0]], ocorrencia: '06', valorPago: 523.5, juros: 3.5, tarifa: 2.1, data: u.dia(0), dataCredito: u.dia(1) },
	] });
	const imp = await u.api('POST', '/cobranca_bancaria/retorno', { conteudo: ret1, nome: `${chave}_ret1.ret` });
	t1 = await tit(docs[0]);
	const t3 = await tit(docs[2]);
	const t4 = await tit(docs[3]);
	conferir('retorno: 1 baixado, 3 confirmados, 1 rejeitado', imp.baixados === 1 && imp.confirmados === 3 && imp.rejeitados === 1, JSON.stringify(imp));
	conferir('liquidação baixa o título pelo valor pago', Number(t1.VALOR_PAGO) === 523.5 && t1.SITUACAO === 'LIQUIDADO', `${t1.VALOR_PAGO} ${t1.SITUACAO}`);
	conferir('rejeição marca o boleto com o motivo', t3.SITUACAO === 'REJEITADO' && /Recusado pelo banco/.test(t3.MENSAGEM), `${t3.SITUACAO} ${t3.MENSAGEM}`);
	conferir('entrada confirmada vira registrado', t4.SITUACAO === 'REGISTRADO', t4.SITUACAO);
	const rep = await fetch(`${u.API}/cobranca_bancaria/retorno`, { method: 'POST', headers: await cab(), body: JSON.stringify({ conteudo: ret1, nome: 'de novo.ret' }) });
	conferir('o mesmo retorno não é importado duas vezes (409)', rep.status === 409, rep.status);

	// 7. Alteração de valor e baixa manual vão na remessa seguinte; descartar devolve à fila
	await u.api('PUT', `/contas_receber/${cod[docs[3]]}`, { valor: 2500 });
	await u.api('POST', '/baixa_titulos', { tipo: 'R', titulos: [{ codigo: cod[docs[1]] }], data: u.dia(0), conta: conta.c, formas: { dinheiro: 1310.5 } });
	await u.api('POST', '/cobranca_bancaria/rotina', {});
	const rem2 = await u.api('POST', `/cobranca_bancaria/convenio/${tipo.c}/remessa`, {});
	const itens2 = await u.sql(`SELECT MOVIMENTO m FROM ${T('financeiro', 'cobranca_remessa_item')} WHERE REMESSA_ID = ? ORDER BY ID`, [rem2.id]);
	conferir('remessa 42 com alteração de valor e pedido de baixa', rem2.nsa === 42 && itens2.map((x) => x.m).sort().join(',') === 'BAIXA,VALOR', itens2.map((x) => x.m).join(','));
	const desc = await u.api('POST', `/cobranca_bancaria/remessa/${rem2.id}/descartar`, { motivo: 'teste' });
	const [fila] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'cobranca_fila')} WHERE CONVENIO_ID = ? AND SITUACAO = 'PENDENTE'`, [conv.ID]);
	conferir('descartar devolve os comandos à fila', desc.itens === 2 && Number(fila.q) === 2, `${desc.itens} ${fila.q}`);
	const rem3 = await u.api('POST', `/cobranca_bancaria/convenio/${tipo.c}/remessa`, {});
	const arq3 = await baixarArquivo(rem3.id);
	conferir('nova remessa usa o número seguinte (43)', rem3.nsa === 43, rem3.nsa);

	// 8. Retorno da baixa a pedido + boleto antigo do desktop pago
	const perfil = require('../services/financeiro/cobranca_bancaria/bancos').perfil(cfg.banco);
	const nnAntigo = cfg.proximo - 500;
	const textoAntigo = perfil.formatarNossoNumero(nnAntigo, { agencia: conta.a, numeroCliente: cfg.cedente.replace(/^0+/, '') });
	const rAnt = await u.api('POST', '/contas_receber/', { filial: 1, cliente: clientes[0], documento: `${cfg.prefixo}-ANT`, vendedor: 4, valor: 150, vencimento: u.dia(3), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: 'Boleto antigo da remessa do desktop', num_bloqueto: textoAntigo });
	const codAnt = u.idDe(rAnt);
	await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET EM_REMESSA = 'S', DATA_LANCAMENTO = ? WHERE CODIGO = ?`, [u.dia(-60), codAnt]);
	const ret2 = sim.gerar({ remessa: arq3.texto, data: u.dia(0), ocorrencias: [
		{ nossoNumero: nn[docs[1]], ocorrencia: '09', motivos: chave === 'caixa' ? ['10'] : [] },
		{ nossoNumero: nnAntigo, ocorrencia: '06', valorPago: 150, valorTitulo: 150, vencimento: u.dia(3), seuNumero: `${cfg.prefixo}-ANT`, data: u.dia(0), dataCredito: u.dia(1) },
	] });
	const imp2 = await u.api('POST', '/cobranca_bancaria/retorno', { conteudo: ret2, nome: `${chave}_ret2.ret` });
	const [ant] = await u.sql(`SELECT VALOR_PAGO v FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO = ?`, [codAnt]);
	const t2c = await tit(docs[1]);
	conferir('boleto antigo do desktop baixado pelo retorno', Number(ant.v) === 150, `${ant.v} ${JSON.stringify(imp2)}`);
	conferir('baixa confirmada pelo banco', t2c.SITUACAO === 'BAIXADO', t2c.SITUACAO);
}

(async () => {
	await u.prepararApi();
	const lista = process.argv[2] ? [process.argv[2]] : Object.keys(BANCOS);
	for (const b of lista) await testar(b);
	console.log(falhas ? `\n${falhas} conferência(s) falharam.` : '\nTudo certo.');
	await u.fechar();
	process.exit(falhas ? 1 : 0);
})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
