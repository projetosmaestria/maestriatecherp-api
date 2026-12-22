const b = require('../dfe/banco');
const { usuariosComPermissao } = require('../debito_cbs/avisos');
const { PRI } = require('./estrutura');
const regras = require('./regras');

/*
 * Avisos no sino de quem consulta os pagamentos (1063.01), decisão 15: busca automática que falhou e mais de 6 dias sem
 * busca. Os de atenção de cada pagamento (título em aberto, sem DARF no SAX, valor diferente, cliente com título a
 * receber em aberto, recolhido e não abatido) saíram do aviso um a um e entram no resumo diário do painel da CBS
 * (services/fiscal/painel_cbs/alertas.js, decisão 12 de docs/fiscal/painel_cbs.md).
 */

const PERMISSAO = '1063.01';
const LINK = 'accounting/cbs_payments';
/** Sino de quem consulta e, com o envio ligado, o e-mail (busca falhando é crítico). contexto: { base }. */
async function avisarQuemConsulta(aviso, contexto = {}) {
	const usuarios = await usuariosComPermissao(PERMISSAO);
	await require('../painel_cbs/email').avisar(usuarios, aviso, { alerta: 'BUSCA', ...contexto });
	return usuarios.length;
}

/** Rotina diária: raízes com credencial cuja última busca concluída de pagamentos ou de recolhimentos passou de 6 dias. */
async function avisarLacunas() {
	const linhas = await b.consultar(`SELECT C.CNPJ_BASE base, A.API api, DATEDIFF(NOW(), MAX(Q.CONCLUIDA_EM)) dias
		FROM ${PRI}.credito_ibscbs_configuracao C JOIN (SELECT 'PAGAMENTOS' API UNION ALL SELECT 'RECOLHIMENTOS') A
		LEFT JOIN ${PRI}.cbs_pagamento_consulta Q ON Q.CNPJ_BASE = C.CNPJ_BASE AND Q.API = A.API AND Q.SITUACAO = 'CONCLUIDA'
		WHERE C.CLIENT_ID IS NOT NULL AND C.CLIENT_SECRET IS NOT NULL AND C.AMBIENTE = 'PRODUCAO'
			AND (C.AGENDADO = 'S' OR EXISTS (SELECT 1 FROM ${PRI}.cbs_pagamento_consulta X WHERE X.CNPJ_BASE = C.CNPJ_BASE))
		GROUP BY C.CNPJ_BASE, A.API`);
	let avisados = 0;
	for (const l of linhas) {
		const dias = l.dias === null ? null : Number(l.dias);
		if (dias !== null && dias <= regras.DIAS_AVISO_LACUNA) continue;
		// Raiz sem contrato da Apuração CBS não busca: sem aviso de lacuna
		if (!(await require('../credito_ibscbs/licenca').contratada(l.base))) continue;
		const nome = l.api === 'RECOLHIMENTOS' ? 'recolhimentos' : 'pagamentos';
		avisados += await avisarQuemConsulta({
			tipo: 'AVISO', titulo: `Pagamentos de CBS: ${nome} sem busca recente`, link: LINK, situacao: 'E',
			mensagem: dias === null
				? `Nenhuma busca de ${nome} da CBS foi concluída para o CNPJ ${l.base}. Busque na Receita pela tela Pagamentos de CBS.`
				: `A última busca de ${nome} da CBS do CNPJ ${l.base} foi há ${dias} dias. A Receita entrega só os últimos ${regras.DIAS_JANELA_RECEITA} dias de mudanças: busque logo para não ficar com lacuna.`,
		}, { base: l.base });
	}
	return avisados;
}

module.exports = { avisarQuemConsulta, avisarLacunas, PERMISSAO, LINK };
