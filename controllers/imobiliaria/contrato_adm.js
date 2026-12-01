const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const regraIss = require('../../services/geral/regra_iss');
const contratos = require('../../services/imobiliaria/contrato_adm');
const filtrosContrato = require('./contrato_adm_filtros');

/*
 * Imobiliária > Contratos de administração: só a parte HTTP (permissão, empresas liberadas, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/imobiliaria/contrato_adm.js. A consulta (GET) não é barrada
 * pela permissão: a lista também serve a buscas de outras telas (ordens de repasse, extras). Ela segue as empresas
 * liberadas ao usuário (Colaboradores > Liberação de filial).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Contratos > 448 - Contrato de Adm (IMOBILIARIA-TREEVIEW.TRV)
const ITEM = 'Contratos &gt; 448 - Contrato de Adm';
const PERMISSAO = {
	novo: { codigo: '448.02', funcao: 'Novo (448.02)', acao: 'cadastrar contratos de administração' },
	alterar: { codigo: '448.03', funcao: 'Alterar (448.03)', acao: 'alterar contratos de administração' },
	excluir: { codigo: '448.04', funcao: 'Excluir (448.04)', acao: 'excluir contratos de administração' },
	relatorios: { codigo: '448.05', funcao: 'Relatórios (448.05)', acao: 'emitir relatórios de contratos de administração' },
	cancelar: { codigo: '448.06', funcao: 'Cancelar contrato (448.06)', acao: 'cancelar contratos de administração' },
	duplicar: { codigo: '448.07', funcao: 'Duplicar contrato (448.07)', acao: 'duplicar contratos de administração' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'contrato_adm',
	entidade: 'Contrato de administração',
	rotulos: {
		empresa: 'Empresa',
		imovel: 'Imóvel',
		situacao: 'Situação',
		vigencia: 'Vigência',
		duracao: 'Duração (anos)',
		aluguel_garantido: 'Aluguel garantido',
		valor_aluguel: 'Valor do aluguel',
		perc_taxa_adm13: '% taxa de administração do 13º',
		item_servico: 'Item da lista de serviços',
		tributacao_municipio: 'Tributação do município',
		item_servico_nbs: 'Item NBS',
		proprietarios: 'Proprietários (repasse)',
		anexos: 'Anexos',
		data_cancelamento: 'Data do cancelamento',
		data_duplicacao: 'Data da duplicação',
	},
};
const num = (v, casas = 2) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const SITUACOES = { A: 'Ativo', I: 'Inativo', C: 'Cancelado' };
const paraLog = (r) => ({
	empresa: `${r.filial}${r.empresa_nome ? ` - ${r.empresa_nome}` : ''}`,
	imovel: `${r.imovel}${r.imovel_nome ? ` - ${r.imovel_nome}` : ''}`,
	situacao: SITUACOES[r.situacao] || r.situacao,
	vigencia: [br(r.vigencia_inicial), br(r.vigencia_final)].filter(Boolean).join(' a '),
	duracao: String(r.duracao || ''),
	aluguel_garantido: r.aluguel_garantido === 'S' ? 'Sim' : 'Não',
	valor_aluguel: num(r.valor_aluguel),
	perc_taxa_adm13: num(r.perc_taxa_adm13),
	item_servico: r.item_servico ? `${r.item_servico_codigo || r.item_servico}${r.item_servico_descricao ? ` - ${String(r.item_servico_descricao).slice(0, 60)}` : ''}` : '',
	tributacao_municipio: r.tributacao_municipio || '',
	item_servico_nbs: r.item_servico_nbs ? `${r.item_servico_nbs_codigo || r.item_servico_nbs}` : '',
	proprietarios: r.proprietarios.map((p) => `${p.fornecedor} - ${p.nome} (${num(p.quota)}%, taxa ${num(p.taxa_adm)}%${p.principal === 'S' ? ', principal' : ''}${p.repassar === 'N' ? ', sem repasse' : ''})`).join('; '),
	anexos: r.anexos.map((x) => `${x.descricao} (${x.tipo})`).join('; '),
	data_cancelamento: br(r.data_cancelamento),
	data_duplicacao: br(r.data_duplicacao),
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
	if (erro instanceof contratos.ErroContrato) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Contratos de administração: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const id = (req) => req.params.id;
const contexto = async (req) => ({ liberadas: await filiais.permitidas(req), usuario: req.userId });

/** GET /contrato_adm — listagem (texto, filial, situacao, vigencia, garantido, imovel, proprietario, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await contratos.listar(req.query, { permitido: await filtrosContrato.permitido(req), liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os contratos de administração');
	}
};

/** GET /contrato_adm/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosContrato.catalogo(req, res);

/** GET /contrato_adm/opcoes — empresas liberadas, empresa sugerida e aluguel garantido sugerido. */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosContrato.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json(await contratos.opcoes(empresas, doLogin && doLogin.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do cadastro');
	}
};

/** GET /contrato_adm/imovel/:imovel?contrato=&duplicado_de= — dados do imóvel escolhido no formulário. */
module.exports.imovel = async function (req, res) {
	try {
		res.json(await contratos.dadosDoImovel(req.params.imovel, { contratoAtual: req.query.contrato, duplicadoDe: req.query.duplicado_de }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o imóvel');
	}
};

/** Buscas da nota de serviço: lista de serviços (LC 116), tributações do município e NBS. */
module.exports.listaServicos = async function (req, res) {
	try { res.json(await regraIss.buscarListaServicos(req.query)); } catch (erro) { responderErro(res, erro, 'buscar a lista de serviços'); }
};
module.exports.tributacoes = async function (req, res) {
	try { res.json(await regraIss.tributacoes(req.query.item)); } catch (erro) { responderErro(res, erro, 'buscar as tributações do município'); }
};
module.exports.nbs = async function (req, res) {
	try { res.json(await contratos.buscarNbs(req.query)); } catch (erro) { responderErro(res, erro, 'buscar a lista NBS'); }
};

module.exports.read = async function (req, res) {
	try {
		res.json(await contratos.ler(Number(helper.verificarDecodificarPk(id(req))) || 0, await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o contrato de administração');
	}
};

/** GET /contrato_adm/:id/resumo — prévia da listagem (locação atual com 449.01). */
module.exports.resumo = async function (req, res) {
	try {
		const locacao = await helper.verificarPermissao('449.01', req.userId);
		const dados = await contratos.resumo(id(req), await filiais.permitidas(req), { locacao });
		if (dados.locacao.bloqueado) {
			dados.locacao.mensagem = 'Sem permissão. Solicite a liberação em: Parâmetros e Configurações > Colaboradores > Permissões de Acesso > Aba Imobiliária > Contratos > 449 - Contrato de Locação > Marcar Consultar (449.01)';
		}
		res.json(dados);
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do contrato');
	}
};

module.exports.extras = async function (req, res) {
	try { res.json({ data: await contratos.extras(id(req), await filiais.permitidas(req)) }); } catch (erro) { responderErro(res, erro, 'carregar os lançamentos extras'); }
};

module.exports.registros = async function (req, res) {
	try { res.json({ data: await contratos.registros(id(req), await filiais.permitidas(req)) }); } catch (erro) { responderErro(res, erro, 'carregar os registros do contrato'); }
};

/** GET /contrato_adm/:id/pendencias — avisos antes de cancelar (locação ativa, extras em aberto, títulos a pagar). */
module.exports.pendencias = async function (req, res) {
	try { res.json(await contratos.pendencias(id(req), await filiais.permitidas(req))); } catch (erro) { responderErro(res, erro, 'conferir as pendências do contrato'); }
};

/** GET /contrato_adm/:id/anexo/:anexo — arquivo do anexo (inline; ?baixar=1 para download). */
module.exports.anexo = async function (req, res) {
	try {
		const x = await contratos.anexo(id(req), req.params.anexo, await filiais.permitidas(req));
		const nome = `${String(x.descricao).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'anexo'}${x.tipo.toLowerCase()}`;
		res.setHeader('Content-Type', x.mime);
		res.setHeader('Content-Disposition', `${req.query.baixar === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.send(x.conteudo);
	} catch (erro) {
		responderErro(res, erro, 'abrir o anexo');
	}
};

/** GET /contrato_adm/:id/documento — dados da ficha, do contrato e da procuração em PDF. Exige 448.05. */
module.exports.documento = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.relatorios)) return;
		res.json(await contratos.documento(id(req), await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'montar o documento do contrato');
	}
};

module.exports.create = async function (req, res) {
	try {
		const duplicacao = !!(req.body && req.body.duplicado_de);
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		if (duplicacao && await barrarSemPermissao(req, res, PERMISSAO.duplicar)) return;
		const { contrato, avisos, origem } = await contratos.incluir(req.body, await contexto(req));
		await auditoria.registrar(req, { ...LOG, registroId: contrato.codigo, acao: 'I', depois: paraLog(contrato), descricao: contratos.descrever(contrato) });
		if (origem) {
			const depoisOrigem = await contratos.ler(Number(helper.verificarDecodificarPk(origem.codigo)) || 0);
			await auditoria.registrar(req, { ...LOG, registroId: origem.codigo, acao: 'A', antes: paraLog(origem), depois: paraLog(depoisOrigem), descricao: contratos.descrever(origem) });
		}
		res.status(201).json({ ...contrato, avisos });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o contrato de administração');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await contratos.alterar(id(req), req.body, await contexto(req));
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: contratos.descrever(depois) });
		res.json({ ...depois, avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar o contrato de administração');
	}
};

/** PUT /contrato_adm/:id/cancelar — { motivo } (Mais ações > Cancelar contrato). Exige 448.06. */
module.exports.cancelar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.cancelar)) return;
		const { antes, depois } = await contratos.cancelar(id(req), req.body && req.body.motivo, await contexto(req));
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: contratos.descrever(depois) });
		res.json({ message: `Contrato ${depois.codigo} cancelado.`, situacao: depois.situacao });
	} catch (erro) {
		responderErro(res, erro, 'cancelar o contrato de administração');
	}
};

/** PUT /contrato_adm/:id/taxa — { fornecedor, taxa_adm } (Mais ações > Alterar ou zerar a taxa de administração). Exige 448.03. */
module.exports.taxa = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, proprietario } = await contratos.alterarTaxa(id(req), req.body, await contexto(req));
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: contratos.descrever(depois) });
		const nova = depois.proprietarios.find((p) => p.fornecedor === proprietario.fornecedor);
		res.json({ message: `Taxa de administração de ${proprietario.nome} alterada de ${num(proprietario.taxa_adm)}% para ${num(nova ? nova.taxa_adm : 0)}%.`, proprietarios: depois.proprietarios });
	} catch (erro) {
		responderErro(res, erro, 'alterar a taxa de administração');
	}
};

/** DELETE /contrato_adm/:id — um ou vários números separados por vírgula, tudo ou nada (409 com os que têm movimento). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await contratos.excluir(id(req), await contexto(req));
		for (const r of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: paraLog(r), descricao: contratos.descrever(r) });
		}
		res.json({ message: excluidos.length === 1 ? `Contrato ${excluidos[0].codigo} excluído.` : `${excluidos.length} contratos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) contrato(s) de administração');
	}
};
