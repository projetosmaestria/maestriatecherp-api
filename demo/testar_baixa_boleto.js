// Teste de ponta a ponta da baixa de recebimento com boleto registrado no banco (chamado 52496) no demo: API (DEMO_API,
// padrão 3030) + Cresol simulada (3092), nada sai da máquina. Cria os próprios títulos (BXB-*).
// Pré-requisito: node demo/dados/cobranca_cresol.js já rodado. Rodar: node demo/testar_baixa_boleto.js
const u = require('./dados/util');

const SIM = `http://127.0.0.1:${process.env.PORTA_CRESOL || 3092}`;
const simular = async (rota, corpo) => (await fetch(`${SIM}${rota}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) })).json();
let falhas = 0;
function conferir(nome, ok, detalhe = '') {
	console.log(`${ok ? 'ok  ' : 'FALHA'} ${nome}${ok ? '' : ` — ${detalhe}`}`);
	if (!ok) falhas += 1;
}

(async () => {
	await u.prepararApi();
	const R = u.T('financeiro', 'ct_receb');
	const X = u.T('financeiro', 'cobranca_titulo');
	const [tipo] = await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', 'tip_rece')} WHERE NOME = 'Boleto Cresol'`);
	const [pix] = await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', 'tip_rece')} WHERE NOME = 'PIX'`);
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${u.T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' LIMIT 1`);
	const [cli] = await u.sql(`SELECT CLIENTE c FROM ${R} WHERE DOCUMENTO = 'CRE-0002'`);
	const [conta] = await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', 'ct_mvto')} WHERE BANCO LIKE '133%' LIMIT 1`);
	const marca = String(Date.now()).slice(-6);
	const ler = async (c) => (await u.sql(`SELECT * FROM ${R} WHERE CODIGO = ?`, [c]))[0];
	const noBanco = async (id) => (await (await fetch(`${SIM}/_simular/estado`)).json()).titulos.find((t) => t.id === String(id)) || {};

	/** Título com boleto registrado na Cresol e o tipo trocado para Pix; desktop = boleto que o motor não conhece. */
	async function novo(nome, { desktop = true } = {}) {
		const r = await u.api('POST', '/contas_receber/', { filial: 1, cliente: cli.c, documento: `BXB-${marca}-${nome}`, vendedor: 4, valor: 100, vencimento: u.dia(10), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: 'Baixa com boleto registrado' });
		const c = u.idDe(r);
		await u.api('POST', '/cobranca_bancaria/rotina', {});
		if (desktop) await u.sql(`DELETE FROM ${X} WHERE CONTA_RECEBER_ID = ?`, [c]);
		await u.sql(`UPDATE ${R} SET TIPO_RECEBIMENTO = ? WHERE CODIGO = ?`, [pix.c, c]);
		return ler(c);
	}
	const baixar = async (c, extra = {}) => {
		const antes = u.falhas.length;
		const r = await u.api('POST', '/baixa_titulos', { tipo: 'R', titulos: [{ codigo: c }], conta: conta.c, data: u.dia(0), formas: { dinheiro: 100 }, ...extra }, { tolerar: true });
		return { ok: u.falhas.length === antes, r, erro: u.falhas.slice(antes).join(' ') };
	};

	const a = await novo('A');
	conferir('boleto registrado na Cresol e tipo trocado para Pix', !!a.CRESOL_ID && (await noBanco(a.CRESOL_ID)).status === 'EM_ABERTO', a.CRESOL_ID);
	const prep = await u.api('GET', `/baixa_titulos/preparar?codigos=${a.CODIGO}`);
	conferir('janela de baixa não bloqueia e avisa do boleto', !prep.titulos[0].bloqueio && prep.titulos[0].boleto_banco && prep.titulos[0].boleto_banco.pelo_saxweb, JSON.stringify(prep.titulos[0]));
	const recusada = await baixar(a.CODIGO, { formas: { dinheiro: 60 } }); // parcial sem confirmar
	conferir('baixa recusada nas conferências não mexe no boleto', !recusada.ok && (await noBanco(a.CRESOL_ID)).status === 'EM_ABERTO', recusada.erro);
	const ra = await baixar(a.CODIGO);
	const a2 = await ler(a.CODIGO);
	conferir('título baixado e boleto baixado na Cresol', ra.ok && Number(a2.VALOR_PAGO) === 100 && a2.BAIXADO_API === 'S' && (await noBanco(a.CRESOL_ID)).status === 'BAIXADO_MANUALMENTE', `${ra.erro} ${a2.VALOR_PAGO} ${a2.BAIXADO_API}`);

	const b = await novo('B');
	await u.sql(`UPDATE ${R} SET BAIXADO_API = 'S' WHERE CODIGO = ?`, [b.CODIGO]);
	const rb = await baixar(b.CODIGO);
	conferir('boleto já baixado (BAIXADO_API = S): baixa direto, sem chamar o banco', rb.ok && Number((await ler(b.CODIGO)).VALOR_PAGO) === 100 && (await noBanco(b.CRESOL_ID)).status === 'EM_ABERTO', rb.erro);

	const c = await novo('C');
	await simular('/_simular/vencer', { nossoNumero: (await noBanco(c.CRESOL_ID)).nossoNumero });
	const rc = await baixar(c.CODIGO);
	conferir('boleto baixado no banco por prazo: baixa normalmente', rc.ok && (await ler(c.CODIGO)).BAIXADO_API === 'S', rc.erro);

	const d = await novo('D');
	await simular('/_simular/pagar', { nossoNumero: (await noBanco(d.CRESOL_ID)).nossoNumero, valor: 100 });
	const rd = await baixar(d.CODIGO);
	conferir('boleto pago no banco: nada é baixado e a API pergunta', !rd.ok && /409/.test(rd.erro) && Number((await ler(d.CODIGO)).VALOR_PAGO) === 0, rd.erro);
	const rd2 = await baixar(d.CODIGO, { boleto_em_aberto: true });
	const d2 = await ler(d.CODIGO);
	conferir('confirmado pelo usuário: título baixado, boleto não marcado como baixado', rd2.ok && Number(d2.VALOR_PAGO) === 100 && d2.BAIXADO_API !== 'S', `${rd2.erro} ${d2.BAIXADO_API}`);

	const e = await novo('E', { desktop: false });
	const re = await baixar(e.CODIGO);
	for (let i = 0; i < 20 && (await noBanco(e.CRESOL_ID)).status === 'EM_ABERTO'; i++) await new Promise((ok) => { setTimeout(ok, 250); });
	conferir('boleto do SAX Web com o tipo trocado: baixado no banco logo depois', re.ok && (await noBanco(e.CRESOL_ID)).status === 'BAIXADO_MANUALMENTE', `${re.erro} ${(await noBanco(e.CRESOL_ID)).status}`);

	const f = await novo('F');
	const rf = await baixar(f.CODIGO, { formas: { dinheiro: 40 }, parcial: true });
	const resto = rf.r && rf.r.titulos ? await ler(rf.r.titulos[0].titulo_restante) : {};
	conferir('baixa parcial: o restante nasce sem boleto registrado', rf.ok && Number(resto.VALOR) === 60 && !resto.DATA_REGISTRO_BOLETO_API && !resto.CRESOL_ID && resto.BAIXADO_API === 'N', `${rf.erro} ${resto.VALOR} ${resto.CRESOL_ID}`);

	const [log] = await u.sql(`SELECT COUNT(*) q FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA = 'ct_receb' AND REGISTRO_ID = ? AND RESUMO LIKE '%baixa do boleto pedida%'`, [a.CODIGO]);
	conferir('histórico do título registra o pedido ao banco', Number(log.q) === 1, log.q);

	console.log(falhas ? `\n${falhas} conferência(s) falharam.` : '\nTudo certo.');
	await u.fechar();
	process.exit(falhas ? 1 : 0);
})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
