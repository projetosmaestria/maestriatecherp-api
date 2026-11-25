const auditoria = require('../../utils/auditoria');
const filtrosOrdem = require('./ordem_repasse_filtros');
const acoes = require('../../services/imobiliaria/ordem_repasse_acoes');
const { PERMISSAO, LOG, barrarSemPermissao, responderErro, filtroFilial } = require('./ordem_repasse')._comum;

/*
 * Imobiliária > Ordens de Faturamento > Repasse: faturamento, estornos e ações do menu da consulta do desktop (só a parte HTTP:
 * permissão, empresas liberadas, resposta, auditoria e log do desktop). Regras em services/imobiliaria/ordem_repasse_acoes.js.
 * Permissões (Faturamento > 456 - Repasse): prévia 456.06, definitivo e NFS-e 456.07, estorno da ordem 456.08, estorno por
 * proprietário 456.04 (como o desktop), recálculos, ligação e IBS/CBS 456.03, opções do faturamento 456.01.
 * O log do desktop (`logs` do serviço) e a auditoria são gravados depois do commit.
 */

const sim = (v) => v === true || ['true', 'S', '1'].includes(String(v ?? '').toUpperCase());
const semInterno = ({ logs, antes, depois, rotulos, ...resto }) => resto;

async function gravarLogs(req, logs = []) {
	for (const [acao, historico] of logs) await auditoria.logDesktop(req, acao, historico);
}

/** Auditoria da ordem (antes/depois do serviço) e log do desktop. */
async function registrar(req, r, { rotulos = acoes.ROTULOS_ESTADO, acao = 'A', descricao } = {}) {
	await gravarLogs(req, r.logs);
	await auditoria.registrar(req, {
		tabela: LOG.tabela, entidade: LOG.entidade, registroId: req.params.id, acao,
		antes: r.antes, depois: acao === 'E' ? null : r.depois, rotulos, descricao: descricao || `${r.numero} - ${r.descricao}`,
	});
}

/** Ação com permissão: executa, registra e responde (sem `logs`/`antes`/`depois`). */
function acao(permissao, contexto, executar, opcoes = {}) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, typeof permissao === 'function' ? permissao(req) : permissao)) return;
			const r = await executar(req, await filtroFilial(req));
			if (r && (r.logs || r.antes)) await registrar(req, r, typeof opcoes === 'function' ? opcoes(r) : opcoes);
			res.json(semInterno(r));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

// ---------------------------------------------------------------- faturamento

/** GET /ordem_repasse/:id/faturar/opcoes */
module.exports.opcoesFaturar = acao(PERMISSAO.consultar, 'carregar as opções do faturamento', async (req, filtro) => acoes.opcoesFaturar(
	req, req.params.id, filtro, await filtrosOrdem.empresasLiberadas(req), req.query));

const ROTULOS_FATURAR = {
	situacao: 'Situação', total: 'Total da ordem', data_faturamento: 'Data do faturamento', lancamentos: 'Lançamentos do repasse',
	ir: 'IR do proprietário', taxa: 'Taxa de administração', prenotas: 'Pré-notas',
};
const NOMES_SITUACAO = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };
const paraLogFaturar = (x) => (x ? {
	situacao: NOMES_SITUACAO[x.situacao] || x.situacao, total: Number(x.total || 0).toFixed(2), data_faturamento: x.data_faturamento || '',
	lancamentos: String(x.lancamentos || 0), ir: Number(x.ir || 0).toFixed(2), taxa: Number(x.taxa || 0).toFixed(2), prenotas: String(x.prenotas || 0),
} : null);

/** POST /ordem_repasse/:id/faturar — prévia (456.06) ou definitivo (456.07). */
module.exports.faturar = async function (req, res) {
	try {
		const corpo = req.body || {};
		const definitivo = sim(corpo.definitivo);
		if (await barrarSemPermissao(req, res, definitivo ? PERMISSAO.definitivo : PERMISSAO.previa)) return;
		const r = await acoes.faturar(req, req.params.id, { ...corpo, definitivo }, await filtroFilial(req));
		await gravarLogs(req, r.logs);
		await auditoria.registrar(req, {
			tabela: LOG.tabela, entidade: LOG.entidade, registroId: req.params.id, acao: 'A', rotulos: ROTULOS_FATURAR,
			antes: paraLogFaturar(r.antes), depois: paraLogFaturar(r.depois), descricao: `${r.codigo} - ${definitivo ? 'faturamento definitivo' : 'prévia do faturamento'}`,
		});
		const { logs, ...resposta } = r;
		res.json(resposta);
	} catch (erro) {
		responderErro(res, erro, 'faturar a ordem de repasse');
	}
};

// ---------------------------------------------------------------- estornos

/** POST /ordem_repasse/:id/estornar — estorno da ordem inteira (456.08). */
module.exports.estornar = acao(PERMISSAO.estornar, 'estornar a ordem de repasse', (req, filtro) => acoes.estornar(req, req.params.id, filtro),
	(r) => ({ descricao: `${r.numero} - ${r.descricao} - estorno do faturamento` }));

/** GET /ordem_repasse/:id/estornos/:tipo — proprietários que podem ser estornados (456.04). */
module.exports.estornaveis = acao(PERMISSAO.excluir, 'carregar os proprietários para o estorno', (req, filtro) => acoes.estornaveis(req.params.id, req.params.tipo, filtro));

/** POST /ordem_repasse/:id/estornos/:tipo { ids } — estorno por proprietário (456.04, como o desktop). */
module.exports.estornarIndividual = acao(PERMISSAO.excluir, 'estornar o repasse do(s) proprietário(s)',
	(req, filtro) => acoes.estornarIndividual(req.params.id, req.params.tipo, req.body || {}, filtro),
	(r) => ({ acao: r.ordem_excluida ? 'E' : 'A', descricao: `${r.numero} - ${r.descricao} - estorno individual: ${r.estornados.map((x) => `${x.proprietario} - ${x.nome}`).join(', ')}` }));

// ---------------------------------------------------------------- recálculos, ligação, IBS/CBS e NFS-e (456.03 / 456.07)

module.exports.recalcularPrenota = acao(PERMISSAO.alterar, 'recalcular as pré-notas da ordem',
	(req, filtro) => acoes.recalcularPrenota(req.params.id, req.body || {}, filtro), (r) => ({ descricao: `${r.numero} - ${r.descricao} - recálculo da pré-nota` }));

module.exports.recalcularTotal = acao(PERMISSAO.alterar, 'recalcular o total da ordem', (req, filtro) => acoes.recalcularTotal(req.params.id, filtro));

module.exports.corrigirLigacao = acao(PERMISSAO.alterar, 'corrigir a ligação dos títulos da ordem', async (req, filtro) => {
	const r = await acoes.corrigirLigacao(req.params.id, filtro);
	// Auditoria: as ligações corrigidas
	r.antes = { ligacoes: r.corrigidas.map((c) => `título ${c.documento || c.ct_pagar} → pré-nota ${c.prenota_antes}`).join(', ') };
	r.depois = { ligacoes: r.corrigidas.map((c) => `título ${c.documento || c.ct_pagar} → pré-nota ${c.prenota_depois}`).join(', ') };
	return r;
}, (r) => ({ rotulos: { ligacoes: 'Ligação título x pré-nota' }, descricao: `${r.numero} - ${r.descricao} - correção da ligação` }));

module.exports.lerIbsCbs = acao(PERMISSAO.alterar, 'carregar o IBS/CBS das pré-notas', (req, filtro) => acoes.lerIbsCbs(req.params.id, filtro));

module.exports.gravarIbsCbs = acao(PERMISSAO.alterar, 'gravar o IBS/CBS das pré-notas',
	(req, filtro) => acoes.gravarIbsCbsManual(req.params.id, req.body || {}, filtro), (r) => ({ rotulos: r.rotulos, descricao: `${r.numero} - ${r.descricao} - IBS/CBS das pré-notas` }));

module.exports.gerarNfse = acao(PERMISSAO.definitivo, 'gerar as NFS-e da ordem', (req, filtro) => acoes.gerarNfse(req, req.params.id, req.body || {}, filtro),
	(r) => ({ descricao: `${r.numero} - ${r.descricao} - geração de NFS-e` }));
