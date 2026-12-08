const b = require('../services/financeiro/baixa/banco');
const helper = require('./helper.util');

/*
 * Visualizar pagamento sem aprovação (115.23): quem não tem a permissão só vê títulos a pagar aprovados
 * (LIBERADO_PAGAMENTO = 'S'), mas só quando a empresa usa a aprovação de pagamentos:
 *   - parâmetro do sistema "Avisar sobre aprovação de pagamentos" (parametros.AVISA_APROVACAO_PAGAMENTOS = 'S',
 *     desktop Parametros.pas): a aprovação manual vale para todas as empresas;
 *   - senão, alçada ativa na empresa do título (empresa_parametros.alcada_ativa = 'S').
 * Sem nenhum dos dois, a aprovação não está em uso e a 115.23 não esconde nada, como a consulta do desktop ao
 * abrir a tela (PAGAR.pas, pesquisa simples). Decisão do chamado 52409 (08/12/2026).
 *
 *   restricao(req)              null (vê todos) | { todas: true } | { filiais: [códigos com alçada ativa] }
 *   condicao(req, colunas)      SQL sem o " AND " (vazio quando vê todos): "(liberado = 'S' OR ...)"
 *   exige(req, filial)          true quando o título dessa empresa precisa estar aprovado para o usuário vê-lo
 */

async function emUso() {
	const [[p], linhas] = await Promise.all([
		b.consultar(`SELECT AVISA_APROVACAO_PAGAMENTOS v FROM ${b.PRI()}.parametros LIMIT 1`).catch(() => []),
		b.consultar(`SELECT empresa_id f FROM ${b.PRI()}.empresa_parametros WHERE alcada_ativa = 'S'`).catch(() => []),
	]);
	if (p && String(p.v || '').toUpperCase() === 'S') return { todas: true };
	return { filiais: linhas.map((l) => Number(l.f)).filter((f) => f > 0) };
}

async function restricao(req) {
	if (helper.ehSupervisor(req.supervisor) || req.restrito) return null;
	if (req._restricaoAprovacao !== undefined) return req._restricaoAprovacao;
	let r = null;
	if (!(await helper.verificarPermissao('115.23', req.userId))) {
		const uso = await emUso();
		if (uso.todas) r = { todas: true };
		else if (uso.filiais.length) r = { filiais: uso.filiais };
	}
	req._restricaoAprovacao = r;
	return r;
}

/** colunas: { liberado: 'C.LIBERADO_PAGAMENTO', filial: 'C.FILIAL' } (padrão sem apelido). */
async function condicao(req, colunas = {}) {
	const liberado = colunas.liberado || 'LIBERADO_PAGAMENTO';
	const filial = colunas.filial || 'FILIAL';
	const r = await restricao(req);
	if (!r) return '';
	if (r.todas) return `${liberado} = 'S'`;
	return `(${liberado} = 'S' OR ${filial} NOT IN (${r.filiais.join(',')}))`;
}

async function exige(req, filial) {
	const r = await restricao(req);
	if (!r) return false;
	return !!r.todas || r.filiais.includes(Number(filial));
}

module.exports = { restricao, condicao, exige };
