const b = require('../dfe/banco');
const { PRI, PUB } = require('./estrutura');
const { ALERTA, SITUACOES, DIAS_AVISO_LACUNA, DIAS_JANELA_RECEITA } = require('./regras');

/*
 * Avisos no sino de quem consulta os débitos (1060.01): busca automática que falhou, documentos novos em "Cancelada no
 * SAX com débito" ou "Não emitida pelo SAX" depois de cada busca, e a busca parada há mais de 6 dias (a Receita entrega
 * só os últimos 8 dias de mudanças).
 */

const PERMISSAO = '1060.01';
const LINK = 'accounting/cbs_debits';

/** Quem tem a permissão de consultar (ativo e não bloqueado). */
async function usuariosComPermissao(codigo = PERMISSAO) {
	const linhas = await b.consultar(`SELECT DISTINCT p.VENDEDOR usuario FROM ${PRI}.permissoes p JOIN ${PUB}.cad_vend v ON v.CODIGO = p.VENDEDOR
		WHERE p.OPCOES = :codigo AND v.ATIVO = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'`, { codigo }).catch(() => []);
	return linhas.map((l) => Number(l.usuario)).filter((n) => n > 0);
}

/**
 * Sino de quem consulta e, com o envio ligado, o e-mail (todos estes avisos são críticos: busca falhando, documentos
 * em situação de alerta; docs/fiscal/email_alertas_cbs.md). contexto: { base, alerta }.
 */
async function avisarQuemConsulta(aviso, contexto = {}) {
	const usuarios = await usuariosComPermissao();
	await require('../painel_cbs/email').avisar(usuarios, aviso, { alerta: 'BUSCA', ...contexto });
	return usuarios.length;
}

/** Depois de uma busca concluída: os documentos dela que caíram nas situações de alerta (sem justificativa). */
async function alertasDaBusca(base, ids, consultaId) {
	const contagem = await require('./consulta').contarSituacoes(ids, ALERTA);
	const partes = ALERTA.filter((s) => contagem[s]).map((s) => `${contagem[s]} em "${SITUACOES[s]}"`);
	if (!partes.length) return 0;
	return avisarQuemConsulta({
		tipo: 'AVISO', titulo: 'Débitos de CBS: documentos para conferir', link: LINK, registroTabela: 'debito_cbs_consulta', registroId: consultaId, situacao: 'E',
		mensagem: `A busca na Receita (CNPJ ${base}) trouxe ${partes.join(' e ')}.`,
	}, { alerta: 'DEBITOS', base });
}

/** Rotina diária: raízes com credencial cuja última busca concluída passou de 6 dias (ou que nunca concluíram uma). */
async function avisarLacunas() {
	const linhas = await b.consultar(`SELECT C.CNPJ_BASE base, DATEDIFF(NOW(), MAX(Q.CONCLUIDA_EM)) dias, COUNT(Q.ID) buscas
		FROM ${PRI}.credito_ibscbs_configuracao C LEFT JOIN ${PRI}.debito_cbs_consulta Q ON Q.CNPJ_BASE = C.CNPJ_BASE AND Q.SITUACAO = 'CONCLUIDA'
		WHERE C.CLIENT_ID IS NOT NULL AND C.CLIENT_SECRET IS NOT NULL AND (C.AGENDADO = 'S' OR EXISTS (SELECT 1 FROM ${PRI}.debito_cbs_consulta X WHERE X.CNPJ_BASE = C.CNPJ_BASE))
		GROUP BY C.CNPJ_BASE`);
	let avisados = 0;
	for (const l of linhas) {
		const dias = l.dias === null ? null : Number(l.dias);
		if (dias !== null && dias <= DIAS_AVISO_LACUNA) continue;
		// Raiz sem contrato da Apuração CBS não busca: sem aviso de lacuna
		if (!(await require('../credito_ibscbs/licenca').contratada(l.base))) continue;
		avisados += await avisarQuemConsulta({
			tipo: 'AVISO', titulo: 'Débitos de CBS sem busca recente', link: LINK, situacao: 'E',
			mensagem: dias === null
				? `Nenhuma busca de débitos da CBS foi concluída para o CNPJ ${l.base}. Busque na Receita pela tela Débitos de CBS.`
				: `A última busca de débitos da CBS do CNPJ ${l.base} foi há ${dias} dias. A Receita entrega só os últimos ${DIAS_JANELA_RECEITA} dias de mudanças: busque logo para não ficar com lacuna.`,
		}, { base: l.base });
	}
	return avisados;
}

module.exports = { usuariosComPermissao, avisarQuemConsulta, alertasDaBusca, avisarLacunas, PERMISSAO };
