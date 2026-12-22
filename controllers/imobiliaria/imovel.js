const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const imoveis = require('../../services/imobiliaria/imovel');
const filtrosImovel = require('./imovel_filtros');

/*
 * Imobiliária > Cadastros > Imóveis: só a parte HTTP (permissão, empresas liberadas, leitura da requisição, resposta
 * e auditoria). As regras ficam em services/imobiliaria/imovel.js. A consulta (GET) não é barrada pela permissão:
 * a lista de imóveis também serve às buscas de outras telas (contratos, locações). Ela segue as empresas liberadas
 * ao usuário (Colaboradores > Liberação de filial).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Cadastros > 445 - Box/Imóvel (árvore IMOBILIARIA-TREEVIEW.TRV).
// O cadastro é o mesmo no módulo Shopping, que no desktop confere a 704 - Box/Imóvel: vale a função correspondente de qualquer um dos dois
// itens ("codigo" ou "shopping")
const PERMISSAO = {
	novo: { codigo: '445.02', shopping: '704.02', funcao: 'Novo (445.02)', acao: 'cadastrar', item: 'Cadastros &gt; 445 - Box/Imóvel' },
	alterar: { codigo: '445.03', shopping: '704.03', funcao: 'Alterar (445.03)', acao: 'alterar', item: 'Cadastros &gt; 445 - Box/Imóvel' },
	excluir: { codigo: '445.04', shopping: '704.04', funcao: 'Excluir (445.04)', acao: 'excluir', item: 'Cadastros &gt; 445 - Box/Imóvel' },
	relatorios: { codigo: '445.05', shopping: '704.05', funcao: 'Relatórios (445.05)', acao: 'emitir relatórios de', item: 'Cadastros &gt; 445 - Box/Imóvel' },
	reajustes: { codigo: '454.01', funcao: 'Consultar (454.01)', acao: 'consultar os reajustes de aluguel', item: 'Contratos &gt; 449 - Contrato de Locação &gt; 454 - Reajuste de Aluguel' },
	historico: { codigo: '705.01', funcao: 'Consultar (705.01)', acao: 'consultar o histórico do box', item: 'Cadastros &gt; 705 - Histórico Box', aba: 'Shopping' },
};
const ITEM_SHOPPING = 'Cadastros &gt; 704 - Box/Imóvel';
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba ${p.aba || 'Imobiliária'} &gt; ${p.item}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'boxes',
	entidade: 'Imóvel',
	rotulos: {
		identificacao: 'Identificação',
		empresa: 'Empresa',
		tipo_admin: 'Tipo de administração',
		ativo: 'Ativo',
		area_interna: 'Área interna (m²)',
		area_frontal: 'Área frontal (m²)',
		valor_locacao_sugerido: 'Valor sugerido para locação',
		observacao: 'Observação',
		coef_condominio: 'Coeficiente de condomínio',
		coef_publicidade: 'Coeficiente de publicidade',
		coef_chamada_capital: 'Coeficiente de chamada de capital',
		codigo_externo: 'Código externo',
		proprietarios: 'Proprietários',
		anexos: 'Anexos',
	},
};
const num = (v, casas = 2) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const paraLog = (r) => ({
	identificacao: r.identificacao,
	empresa: `${r.filial}${r.empresa_nome ? ` - ${r.empresa_nome}` : ''}`,
	tipo_admin: r.tipo_admin_codigo ? `${r.tipo_admin_codigo} - ${r.tipo_admin_nome || 'não encontrado'}` : '',
	ativo: r.ativo === 'S' ? 'Sim' : 'Não',
	area_interna: num(r.area_interna),
	area_frontal: num(r.area_frontal),
	valor_locacao_sugerido: num(r.valor_locacao_sugerido),
	observacao: r.observacao,
	coef_condominio: num(r.coef_condominio, 7),
	coef_publicidade: num(r.coef_publicidade, 7),
	coef_chamada_capital: num(r.coef_chamada_capital, 7),
	codigo_externo: r.codigo_externo || '',
	proprietarios: r.proprietarios.map((p) => `${p.fornecedor} - ${p.nome} (${num(p.quota)}%, 13º ${num(p.taxa_decimo)}%${p.principal === 'S' ? ', principal' : ''})`).join('; '),
	anexos: r.anexos.map((a) => `${a.descricao} (${a.tipo})`).join('; '),
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	if (permissao.shopping && await helper.verificarPermissao(permissao.shopping, req.userId)) return null;
	const alternativa = permissao.shopping
		? `<br>ou<br><small>${caminho({ item: ITEM_SHOPPING, aba: 'Shopping' })} &gt; Marcar ${permissao.funcao.replace(permissao.codigo, permissao.shopping)}</small>` : '';
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}${permissao.acao.startsWith('consultar') ? '' : ' imóveis'}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(permissao)} &gt; Marcar ${permissao.funcao}</small>${alternativa}`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof imoveis.ErroImovel) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Imóveis: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const id = (req) => req.params.id;

/** GET /imovel — listagem (texto, filial, ativo, locacao, tipo_admin, proprietario, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await imoveis.listar(req.query, { permitido: await filtrosImovel.permitido(req), liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os imóveis');
	}
};

/** GET /imovel/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosImovel.catalogo(req, res);

/** GET /imovel/opcoes — empresas liberadas, tipos de administração, módulo Shopping e empresa sugerida. */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosImovel.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json(await imoveis.opcoes(empresas, doLogin && doLogin.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do cadastro');
	}
};

/** GET /imovel/repetidos?filial=&identificacao=&codigo= — imóveis da empresa com a mesma identificação (aviso). */
module.exports.repetidos = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.query.codigo)) || 0;
		res.json(await imoveis.repetidos(parseInt(req.query.filial, 10) || 0, String(req.query.identificacao || ''), codigo));
	} catch (erro) {
		responderErro(res, erro, 'conferir a identificação');
	}
};

/** GET /imovel/coeficientes?filial=&codigo= — soma dos coeficientes dos outros imóveis ativos da empresa. */
module.exports.coeficientes = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.query.codigo)) || 0;
		res.json(await imoveis.totaisCoeficientes(parseInt(req.query.filial, 10) || 0, codigo));
	} catch (erro) {
		responderErro(res, erro, 'somar os coeficientes');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await imoveis.ler(Number(helper.verificarDecodificarPk(id(req))) || 0, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o imóvel');
	}
};

/** GET /imovel/:id/resumo — prévia da listagem (blocos de locação, contrato e reajuste conforme as permissões). */
module.exports.resumo = async function (req, res) {
	try {
		const [locacao, contrato, reajuste, locacaoShopping] = await Promise.all(['449.01', '448.01', '454.01', '706.01'].map((c) => helper.verificarPermissao(c, req.userId)));
		const dados = await imoveis.resumo(id(req), await filiais.permitidas(req), { locacao, contrato, reajuste, locacao_shopping: locacaoShopping });
		const aviso = (codigo, item) => `Sem permissão. Solicite a liberação em: Parâmetros e Configurações > Colaboradores > Permissões de Acesso > Aba Imobiliária > ${item} > Marcar Consultar (${codigo})`;
		if (dados.locacao.bloqueado) {
			dados.locacao.mensagem = aviso('449.01', 'Contratos > 449 - Contrato de Locação');
			if (dados.locacao.shopping) dados.locacao.mensagem += ' ou Aba Shopping > Locações > 706 - Consulta Locação > Marcar Consulta (706.01)';
		}
		if (dados.contrato_adm && dados.contrato_adm.bloqueado) dados.contrato_adm.mensagem = aviso('448.01', 'Contratos > 448 - Contrato de Administração');
		if (dados.reajuste.bloqueado) dados.reajuste.mensagem = aviso('454.01', 'Contratos > 449 - Contrato de Locação > 454 - Reajuste de Aluguel');
		res.json(dados);
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do imóvel');
	}
};

/** GET /imovel/:id/anexo/:anexo — arquivo do anexo (inline; ?baixar=1 para download). */
module.exports.anexo = async function (req, res) {
	try {
		const a = await imoveis.anexo(id(req), req.params.anexo, await filiais.permitidas(req));
		const nome = `${String(a.descricao).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'anexo'}${a.tipo.toLowerCase()}`;
		res.setHeader('Content-Type', a.mime);
		res.setHeader('Content-Disposition', `${req.query.baixar === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.send(a.conteudo);
	} catch (erro) {
		responderErro(res, erro, 'abrir o anexo');
	}
};

/** GET /imovel/relatorio — dados dos relatórios (mesmos filtros da listagem, ids dos selecionados). Exige 445.05. */
module.exports.relatorio = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.relatorios)) return;
		res.json(await imoveis.relatorio(req.query, { permitido: await filtrosImovel.permitido(req), liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'montar o relatório de imóveis');
	}
};

module.exports.reajustes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.reajustes)) return;
		res.json({ data: await imoveis.reajustes(id(req), await filiais.permitidas(req)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar os reajustes do imóvel');
	}
};

module.exports.historico = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.historico)) return;
		res.json({ data: await imoveis.historico(id(req), await filiais.permitidas(req)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o histórico do box');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { imovel, avisos } = await imoveis.incluir(req.body, { liberadas: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: imovel.codigo, acao: 'I', depois: paraLog(imovel), descricao: imoveis.descrever(imovel) });
		res.status(201).json({ ...imovel, avisos });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o imóvel');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await imoveis.alterar(id(req), req.body, { liberadas: await filiais.permitidas(req), usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: imoveis.descrever(depois) });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o imóvel');
	}
};

/** PUT /imovel/:id/situacao — { ativo: 'S' | 'N' } (Mais ações > Ativar/Inativar). */
module.exports.situacao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await imoveis.mudarSituacao(id(req), req.body && req.body.ativo, { liberadas: await filiais.permitidas(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: imoveis.descrever(depois) });
		res.json({ message: depois.ativo === 'S' ? `Imóvel ${depois.identificacao} ativado.` : `Imóvel ${depois.identificacao} inativado.`, ativo: depois.ativo });
	} catch (erro) {
		responderErro(res, erro, 'mudar a situação do imóvel');
	}
};

/** DELETE /imovel/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os que têm movimento). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await imoveis.excluir(id(req), { liberadas: await filiais.permitidas(req) });
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: imoveis.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Imóvel ${excluidos[0].identificacao} excluído.` : `${excluidos.length} imóveis excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) imóvel(is)');
	}
};
