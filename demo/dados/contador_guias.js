// Contábil e Escrita > Guias e impostos: guias fictícias do mês passado, enviadas pela API (com o PDF desenhado aqui), uma em
// cada situação:
//   - empresa 1: ICMS recebida, PIS e COFINS com a conta gerada, INSS paga, FGTS vencendo em 2 dias, ISS substituída pela
//     corrigida e uma taxa cancelada; a do mês retrasado, paga;
//   - empresa 2 (Simples Nacional): o DAS, com código de barras.
// Também o fornecedor, o plano e o centro de custo sugeridos em Parâmetros da empresa. Depende de financeiro.js e darf_cbs.js.
// Sozinho (apaga e recria): DEMO_API=http://localhost:3030 node demo/dados/contador_guias.js
const u = require('./util');
const darf = require('../../services/fiscal/darf_cbs/regras');

const T = u.T;
const mesAtras = (n) => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth() - n, 1)).toISOString().slice(0, 7); };
const ate = (dias) => new Date(Date.now() + dias * 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const moeda = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** PDF de uma página com as linhas informadas (texto em latin1). */
function pdf(linhas) {
	const corpo = `BT /F1 16 Tf 60 780 Td 24 TL ${linhas.map((l, i) => `${i === 1 ? '/F1 11 Tf ' : ''}(${l.replace(/[()\\]/g, '\\$&')}) Tj T*`).join(' ')} ET`;
	const objetos = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
		`<</Length ${corpo.length}>>\nstream\n${corpo}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>'];
	let texto = '%PDF-1.4\n';
	const posicoes = objetos.map((o, i) => { const p = texto.length; texto += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
	const xref = texto.length;
	texto += `xref\n0 6\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
	return Buffer.from(texto, 'latin1').toString('base64');
}

/** Linha digitável fictícia de tributo, com o valor e os dígitos certos. */
function codigoTributo(valor) {
	const resto = `856${String(Math.round(valor * 100)).padStart(11, '0')}${'0000'}${'26120000011122233300018'.padEnd(25, '0')}`;
	return darf.linhaDigitavel(resto.slice(0, 3) + darf.modulo10(resto) + resto.slice(3));
}

async function limpar() {
	const guias = await u.sql(`SELECT PAGAR_ID p FROM ${T('principal', 'contador_guia')} WHERE PAGAR_ID IS NOT NULL`);
	for (const { p } of guias) {
		await u.sql(`DELETE FROM ${T('principal', 'anexo')} WHERE ID IN (SELECT ANEXO_ID FROM ${T('principal', 'anexo_conta_pagar')} WHERE CONTA_PAGAR_ID = ?)`, [p]);
		await u.sql(`DELETE FROM ${T('financeiro', 'pagamento_titulo')} WHERE PAGAR_ID = ?`, [p]).catch(() => {});
		await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO = ?`, [p]);
	}
	await u.sql(`UPDATE ${T('principal', 'contador_guia')} SET SUBSTITUI_ID = NULL`);
	await u.sql(`DELETE FROM ${T('principal', 'contador_guia')}`);
	await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'contador_guia'`).catch(() => {});
}

async function gerar(ctx) {
	if (!await u.existeTabela('principal', 'contador_guia')) { ctx.avisos.push('contador_guias: aplique script_contador_guias.sql'); return; }
	await limpar();
	const codigo = async (banco, tabela, onde, valor) => { const [r] = await u.sql(`SELECT CODIGO c FROM ${T(banco, tabela)} WHERE ${onde} = ? LIMIT 1`, [valor]); return r ? Number(r.c) : 0; };
	const receita = await codigo('publico', 'cad_forn', 'NOME_FANTASIA', 'Receita Federal');
	const encargos = await codigo('principal', 'plano_financeiro', 'NOME', 'Encargos sociais (INSS e FGTS)');
	const simples = await codigo('principal', 'plano_financeiro', 'NOME', 'Simples Nacional');
	const cbs = await codigo('principal', 'plano_financeiro', 'NOME', 'CBS (Contribuição sobre Bens e Serviços)');
	const centro = await codigo('principal', 'centro_custo', 'NOME', 'Administrativo');
	await u.api('PUT', '/parametros_sistema/empresa/1', { guia_inss_fornecedor: receita, guia_inss_plano: encargos, guia_inss_centro: centro, guia_fgts_plano: encargos, guia_fgts_centro: centro, guia_pis_cofins_fornecedor: receita, guia_pis_cofins_plano: cbs, guia_pis_cofins_centro: centro });
	await u.api('PUT', '/parametros_sistema/empresa/2', { guia_das_fornecedor: receita, guia_das_plano: simples, guia_das_centro: centro });

	const mes = mesAtras(1);
	const enviar = async (filial, tipo, nome, valor, vencimento, extra = {}) => {
		const competencia = extra.competencia || mes;
		const mesBr = competencia.split('-').reverse().join('/');
		const r = await u.api('POST', '/contador_guia', {
			filial, tipo, competencia, vencimento, valor, ...extra,
			arquivo: { nome: `${nome.replace(/ /g, '-').toLowerCase()}-${competencia}.pdf`, conteudo: pdf([`${nome} - ${mesBr}`, 'Guia fictícia, sem valor', '', `Vencimento: ${vencimento.split('-').reverse().join('/')}`, `Valor: R$ ${moeda(valor)}`]) },
		});
		return u.idDe(r);
	};
	const conta = (id, plano) => u.api('POST', `/contador_guia/${id}/conta_pagar`, { fornecedor: receita, plano, centro });
	const pagar = async (id, valor, data) => { const { titulo } = await conta(id, encargos); await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET VALOR_PAGO = ?, DATA_PGTO = ? WHERE CODIGO = ?`, [valor, data, titulo]); };

	await pagar(await enviar(1, 'INSS', 'INSS', 5120.4, `${mesAtras(1)}-20`, { competencia: mesAtras(2) }), 5120.4, `${mesAtras(1)}-19`);
	await enviar(1, 'ICMS', 'ICMS', 8432.17, ate(6), { observacao: 'Apuração do mês com o crédito do ativo imobilizado.' });
	await conta(await enviar(1, 'PIS_COFINS', 'PIS e COFINS', 3987.62, ate(4), { codigo_barras: codigoTributo(3987.62) }), cbs);
	await pagar(await enviar(1, 'INSS', 'INSS', 5248.9, ate(-3)), 5248.9, ate(-4));
	await enviar(1, 'FGTS', 'FGTS', 1876.35, ate(2));
	const iss = await enviar(1, 'ISS', 'ISS', 640, ate(10));
	await enviar(1, 'ISS', 'ISS', 612.8, ate(10), { substitui: iss, observacao: 'Corrigida: uma nota de serviço cancelada tinha entrado no cálculo.' });
	const taxa = await enviar(1, 'OUTRA', 'Taxa de licença', 215, ate(15), { descricao: 'Taxa de licença da prefeitura' });
	await u.api('POST', `/contador_guia/${taxa}/cancelar`, { motivo: 'A prefeitura prorrogou a taxa para o próximo ano.' });
	await enviar(2, 'DAS', 'DAS do Simples Nacional', 2264.75, ate(5), { codigo_barras: codigoTributo(2264.75) });
	ctx.contagem.contador_guias = (await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'contador_guia')}`))[0].q;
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
