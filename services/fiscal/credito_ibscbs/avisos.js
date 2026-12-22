const b = require('../dfe/banco');
const { usuariosComPermissao } = require('../debito_cbs/avisos');
const { PRI } = require('./estrutura');
const { DIAS_JANELA_RECEITA } = require('./regras');
const { DIAS_AVISO_LACUNA } = require('../debito_cbs/regras');

/*
 * Avisos no sino de quem consulta os créditos (1052.01), como os dos débitos (decisão 6 de docs/fiscal/painel_cbs.md):
 * busca automática que falhou e a busca de créditos da CBS parada há mais de 6 dias (a Receita entrega só os últimos 8
 * dias de mudanças).
 */

const PERMISSAO = '1052.01';
const LINK = 'accounting/ibs_cbs_credits';

/** Sino de quem consulta e, com o envio ligado, o e-mail (busca falhando é crítico). contexto: { base }. */
async function avisarQuemConsulta(aviso, contexto = {}) {
	const usuarios = await usuariosComPermissao(PERMISSAO);
	await require('../painel_cbs/email').avisar(usuarios, aviso, { alerta: 'BUSCA', ...contexto });
	return usuarios.length;
}

/** Rotina diária (07:30): raízes com credencial cuja última busca de créditos concluída passou de 6 dias (ou nunca). */
async function avisarLacunas() {
	const linhas = await b.consultar(`SELECT C.CNPJ_BASE base, DATEDIFF(NOW(), MAX(Q.CONCLUIDA_EM)) dias
		FROM ${PRI}.credito_ibscbs_configuracao C LEFT JOIN ${PRI}.credito_ibscbs_consulta Q ON Q.CNPJ_BASE = C.CNPJ_BASE AND Q.TRIBUTO = 'CBS' AND Q.TIPO = 'API' AND Q.SITUACAO = 'CONCLUIDA'
		WHERE C.CLIENT_ID IS NOT NULL AND C.CLIENT_SECRET IS NOT NULL
			AND (C.AGENDADO = 'S' OR EXISTS (SELECT 1 FROM ${PRI}.credito_ibscbs_consulta X WHERE X.CNPJ_BASE = C.CNPJ_BASE AND X.TRIBUTO = 'CBS' AND X.TIPO = 'API'))
		GROUP BY C.CNPJ_BASE`);
	let avisados = 0;
	for (const l of linhas) {
		const dias = l.dias === null ? null : Number(l.dias);
		if (dias !== null && dias <= DIAS_AVISO_LACUNA) continue;
		// Raiz sem contrato da Apuração CBS não busca: sem aviso de lacuna
		if (!(await require('./licenca').contratada(l.base))) continue;
		avisados += await avisarQuemConsulta({
			tipo: 'AVISO', titulo: 'Créditos de CBS sem busca recente', link: LINK, situacao: 'E',
			mensagem: dias === null
				? `Nenhuma busca de créditos da CBS foi concluída para o CNPJ ${l.base}. Busque na Receita pela tela Créditos de CBS/IBS.`
				: `A última busca de créditos da CBS do CNPJ ${l.base} foi há ${dias} dias. A Receita entrega só os últimos ${DIAS_JANELA_RECEITA} dias de mudanças: busque logo para não ficar com lacuna.`,
		}, { base: l.base });
	}
	return avisados;
}

module.exports = { avisarQuemConsulta, avisarLacunas, PERMISSAO, LINK };
