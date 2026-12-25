// Contábil e Escrita > Pendências: pedidos fictícios entre a empresa e o contador, abertos e respondidos pela API pelos dois
// lados: um vencendo amanhã, um vencido, um sem prazo, um respondido com anexos, um concluído e um cancelado.
// O contador é o primeiro colaborador com o tipo de acesso Contador (recebe as funções 1077.01 e 1077.02); sem nenhum, avisa.
// Sozinho (apaga e recria): DEMO_API=http://localhost:3030 node demo/dados/contador_pendencias.js
const u = require('./util');
const { gerar: tokenDe, tokenAplicacao } = require('../token');

const T = u.T;
const dia = (dias) => new Date(Date.now() + dias * 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const base64 = (texto) => Buffer.from(texto, 'utf8').toString('base64');
const mesPassado = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth() - 1, 1)).toLocaleDateString('pt-BR', { month: 'long', timeZone: 'UTC' }); };

async function limpar() {
	await u.sql(`DELETE FROM ${T('principal', 'contador_pendencia')}`);
	await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'contador_pendencia'`).catch(() => {});
}

async function gerar(ctx) {
	if (!await u.existeTabela('principal', 'contador_pendencia')) { ctx.avisos.push('contador_pendencias: aplique script_contador_pendencias.sql'); return; }
	const [contador] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE TIPO_ACESSO = 'CONTADOR' AND ATIVO = 'S' ORDER BY CODIGO LIMIT 1`).catch(() => []);
	if (!contador) { ctx.avisos.push('contador_pendencias: cadastre um colaborador com o tipo de acesso Contador, liberado na empresa 1'); return; }
	for (const opcao of ['1077.01', '1077.02']) await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) SELECT ?, ? FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'permissoes')} x WHERE x.VENDEDOR = ? AND x.OPCOES = ?)`, [contador.c, opcao, contador.c, opcao]);
	await limpar();
	const cabecalhos = { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': tokenDe(contador.c) };
	const doContador = async (metodo, rota, corpo) => {
		const r = await fetch(u.API + rota, { method: metodo, headers: cabecalhos, body: JSON.stringify(corpo || {}) });
		const j = await r.json();
		if (!r.ok) throw new Error(`${metodo} ${rota} (contador) -> ${r.status}: ${j.message}`);
		return j;
	};
	const daEmpresa = (metodo, rota, corpo) => u.api(metodo, rota, corpo || {});
	const abrir = async (quem, titulo, prazo, texto, arquivos = []) => (await quem('POST', '/contador_pendencia', { filial: 1, titulo, prazo, texto, arquivos })).codigo;
	const mes = mesPassado();

	await abrir(doContador, 'Inventário de estoque do fim do ano', '', 'Vou precisar da posição do estoque em 31/12 para o bloco H do SPED. Pode ser a planilha do sistema.');
	const cancelada = await abrir(daEmpresa, 'Segunda via do cartão do CNPJ', dia(10), 'Pode me enviar a segunda via do cartão do CNPJ?');
	await daEmpresa('POST', `/contador_pendencia/${cancelada}/cancelar`, { motivo: 'Já emitimos pelo site da Receita.' });
	const contrato = await abrir(doContador, 'Contrato do novo aluguel', dia(3), 'Preciso do contrato assinado para lançar o aluguel do galpão.');
	await daEmpresa('POST', `/contador_pendencia/${contrato}/mensagem`, { texto: 'Segue o contrato.', arquivos: [{ nome: 'contrato-aluguel.txt', conteudo: base64('Contrato fictício, sem valor.') }] });
	await doContador('POST', `/contador_pendencia/${contrato}/concluir`);
	await abrir(daEmpresa, 'Dúvida sobre a retenção na nota do eletricista', dia(5), 'A nota de serviço 412 veio sem retenção de INSS. Pagamos o valor cheio ou precisamos descontar?');
	const vencida = await abrir(doContador, 'Notas de despesas do cartão da empresa', dia(0), `Faltam os comprovantes de três compras de ${mes} no cartão: dias 4, 11 e 23.`);
	await u.sql(`UPDATE ${T('principal', 'contador_pendencia')} SET PRAZO = ?, DATA_INCLUSAO = DATE_SUB(NOW(), INTERVAL 6 DAY) WHERE ID = ?`, [dia(-2), vencida]);
	const extrato = await abrir(doContador, `Extrato bancário de ${mes}`, dia(1), `Bom dia! Preciso do extrato de ${mes} da conta do Banco Exemplo, em PDF ou planilha, para fechar a conciliação.`);
	await daEmpresa('POST', `/contador_pendencia/${extrato}/mensagem`, { texto: 'Segue o extrato em texto e o arquivo do banco.', arquivos: [{ nome: `extrato-${mes}.txt`, conteudo: base64('Extrato fictício\n04 Depósito 1.250,00\n11 Tarifa -32,90\n') }, { nome: 'lancamentos.xml', conteudo: base64('<?xml version="1.0"?><extrato><saldo>8412.55</saldo></extrato>') }] });
	await doContador('POST', `/contador_pendencia/${extrato}/mensagem`, { texto: 'Obrigada! Só faltou a página com os últimos cinco dias do mês.' });
	const folha = await abrir(daEmpresa, 'Horas extras do vendedor novo', dia(4), 'O Rafael fez 12 horas extras no mês. Já entram na folha deste mês?');
	await doContador('POST', `/contador_pendencia/${folha}/mensagem`, { texto: 'Entram, sim. Envie o espelho do ponto até o dia 28.' });
	ctx.contagem.contador_pendencias = (await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'contador_pendencia')}`))[0].q;
}

module.exports = { gerar, limpar };

if (require.main === module) {
	(async () => {
		const ctx = { avisos: [], contagem: {} };
		await u.prepararApi();
		await gerar(ctx);
		console.log(ctx.contagem, ctx.avisos, u.falhas);
		await u.fechar();
	})().catch((e) => { console.error(e); process.exit(1); });
}
