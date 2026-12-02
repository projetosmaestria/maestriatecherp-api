// Cobrança registrada pelo SAX Web na Cresol (API da Governar TI, contra o simulador demo/cresol_simulado.js): conta
// "Cresol - conta corrente" fictícia, tipo de recebimento "Boleto Cresol" com o usuário e a senha da API gravados como o
// SAX desktop grava (USUARIO_CRESOL/SENHA_CRESOL) — o convênio é ligado SEM informar usuário e senha, para copiar os do
// desktop —, nosso número pelo SAX Web a partir de 501, registro automático; títulos lançados pela API, um pago com
// juros e tarifa (baixado pela conferência), um prorrogado, um com o valor alterado (boleto substituído) e um baixado no
// banco a pedido. Pré-requisito: a API demo com os simuladores (subir.sh). Tudo fictício. Reexecutável.
const u = require('./util');

const SIMULADOR = `http://127.0.0.1:${process.env.PORTA_CRESOL || 3092}`;
const simular = async (rota, corpo) => (await fetch(`${SIMULADOR}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
const USUARIO = 'usuario.demo';
const SENHA = 'senha-demo-cresol';

async function gerar(ctx = { avisos: [], contagem: {} }) {
	const T = u.T;
	const ok = await fetch(`${SIMULADOR}/_simular/estado`).then((r) => r.ok).catch(() => false);
	if (!ok) throw new Error(`Cresol simulada fora do ar em ${SIMULADOR} (rode demo/subir.sh).`);
	if (!(await u.existeTabela('financeiro', 'cobranca_convenio'))) throw new Error('Aplique scripts_banco/script_cobranca_bancaria.sql no demo.');
	await simular('/_simular/limpar');

	// 1. Limpeza do que esta etapa gerou antes
	const [tipoAntigo] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} WHERE NOME = 'Boleto Cresol'`);
	if (tipoAntigo) {
		const antigos = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_receb')} WHERE TIPO_RECEBIMENTO = ?`, [tipoAntigo.c])).map((x) => x.c);
		const [conv] = await u.sql(`SELECT ID i FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipoAntigo.c]);
		if (conv) for (const t of ['cobranca_evento', 'cobranca_fila', 'cobranca_titulo']) await u.sql(`DELETE FROM ${T('financeiro', t)} WHERE CONVENIO_ID = ?`, [conv.i]);
		await u.sql(`DELETE FROM ${T('financeiro', 'cobranca_convenio')} WHERE TIPO_RECEBIMENTO_ID = ?`, [tipoAntigo.c]);
		if (antigos.length) {
			const mvs = (await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos])).map((x) => x.m);
			const tarifas = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_pagar')} WHERE DOCUMENTO LIKE 'TAR %' AND TIPO_PAGAMENTO = ?`, [tipoAntigo.c])).map((x) => x.c);
			if (tarifas.length) {
				mvs.push(...(await u.sql(`SELECT MVTO_CONTA m FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [tarifas])).map((x) => x.m));
				await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'P' AND CT_PAGAR_RECEB IN (?)`, [tarifas]);
				await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?)`, [tarifas]);
			}
			await u.sql(`DELETE FROM ${T('financeiro', 'contas_mvtos')} WHERE PAGAR_RECEB = 'R' AND CT_PAGAR_RECEB IN (?)`, [antigos]);
			if (mvs.length) await u.sql(`DELETE FROM ${T('financeiro', 'mv_conta')} WHERE CODIGO IN (?)`, [mvs]);
			await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CODIGO IN (?)`, [antigos]);
		}
	}

	// 2. Conta e tipo de recebimento na Cresol (juros 0,0333% ao dia e multa 2%, como na estefani; tarifa com fornecedor e plano)
	let [conta] = await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'ct_mvto')} WHERE BANCO LIKE '133%' ORDER BY CODIGO LIMIT 1`);
	if (!conta) conta = { c: await u.inserir('financeiro', 'ct_mvto', [{ FILIAL: 1, NOME: 'Cresol - conta corrente', BANCO: '133-0', AGENCIA: '1003', CONTA: '12345-6', TITULAR: 'Comercial Exemplo Ltda', TIPO_CONTA: 'B', ATIVA: 'S' }]) };
	const [planoTarifa] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' ORDER BY NOME LIKE '%tarifa%' DESC, NOME LIKE '%banc%' DESC, CODIGO LIMIT 1`);
	const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	const [fornecedor] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
	let tipo = tipoAntigo && tipoAntigo.c;
	const camposTipo = {
		NOME: 'Boleto Cresol', FILIAL: 1, COBRANCA: 'S', CONTA: conta.c, CEDENTE: '', JUROS: 0.0333, MULTA: 2, DIAS_MULTA: 0, TIPO_JUROS: 'S',
		INSTRUCOES_JUROS: '', CONFIGURACAO: '', INSTRUCOES_CAIXA: '', QUEM_NOSSONUM: 'C', PROX_NOSSO_NUM: 501, ULT_NOSSO_NUM: 99999999999,
		MODALIDADE: '001', CODIGOCARTEIRA: '09', LAYOUTIMPRESSAOACBR: 'BoletoCresol',
		INTEGRACAO_CRESOL_ATIVO: 'S', USUARIO_CRESOL: USUARIO, SENHA_CRESOL: SENHA, HOMOLOGACAO_CRESOL: 'N',
		FORNEC_TAR: fornecedor ? fornecedor.c : 0, PLANO_TAR: planoTarifa ? planoTarifa.c : 0, CENTRO_TAR: centro ? centro.c : 0, ATIVO: 'S', DATA_CADASTRO: u.dia(-30),
		COBRANCA_SAXWEB: 'N',
	};
	if (tipo) await u.sql(`UPDATE ${T('financeiro', 'tip_rece')} SET ? WHERE CODIGO = ?`, [camposTipo, tipo]);
	else tipo = await u.inserir('financeiro', 'tip_rece', [camposTipo]);

	// 3. Convênio pela API sem informar usuário e senha: a API copia os do SAX desktop (USUARIO_CRESOL/SENHA_CRESOL)
	await u.api('PUT', `/cobranca_bancaria/convenio/${tipo}`, {
		banco: '133', ambiente: 'P', numero_cliente: '1003', conta_corrente: '123456', registro: 'A', registrar_a_partir_de: u.dia(-1),
		proximo_nosso_numero: 501, ativo: 'S',
	});

	// 4. Títulos pela API (lançamento manual = "qualquer origem")
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' ORDER BY CODIGO LIMIT 1`);
	const clientes = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' AND LENGTH(REPLACE(CEP, '-', '')) = 8 AND TRIM(BAIRRO) <> '' AND TRIM(ENDERECO) <> ''
		AND LENGTH(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', '')) IN (11, 14) ORDER BY CODIGO LIMIT 5 OFFSET 40`)).map((x) => x.c);
	const lista = [
		{ documento: 'CRE-0001', valor: 980, vencimento: u.dia(10), historico: 'Venda de ração - pedido 2001' },
		{ documento: 'CRE-0002', valor: 1520.4, vencimento: u.dia(15), historico: 'Venda de sementes - parcela 1/2' },
		{ documento: 'CRE-0003', valor: 1520.4, vencimento: u.dia(45), historico: 'Venda de sementes - parcela 2/2' },
		{ documento: 'CRE-0004', valor: 640, vencimento: u.dia(20), historico: 'Adubo - cliente pediu mais prazo' },
		{ documento: 'CRE-0005', valor: 310, vencimento: u.dia(25), historico: 'Ferramentas - cliente vai pagar no balcão' },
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

	// 5. Varredura registra todos; depois prorrogação, baixa só do boleto e um pagamento com juros e tarifa
	await u.api('POST', '/cobranca_bancaria/rotina', {});
	await u.api('POST', `/cobranca_bancaria/titulo/${cod('CRE-0004')}/prorrogar`, { vencimento: u.dia(35) });
	await u.api('POST', `/cobranca_bancaria/titulo/${cod('CRE-0005')}/baixar_banco`, {});
	const [b1] = await u.sql(`SELECT NOSSO_NUMERO n FROM ${T('financeiro', 'cobranca_titulo')} WHERE CONTA_RECEBER_ID = ? AND SITUACAO = 'REGISTRADO'`, [cod('CRE-0001')]);
	if (b1) await simular('/_simular/pagar', { nossoNumero: b1.n, valor: 982.5, data: u.dia(0), tarifa: 2.1 });
	await u.api('POST', '/cobranca_bancaria/rotina', { conferir: true });
	ctx.contagem['Cobrança registrada (Cresol)'] = criados.length;
	return { tipo, titulos: criados };
}

module.exports = { gerar };

// Sozinho (demo já gerado): DEMO_API=http://localhost:3030 node demo/dados/cobranca_cresol.js
if (require.main === module) {
	(async () => {
		await u.prepararApi();
		const r = await gerar();
		console.log(`Cobrança registrada (Cresol): tipo ${r.tipo}, ${r.titulos.length} títulos.`);
		if (u.falhas.length) console.log(u.falhas.join('\n'));
		await u.fechar();
	})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
}
