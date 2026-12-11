const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const inventarios = require('../../services/contabil/inventario');
const deBalancos = require('../../services/contabil/inventario_balanco');
const movimento = require('../../services/estoque/movimento');
const filtrosInventario = require('./inventario_filtros');

/*
 * Contábil e Escrita > Inventário > Inventários: só a parte HTTP (permissão, leitura da requisição, resposta e
 * auditoria). As regras ficam em services/contabil/inventario.js e o cálculo da geração em
 * services/contabil/inventario_custo.js.
 *
 * Permissões como no desktop (096 - Inventários): .01 abre a tela, .02 gera (Novo), .03 altera os itens, .04 exclui,
 * .05 relatórios (exportação e livro, no front), .06 encerra (e gera as diferenças do bloco K280, como no desktop),
 * .07 reabre, .08 corrige os custos e .09 zera as quantidades negativas. A consulta (GET) não é barrada aqui, como nas
 * demais telas do contábil; o front barra a tela sem a .01.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; 096 - Inventários';
const permissao = (codigo, funcao, acao) => ({ codigo, caminho: `${CAMINHO} &gt; Marcar ${funcao} (${codigo})`, acao });
const PERMISSAO = {
	novo: permissao('096.02', 'Novo', 'gerar inventários'),
	alterar: permissao('096.03', 'Alterar', 'alterar os itens do inventário'),
	excluir: permissao('096.04', 'Excluir', 'excluir inventários'),
	encerrar: permissao('096.06', 'Encerrar', 'encerrar inventários'),
	k280: permissao('096.06', 'Encerrar', 'gerar as diferenças do bloco K280 (a mesma permissão de encerrar)'),
	reabrir: permissao('096.07', 'Reabrir', 'reabrir inventários'),
	corrigir: permissao('096.08', 'Corrigir custos do inventário', 'corrigir os custos do inventário'),
	zerar: permissao('096.09', 'Zerar quantidade negativa', 'zerar as quantidades negativas do inventário'),
	// Inventário a partir de balanços: gerar (096.02) e consultar os balanços (088.01, Compra e Estoque > Balanços)
	balancos: {
		codigo: '088.01',
		caminho: 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Estoque &gt; Balanço &gt; 088 - Balanços &gt; Marcar Consultar (088.01)',
		acao: 'consultar os balanços usados no inventário',
	},
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, bloqueado: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'inventarios',
	entidade: 'Inventário',
	rotulos: {
		numero: 'Número', empresa: 'Empresa', data_inicial: 'Data inicial', data_final: 'Data final', custo_base: 'Custo base',
		situacao: 'Situação', itens: 'Itens', valor_total: 'Valor total', tipos: 'Tipos de produto', multiplicador: 'Multiplicador',
		custos: 'Custos', diferencas_k280: 'Diferenças do bloco K280',
	},
};

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof inventarios.ErroInventario) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...(erro.detalhes || {}) });
	}
	if (movimento.responderErro(res, erro)) return res;
	console.error(`Inventários: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const registrar = (req, registro, acao, dados) => auditoria.registrar(req, {
	...LOG, registroId: registro.id, descricao: inventarios.descrever(registro), acao, ...dados,
	rotulos: { ...LOG.rotulos, ...((dados && dados.rotulos) || {}) },
});

/** GET /contabil_inventario — listagem (texto, filial, situacao, data_inicial, data_final, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await inventarios.listar(req, req.query, { permitido: await filtrosInventario.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os inventários');
	}
};

/** GET /contabil_inventario/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosInventario.catalogo(req, res);

/** GET /contabil_inventario/opcoes — empresas liberadas, tipos de produto, índice e casas decimais. */
module.exports.opcoes = async function (req, res) {
	try {
		res.json(await inventarios.opcoes(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /contabil_inventario/preparar?filial=&data_final= — inventário anterior, data inicial e bloqueios da geração. */
module.exports.preparar = async function (req, res) {
	try {
		res.json(await inventarios.preparar(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'preparar a geração do inventário');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await inventarios.ler(req, req.params.id));
	} catch (erro) {
		responderErro(res, erro, 'carregar o inventário');
	}
};

/** GET /contabil_inventario/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		res.json(await inventarios.resumo(req, req.params.id));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do inventário');
	}
};

/** GET /contabil_inventario/:id/itens — itens paginados. */
module.exports.itens = async function (req, res) {
	try {
		res.json(await inventarios.itens(req, req.params.id, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os itens do inventário');
	}
};

/** GET /contabil_inventario/:id/livro — dados do livro de inventário. */
module.exports.livro = async function (req, res) {
	try {
		res.json(await inventarios.livro(req, req.params.id, req.query));
	} catch (erro) {
		responderErro(res, erro, 'montar o livro de inventário');
	}
};

/** POST /contabil_inventario — gera o inventário. */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const inv = await inventarios.gerar(req, req.body);
		await registrar(req, inv, 'I', {
			depois: inventarios.paraLog(inv, { tipos: inv.geracao.tipos_nomes.join(', '), multiplicador: String(inv.geracao.multiplicador).replace('.', ',') }),
		});
		res.status(201).json({ id: inv.id, codigo: inv.codigo, itens: inv.itens, valor_total: inv.valor_total, inventario: inv });
	} catch (erro) {
		responderErro(res, erro, 'gerar o inventário');
	}
};

/** GET /contabil_inventario/balancos?filial= — balanços encerrados da empresa, para gerar o inventário a partir deles. */
module.exports.listarBalancos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.balancos)) return;
		res.json(await deBalancos.listarBalancos(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'carregar os balanços encerrados');
	}
};

/** GET /contabil_inventario/balancos/preparar?balancos=&data_final= — empresa, data sugerida, anterior e bloqueios. */
module.exports.prepararBalancos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.balancos)) return;
		res.json(await deBalancos.preparar(req, req.query));
	} catch (erro) {
		responderErro(res, erro, 'preparar o inventário a partir dos balanços');
	}
};

/** POST /contabil_inventario/balancos — gera o inventário a partir dos balanços encerrados. */
module.exports.criarDeBalancos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		if (await barrarSemPermissao(req, res, PERMISSAO.balancos)) return;
		const inv = await deBalancos.gerar(req, req.body);
		const g = inv.geracao;
		await registrar(req, inv, 'I', {
			depois: inventarios.paraLog(inv, {
				origem: `Balanço(s) ${g.balancos.join(', ')}${g.retroativo ? ' (retroativo à data final)' : ''}`,
				custos: g.tipo_custo_nome,
				multiplicador: String(g.multiplicador).replace('.', ','),
			}),
			rotulos: { origem: 'Origem' },
		});
		res.status(201).json({ id: inv.id, codigo: inv.codigo, itens: inv.itens, valor_total: inv.valor_total, inventario: inv });
	} catch (erro) {
		responderErro(res, erro, 'gerar o inventário a partir dos balanços');
	}
};

/** PUT /contabil_inventario/:id/itens/:produto — inclui ou altera o item. */
module.exports.gravarItem = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const r = await inventarios.gravarItem(req, req.params.id, req.params.produto, req.body);
		await registrar(req, r.inventario, 'A', r.log);
		res.status(r.incluido ? 201 : 200).json({ incluido: r.incluido, item: r.item, inventario: await inventarios.ler(req, r.inventario.id) });
	} catch (erro) {
		responderErro(res, erro, 'gravar o item do inventário');
	}
};

/** DELETE /contabil_inventario/:id/itens/:produtos — remove os itens (produtos separados por vírgula). */
module.exports.removerItens = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const r = await inventarios.removerItens(req, req.params.id, req.params.produtos);
		await registrar(req, r.inventario, 'A', r.log);
		res.json({
			message: r.removidos.length === 1 ? `Produto ${r.removidos[0]} removido do inventário.` : `${r.removidos.length} produtos removidos do inventário.`,
			removidos: r.removidos,
		});
	} catch (erro) {
		responderErro(res, erro, 'remover os itens do inventário');
	}
};

/** DELETE /contabil_inventario/:ids — um ou vários inventários (IDs separados por vírgula), tudo ou nada. */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await inventarios.excluir(req, req.params.ids);
		for (const inv of excluidos) await registrar(req, inv, 'E', { antes: inventarios.paraLog(inv) });
		res.json({ message: excluidos.length === 1 ? `Inventário ${excluidos[0].codigo} excluído.` : `${excluidos.length} inventários excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) inventário(s)');
	}
};

module.exports.encerrar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.encerrar)) return;
		const { antes, depois } = await inventarios.encerrar(req, req.params.id);
		await registrar(req, depois, 'A', { antes: { situacao: antes.situacao_nome }, depois: { situacao: depois.situacao_nome } });
		res.json({ message: `Inventário ${depois.codigo} encerrado.`, inventario: depois });
	} catch (erro) {
		responderErro(res, erro, 'encerrar o inventário');
	}
};

module.exports.reabrir = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.reabrir)) return;
		const { antes, depois } = await inventarios.reabrir(req, req.params.id);
		await registrar(req, depois, 'A', { antes: { situacao: antes.situacao_nome }, depois: { situacao: depois.situacao_nome } });
		res.json({ message: `Inventário ${depois.codigo} reaberto.`, inventario: depois });
	} catch (erro) {
		responderErro(res, erro, 'reabrir o inventário');
	}
};

module.exports.corrigirCustos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.corrigir)) return;
		const r = await inventarios.corrigirCustos(req, req.params.id);
		await registrar(req, r.inventario, 'A', {
			antes: { custos: `valor total ${inventarios.dinheiro(r.inventario.valor_total)}` },
			depois: { custos: `${r.itens} item(ns) com o último custo do produto (valor total ${inventarios.dinheiro(r.depois.valor_total)})` },
		});
		res.json({ message: `Custos corrigidos em ${r.itens} item(ns) do inventário ${r.inventario.codigo}.`, itens: r.itens, inventario: r.depois });
	} catch (erro) {
		responderErro(res, erro, 'corrigir os custos do inventário');
	}
};

module.exports.zerarNegativos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.zerar)) return;
		const r = await inventarios.zerarNegativos(req, req.params.id);
		if (r.itens) await registrar(req, r.inventario, 'A', r.log);
		res.json({
			message: r.itens ? `${r.itens} item(ns) com quantidade negativa zerado(s) no inventário ${r.inventario.codigo}.` : 'Não há itens com quantidade negativa.',
			itens: r.itens,
		});
	} catch (erro) {
		responderErro(res, erro, 'zerar as quantidades negativas do inventário');
	}
};

module.exports.diferencasK280 = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.k280)) return;
		const r = await inventarios.diferencasK280(req, req.params.id);
		await registrar(req, r.inventario, 'A', {
			antes: { diferencas_k280: `${r.antes} gravada(s)` },
			depois: { diferencas_k280: `${r.gravadas} gravada(s) em relação ao inventário ${r.anterior.codigo} (data final ${inventarios.dataBr(r.anterior.data_final)})` },
		});
		const apagadas = r.apagadas ? ` ${r.apagadas} movimento(s) de diferença que já havia(m) (inclusive os lançados em Correção inventário SPED) foi(ram) apagado(s).` : '';
		res.json({
			message: (r.gravadas
				? `${r.gravadas} diferença(s) do bloco K280 gravada(s) em relação ao inventário ${r.anterior.codigo}.`
				: `Não há diferenças de quantidade em relação ao inventário ${r.anterior.codigo}.`) + apagadas,
			gravadas: r.gravadas,
			apagadas: r.apagadas,
			anterior: r.anterior,
		});
	} catch (erro) {
		responderErro(res, erro, 'gerar as diferenças do bloco K280');
	}
};
