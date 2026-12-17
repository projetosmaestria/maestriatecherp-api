// Teste de ponta a ponta da exclusão de recebimento com boleto registrado pelo SAX Web (chamado 52462) no demo: API
// (DEMO_API, padrão 3030) + Cresol simulada (3092), nada sai da máquina. Cria os próprios títulos (EXB-*).
// Pré-requisito: node demo/dados/cobranca_cresol.js já rodado. Rodar: node demo/testar_exclusao_boleto.js
// PID_CRESOL=<pid do simulador> (opcional): confere também o banco fora do ar, encerrando o simulador no fim.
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
	const F = u.T('financeiro', 'cobranca_fila');
	const [tipo] = await u.sql(`SELECT CODIGO c FROM ${u.T('financeiro', 'tip_rece')} WHERE NOME = 'Boleto Cresol'`);
	const [plano] = await u.sql(`SELECT CODIGO c FROM ${u.T('principal', 'plano_financeiro')} WHERE NOME LIKE 'Venda de mercadorias%' LIMIT 1`);
	const [cli] = await u.sql(`SELECT CLIENTE c FROM ${R} WHERE DOCUMENTO = 'CRE-0002'`);
	const marca = String(Date.now()).slice(-6);
	const ler = async (c) => (await u.sql(`SELECT * FROM ${R} WHERE CODIGO = ?`, [c]))[0];
	const boleto = async (c) => (await u.sql(`SELECT * FROM ${X} WHERE CONTA_RECEBER_ID = ? ORDER BY ID DESC LIMIT 1`, [c]))[0] || {};
	const fila = async (c) => (await u.sql(`SELECT * FROM ${F} WHERE CONTA_RECEBER_ID = ? AND OPERACAO = 'BAIXAR' ORDER BY ID DESC LIMIT 1`, [c]))[0] || {};
	const noBanco = async (id) => (await (await fetch(`${SIM}/_simular/estado`)).json()).titulos.find((t) => t.id === String(id)) || {};

	async function novo(nome) {
		const r = await u.api('POST', '/contas_receber/', { filial: 1, cliente: cli.c, documento: `EXB-${marca}-${nome}`, vendedor: 4, valor: 100, vencimento: u.dia(10), tipo_recebimento: tipo.c, plano_financeiro: plano.c, historico: 'Exclusão com boleto registrado' });
		await u.api('POST', '/cobranca_bancaria/rotina', {});
		return ler(u.idDe(r));
	}
	const excluir = async (codigos, confirmado = true) => {
		const antes = u.falhas.length;
		await u.api('DELETE', `/contas_receber/${codigos.join(',')}${confirmado ? '?baixar_boleto=S' : ''}`, undefined, { tolerar: true });
		return { ok: u.falhas.length === antes, erro: u.falhas.slice(antes).join(' ') };
	};

	const a = await novo('A');
	conferir('boleto registrado pelo SAX Web', (await boleto(a.CODIGO)).SITUACAO === 'REGISTRADO' && (await noBanco(a.CRESOL_ID)).status === 'EM_ABERTO', a.CRESOL_ID);
	const ra0 = await excluir([a.CODIGO], false);
	conferir('sem confirmar: pergunta e não mexe no boleto', !ra0.ok && /409/.test(ra0.erro) && (await noBanco(a.CRESOL_ID)).status === 'EM_ABERTO', ra0.erro);
	const ra = await excluir([a.CODIGO]);
	// Sem esperar a fila: na resposta da exclusão o boleto já está baixado
	conferir('confirmado: boleto baixado na Cresol e título excluído na mesma resposta', ra.ok && !(await ler(a.CODIGO)) && (await noBanco(a.CRESOL_ID)).status === 'BAIXADO_MANUALMENTE' && (await boleto(a.CODIGO)).SITUACAO === 'BAIXADO' && (await fila(a.CODIGO)).SITUACAO === 'FEITO', ra.erro);

	const b = await novo('B');
	const c = await novo('C');
	await simular('/_simular/pagar', { nossoNumero: (await noBanco(c.CRESOL_ID)).nossoNumero, valor: 100 });
	const rb = await excluir([b.CODIGO, c.CODIGO]);
	conferir('um boleto recusado pelo banco (pago): nenhum título é excluído e a mensagem traz o motivo', !rb.ok && !!(await ler(b.CODIGO)) && !!(await ler(c.CODIGO)) && /liquidado/i.test(rb.erro), rb.erro);
	conferir('o recusado continua registrado e sem nova tentativa na fila', (await boleto(c.CODIGO)).SITUACAO === 'REGISTRADO' && (await fila(c.CODIGO)).SITUACAO === 'ERRO', (await fila(c.CODIGO)).SITUACAO);
	const rb2 = await excluir([b.CODIGO], false);
	conferir('o que o banco já tinha baixado é excluído depois, sem nova pergunta', rb2.ok && !(await ler(b.CODIGO)), rb2.erro);

	const d = await novo('D');
	await simular('/_simular/vencer', { nossoNumero: (await noBanco(d.CRESOL_ID)).nossoNumero });
	const rd = await excluir([d.CODIGO]);
	conferir('boleto já baixado no banco: exclui', rd.ok && !(await ler(d.CODIGO)), rd.erro);

	if (process.env.PID_CRESOL) {
		const e = await novo('E');
		process.kill(Number(process.env.PID_CRESOL));
		await new Promise((ok) => { setTimeout(ok, 500); });
		const re = await excluir([e.CODIGO]);
		conferir('banco fora do ar: título não é excluído, boleto continua registrado, sem nova tentativa', !re.ok && !!(await ler(e.CODIGO)) && (await boleto(e.CODIGO)).SITUACAO === 'REGISTRADO' && (await fila(e.CODIGO)).SITUACAO === 'ERRO' && (await ler(e.CODIGO)).BAIXADO_API !== 'S', re.erro);
		console.log(`     mensagem: ${re.erro}`);
	}

	console.log(falhas ? `\n${falhas} conferência(s) falharam.` : '\nTudo certo.');
	await u.fechar();
	process.exit(falhas ? 1 : 0);
})().catch(async (e) => { console.error(e.stack || e.message); await u.fechar(); process.exit(1); });
