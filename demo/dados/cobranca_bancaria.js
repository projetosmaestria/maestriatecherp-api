// Cobrança registrada pelo SAX Web (Sicoob pela API v3, contra o simulador demo/sicoob_simulado.js): tipo de recebimento
// "Boleto Sicoob" na conta Sicoob fictícia, convênio ativo pela API (certificado A1 FICTÍCIO, client_id do simulador,
// nosso número pelo SAX Web a partir de 1001, registro automático), títulos lançados pela API (registro automático de
// título de qualquer origem), um cliente com CEP incompleto (boleto rejeitado antes de ir ao banco), pagamento com
// juros e um pago via Pix (baixados pela conferência das movimentações, com tarifa), prorrogação e baixa a pedido.
// Pré-requisito: a API demo com o simulador (subir.sh). Tudo fictício. Reexecutável sobre bancos recém-criados.
const u = require('./util');
const { gerarFicticio } = require('../../services/fiscal/dfe/certificado');

const SIMULADOR = `http://127.0.0.1:${process.env.PORTA_SICOOB || 3091}`;
const simular = async (rota, corpo) => (await fetch(`${SIMULADOR}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const CLIENT_ID = 'cliente-demo-sicoob';

async function gerar(ctx = { avisos: [], contagem: {} }) {
	const T = u.T;
	const ok = await fetch(`${SIMULADOR}/_simular/estado`).then((r) => r.ok).catch(() => false);
	if (!ok) throw new Error(`Sicoob simulado fora do ar em ${SIMULADOR} (rode demo/subir.sh).`);
	if (!(await u.existeTabela('financeiro', 'cobranca_convenio'))) throw new Error('Aplique scripts_banco/script_cobranca_bancaria.sql no demo (criar_bancos.sh copia a estrutura da engepad).');
	await simular('/_simular/limpar');

	// 1. Limpeza do que esta etapa gerou antes
	const [tipoAntigo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = 'Boleto Sicoob'`);
	if (tipoAntigo) {
		const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE TIPO_RECEBIMENTO = ?`, [tipoAntigo.c])).map((x) => x.c);
		const [conv] = await u.sql(`SELECT ID i FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipoAntigo.c]);
		if (conv) for (const t of ['cobranca_evento', 'cobranca_fila', 'cobranca_titulo']) await u.sql(`DELETE FROM ${T('financeiro', t)} WHERE CONVENIO_ID = ?`, [conv.i]);
		await u.sql(`DELETE FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipoAntigo.c]);
		if (antigos.length) {
			// Demo: apaga também os pagos de uma rodada anterior, com os lançamentos da baixa e as tarifas geradas
			const mvs = (await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos])).map((x) => x.m);
			const tarifas = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'TAR %' AND TIPO_PAGAMENTO = ?`, [tipoAntigo.c])).map((x) => x.c);
			if (tarifas.length) {
				mvs.push(...(await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [tarifas])).map((x) => x.m));
				await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [tarifas]);
				await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?)`, [tarifas]);
			}
			await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos]);
			if (mvs.length) await u.sql(`DELETE FROM ${T('financeiro', 'mv_conta')} WHERE CODIGO IN (?)`, [mvs]);
			await u.sql(`DELETE FROM ${T('financeiro', 'conta_receber_pix')} WHERE CONTA_RECEBER_ID IN (?)`, [antigos]);
			await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);
		}
	}

	// 2. Tipo de recebimento na conta Sicoob (juros 0,033% ao dia, multa 2%, tarifa do banco com fornecedor e plano)
	const [contaSicoob] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE BANCO LIKE '756%' ORDER BY CODIGO LIMIT 1`);
	const [planoTarifa] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' ORDER BY NOME LIKE '%tarifa%' DESC, NOME LIKE '%banc%' DESC, CODIGO LIMIT 1`);
	const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	const [banco] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	let tipo = tipoAntigo && tipoAntigo.c;
	const camposTipo = {
		NOME: 'Boleto Sicoob', FILIAL: 1, COBRANCA: 'S', CONTA: contaSicoob.c, CEDENTE: '0000012345', JUROS: 0.033, MULTA: 2, DIAS_MULTA: 0, TIPO_JUROS: 'S',
		INSTRUCOES_JUROS: '', CONFIGURACAO: '', INSTRUCOES_CAIXA: 'Não receber após 60 dias do vencimento', QUEM_NOSSONUM: 'C', PROX_NOSSO_NUM: 1001,
		FORNEC_TAR: banco ? banco.c : 0, PLANO_TAR: planoTarifa ? planoTarifa.c : 0, CENTRO_TAR: centro ? centro.c : 0, ATIVO: 'S', DATA_CADASTRO: u.dia(-30),
		COBRANCA_SAXWEB: 'N',
	};
	if (tipo) await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET ? WHERE CODIGO = ?`, [camposTipo, tipo]);
	else tipo = await u.inserir('financeiro', 'tip_rece', [camposTipo]);

	// 3. Convênio pela API (certificado A1 fictício autoassinado; o simulador não confere o TLS)
	const cert = gerarFicticio({ razao: 'COMERCIAL EXEMPLO LTDA', cnpj: '11222333000181', senha: 'demo1234', diasValidade: 300, bits: 1024 });
	await u.api('PUT', `/cobranca_bancaria/convenio/${tipo}`, {
		banco: '756', ambiente: 'P', numero_cliente: '12345', modalidade: 1, conta_corrente: '556678', registro: 'A', registrar_a_partir_de: u.dia(-1),
		pix: 'S', quem_nosso_numero: 'C', proximo_nosso_numero: 1001, client_id: CLIENT_ID,
		certificado: { arquivo: cert.pfx.toString('base64'), senha: cert.senha }, ativo: 'S',
	});

	// 4. Títulos pela API (lançamento manual = "qualquer origem"); o 5º cliente fica com o CEP incompleto
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
	const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(CEP, '-', '')) = 8 AND TRIM(BAIRRO) <> '' AND TRIM(ENDERECO) <> ''
		AND LENGTH(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '')) IN (11, 14) ORDER BY CODIGO LIMIT 5 OFFSET 20`)).map((x) => x.c);
	await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET CEP = '87000' WHERE CODIGO = ?`, [clientes[4]]);
	const lista = [
		{ documento: 'BOL-0001', valor: 1250, vencimento: u.dia(10), historico: 'Venda de piso porcelanato - pedido 1001' },
		{ documento: 'BOL-0002', valor: 489.9, vencimento: u.dia(15), historico: 'Venda de tintas - parcela 1/2' },
		{ documento: 'BOL-0003', valor: 489.9, vencimento: u.dia(45), historico: 'Venda de tintas - parcela 2/2' },
		{ documento: 'BOL-0004', valor: 3180.45, vencimento: u.dia(20), historico: 'Material elétrico da obra Jardim Alvorada' },
		{ documento: 'BOL-0005', valor: 215, vencimento: u.dia(12), historico: 'Cliente com CEP incompleto no cadastro' },
		{ documento: 'BOL-0006', valor: 760, vencimento: u.dia(25), historico: 'Ferragens - cliente vai pagar em dinheiro' },
	];
	const criados = [];
	for (const [i, m] of lista.entries()) {
		const r = await u.api('POST', '/contas_receber/', {
			filial: 1, cliente: clientes[i % clientes.length], documento: m.documento, vendedor: 4, valor: m.valor, vencimento: m.vencimento, tipo_recebimento: tipo,
			plano_financeiro: plano.c, centro_custo: centro ? centro.c : 0, competencia: `${m.vencimento.slice(5, 7)}/${m.vencimento.slice(0, 4)}`, historico: m.historico,
		});
		criados.push({ ...m, codigo: u.idDe(r) });
	}
	const cod = (d) => criados.find((c) => c.documento === d).codigo;

	// 5. Varredura: registra os 5 válidos e rejeita o do CEP incompleto
	await u.api('POST', '/cobranca_bancaria/rotina', {});
	const nn = async (d) => (await u.sql(`SELECT NOSSO_NUMERO n FROM ${T('financeiro', 'cobranca_titulo')} WHERE CONTA_RECEBER_ID = ? AND SITUACAO = 'REGISTRADO'`, [cod(d)]))[0];

	// 6. Prorrogação pelo usuário, baixa só do boleto (cliente paga em dinheiro) e pagamentos no banco
	await u.api('POST', `/cobranca_bancaria/titulo/${cod('BOL-0004')}/prorrogar`, { vencimento: u.dia(35) });
	await u.api('POST', `/cobranca_bancaria/titulo/${cod('BOL-0006')}/baixar_banco`, {});
	const b1 = await nn('BOL-0001');
	const b2 = await nn('BOL-0002');
	if (b1) await simular('/_simular/pagar', { nossoNumero: b1.n, valor: 1250, data: u.dia(0), tarifa: 1.85 });
	if (b2) await simular('/_simular/pagar', { nossoNumero: b2.n, valor: 489.9, data: u.dia(0), tarifa: 0.95, canal: 'pix' });
	await u.api('POST', '/cobranca_bancaria/rotina', { conferir: true });
	ctx.contagem['Cobrança registrada'] = criados.length;
	return { tipo, titulos: criados };
}

module.exports = { gerar };

// Sozinho (demo já gerado): DEMO_API=http://localhost:3030 node demo/dados/cobranca_bancaria.js
if (require.main === module) {
	(async () => {
		await u.prepararApi();
		const r = await gerar();
		console.log(`Cobrança registrada: tipo ${r.tipo}, ${r.titulos.length} títulos.`);
		if (u.falhas.length) console.log(u.falhas.join('\n'));
		await u.fechar();
	})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
}
