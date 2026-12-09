const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const contasReceber = require('./contas_receber');
const agrupamento = require('../../services/financeiro/agrupamento');

/*
 * Financeiro > Recebimentos / Pagamentos > Agrupar/desmembrar (TForm_AgrupaDuplicata do SAX desktop) e o cancelamento
 * do agrupamento (menu das listagens de contas a receber e a pagar). A regra fica em services/financeiro/agrupamento.js.
 *
 *   GET  /agrupamento_titulos/:tipo/inicio?titulo=   parâmetros, permissões e (com título) os filtros a partir dele
 *   GET  /agrupamento_titulos/:tipo/titulos          títulos em aberto que podem ser agrupados (com juros e multa de hoje)
 *   GET  /agrupamento_titulos/:tipo/parcelas         parcelas novas sugeridas (total, quantidade, modo, primeira, intervalo)
 *   GET  /agrupamento_titulos/P/rateio?codigos=      rateio dos títulos originais e a sugestão para as parcelas novas
 *   POST /agrupamento_titulos/:tipo                  efetiva o agrupamento/desmembramento
 *   POST /agrupamento_titulos/:tipo/:id/cancelar     cancela o agrupamento que gerou o título
 *
 * :tipo = R (contas a receber) ou P (contas a pagar). Permissões do desktop (árvore Financeiro): 135.01 Recebimentos >
 * Agrupar/desmembrar, 136.01 Pagamentos > Agrupar/desmembrar, 102.12 / 115.10 cancelar e 115.21 rateio.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';
const PERMISSOES = {
	R: {
		tela: { codigo: '135.01', acao: 'agrupar ou desmembrar títulos a receber', caminho: `${CAMINHO} &gt; Recebimentos &gt; 135 - Agrupar/desmembrar &gt; Marcar Acessar (135.01)` },
		cancelar: { codigo: '102.12', acao: 'cancelar agrupamentos/desmembramentos de recebimentos', caminho: `${CAMINHO} &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Cancelar agrup./desmemb. (102.12)` },
	},
	P: {
		tela: { codigo: '136.01', acao: 'agrupar ou desmembrar títulos a pagar', caminho: `${CAMINHO} &gt; Pagamentos &gt; 136 - Agrupar/desmembrar &gt; Marcar Acessar (136.01)` },
		cancelar: { codigo: '115.10', acao: 'cancelar agrupamentos/desmembramentos de pagamentos', caminho: `${CAMINHO} &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Cancelar agrup./desmemb. (115.10)` },
		rateio: { codigo: '115.21', acao: 'gravar o rateio dos títulos a pagar', caminho: `${CAMINHO} &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Ratear (115.21)` },
		semAprovacao: { codigo: '115.23' },
	},
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`;
const pode = async (req, p) => req.supervisor === 'S' || req.restrito ? true : !!(await helper.verificarPermissao(p.codigo, req.userId));
async function exigir(req, res, p) {
	if (await pode(req, p)) return true;
	res.status(403).json({ message: aviso(p), permissao: p.codigo });
	return false;
}
const n = (v) => Number(v) || 0;

function tipoDaRota(req, res) {
	const tipo = String(req.params.tipo || '').toUpperCase();
	if (!agrupamento.TIPOS[tipo]) {
		res.status(422).json({ message: 'Tipo inválido: use R (contas a receber) ou P (contas a pagar).' });
		return null;
	}
	return tipo;
}

/**
 * Visibilidade dos títulos do usuário (SQL " AND ..." sobre o apelido C): empresas liberadas e, no receber, a regra de
 * vendedor/origem da tela de recebimentos (sem exigir a 102.01, que a tela de agrupamento não pede); no pagar, a lista de
 * fornecedores do colaborador e, sem 115.23, só títulos aprovados.
 */
async function escopo(req, tipo) {
	let sql = await filiais.condicao(req, 'C.FILIAL');
	if (tipo === 'R') {
		const acesso = await contasReceber.acessoRecebimentos(req);
		sql += contasReceber.condicaoAcesso({ ...acesso, permitido: true }, 'C');
	} else {
		sql += await fornecedorColaborador.condicao(req, 'C.FORNECEDOR');
		// Sem 115.23 só os aprovados, nas empresas que usam a aprovação (utils/aprovacao_pagar.js)
		const regraAprovacao = await require('../../utils/aprovacao_pagar').condicao(req, { liberado: 'C.LIBERADO_PAGAMENTO', filial: 'C.FILIAL' });
		if (regraAprovacao) sql += ` AND ${regraAprovacao}`;
	}
	return sql;
}
async function visivel(req, tipo, t) {
	if (!t) return false;
	const sql = await escopo(req, tipo);
	const lista = await agrupamento.titulos(tipo, { codigos: [t.codigo] }, { escopo: sql }).catch(() => null);
	if (lista && lista.data.length) return true;
	// Título fora da lista de agrupáveis (ex.: gerado já baixado): confere só empresa e pessoa/vendedor
	if (!(await filiais.liberada(req, t.filial))) return false;
	if (tipo === 'R') return contasReceber.tituloLiberado({ ...(await contasReceber.acessoRecebimentos(req)), permitido: true }, { vendedor: t.vendedor, chave_mvto: t.chave_mvto, valor_pago: 0 });
	if (!(await fornecedorColaborador.liberado(req, t.pessoa))) return false;
	return t.liberado === 'S' || !(await require('../../utils/aprovacao_pagar').exige(req, t.filial));
}

function erro(res, e, contexto) {
	if (e instanceof agrupamento.ErroAgrupamento) {
		return res.status(e.status).json({ message: e.message, erros: Array.isArray(e.detalhes) && typeof e.detalhes[0] === 'string' ? e.detalhes : undefined, impedem: Array.isArray(e.detalhes) && typeof e.detalhes[0] === 'object' ? e.detalhes : undefined });
	}
	console.error(`${contexto}:`, e);
	return res.status(500).json({ message: `Não foi possível ${contexto.toLowerCase()} agora.` });
}

/** GET /:tipo/inicio */
module.exports.inicio = async function (req, res) {
	try {
		const tipo = tipoDaRota(req, res);
		if (!tipo || !(await exigir(req, res, PERMISSOES[tipo].tela))) return;
		const p = await agrupamento.parametros();
		const resposta = {
			parametros: { segundo_agrupamento: p.segundoAgrupamento, atualizar_indice: p.atualizarIndice, comissao_por_parcela: p.comissaoPorParcela },
			permissoes: { cancelar: await pode(req, PERMISSOES[tipo].cancelar), rateio: tipo === 'P' ? await pode(req, PERMISSOES.P.rateio) : false },
			avisos: { cancelar: aviso(PERMISSOES[tipo].cancelar), rateio: tipo === 'P' ? aviso(PERMISSOES.P.rateio) : '' },
			titulo: null,
		};
		const codigo = n(helper.verificarDecodificarPk(req.query.titulo));
		if (codigo) {
			const t = await agrupamento.titulo(tipo, codigo);
			if (!t || !(await visivel(req, tipo, t))) return res.status(404).json({ message: 'Título não encontrado.' });
			const [plano] = n(t.plano) ? await agrupamento.nomePlano(n(t.plano)) : [null];
			resposta.titulo = {
				codigo: helper.verificarCodificarPk(t.codigo), documento: t.documento, filial: n(t.filial), pessoa: { codigo: n(t.pessoa), nome: t.pessoa_nome },
				tipo_recebimento: n(t.tipo_recebimento), plano: { codigo: n(t.plano), nome: plano ? plano.nome : '' }, vencimento: t.vencimento,
				agrupado: n(t.agrup_destino) > 0, gerado: n(t.agrup_origem) > 0, baixado: n(t.valor_pago) > 0,
			};
		}
		res.json(resposta);
	} catch (e) { erro(res, e, 'Abrir o agrupamento'); }
};

/** GET /:tipo/titulos */
module.exports.titulos = async function (req, res) {
	try {
		const tipo = tipoDaRota(req, res);
		if (!tipo || !(await exigir(req, res, PERMISSOES[tipo].tela))) return;
		const q = req.query || {};
		if (q.filial && !(await filiais.liberada(req, q.filial))) return res.status(403).json({ message: 'Esta empresa não está liberada para você.' });
		const r = await agrupamento.titulos(tipo, {
			pessoa: helper.verificarDecodificarPk(q.pessoa), plano: q.plano, tipo_recebimento: q.tipo_recebimento, filial: q.filial,
			vencimento_inicial: q.vencimento_inicial, vencimento_final: q.vencimento_final,
		}, { escopo: await escopo(req, tipo) });
		res.json({ ...r, total: r.data.length, data: r.data.map((t) => ({ ...t, codigo: helper.verificarCodificarPk(t.codigo) })) });
	} catch (e) { erro(res, e, 'Listar os títulos'); }
};

/** GET /:tipo/parcelas */
module.exports.parcelas = async function (req, res) {
	try {
		const tipo = tipoDaRota(req, res);
		if (!tipo || !(await exigir(req, res, PERMISSOES[tipo].tela))) return;
		const q = req.query || {};
		const parcelas = agrupamento.gerarParcelas({ total: n(q.total), quantidade: q.quantidade, modo: q.modo === 'dia' ? 'dia' : 'intervalo', primeira: q.primeira, intervalo: q.intervalo });
		res.json({ data: parcelas, prazo_medio: agrupamento.prazoMedio(parcelas) });
	} catch (e) { erro(res, e, 'Gerar as parcelas'); }
};

/** GET /P/rateio?codigos= */
module.exports.rateio = async function (req, res) {
	try {
		const tipo = tipoDaRota(req, res);
		if (!tipo || !(await exigir(req, res, PERMISSOES[tipo].tela))) return;
		if (tipo !== 'P') return res.status(422).json({ message: 'O rateio no agrupamento é só para contas a pagar.' });
		const codigos = String(req.query.codigos || '').split(',').map((c) => n(helper.verificarDecodificarPk(c))).filter((c) => c > 0);
		// Só os títulos que o usuário enxerga
		const visiveis = codigos.length ? (await agrupamento.titulos('P', { codigos }, { escopo: await escopo(req, 'P') })).data.map((t) => n(t.codigo)) : [];
		res.json(await agrupamento.rateioOriginais(visiveis));
	} catch (e) { erro(res, e, 'Consultar o rateio'); }
};

const ROTULOS = {
	documento: 'Documento', valor: 'Valor', vencimento: 'Vencimento', competencia: 'Competência', parcela: 'Parcela', agrupamento: 'Agrupamento/desmembramento',
	agrupado_em: 'Agrupado/desmembrado em', desconto: 'Desconto',
};
const entidade = (tipo) => (tipo === 'R' ? 'Contas a receber' : 'Contas a pagar');
const tabela = (tipo) => agrupamento.TIPOS[tipo].tabela;

/** POST /:tipo */
module.exports.efetivar = async function (req, res) {
	try {
		const tipo = tipoDaRota(req, res);
		if (!tipo || !(await exigir(req, res, PERMISSOES[tipo].tela))) return;
		const corpo = req.body || {};
		if (tipo === 'P' && Array.isArray(corpo.rateio) && corpo.rateio.length && !(await exigir(req, res, PERMISSOES.P.rateio))) return;
		const dados = { ...(corpo.dados || {}), pessoa: n(helper.verificarDecodificarPk((corpo.dados || {}).pessoa)) };
		if (n(dados.filial) > 0 && !(await filiais.liberada(req, dados.filial))) {
			return res.status(422).json({ message: `A empresa ${dados.filial} não está liberada para você.`, erros: [`A empresa ${dados.filial} não está liberada para você.`] });
		}
		const pedido = {
			codigos: (Array.isArray(corpo.codigos) ? corpo.codigos : String(corpo.codigos || '').split(',')).map((c) => n(helper.verificarDecodificarPk(c))).filter((c) => c > 0),
			juros: corpo.juros, multa: corpo.multa, desconto: corpo.desconto, parcelas: Array.isArray(corpo.parcelas) ? corpo.parcelas : [], dados,
			rateio: tipo === 'P' && Array.isArray(corpo.rateio) && corpo.rateio.length ? corpo.rateio : null,
		};
		const r = await agrupamento.efetivar(tipo, pedido, { usuario: n(req.userId), escopo: await escopo(req, tipo) });
		const origem = r.originais.map((o) => o.codigo).join(', ');
		for (const g of r.gerados) {
			await auditoria.registrar(req, {
				tabela: tabela(tipo), entidade: entidade(tipo), registroId: g.codigo, acao: 'I', rotulos: ROTULOS,
				descricao: `doc. ${g.documento} - gerado por agrupamento/desmembramento (grupo ${r.grupo}, origem: ${origem})`,
				depois: { documento: g.documento, parcela: g.parcela, valor: g.valor, vencimento: g.vencimento, competencia: g.competencia, agrupamento: `Grupo ${r.grupo} (origem: ${origem})` },
			});
		}
		const novos = r.gerados.map((g) => g.codigo).join(', ');
		for (const o of r.originais) {
			await auditoria.registrar(req, {
				tabela: tabela(tipo), entidade: entidade(tipo), registroId: o.codigo, acao: 'A', rotulos: ROTULOS,
				descricao: `doc. ${o.documento} - agrupado/desmembrado no grupo ${r.grupo} (títulos gerados: ${novos})`,
				antes: { agrupado_em: '', desconto: o.desconto }, depois: { agrupado_em: `Grupo ${r.grupo}: títulos ${novos}`, desconto: 0 },
			});
		}
		res.status(201).json({
			message: `Agrupamento/desmembramento efetuado: ${r.gerados.length} título(s) gerado(s) a partir de ${r.originais.length} título(s).`,
			grupo: r.grupo, total: r.total,
			gerados: r.gerados.map((g) => ({ ...g, codigo: helper.verificarCodificarPk(g.codigo) })),
			originais: r.originais.map((o) => ({ ...o, codigo: helper.verificarCodificarPk(o.codigo) })),
			rateio: r.rateio.length,
		});
	} catch (e) { erro(res, e, 'Efetuar o agrupamento'); }
};

/** POST /:tipo/:id/cancelar */
module.exports.cancelar = async function (req, res) {
	try {
		const tipo = tipoDaRota(req, res);
		if (!tipo || !(await exigir(req, res, PERMISSOES[tipo].cancelar))) return;
		const codigo = n(helper.verificarDecodificarPk(req.params.id));
		const r = await agrupamento.cancelar(tipo, codigo, { visivel: (t) => visivel(req, tipo, t) });
		const excluidos = r.excluidos.map((x) => x.codigo).join(', ');
		for (const g of r.excluidos) {
			await auditoria.registrar(req, {
				tabela: tabela(tipo), entidade: entidade(tipo), registroId: g.codigo, acao: 'E', rotulos: ROTULOS,
				descricao: `doc. ${g.documento} - excluído pelo cancelamento do agrupamento/desmembramento (grupo ${r.grupo})`,
				antes: { documento: g.documento, valor: g.valor, vencimento: g.vencimento, agrupamento: `Grupo ${r.grupo}` },
			});
		}
		for (const o of r.originais) {
			await auditoria.registrar(req, {
				tabela: tabela(tipo), entidade: entidade(tipo), registroId: o.codigo, acao: 'A', rotulos: ROTULOS,
				descricao: `doc. ${o.documento} - agrupamento/desmembramento cancelado (grupo ${r.grupo}; títulos excluídos: ${excluidos})`,
				antes: { agrupado_em: `Grupo ${r.grupo}: títulos ${excluidos}` }, depois: { agrupado_em: '' },
			});
		}
		res.json({
			message: `Agrupamento/desmembramento cancelado: ${r.excluidos.length} título(s) gerado(s) excluído(s) e ${r.originais.length} título(s) de origem liberado(s).`,
			grupo: r.grupo,
			excluidos: r.excluidos.map((x) => ({ ...x, codigo: helper.verificarCodificarPk(x.codigo) })),
			originais: r.originais.map((x) => ({ ...x, codigo: helper.verificarCodificarPk(x.codigo) })),
		});
	} catch (e) { erro(res, e, 'Cancelar o agrupamento'); }
};

module.exports._interno = { escopo, PERMISSOES };
