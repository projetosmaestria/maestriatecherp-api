// Rateio de crédito no banco (chamado 52427), contra o Sicoob simulado (demo/sicoob_simulado.js): tipo de recebimento
// "Boleto Sicoob com rateio" na conta Sicoob fictícia, convênio pela API com o rateio ligado (dois fornecedores com
// 10% e 5%; a empresa fica com 85%), três títulos registrados com o rateio, um pago com juros (baixa pela conferência
// das movimentações + os títulos a pagar do rateio já baixados) e um fornecedor sem conta bancária (a tela mostra o
// que falta). Pré-requisitos: cobranca_bancaria.js rodado antes (conta Sicoob) e scripts_banco/script_cobranca_rateio.sql
// aplicado no demo. Tudo fictício. Reexecutável.
const u = require('./util');
const { gerarFicticio } = require('../../services/fiscal/dfe/certificado');

const SIMULADOR = `http://127.0.0.1:${process.env.PORTA_SICOOB || 3091}`;
const simular = async (rota, corpo) => (await fetch(`${SIMULADOR}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const CLIENT_ID = 'cliente-demo-sicoob';
const NOME = 'Boleto Sicoob com rateio';

async function gerar(ctx = { avisos: [], contagem: {} }) {
	const T = u.T;
	if (!(await u.existeTabela('financeiro', 'tipo_recebimento_rateio'))) throw new Error('Aplique scripts_banco/script_cobranca_rateio.sql no demo.');
	const ok = await fetch(`${SIMULADOR}/_simular/estado`).then((r) => r.ok).catch(() => false);
	if (!ok) throw new Error(`Sicoob simulado fora do ar em ${SIMULADOR} (rode demo/subir.sh).`);

	// 1. Limpeza do que esta etapa gerou antes (títulos, pagamentos do rateio, lançamentos e o convênio)
	const [tipoAntigo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = ?`, [NOME]);
	if (tipoAntigo) {
		const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE TIPO_RECEBIMENTO = ?`, [tipoAntigo.c])).map((x) => x.c);
		const [conv] = await u.sql(`SELECT ID i FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipoAntigo.c]);
		if (conv) {
			// Sem DELETE com apelido: o MySQL 5.6 exige banco selecionado nesse caso
			await u.sql(`DELETE FROM ${T('financeiro', 'cobranca_titulo_rateio')} WHERE COBRANCA_TITULO_ID IN (SELECT ID FROM ${T('financeiro', 'cobranca_titulo')} WHERE CONVENIO_ID = ?)`, [conv.i]);
			await u.sql(`DELETE FROM ${T('financeiro', 'cobranca_remessa_item')} WHERE REMESSA_ID IN (SELECT ID FROM ${T('financeiro', 'cobranca_remessa')} WHERE CONVENIO_ID = ?)`, [conv.i]);
			for (const t of ['cobranca_evento', 'cobranca_fila', 'cobranca_titulo', 'cobranca_remessa']) await u.sql(`DELETE FROM ${T('financeiro', t)} WHERE CONVENIO_ID = ?`, [conv.i]);
		}
		await u.sql(`DELETE FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipoAntigo.c]);
		await u.sql(`DELETE FROM ${T('financeiro', 'tipo_recebimento_rateio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipoAntigo.c]);
		if (antigos.length) {
			const pagar = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_pagar')} WHERE CONTA_RECEBER_SPLIT_ID IN (?) OR (DOCUMENTO LIKE 'TAR %' AND TIPO_PAGAMENTO = ?)`, [antigos, tipoAntigo.c])).map((x) => x.c);
			const mvs = (await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos])).map((x) => x.m);
			if (pagar.length) {
				mvs.push(...(await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [pagar])).map((x) => x.m));
				await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [pagar]);
				await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?)`, [pagar]);
			}
			await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos]);
			if (mvs.length) await u.sql(`DELETE FROM ${T('financeiro', 'mv_conta')} WHERE CODIGO IN (?)`, [mvs]);
			await u.sql(`DELETE FROM ${T('financeiro', 'conta_receber_pix')} WHERE CONTA_RECEBER_ID IN (?)`, [antigos]);
			await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);
		}
	}

	// 2. Fornecedores do rateio: dados bancários e o "Split" (plano e centro dos títulos a pagar do rateio)
	const [contaSicoob] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE BANCO LIKE '756%' ORDER BY CODIGO LIMIT 1`);
	if (!contaSicoob) throw new Error('Sem conta Sicoob no demo (rode cobranca_bancaria.js antes).');
	const [planoRepasse] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' ORDER BY NOME LIKE '%comiss%' DESC, NOME LIKE '%repasse%' DESC, NOME LIKE '%servi%' DESC, CODIGO DESC LIMIT 1`);
	const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '-', ''), '/', '')) = 14 ORDER BY CODIGO LIMIT 3 OFFSET 1`)).map((x) => x.c);
	if (fornecedores.length < 3) throw new Error('O demo precisa de 3 fornecedores ativos com CNPJ.');
	const bancarios = [
		{ BANCO: '341-7', AGENCIA: '0113', CONTA: '97454-7', NOME_TITULAR_CONTA: '' },
		{ BANCO: '748-X', AGENCIA: '0718', CONTA: '95000-1', NOME_TITULAR_CONTA: '' },
		{ BANCO: '000-0', AGENCIA: '', CONTA: '', NOME_TITULAR_CONTA: '' }, // sem conta: a tela aponta o que falta
	];
	for (const [i, f] of fornecedores.entries()) {
		await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET ?, PLANO_FINANCEIRO_SPLIT_ID = ?, CENTRO_CUSTO_SPLIT_ID = ? WHERE CODIGO = ?`, [bancarios[i], planoRepasse ? planoRepasse.c : 0, centro ? centro.c : 0, f]);
	}

	// 3. Tipo de recebimento e convênio pela API com o rateio (o fornecedor sem conta fica de fora: a API recusaria)
	const camposTipo = {
		NOME, FILIAL: 1, COBRANCA: 'S', CONTA: contaSicoob.c, CEDENTE: '0000012345', JUROS: 0.033, MULTA: 2, DIAS_MULTA: 0, TIPO_JUROS: 'S',
		INSTRUCOES_JUROS: '', CONFIGURACAO: '', INSTRUCOES_CAIXA: 'Pagamento dividido no banco com os parceiros', QUEM_NOSSONUM: 'C', PROX_NOSSO_NUM: 5001,
		FORNEC_TAR: 0, PLANO_TAR: 0, CENTRO_TAR: 0, ATIVO: 'S', DATA_CADASTRO: u.dia(-10), COBRANCA_SAXWEB: 'N', TIPO_RECEBIMENTO: '15',
	};
	let tipo = tipoAntigo && tipoAntigo.c;
	if (tipo) await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET ? WHERE CODIGO = ?`, [camposTipo, tipo]);
	else tipo = await u.inserir('financeiro', 'tip_rece', [camposTipo]);
	const cert = gerarFicticio({ razao: 'COMERCIAL EXEMPLO LTDA', cnpj: '11222333000181', senha: 'demo1234', diasValidade: 300, bits: 1024 });
	// Rateio com o fornecedor sem conta: recusado (mensagem real da API para o print)
	await u.api('PUT', `/cobranca_bancaria/convenio/${tipo}`, {
		banco: '756', canal: 'API', ambiente: 'P', numero_cliente: '12345', modalidade: 1, conta_corrente: '556678', registro: 'A', registrar_a_partir_de: u.dia(-1),
		pix: 'S', quem_nosso_numero: 'C', proximo_nosso_numero: 5001, client_id: CLIENT_ID, certificado: { arquivo: cert.pfx.toString('base64'), senha: cert.senha }, ativo: 'S',
		rateio: { ativo: 'S', destinatarios: [{ fornecedor: fornecedores[0], percentual: 10 }, { fornecedor: fornecedores[2], percentual: 5 }] },
	}, { tolerar: true });
	u.falhas.pop(); // recusa esperada
	await u.api('PUT', `/cobranca_bancaria/convenio/${tipo}`, {
		banco: '756', canal: 'API', ambiente: 'P', numero_cliente: '12345', modalidade: 1, conta_corrente: '556678', registro: 'A', registrar_a_partir_de: u.dia(-1),
		pix: 'S', quem_nosso_numero: 'C', proximo_nosso_numero: 5001, client_id: CLIENT_ID, certificado: { arquivo: cert.pfx.toString('base64'), senha: cert.senha }, ativo: 'S',
		rateio: { ativo: 'S', destinatarios: [{ fornecedor: fornecedores[0], percentual: 10 }, { fornecedor: fornecedores[1], percentual: 5 }] },
	});

	// 4. Títulos (registro automático com o rateio) e um pagamento com juros
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
	const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(CEP, '-', '')) = 8 AND TRIM(BAIRRO) <> '' AND TRIM(ENDERECO) <> ''
		AND LENGTH(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '')) IN (11, 14) ORDER BY CODIGO LIMIT 3 OFFSET 30`)).map((x) => x.c);
	const lista = [
		{ documento: 'RAT-0001', valor: 2400, vencimento: u.dia(10), historico: 'Venda com representante - pedido 2001' },
		{ documento: 'RAT-0002', valor: 980, vencimento: u.dia(20), historico: 'Venda com representante - pedido 2002' },
		{ documento: 'RAT-0003', valor: 1575.5, vencimento: u.dia(30), historico: 'Venda com representante - pedido 2003' },
	];
	const criados = [];
	for (const [i, m] of lista.entries()) {
		const r = await u.api('POST', '/contas_receber/', {
			filial: 1, cliente: clientes[i % clientes.length], documento: m.documento, vendedor: 4, valor: m.valor, vencimento: m.vencimento, tipo_recebimento: tipo,
			plano_financeiro: plano.c, centro_custo: centro ? centro.c : 0, competencia: `${m.vencimento.slice(5, 7)}/${m.vencimento.slice(0, 4)}`, historico: m.historico,
		});
		criados.push({ ...m, codigo: u.idDe(r) });
	}
	await u.api('POST', '/cobranca_bancaria/rotina', {});
	const [pago] = await u.sql(`SELECT NOSSO_NUMERO n FROM ${T('financeiro', 'cobranca_titulo')} WHERE CONTA_RECEBER_ID = ? AND SITUACAO = 'REGISTRADO'`, [criados[0].codigo]);
	if (pago) await simular('/_simular/pagar', { nossoNumero: pago.n, valor: 2412.5, juros: 12.5, data: u.dia(0), tarifa: 2.1 });
	await u.api('POST', '/cobranca_bancaria/rotina', { conferir: true });
	ctx.contagem['Rateio no banco'] = criados.length;
	return { tipo, titulos: criados, fornecedores };
}

module.exports = { gerar };

// Sozinho (demo já gerado): DEMO_API=http://localhost:3030 node demo/dados/cobranca_rateio.js
if (require.main === module) {
	(async () => {
		await u.prepararApi();
		const r = await gerar();
		console.log(`Rateio no banco: tipo ${r.tipo}, ${r.titulos.length} títulos, fornecedores ${r.fornecedores.join(', ')}.`);
		if (u.falhas.length) console.log(u.falhas.join('\n'));
		await u.fechar();
	})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
}
