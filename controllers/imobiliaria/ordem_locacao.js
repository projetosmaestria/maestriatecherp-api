const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const ordens = require('../../services/imobiliaria/ordem_locacao');
const faturamento = require('../../services/imobiliaria/ordem_locacao_faturamento');
const filtrosOrdem = require('./ordem_locacao_filtros');

/*
 * Imobiliária > Ordens de Faturamento > Aluguéis: só a parte HTTP (permissão, empresas liberadas, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/imobiliaria/ordem_locacao.js. Tudo segue as empresas liberadas
 * ao usuário (Colaboradores > Liberação de filial), pela empresa da ordem (filiais.condicao(req, 'O.LIG_ID_FILIAL')).
 * Prévia (455.06) e faturamento definitivo (455.07): regras em services/imobiliaria/ordem_locacao_faturamento.js.
 * Estornos (455.08) continuam no SAX desktop.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Faturamento > 455 - Aluguéis (IMOBILIARIA-TREEVIEW.TRV)
const ITEM = 'Faturamento &gt; 455 - Aluguéis';
const PERMISSAO = {
	consultar: { codigo: '455.01', funcao: 'Consultar (455.01)', acao: 'consultar as ordens de faturamento de aluguel' },
	novo: { codigo: '455.02', funcao: 'Novo (455.02)', acao: 'cadastrar ordens de faturamento de aluguel' },
	alterar: { codigo: '455.03', funcao: 'Alterar (455.03)', acao: 'alterar ordens de faturamento de aluguel' },
	excluir: { codigo: '455.04', funcao: 'Excluir (455.04)', acao: 'excluir ordens de faturamento de aluguel' },
	previa: { codigo: '455.06', funcao: 'Prévia (455.06)', acao: 'gerar a prévia do faturamento das ordens de aluguel' },
	definitivo: { codigo: '455.07', funcao: 'Definitivo (455.07)', acao: 'faturar em definitivo as ordens de aluguel' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
// Títulos gerados (prévia e consulta): a permissão de consultar o contas a receber, como a prévia de clientes
const PERMISSAO_TITULOS = { codigo: '102.01', caminho: 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Consultar (102.01)' };
const avisoTitulos = `Você não tem permissão para consultar o contas a receber.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${PERMISSAO_TITULOS.caminho}</small>`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'ordens_locacao_parcelas',
	entidade: 'Ordem de aluguel',
	rotulos: {
		empresa: 'Empresa',
		descricao: 'Descrição',
		mes_referencia: 'Mês de referência',
		vencimentos: 'Vencimentos do filtro',
		considera: 'Considera',
		tipo_recebimento_filtro: 'Filtro por tipo de recebimento',
		locacoes: 'Locações do filtro',
		parcelas: 'Parcelas',
		decimos: '13º',
		extras: 'Extras',
		faturloja: 'Faturamento de loja',
		tipo_recebimento: 'Tipo de recebimento dos títulos',
		plano_financeiro: 'Plano financeiro',
		data_vencimento_extras: 'Vencimento dos extras / faturamento de loja',
		total_valor: 'Total',
		situacao: 'Situação',
	},
};
const codigoNome = (c, nome) => (c ? `${c}${nome ? ` - ${nome}` : ''}` : '');
const quantos = (lista) => (lista.length ? `${lista.length} (${ordens.fmt(lista.reduce((t, i) => t + (Number(i.valor) || 0), 0))})` : '');
const paraLog = (o) => ({
	empresa: codigoNome(o.filial, o.empresa_nome),
	descricao: o.descricao,
	mes_referencia: o.mes_referencia,
	vencimentos: [ordens.br(o.vencimento_inicial), ordens.br(o.vencimento_final)].filter(Boolean).join(' a '),
	considera: [['considerar_parcelas', 'parcelas'], ['considerar_extras', 'extras'], ['considerar_faturloja', 'faturamento de loja'], ['decimo_terceiro', '13º']]
		.filter(([c]) => o[c] === 'S').map(([, r]) => r).join(', '),
	tipo_recebimento_filtro: codigoNome(o.tipo_recebimento_filtro, o.tipo_recebimento_filtro_nome),
	locacoes: (o.locacoes || []).map((l) => l.locacao).join(', '),
	parcelas: quantos(o.parcelas || []),
	decimos: quantos(o.decimos || []),
	extras: quantos(o.extras || []),
	faturloja: quantos(o.faturloja || []),
	tipo_recebimento: codigoNome(o.tipo_recebimento, o.tipo_recebimento_nome),
	plano_financeiro: codigoNome(o.plano_financeiro, o.plano_nome),
	data_vencimento_extras: ordens.br(o.data_vencimento_extras),
	total_valor: ordens.fmt(o.total_valor),
	situacao: o.situacao_nome || o.situacao,
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(permissao)}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ordens.ErroOrdem) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Ordens de aluguel: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'O.LIG_ID_FILIAL');
const liberada = (req) => (filial) => filiais.liberada(req, filial);

/** Consulta com a permissão 455.01: devolve o resultado de `executar(filtro)` ou responde o erro. */
function consulta(contexto, executar) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
			res.json(await executar(req, await filtroFilial(req)));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /ordem_locacao — listagem (texto, situacao, inicio, fim, referencia_inicio, referencia_fim, filial, locacao, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = consulta('carregar as ordens de aluguel',
	async (req, filtro) => ordens.listar(req.query, { permitido: await filtrosOrdem.permitido(req), filtroFilial: filtro }));

/** GET /ordem_locacao/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosOrdem.catalogo(req, res);

/** GET /ordem_locacao/opcoes — empresas liberadas, tipos de recebimento e parâmetros de cada empresa. */
module.exports.opcoes = async function (req, res) {
	try {
		res.json(await ordens.opcoes(await filtrosOrdem.empresasLiberadas(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

module.exports.read = consulta('carregar a ordem', (req, filtro) => ordens.lerCompleto(req.params.id, filtro));

/** GET /ordem_locacao/:id/resumo — prévia da listagem (títulos só com 102.01). */
module.exports.resumo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		const verTitulos = await helper.verificarPermissao(PERMISSAO_TITULOS.codigo, req.userId);
		res.json(await ordens.resumo(req.params.id, await filtroFilial(req), { verTitulos, avisoTitulos }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo da ordem');
	}
};

module.exports.parcelas = consulta('carregar as parcelas da ordem', (req, filtro) => ordens.itensDoTipo('parcelas', req.params.id, filtro));
module.exports.decimos = consulta('carregar o 13º da ordem', (req, filtro) => ordens.itensDoTipo('decimos', req.params.id, filtro));
module.exports.extras = consulta('carregar os extras da ordem', (req, filtro) => ordens.itensDoTipo('extras', req.params.id, filtro));
module.exports.faturloja = consulta('carregar o faturamento de loja da ordem', (req, filtro) => ordens.itensDoTipo('faturloja', req.params.id, filtro));
module.exports.irrf = consulta('carregar o IRRF da ordem', (req, filtro) => ordens.irrf(req.params.id, filtro));
module.exports.locacoes = consulta('carregar as locações da ordem', async (req, filtro) => {
	const codigo = ordens.codigoReal(req.params.id);
	await ordens.lerOuFalhar(codigo, filtro);
	return { data: await ordens.locacoesDaOrdem(codigo) };
});
module.exports.proprietarios = consulta('carregar os proprietários', (req, filtro) => ordens.proprietarios(req.params.id, req.query.locacao, filtro));

/** GET /ordem_locacao/:id/titulos — títulos do contas a receber gerados pela ordem (455.01 e 102.01). */
module.exports.titulos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		if (!(await helper.verificarPermissao(PERMISSAO_TITULOS.codigo, req.userId))) {
			return res.status(403).json({ message: avisoTitulos, permissao: PERMISSAO_TITULOS.codigo });
		}
		const data = await ordens.titulos(req.params.id, await filtroFilial(req));
		res.json({ data, total: data.length });
	} catch (erro) {
		responderErro(res, erro, 'carregar os títulos da ordem');
	}
};

/** GET /ordem_locacao/locacoes_periodo — locações em outras ordens do mesmo período (aviso). */
module.exports.locacoesPeriodo = consulta('conferir as locações do período', (req, filtro) => ordens.locacoesPeriodo(req.query, { filtroFilial: filtro }));

/** POST /ordem_locacao/filtrar — o "Filtrar" do cadastro (455.02 na inclusão, 455.03 com o código da ordem). Não grava nada. */
module.exports.filtrar = async function (req, res) {
	try {
		const corpo = req.body || {};
		if (await barrarSemPermissao(req, res, corpo.codigo ? PERMISSAO.alterar : PERMISSAO.novo)) return;
		res.json(await ordens.filtrar(corpo, { filtroFilial: await filtroFilial(req), liberada: liberada(req) }));
	} catch (erro) {
		responderErro(res, erro, 'filtrar os itens da ordem');
	}
};

/** POST /ordem_locacao — inclui a ordem (455.02). */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { depois, avisos } = await ordens.gravar(null, req.body, { filtroFilial: await filtroFilial(req), liberada: liberada(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'I', depois: paraLog(depois), descricao: ordens.descrever(depois) });
		res.status(201).json({
			codigo: depois.codigo, message: `Ordem ${depois.codigo} gravada.`, ...(avisos.length ? { aviso: avisos.join(' ') } : {}), avisos,
		});
	} catch (erro) {
		responderErro(res, erro, 'gravar a ordem de aluguel');
	}
};

/** PUT /ordem_locacao/:id — altera a ordem em aberto ou em prévia (455.03). */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await ordens.gravar(req.params.id, req.body, { filtroFilial: await filtroFilial(req), liberada: liberada(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: ordens.descrever(depois) });
		res.json({ codigo: depois.codigo, message: `Ordem ${depois.codigo} alterada.`, ...(avisos.length ? { aviso: avisos.join(' ') } : {}), avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar a ordem de aluguel');
	}
};

/** DELETE /ordem_locacao/:id (números separados por vírgula) ou DELETE /ordem_locacao com { ids } — tudo ou nada (455.04). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const ids = req.params.id !== undefined ? req.params.id : (req.body && req.body.ids);
		const excluidas = await ordens.excluir(ids, { filtroFilial: await filtroFilial(req) });
		for (const o of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: o.codigo, acao: 'E', antes: paraLog(o), descricao: ordens.descrever(o) });
		}
		res.json({
			message: excluidas.length === 1 ? `Ordem ${excluidas[0].codigo} excluída.` : `${excluidas.length} ordens excluídas.`,
			excluidas: excluidas.map((o) => o.codigo),
		});
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) ordem(ns) de aluguel');
	}
};

// Auditoria do faturamento: situação e totais antes e depois
const ROTULOS_FATURAMENTO = {
	situacao: 'Situação',
	faturamento: 'Faturamento',
	lancamentos: 'Lançamentos gerados',
	total: 'Total faturado (aluguel, extras e faturamento de loja)',
	ir_total: 'IRRF retido',
	titulos: 'Títulos gerados',
};
const SITUACOES_ORDEM = { A: 'Em aberto', P: 'Prévia', F: 'Faturada', C: 'Cancelada' };
const paraLogFaturamento = (r, operacao = '') => ({
	situacao: SITUACOES_ORDEM[r.situacao] || r.situacao,
	faturamento: operacao,
	lancamentos: String(r.qtd || 0),
	total: ordens.fmt(r.total),
	ir_total: ordens.fmt(r.ir_total),
	titulos: r.titulos !== undefined ? String(r.titulos) : '',
});

/** POST /ordem_locacao/:id/faturar — prévia ({ definitivo: false }, 455.06) ou faturamento definitivo ({ definitivo: true }, 455.07). */
module.exports.faturar = async function (req, res) {
	try {
		const corpo = req.body || {};
		const definitivo = corpo.definitivo === true || ['true', 'S', '1'].includes(String(corpo.definitivo));
		if (await barrarSemPermissao(req, res, definitivo ? PERMISSAO.definitivo : PERMISSAO.previa)) return;
		const r = await faturamento.faturar(req, req.params.id, { definitivo, filtroFilial: await filtroFilial(req) });
		// Mesmas linhas que o desktop grava na tabela log (títulos incluídos, agrupamento e o faturamento definitivo)
		for (const [acao, historico] of r.logs) await auditoria.logDesktop(req, acao, historico);
		const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
		await auditoria.registrar(req, {
			tabela: LOG.tabela, entidade: LOG.entidade, registroId: r.codigo, acao: 'A', rotulos: ROTULOS_FATURAMENTO,
			antes: paraLogFaturamento(r.antes), depois: paraLogFaturamento(r.depois, `${definitivo ? 'Definitivo' : 'Prévia'} em ${quando}`),
			descricao: definitivo ? 'faturamento definitivo' : 'prévia do faturamento',
		});
		res.json({ message: r.message, situacao: r.situacao, movimento: r.movimento, titulos: r.titulos, avisos: r.avisos });
	} catch (erro) {
		responderErro(res, erro, 'faturar a ordem de aluguel');
	}
};
