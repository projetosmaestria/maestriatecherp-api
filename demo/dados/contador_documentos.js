// Contábil e Escrita > Documentos com o contador: documentos fictícios enviados pela API pelos dois lados: vigente, a vencer,
// vencido, sem validade e um de folha de pagamento (só para quem tem a 1077.06).
// O contador é o primeiro colaborador com o tipo de acesso Contador (recebe as funções 1077.01 e 1077.04); sem nenhum, avisa.
// Sozinho (apaga e recria): DEMO_API=http://localhost:3030 node demo/dados/contador_documentos.js
const u = require('./util');
const { gerar: tokenDe, tokenAplicacao } = require('../token');

const T = u.T;
const dia = (dias) => new Date(Date.now() + dias * 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>endobj\n4 0 obj<</Length 60>>stream\nBT /F1 18 Tf 70 760 Td (Documento ficticio, sem valor) Tj ET\nendstream endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'latin1').toString('base64');
const pdf = (nome) => ({ nome, conteudo: PDF });
const mesAnterior = () => { const [a, m] = dia(0).split('-').map(Number); return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`; };

async function limpar() {
	await u.sql(`DELETE FROM ${T('principal', 'contador_documento')}`);
	await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'contador_documento'`).catch(() => {});
}

async function gerar(ctx) {
	if (!await u.existeTabela('principal', 'contador_documento')) { ctx.avisos.push('contador_documentos: aplique script_contador_documentos.sql'); return; }
	const [contador] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE TIPO_ACESSO = 'CONTADOR' AND ATIVO = 'S' ORDER BY CODIGO LIMIT 1`).catch(() => []);
	if (!contador) { ctx.avisos.push('contador_documentos: cadastre um colaborador com o tipo de acesso Contador, liberado na empresa 1'); return; }
	for (const opcao of ['1077.01', '1077.04']) await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) SELECT ?, ? FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'permissoes')} x WHERE x.VENDEDOR = ? AND x.OPCOES = ?)`, [contador.c, opcao, contador.c, opcao]);
	await limpar();
	const cabecalhos = { 'Content-Type': 'application/json', 'token-api-sax': await tokenAplicacao(), 'x-access-token': tokenDe(contador.c) };
	const doContador = async (metodo, rota, corpo) => {
		const r = await fetch(u.API + rota, { method: metodo, headers: cabecalhos, body: JSON.stringify(corpo) });
		const j = await r.json();
		if (!r.ok) throw new Error(`${metodo} ${rota} (contador) -> ${r.status}: ${j.message}`);
		return j;
	};
	const daEmpresa = (metodo, rota, corpo) => u.api(metodo, rota, corpo);
	const enviar = async (quem, categoria, titulo, extras, arquivos) => (await quem('POST', '/contador_documento', { filial: 1, categoria, titulo, ...extras, arquivos: arquivos.map(pdf) })).codigo;
	const mes = mesAnterior();
	const [ano, m] = mes.split('-');

	await enviar(daEmpresa, 'CONTRATO_SOCIAL', 'Contrato social consolidado', { observacao: 'Última alteração: mudança de endereço.' }, ['contrato-social.pdf', 'alteracao-endereco.pdf']);
	const alvara = await enviar(daEmpresa, 'ALVARA_LICENCA', 'Alvará de funcionamento', { validade: dia(1) }, ['alvara.pdf']);
	await u.sql(`UPDATE ${T('principal', 'contador_documento')} SET VALIDADE = ? WHERE ID = ?`, [dia(-6), alvara]);
	await enviar(daEmpresa, 'PROCURACAO', 'Procuração eletrônica para o escritório', { validade: dia(400) }, ['procuracao.pdf']);
	await enviar(daEmpresa, 'EXTRATO_BANCARIO', `Extrato do Banco Exemplo, ${m}/${ano}`, { mes }, [`extrato-${mes}.pdf`]);
	await enviar(daEmpresa, 'FOLHA_PAGAMENTO', `Resumo da folha, ${m}/${ano}`, { mes }, [`folha-${mes}.pdf`]);
	await enviar(doContador, 'BALANCO_RELATORIO', `Balancete de ${m}/${ano}`, { mes }, [`balancete-${mes}.pdf`]);
	const certidao = await enviar(doContador, 'CERTIDAO', 'Certidão negativa de débitos federais', { validade: dia(5) }, ['certidao-federal.pdf']);
	await doContador('PUT', `/contador_documento/${certidao}`, { categoria: 'CERTIDAO', titulo: 'Certidão negativa de débitos federais', validade: dia(18), observacao: 'Vou renovar na semana do vencimento.' });
	ctx.contagem.contador_documentos = (await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'contador_documento')}`))[0].q;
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
