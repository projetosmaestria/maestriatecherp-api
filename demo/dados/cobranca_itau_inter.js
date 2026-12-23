// Cobrança registrada pelo SAX Web no Itaú e no Inter (APIs contra os simuladores demo/itau_simulado.js e
// demo/inter_simulado.js). Tudo fictício. Reexecutável. Pré-requisito: a API demo com os simuladores (subir.sh) e o
// script scripts_banco/script_cobranca_itau_inter.sql aplicado no demo.
//  - Itaú: conta "Itaú - conta corrente" fictícia, tipo "Boleto Itaú" com client_id, client_secret, certificado (.crt +
//    .key, gerado aqui) e chave Pix gravados como o SAX desktop grava (CLIENT_ID_ITAU...): o convênio é ligado SEM
//    informar as credenciais, para copiar as do desktop; carteira 109, nosso número pelo SAX Web a partir de 501.
//  - Inter: conta "Inter - conta corrente" fictícia, tipo "Boleto Inter" ligado com as credenciais enviadas pela tela
//    (client_id, client_secret e os dois arquivos do certificado); o nosso número vem do Inter (emissão assíncrona).
//  - Em cada banco: títulos lançados pela API, registrados pela varredura, um prorrogado, um com o valor alterado, um
//    baixado no banco a pedido e um pago com juros (no Itaú, com tarifa) baixado pela conferência.
const forge = require('node-forge');
const u = require('./util');

const SIM_ITAU = `http://127.0.0.1:${process.env.PORTA_ITAU || 3088}`;
const SIM_INTER = `http://127.0.0.1:${process.env.PORTA_INTER || 3089}`;
const simular = async (sim, rota, corpo) => (await fetch(`${sim}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const ITAU = { clientId: 'cliente-demo-itau', clientSecret: 'segredo-demo-itau', chavePix: 'financeiro@comercialexemplo.com.br' };
const INTER = { clientId: 'cliente-demo-inter', clientSecret: 'segredo-demo-inter', conta: '12345678' };

/** Certificado fictício autoassinado (.crt + .key em PEM), válido por um ano. */
function certificado(titular) {
	const chaves = forge.pki.rsa.generateKeyPair(2048);
	const cert = forge.pki.createCertificate();
	cert.publicKey = chaves.publicKey;
	cert.serialNumber = String(Date.now());
	cert.validity.notBefore = new Date(Date.now() - 86400000);
	cert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
	const nome = [{ name: 'commonName', value: titular }, { name: 'organizationName', value: 'Banco simulado do demo' }];
	cert.setSubject(nome);
	cert.setIssuer(nome);
	cert.sign(chaves.privateKey, forge.md.sha256.create());
	return { crt: forge.pki.certificateToPem(cert), key: forge.pki.privateKeyToPem(chaves.privateKey) };
}

async function limpar(nomeTipo) {
	const T = u.T;
	const [tipo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = ?`, [nomeTipo]);
	if (!tipo) return null;
	const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE TIPO_RECEBIMENTO = ?`, [tipo.c])).map((x) => x.c);
	const [conv] = await u.sql(`SELECT ID i FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipo.c]);
	if (conv) for (const t of ['cobranca_evento', 'cobranca_fila', 'cobranca_titulo']) await u.sql(`DELETE FROM ${T('financeiro', t)} WHERE CONVENIO_ID = ?`, [conv.i]);
	await u.sql(`DELETE FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipo.c]);
	if (antigos.length) {
		const mvs = (await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos])).map((x) => x.m);
		const tarifas = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'TAR %' AND TIPO_PAGAMENTO = ?`, [tipo.c])).map((x) => x.c);
		if (tarifas.length) {
			mvs.push(...(await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [tarifas])).map((x) => x.m));
			await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [tarifas]);
			await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?)`, [tarifas]);
		}
		await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos]);
		if (mvs.length) await u.sql(`DELETE FROM ${T('financeiro', 'mv_conta')} WHERE CODIGO IN (?)`, [mvs]);
		await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);
	}
	return tipo.c;
}

async function tipoRecebimento(nome, banco, contaDados, extra) {
	const T = u.T;
	const tipoAntigo = await limpar(nome);
	let [conta] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE BANCO LIKE ? ORDER BY CODIGO LIMIT 1`, [`${banco}%`]);
	if (!conta) conta = { c: await u.inserir('financeiro', 'ct_mvto', [{ FILIAL: 1, TITULAR: 'Comercial Exemplo Ltda', TIPO_CONTA: 'B', ATIVA: 'S', ...contaDados }]) };
	const [planoTarifa] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' ORDER BY NOME LIKE '%tarifa%' DESC, NOME LIKE '%banc%' DESC, CODIGO LIMIT 1`);
	const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	const [fornecedor] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	const campos = {
		NOME: nome, FILIAL: 1, COBRANCA: 'S', CONTA: conta.c, CEDENTE: '', JUROS: 0.0333, MULTA: 2, DIAS_MULTA: 0, TIPO_JUROS: 'S',
		INSTRUCOES_JUROS: '', CONFIGURACAO: '', INSTRUCOES_CAIXA: '', QUEM_NOSSONUM: 'C', PROX_NOSSO_NUM: 501, ULT_NOSSO_NUM: 99999999,
		FORNEC_TAR: fornecedor ? fornecedor.c : 0, PLANO_TAR: planoTarifa ? planoTarifa.c : 0, CENTRO_TAR: centro ? centro.c : 0, ATIVO: 'S', DATA_CADASTRO: u.dia(-30),
		COBRANCA_SAXWEB: 'N', ...extra,
	};
	if (tipoAntigo) { await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET ? WHERE CODIGO = ?`, [campos, tipoAntigo]); return { tipo: tipoAntigo, centro }; }
	return { tipo: await u.inserir('financeiro', 'tip_rece', [campos]), centro };
}

async function titulos(prefixo, tipo, centro, deslocamento) {
	const T = u.T;
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
	const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(CEP, '-', '')) = 8 AND TRIM(BAIRRO) <> '' AND TRIM(ENDERECO) <> ''
		AND LENGTH(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '')) IN (11, 14) ORDER BY CODIGO LIMIT 5 OFFSET ${Number(deslocamento)}`)).map((x) => x.c);
	const lista = [
		{ documento: `${prefixo}-0001`, valor: 980, vencimento: u.dia(10), historico: 'Venda de materiais - pedido 3001' },
		{ documento: `${prefixo}-0002`, valor: 1520.4, vencimento: u.dia(15), historico: 'Venda de equipamentos - parcela 1/2' },
		{ documento: `${prefixo}-0003`, valor: 1520.4, vencimento: u.dia(45), historico: 'Venda de equipamentos - parcela 2/2' },
		{ documento: `${prefixo}-0004`, valor: 640, vencimento: u.dia(20), historico: 'Serviço de instalação - cliente pediu mais prazo' },
		{ documento: `${prefixo}-0005`, valor: 310, vencimento: u.dia(25), historico: 'Acessórios - cliente vai pagar no balcão' },
	];
	const criados = [];
	for (const [i, m] of lista.entries()) {
		const r = await u.api('POST', '/contas_receber/', {
			filial: 1, cliente: clientes[i % clientes.length], documento: m.documento, vendedor: 4, valor: m.valor, vencimento: m.vencimento, tipo_recebimento: tipo,
			plano_financeiro: plano.c, centro_custo: centro ? centro.c : 0, competencia: `${m.vencimento.slice(5, 7)}/${m.vencimento.slice(0, 4)}`, historico: m.historico,
		});
		criados.push({ ...m, codigo: u.idDe(r) });
	}
	return criados;
}

async function gerar(ctx = { avisos: [], contagem: {} }) {
	const T = u.T;
	for (const sim of [SIM_ITAU, SIM_INTER]) {
		const ok = await fetch(`${sim}/_simular/estado`).then((r) => r.ok).catch(() => false);
		if (!ok) throw new Error(`Banco simulado fora do ar em ${sim} (rode demo/subir.sh).`);
		await simular(sim, '/_simular/limpar');
	}
	const [coluna] = await u.sql(`SELECT 1 x FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cobranca_convenio' AND COLUMN_NAME = 'CLIENT_SECRET_CIFRADO'`, [T('financeiro', 'x').split('.')[0].replace(/`/g, '')]);
	if (!coluna) throw new Error('Aplique scripts_banco/script_cobranca_itau_inter.sql no demo.');

	// ---------------- Itaú: credenciais gravadas como o SAX desktop grava, convênio ligado sem informá-las
	const certItau = certificado('COMERCIAL EXEMPLO LTDA:11222333000181');
	const itau = await tipoRecebimento('Boleto Itaú', '341', { NOME: 'Itaú - conta corrente', BANCO: '341-7', AGENCIA: '0057', CONTA: '12345-1' }, {
		MODALIDADE: '', CODIGOCARTEIRA: '109', LAYOUTIMPRESSAOACBR: '', INTEGRACAO_ITAU_ATIVO: 'S', HOMOLOGACAO_ITAU: 'N', INDICADOR_PIX_ITAU: 'S',
		CLIENT_ID_ITAU: ITAU.clientId, CLIENT_SECRET_ITAU: ITAU.clientSecret, CHAVE_PIX_ITAU: ITAU.chavePix, CERTIFICADO_CRT_ITAU: certItau.crt, CERTIFICADO_KEY_ITAU: certItau.key,
	});
	await u.api('PUT', `/cobranca_bancaria/convenio/${itau.tipo}`, {
		banco: '341', ambiente: 'P', numero_cliente: '005700123451', conta_corrente: '123451', registro: 'A', registrar_a_partir_de: u.dia(-1),
		pix: 'S', proximo_nosso_numero: 501, ativo: 'S',
	});

	// ---------------- Inter: credenciais enviadas pela tela (client_id, client_secret e os dois arquivos do certificado)
	const certInter = certificado('COMERCIAL EXEMPLO LTDA:11222333000181');
	const inter = await tipoRecebimento('Boleto Inter', '077', { NOME: 'Inter - conta corrente', BANCO: '077-9', AGENCIA: '0001', CONTA: `${INTER.conta.slice(0, -1)}-${INTER.conta.slice(-1)}` }, {
		MODALIDADE: '', CODIGOCARTEIRA: '112', LAYOUTIMPRESSAOACBR: '', QUEM_NOSSONUM: 'B', INTEGRACAO_INTER_ATIVO: 'S', INDICADOR_PIX_INTER: 'S',
	});
	await u.api('PUT', `/cobranca_bancaria/convenio/${inter.tipo}`, {
		banco: '077', ambiente: 'P', conta_corrente: INTER.conta, registro: 'A', registrar_a_partir_de: u.dia(-1), pix: 'S', quem_nosso_numero: 'B', ativo: 'S',
		client_id: INTER.clientId, client_secret: INTER.clientSecret,
		certificado: { crt: Buffer.from(certInter.crt).toString('base64'), key: Buffer.from(certInter.key).toString('base64') },
	});

	// ---------------- Títulos, varredura, prorrogação, valor alterado, baixa a pedido e pagamento
	const tItau = await titulos('ITA', itau.tipo, itau.centro, 50);
	const tInter = await titulos('INT', inter.tipo, inter.centro, 60);
	await u.api('POST', '/cobranca_bancaria/rotina', {});
	await u.api('POST', '/cobranca_bancaria/rotina', {}); // emissões do Inter que ainda estavam em processamento
	for (const [lista] of [[tItau], [tInter]]) {
		const cod = (d) => lista.find((c) => c.documento.endsWith(d)).codigo;
		await u.api('POST', `/cobranca_bancaria/titulo/${cod('0004')}/prorrogar`, { vencimento: u.dia(35) });
		await u.api('POST', `/cobranca_bancaria/titulo/${cod('0005')}/baixar_banco`, {});
	}
	// A prorrogação e a baixa disparam a fila na hora: repete a rotina até a fila terminar (ocupada = outra rodada em andamento)
	for (let i = 0; i < 20; i++) {
		const r = await u.api('POST', '/cobranca_bancaria/rotina', {});
		const [pend] = await u.sql(`SELECT COUNT(*) q FROM ${T('financeiro', 'cobranca_fila')} WHERE SITUACAO IN ('PENDENTE', 'PROCESSANDO') AND CONVENIO_ID IN
			(SELECT ID FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID IN (?, ?))`, [itau.tipo, inter.tipo]);
		if (!Number(pend.q) && !(r && r.fila && r.fila.ocupado)) break;
		await new Promise((ok) => setTimeout(ok, 1000));
	}
	const boletoDe = async (codigo) => (await u.sql(`SELECT NOSSO_NUMERO n, ID_BANCO id FROM ${T('financeiro', 'cobranca_titulo')} WHERE CONTA_RECEBER_ID = ? AND SITUACAO = 'REGISTRADO' ORDER BY ID DESC LIMIT 1`, [codigo]))[0];
	const pagoItau = await boletoDe(tItau[0].codigo);
	if (pagoItau) await simular(SIM_ITAU, '/_simular/pagar', { nossoNumero: pagoItau.n, valor: 982.5, data: u.dia(0), tarifa: 2.1 });
	const pagoInter = await boletoDe(tInter[0].codigo);
	if (pagoInter) await simular(SIM_INTER, '/_simular/pagar', { codigoSolicitacao: pagoInter.id, valor: 982.5, data: u.dia(0), origem: 'PIX' });
	await u.api('POST', '/cobranca_bancaria/rotina', { conferir: true });
	ctx.contagem['Cobrança registrada (Itaú)'] = tItau.length;
	ctx.contagem['Cobrança registrada (Inter)'] = tInter.length;
	return { itau: { tipo: itau.tipo, titulos: tItau }, inter: { tipo: inter.tipo, titulos: tInter } };
}

module.exports = { gerar, certificado, ITAU, INTER };

// Sozinho (demo já gerado): DEMO_API=http://localhost:3030 node demo/dados/cobranca_itau_inter.js
if (require.main === module) {
	(async () => {
		await u.prepararApi();
		const r = await gerar();
		console.log(`Cobrança registrada: Itaú tipo ${r.itau.tipo} (${r.itau.titulos.length} títulos), Inter tipo ${r.inter.tipo} (${r.inter.titulos.length} títulos).`);
		if (u.falhas.length) console.log(u.falhas.join('\n'));
		await u.fechar();
	})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
}
