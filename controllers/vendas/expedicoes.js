const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const estoque = require('../../services/estoque/movimento');
const { ErroFiltro, catalogoPublico } = require('../../utils/filtro_avancado');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const servico = require('../../services/vendas/expedicoes');

/*
 * Venda e Faturamento > Faturamento > Expedição (TForm_Expedicoes / TCad_Expedicao / TForm_ExpedicoesPendentes /
 * TRel_Expedicoes do desktop): só a parte HTTP (permissão, leitura da requisição, resposta e log). As regras ficam em
 * services/vendas/expedicoes. A rota antiga /expedicao (entregas do responsável) continua como está.
 *
 *   GET    /expedicoes                 listagem (356.01)
 *   GET    /expedicoes/filtros         catálogo do filtro avançado e as opções da tela
 *   GET    /expedicoes/notas           notas para a expedição (356.02 ou 356.03)
 *   GET    /expedicoes/veiculos        veículos da transportadora (356.02 ou 356.03)
 *   GET    /expedicoes/relatorio       relatório de expedições (356.05)
 *   GET    /expedicoes/:id             expedição completa (356.01)
 *   GET    /expedicoes/:id/entrega     notas entregues e pendentes, antes de entregar (356.06)
 *   GET    /expedicoes/:id/impressao   dados do romaneio e da planilha de roteirização (356.01)
 *   GET    /expedicoes/:id/canhotos    dados dos canhotos das notas (356.05)
 *   POST   /expedicoes                 nova (356.02)
 *   PUT    /expedicoes/:id             alterar (356.03)
 *   POST   /expedicoes/:id/entregar    situação "Entregue" (356.06)
 *   POST   /expedicoes/:id/aguardar    situação "Aguardando entrega" (356.06)
 *   DELETE /expedicoes/:ids            excluir, tudo ou nada (356.04)
 */

const t = servico.tabelas;
const P = t.PERMISSOES;
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Venda &gt; 356 - Mapas de entrega';
const ACOES_PERMISSAO = {
	consultar: 'consultar as expedições', nova: 'criar expedições', alterar: 'alterar expedições', excluir: 'excluir expedições',
	relatorios: 'gerar relatórios de expedições', situacao: 'alterar a situação das expedições',
};
const SEM_TABELA = 'Este banco ainda não tem as expedições. Atualize o MaestriaTech desktop e abra a tela de novo.';

const ROTULOS = {
	situacao: 'Situação', responsavel: 'Responsável', vendedor: 'Vendedor', transportadora: 'Transportadora', veiculo: 'Veículo',
	caracteristica_peso: 'Característica de peso', caracteristica_volume: 'Característica de volume', notas: 'Notas (na ordem de entrega)',
};
const LOG = { tabela: 'expedicoes', entidade: 'Expedição', rotulos: ROTULOS };

function negar(res, chave) {
	const codigo = P[chave];
	return res.status(403).json({
		message: `Você não tem permissão para ${ACOES_PERMISSAO[chave]}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${t.NOMES_PERMISSOES[codigo]} (${codigo})</small>`,
		permissao: codigo,
	});
}

const tabelaAusente = (e) => /expedicoes|fatur_exped/.test(String(e && e.message)) && /doesn't exist|ER_NO_SUCH_TABLE/.test(String(e && (e.message + (e.original ? e.original.code : ''))));

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroBaixa) {
		const extra = erro.detalhes && !Array.isArray(erro.detalhes) ? erro.detalhes : {};
		return res.status(erro.status).json({ message: erro.message, erros: Array.isArray(erro.detalhes) ? erro.detalhes : [erro.message], ...extra });
	}
	if (estoque.responderErro(res, erro)) return res;
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (tabelaAusente(erro)) return res.status(422).json({ message: SEM_TABELA, erros: [SEM_TABELA] });
	console.error(`Expedições: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto}.` });
}

/**
 * Rota que exige uma das permissões (`exige`: chave ou lista de chaves de PERMISSOES; basta uma) e trata os erros.
 * Quem monta a expedição (nova ou alterar) pode buscar notas e veículos.
 */
const rota = (exige, contexto, executar) => async (req, res) => {
	try {
		const chaves = Array.isArray(exige) ? exige : [exige];
		let pode = false;
		for (const chave of chaves) if (!pode) pode = await helper.verificarPermissao(P[chave], req.userId);
		if (!pode) return negar(res, chaves[chaves.length - 1]);
		return await executar(req, res);
	} catch (erro) {
		return responderErro(res, erro, contexto);
	}
};

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const nomeDe = (r) => `Expedição ${r.codigo} - ${r.texto_responsavel}`.slice(0, 200);
const filiaisNota = (req) => filiais.condicao(req, 'N.FILIAL');

/** Expedição como aparece no log: uma linha por parte. */
function paraLog(r) {
	if (!r) return null;
	return {
		situacao: r.texto_situacao, responsavel: r.texto_responsavel, vendedor: r.texto_vendedor, transportadora: r.texto_transportadora, veiculo: r.texto_veiculo || r.placa || '',
		caracteristica_peso: r.texto_caracteristica_peso || '', caracteristica_volume: r.texto_caracteristica_volume || '',
		notas: (r.notas || []).map((n) => n.numero).join(', ').slice(0, 2000),
	};
}
module.exports.paraLog = paraLog;

module.exports.index = rota('consultar', 'carregar as expedições', async (req, res) => res.json(await servico.listar(req.query)));

module.exports.filtros = rota('consultar', 'carregar as opções das expedições', async (req, res) => {
	const opcoes = servico.catalogo.opcoesFiltro();
	res.json({
		campos: catalogoPublico(servico.catalogo.campos()).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c)),
		atalhos: servico.catalogo.ATALHOS,
		tela: {
			situacoes: t.SITUACOES, situacoes_nfe: t.SITUACOES_NFE, separacao: t.SEPARACAO, expedicao_nota: t.EXPEDICAO_NOTA, tipos_transacao: t.TIPOS_TRANSACAO,
			acoes: t.ACOES, agrupamentos_relatorio: t.AGRUPAMENTOS_RELATORIO, max_dias_busca: servico.regras.MAX_DIAS_BUSCA,
			...(await servico.opcoes(await filiais.condicao(req, 'FILIAL'))),
		},
	});
});

module.exports.notas = rota(['nova', 'alterar'], 'buscar as notas', async (req, res) => res.json(await servico.notasDisponiveis(req.query, await filiaisNota(req))));

module.exports.veiculos = rota(['nova', 'alterar'], 'buscar os veículos da transportadora', async (req, res) => res.json({ data: await servico.veiculos(req.query.transportadora) }));

module.exports.relatorio = rota('relatorios', 'gerar o relatório de expedições', async (req, res) => res.json(await servico.relatorio(req.query, await filiaisNota(req))));

module.exports.read = rota('consultar', 'carregar a expedição', async (req, res) => {
	const r = await servico.ler(codigoDe(req.params.id));
	if (!r) return res.status(404).json({ message: 'Expedição não encontrada.' });
	return res.json({ ...r, historico_id: helper.verificarCodificarPk(r.codigo) });
});

module.exports.entrega = rota('situacao', 'carregar as notas da entrega', async (req, res) => {
	const r = await servico.entregaPrevia(codigoDe(req.params.id));
	if (!r) return res.status(404).json({ message: 'Expedição não encontrada.' });
	return res.json(r);
});

module.exports.impressao = rota('consultar', 'montar a impressão da expedição', async (req, res) => {
	const r = await servico.impressao(codigoDe(req.params.id));
	if (!r) return res.status(404).json({ message: 'Expedição não encontrada.' });
	return res.json(r);
});

module.exports.canhotos = rota('relatorios', 'montar os canhotos da expedição', async (req, res) => {
	const r = await servico.canhotos(codigoDe(req.params.id));
	if (!r) return res.status(404).json({ message: 'Expedição não encontrada.' });
	return res.json(r);
});

const gravar = (chave) => rota(chave, 'gravar a expedição', async (req, res) => {
	const codigo = chave === 'alterar' ? codigoDe(req.params.id) : 0;
	const { antes, depois } = await servico.gravar(codigo, req.body || {}, await filiaisNota(req));
	await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: antes ? 'A' : 'I', antes: paraLog(antes), depois: paraLog(depois), descricao: nomeDe(depois) });
	return res.status(antes ? 200 : 201).json({
		codigo: depois.codigo, historico_id: helper.verificarCodificarPk(depois.codigo), message: `Expedição ${depois.codigo} gravada com ${depois.qtd_notas} nota(s).`,
	});
});
module.exports.create = gravar('nova');
module.exports.update = gravar('alterar');

const dataHoraBr = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 19)}` : '');

module.exports.entregar = rota('situacao', 'entregar a expedição', async (req, res) => {
	const codigo = codigoDe(req.params.id);
	const r = await servico.entregar(codigo, req.body || {}, { req });
	const depois = await servico.ler(codigo);
	const retiradas = r.retiradas.length ? ` ${r.retiradas.length} nota(s) sem entrega saíram da expedição.` : '';
	await auditoria.registrar(req, {
		...LOG, registroId: codigo, acao: 'A', descricao: nomeDe(depois),
		antes: { situacao: t.SITUACOES[r.antes.SITUACAO] }, depois: { situacao: `${t.SITUACOES.E}${retiradas}`.slice(0, 2000) },
	});
	// O mesmo texto do log do desktop (Cad.Log '5')
	await auditoria.logDesktop(req, '5', `ENTREGA DE EXPEDIÇÃO - Cód.: ${codigo}; Entregador: ${depois.texto_transportadora}; Cadastro: ${dataHoraBr(depois.cadastro)}`);
	return res.json({
		message: `Expedição ${codigo} marcada como entregue.${retiradas}${r.semCaixas ? ' As notas não tinham caixas para separar.' : ''}`, entregues: r.entregues, retiradas: r.retiradas, integracoes: r.integracoes, movimentos_estoque: r.estoque,
	});
});

module.exports.aguardar = rota('situacao', 'voltar a expedição para aguardando entrega', async (req, res) => {
	const codigo = codigoDe(req.params.id);
	const r = await servico.aguardar(codigo, { req });
	const depois = await servico.ler(codigo);
	await auditoria.registrar(req, {
		...LOG, registroId: codigo, acao: 'A', descricao: nomeDe(depois), antes: { situacao: t.SITUACOES[r.antes.SITUACAO] }, depois: { situacao: t.SITUACOES.A },
	});
	await auditoria.logDesktop(req, '5', `EXPEDIÇÃO VOLTOU A AGUARDANDO ENTREGA - Cód.: ${codigo}; Entregador: ${depois.texto_transportadora}; Cadastro: ${dataHoraBr(depois.cadastro)}`);
	return res.json({ message: `Expedição ${codigo} voltou a "Aguardando entrega".`, notas: r.notas, movimentos_estoque: r.estoque });
});

module.exports.delete = rota('excluir', 'excluir as expedições', async (req, res) => {
	const excluidas = await servico.excluir(String(req.params.id).split(',').map(codigoDe).filter((n) => n > 0));
	for (const r of excluidas) await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: nomeDe(r) });
	return res.json({ message: `${excluidas.length} expedição(ões) excluída(s); as notas ficaram livres para outra expedição.`, excluidas: excluidas.map((r) => r.codigo) });
});
