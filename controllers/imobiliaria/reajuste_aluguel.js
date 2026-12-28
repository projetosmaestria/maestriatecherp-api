const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const reajustes = require('../../services/imobiliaria/reajuste_aluguel');
const { empresaInicial } = require('../../services/imobiliaria/empresa_inicial');
const filtrosReajuste = require('./reajuste_aluguel_filtros');

/*
 * Imobiliária > Reajuste anual de aluguel: só a parte HTTP (permissão, empresas liberadas, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/imobiliaria/reajuste_aluguel.js. A consulta (GET) não é barrada
 * pela permissão; ela segue as empresas liberadas ao usuário (Colaboradores > Liberação de filial), pela empresa do
 * reajuste (filiais.condicao(req, 'R.LIG_ID_FILIAL')).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Contratos > 449 - Contrato de Locação > 454 - Reajuste de Aluguel
const ITEM = 'Contratos &gt; 449 - Contrato de Locação &gt; 454 - Reajuste de Aluguel';
const PERMISSAO = {
	novo: { codigo: '454.02', funcao: 'Novo (454.02)', acao: 'incluir reajustes de aluguel' },
	alterar: { codigo: '454.03', funcao: 'Alterar (454.03)', acao: 'alterar reajustes de aluguel' },
	excluir: { codigo: '454.04', funcao: 'Excluir (454.04)', acao: 'excluir reajustes de aluguel' },
	remover: { codigo: '454.04', funcao: 'Excluir (454.04)', acao: 'tirar locações da lista do reajuste' },
	previa: { codigo: '454.06', funcao: 'Prévia (454.06)', acao: 'gerar a prévia do reajuste' },
	definitivo: { codigo: '454.07', funcao: 'Definitivo (454.07)', acao: 'aplicar o reajuste definitivamente' },
	estornar: { codigo: '454.08', funcao: 'Estornar (454.08)', acao: 'estornar o reajuste' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'reajuste_aluguel',
	entidade: 'Reajuste de aluguel',
	rotulos: {
		referencia: 'Mês/ano do reajuste',
		empresa: 'Empresa',
		indice: 'Índice financeiro',
		valor_indice: 'Variação do índice',
		periodo_variacao: 'Período da variação',
		periodo_aplicado: 'Período aplicado',
		observacao: 'Observação',
		situacao: 'Situação',
		locacoes: 'Locações na lista',
		imoveis: 'Imóveis na lista',
		total_anterior: 'Total atual',
		total_reajustado: 'Total reajustado',
		filtro: 'Só para as locações',
	},
};
const paraLog = (r, filtro) => ({
	referencia: r.referencia,
	empresa: `${r.filial}${r.empresa_nome ? ` - ${r.empresa_nome}` : ''}`,
	indice: `${r.indice}${r.indice_nome ? ` - ${r.indice_nome}` : ''}`,
	valor_indice: reajustes.pct(r.valor_indice),
	periodo_variacao: `${reajustes.br(r.data_variacao_inicial)} a ${reajustes.br(r.data_variacao_final)}`,
	periodo_aplicado: `${reajustes.br(r.data_reajuste_inicial)} a ${reajustes.br(r.data_reajuste_final)}`,
	observacao: r.observacao,
	situacao: r.situacao_nome,
	locacoes: String(r.locacoes),
	imoveis: String(r.imoveis),
	total_anterior: reajustes.fmt(r.total_anterior),
	total_reajustado: reajustes.fmt(r.total_reajustado),
	...(filtro ? { filtro: filtro.length ? filtro.join(', ') : 'Todas' } : {}),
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
	if (erro instanceof reajustes.ErroReajuste) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Reajuste de aluguel: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'R.LIG_ID_FILIAL');
const filialLiberada = (req) => (filial) => filiais.liberada(req, filial);
const contexto = async (req) => ({ filtroFilial: await filtroFilial(req), filialLiberada: filialLiberada(req), usuario: req.userId });
const filtroDoCorpo = (corpo) => [...new Set((Array.isArray(corpo && corpo.locacoes) ? corpo.locacoes : [])
	.map((n) => parseInt(n && typeof n === 'object' ? n.locacao : n, 10)).filter((n) => n > 0))];

/** GET /reajuste_aluguel — listagem (texto, situacao, ano, mes, filial, indice, locacao, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await reajustes.listar(req.query, { permitido: await filtrosReajuste.permitido(req), filtroFilial: await filtroFilial(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os reajustes de aluguel');
	}
};

/** GET /reajuste_aluguel/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosReajuste.catalogo(req, res);

/** GET /reajuste_aluguel/opcoes — empresas liberadas (e a inicial) e índices financeiros (filtros e formulário). */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, indices] = await Promise.all([filtrosReajuste.empresasLiberadas(req), filtrosReajuste.indices()]);
		res.json({ empresas, indices, ...(await empresaInicial(empresas)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /reajuste_aluguel/periodos?ano=&mes= — períodos padrão (aplicado e da variação) do mês/ano. */
module.exports.periodos = function (req, res) {
	const ano = parseInt(req.query.ano, 10) || 0;
	const mes = parseInt(req.query.mes, 10) || 0;
	if (ano < 2000 || ano > 2100 || mes < 1 || mes > 12) return res.status(422).json({ message: 'Informe o mês e o ano do reajuste.' });
	return res.json(reajustes.periodos(ano, mes));
};

/** GET /reajuste_aluguel/variacao?indice=&inicio=&fim= — variação acumulada dos meses do índice no período. */
module.exports.variacao = async function (req, res) {
	try {
		res.json(await reajustes.variacao(req.query));
	} catch (erro) {
		responderErro(res, erro, 'calcular a variação do índice');
	}
};

/** POST /reajuste_aluguel/calcular — a lista que o reajuste teria com os dados da tela (nada é gravado). */
module.exports.calcular = async function (req, res) {
	try {
		res.json(await reajustes.calcular(req.body, await contexto(req)));
	} catch (erro) {
		responderErro(res, erro, 'calcular a lista do reajuste');
	}
};

/** GET /reajuste_aluguel/:id — o reajuste com o filtro, a lista e o faturamento mínimo. */
module.exports.read = async function (req, res) {
	try {
		res.json(await reajustes.lerCompleto(req.params.id, await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o reajuste');
	}
};

/** GET /reajuste_aluguel/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await reajustes.resumo(req.params.id, await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do reajuste');
	}
};

/** GET /reajuste_aluguel/:id/parcelas — parcelas calculadas pela prévia. */
module.exports.parcelas = async function (req, res) {
	try {
		res.json(await reajustes.parcelasDaPrevia(req.params.id, await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar as parcelas da prévia');
	}
};

/** POST /reajuste_aluguel — inclui o reajuste (em aberto) com o filtro e a lista. Exige 454.02. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registro, avisos } = await reajustes.incluir(req.body, await contexto(req));
		await auditoria.registrar(req, { ...LOG, registroId: registro.codigo, acao: 'I', depois: paraLog(registro, filtroDoCorpo(req.body)), descricao: reajustes.descrever(registro) });
		res.status(201).json({ ...registro, avisos });
	} catch (erro) {
		responderErro(res, erro, 'incluir o reajuste');
	}
};

/** PUT /reajuste_aluguel/:id — altera um reajuste em aberto ou em prévia (a prévia é desfeita). Exige 454.03. */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const ctx = await contexto(req);
		const filtroAntes = (await reajustes.lerCompleto(req.params.id, ctx.filtroFilial)).filtro_locacoes.map((f) => f.locacao);
		const { antes, depois, avisos, removidas } = await reajustes.alterar(req.params.id, req.body, ctx);
		await auditoria.registrar(req, {
			...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes, filtroAntes), depois: paraLog(depois, filtroDoCorpo(req.body)),
			descricao: `${reajustes.descrever(depois)}${removidas.length ? `; locações tiradas da lista: ${removidas.join(', ')}` : ''}`,
		});
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o reajuste');
	}
};

/** DELETE /reajuste_aluguel/:id/locacao/:locacao — tira a locação da lista (não definitivo). Exige 454.04. */
module.exports.removerLocacao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.remover)) return;
		const { antes, depois, locacao } = await reajustes.removerLocacao(req.params.id, req.params.locacao, await contexto(req));
		await auditoria.registrar(req, {
			...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois),
			descricao: `Locação ${locacao.locacao}${locacao.locatario_nome ? ` (${locacao.locatario_nome})` : ''} tirada da lista do ${reajustes.descrever(depois)}`,
		});
		res.json({ ...depois, message: `A locação ${locacao.locacao} saiu da lista do reajuste ${depois.codigo}.` });
	} catch (erro) {
		responderErro(res, erro, 'tirar a locação da lista do reajuste');
	}
};

/** Prévia, definitivo e estorno: mesma resposta (registro + resumo + mensagem). */
function acaoDeSituacao(permissao, executar, mensagem, contextoErro) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, permissao)) return;
			const { antes, registro, resumo } = await executar(req.params.id, await contexto(req));
			await auditoria.registrar(req, {
				...LOG, registroId: registro.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(registro),
				descricao: `${mensagem(registro, resumo)} (${reajustes.descrever(registro)})`,
			});
			res.json({ ...registro, resumo, message: mensagem(registro, resumo) });
		} catch (erro) {
			responderErro(res, erro, contextoErro);
		}
	};
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const semImovel = (resumo) => (resumo.sem_imovel && resumo.sem_imovel.length
	? ` ${plural(resumo.sem_imovel.length, 'imóvel não está mais', 'imóveis não estão mais')} no contrato e ${resumo.sem_imovel.length === 1 ? 'ficou' : 'ficaram'} de fora.`
	: '');

/** POST /reajuste_aluguel/:id/previa — calcula e grava a prévia das parcelas. Exige 454.06. */
module.exports.previa = acaoDeSituacao(PERMISSAO.previa, reajustes.previa,
	(r, s) => `Prévia do reajuste ${r.codigo} gerada: ${plural(s.imoveis, 'imóvel', 'imóveis')} e ${plural(s.parcelas, 'parcela', 'parcelas')} calculados.${semImovel(s)}`,
	'gerar a prévia do reajuste');

/** POST /reajuste_aluguel/:id/definitivo — aplica o reajuste nas locações. Exige 454.07. */
module.exports.definitivo = acaoDeSituacao(PERMISSAO.definitivo, reajustes.definitivo,
	(r, s) => `Reajuste ${r.codigo} aplicado: ${plural(s.imoveis, 'imóvel', 'imóveis')} de ${plural(s.locacoes, 'locação', 'locações')} e ${plural(s.parcelas, 'parcela', 'parcelas')} atualizados.${semImovel(s)}`,
	'aplicar o reajuste');

/** POST /reajuste_aluguel/:id/estornar — desfaz o definitivo. Exige 454.08. */
module.exports.estornar = acaoDeSituacao(PERMISSAO.estornar, reajustes.estornar,
	(r, s) => `Reajuste ${r.codigo} estornado: os valores de ${plural(s.imoveis, 'imóvel', 'imóveis')} voltaram aos anteriores e o reajuste está em aberto.`,
	'estornar o reajuste');

/** DELETE /reajuste_aluguel/:id — um ou vários (códigos separados por vírgula), tudo ou nada (409 com os definitivos). Exige 454.04. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await reajustes.excluir(req.params.id, await contexto(req));
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: reajustes.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Reajuste ${excluidos[0].codigo} excluído.` : `${excluidos.length} reajustes excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) reajuste(s)');
	}
};
