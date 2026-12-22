const b = require('../dfe/banco');
const notificacao = require('../../../utils/notificacao');
const { usuariosComPermissao } = require('../debito_cbs/avisos');
const { PRI, existe } = require('./estrutura');
const regras = require('./regras');

/*
 * Credencial recusada pela Receita (decisão 7). O cliente da Receita (credito_ibscbs/cliente.js) chama registrarRecusa
 * quando o token é negado (recusa confirmada em credito_ibscbs/recusa_token.js; 5xx, 429, rede, HTML de gateway e 4xx
 * desconhecido não contam) e aceita quando volta a obter um
 * token. Quem configura a credencial (1052.06) e os supervisores recebem um aviso por recusa: não repete a cada tentativa até a
 * credencial ser regravada (configuracao.gravar chama limpar) ou voltar a funcionar.
 */

const PERMISSAO = '1052.06';

/** Grava a recusa da raiz e, na primeira vez desde a última credencial aceita, avisa. Devolve true se avisou. */
async function registrarRecusa(base, mensagem) {
	if (!/^\d{8}$/.test(String(base || '')) || !(await existe())) return false;
	await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_RECUSADA_EM = IFNULL(CREDENCIAL_RECUSADA_EM, NOW()), CREDENCIAL_RECUSA_MENSAGEM = :m WHERE CNPJ_BASE = :base`,
		{ base, m: String(mensagem || '').slice(0, 255) || null });
	// Só quem marcar primeiro avisa (duas rotinas ao mesmo tempo não avisam duas vezes)
	const marcou = await b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_RECUSA_AVISADA_EM = NOW() WHERE CNPJ_BASE = :base AND CREDENCIAL_RECUSA_AVISADA_EM IS NULL`, { base });
	if (!marcou) return false;
	const aviso = {
		tipo: 'AVISO', titulo: 'CBS: a Receita recusou a credencial', link: regras.linkConfiguracao(base), situacao: 'E', registroTabela: 'credito_ibscbs_configuracao', registroId: base,
		mensagem: `A Receita não aceitou o ClientId e o ClientSecret do CNPJ ${base}: as buscas de créditos, débitos e pagamentos da CBS estão paradas. Gere uma nova credencial no portal da Receita e grave em Contábil e Escrita > Créditos de CBS/IBS > Configurar.`,
	};
	// Quem configura a credencial (1052.06) e os supervisores (que têm todas as permissões sem precisar marcá-las)
	const usuarios = new Set([...(await usuariosComPermissao(PERMISSAO)), ...(await require('./formato_novo').supervisores())]);
	for (const u of usuarios) await notificacao.criar(u, aviso).catch(() => {});
	return true;
}

/** A credencial voltou a funcionar ou foi regravada: limpa a recusa (o próximo aviso volta a valer). t: transação. */
async function limpar(base, t = null) {
	if (!/^\d{8}$/.test(String(base || '')) || !(await existe())) return 0;
	return b.executar(`UPDATE ${PRI}.credito_ibscbs_configuracao SET CREDENCIAL_RECUSADA_EM = NULL, CREDENCIAL_RECUSA_MENSAGEM = NULL, CREDENCIAL_RECUSA_AVISADA_EM = NULL
		WHERE CNPJ_BASE = :base AND CREDENCIAL_RECUSADA_EM IS NOT NULL`, { base }, t);
}

/** Chamado pelo cliente da Receita ao obter o token (aceita) ou ao ter o token negado (erro). Nunca lança. */
function aoObterToken(credencial, erro = null) {
	const base = credencial && credencial.base;
	if (!base) return Promise.resolve(false);
	const rotina = erro ? (regras.ehRecusa(erro) ? registrarRecusa(base, erro.message) : Promise.resolve(false)) : limpar(base);
	return rotina.catch((e) => { console.error('[painel CBS] credencial:', e.message); return false; });
}

module.exports = { registrarRecusa, limpar, aoObterToken, PERMISSAO };
