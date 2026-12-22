const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const { usuariosComPermissao } = require('../debito_cbs/avisos');
const { PRI, existe } = require('./estrutura');
const regras = require('./regras');

/*
 * Validade da credencial (decisão 10): quando a Receita informar a validade (CREDENCIAL_VALIDADE, gravada pelo teste da
 * credencial), quem configura a credencial (1052.06) e os supervisores recebem um aviso no sino 15 dias antes, uma vez
 * por validade (CREDENCIAL_VALIDADE_AVISADA). Rotina diária das 08:00 das rotinas da CBS (debito_cbs/cron.js).
 */

const PERMISSAO = '1052.06';
const dataBr = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');
const hojeLocal = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/** Avisa as validades que vencem em até 15 dias (ou já venceram) e ainda não foram avisadas. Devolve quantas raízes avisou. */
async function avisar({ hoje = hojeLocal() } = {}) {
	if (!(await existe())) return 0;
	const linhas = await b.consultar(`SELECT CNPJ_BASE base, DATE_FORMAT(CREDENCIAL_VALIDADE, '%Y-%m-%d') validade, DATE_FORMAT(CREDENCIAL_VALIDADE_AVISADA, '%Y-%m-%d') avisada
		FROM ${PRI}.credito_ibscbs_configuracao WHERE CLIENT_ID IS NOT NULL AND CLIENT_SECRET IS NOT NULL AND CREDENCIAL_VALIDADE IS NOT NULL
			AND (CREDENCIAL_VALIDADE_AVISADA IS NULL OR CREDENCIAL_VALIDADE_AVISADA <> CREDENCIAL_VALIDADE)`);
	let avisadas = 0;
	let usuarios = null;
	for (const l of linhas) {
		if (!regras.avisarValidade({ validade: l.validade, avisada: l.avisada, hoje })) continue;
		// Só quem marcar primeiro avisa (dois servidores ao mesmo tempo não avisam duas vezes)
		const marcou = await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_VALIDADE_AVISADA = CREDENCIAL_VALIDADE
			WHERE CNPJ_BASE = :base AND CREDENCIAL_VALIDADE = :validade AND (CREDENCIAL_VALIDADE_AVISADA IS NULL OR CREDENCIAL_VALIDADE_AVISADA <> CREDENCIAL_VALIDADE)`, { base: l.base, validade: l.validade });
		if (!marcou) continue;
		if (!usuarios) usuarios = [...new Set([...(await usuariosComPermissao(PERMISSAO)), ...(await require('../painel_cbs/formato_novo').supervisores())])];
		const vencida = l.validade < hoje;
		const aviso = {
			tipo: 'AVISO', titulo: vencida ? 'CBS: a credencial da Receita venceu' : 'CBS: a credencial da Receita vai vencer', situacao: 'E',
			link: require('../painel_cbs/regras').linkConfiguracao(l.base), registroTabela: 'credito_ibscbs_configuracao', registroId: l.base,
			mensagem: `A credencial da Receita do CNPJ ${l.base} ${vencida ? 'venceu' : 'vence'} em ${dataBr(l.validade)}. Gere uma nova no portal da Receita e grave em Contábil e Escrita > Créditos de CBS/IBS > Configurar, senão as buscas de créditos, débitos e pagamentos da CBS param.`,
		};
		for (const u of usuarios) await notificacao.criar(u, aviso).catch(() => {});
		avisadas += 1;
	}
	return avisadas;
}

module.exports = { avisar, PERMISSAO };
