const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametros = require('../../utils/parametros_cliente');
const locacoes = require('../../services/imobiliaria/locacao');
const parcelasLocacao = require('../../services/imobiliaria/locacao_parcelas');
const filtrosLocacao = require('./locacao_filtros');

/*
 * Imobiliária > Contratos de locação: só a parte HTTP (permissão, empresas liberadas, leitura da requisição, resposta e
 * auditoria). As regras ficam em services/imobiliaria/locacao.js e o cálculo em services/imobiliaria/locacao_calculo.js.
 * A consulta (GET da listagem) não é barrada pela permissão: a lista também serve a buscas de outras telas. Ela segue as
 * empresas liberadas ao usuário (Colaboradores > Liberação de filial).
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Contratos > 449 - Contrato de Locação (IMOBILIARIA-TREEVIEW.TRV)
const ITEM = 'Contratos &gt; 449 - Contrato de Locação';
const PERMISSAO = {
	consultar: { codigo: '449.01', funcao: 'Consultar (449.01)', acao: 'consultar contratos de locação' },
	novo: { codigo: '449.02', funcao: 'Novo (449.02)', acao: 'cadastrar contratos de locação' },
	alterar: { codigo: '449.03', funcao: 'Alterar (449.03)', acao: 'alterar contratos de locação' },
	excluir: { codigo: '449.04', funcao: 'Excluir (449.04)', acao: 'excluir contratos de locação' },
	cancelar: { codigo: '449.06', funcao: 'Cancelar contrato (449.06)', acao: 'cancelar, ativar ou desativar contratos de locação' },
	duplicar: { codigo: '449.07', funcao: 'Duplicar contrato (449.07)', acao: 'duplicar contratos de locação' },
	registrarObs: { codigo: '449.08', funcao: 'Registrar histórico de observações (449.08)', acao: 'registrar observações no histórico do contrato' },
	verObs: { codigo: '449.09', funcao: 'Visualizar histórico de observações (449.09)', acao: 'ver o histórico de observações do contrato' },
	alterarValor: { codigo: '449.12', funcao: 'Alterar Valor da Parcela (449.12)', acao: 'alterar o valor das parcelas' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'locacoes',
	entidade: 'Contrato de locação',
	rotulos: {
		empresa: 'Empresa',
		locatario: 'Locatário',
		representante: 'Representante legal',
		fiador1: 'Primeiro fiador',
		bens_fiador1: 'Bens/garantias do primeiro fiador',
		fiador2: 'Segundo fiador',
		bens_fiador2: 'Bens/garantias do segundo fiador',
		situacao: 'Situação',
		vigencia: 'Vigência',
		duracao: 'Duração (anos)',
		dia_fechamento: 'Dia de fechamento',
		dia_vencimento: 'Dia de vencimento',
		tipo_recebimento: 'Tipo de recebimento',
		forma_pagamento: 'Forma de pagamento',
		indice: 'Índice de reajuste',
		relatorio: 'Modelo do contrato',
		calcular_13: 'Calcular 13º',
		fatur_loja_decimo: 'Faturamento da loja no 13º',
		taxa_repasse_13: '% de repasse do 13º',
		calcular_irrf: 'Calcular IRRF',
		agrupar_boleto: 'Agrupar boleto',
		unificar_imoveis: 'Unificar imóveis',
		valor_minimo_fatur: 'Valor mínimo do faturamento da loja',
		perc_fatur: '% sobre o faturamento da loja',
		data_carencia_fatur: 'Carência do faturamento da loja',
		valor_multa: 'Multa (12 meses)',
		valor_res_sperata: 'Res Sperata',
		imoveis: 'Imóveis',
		descontos: 'Descontos',
		parcelas: 'Parcelas',
		anexos: 'Anexos',
		data_cancelamento: 'Data do cancelamento',
		data_duplicacao: 'Data da duplicação',
	},
};
const num = (v, casas = 2) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const SITUACOES = { A: 'Ativo', I: 'Inativo', C: 'Cancelado' };
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
const pessoa = (c, nome) => (c ? `${c}${nome ? ` - ${nome}` : ''}` : '');
const paraLog = (r) => {
	const abertas = r.parcelas.filter((p) => p.situacao === 'A');
	return {
		empresa: pessoa(r.filial, r.empresa_nome),
		locatario: pessoa(r.locatario, r.locatario_nome),
		representante: pessoa(r.representante, r.representante_nome),
		fiador1: pessoa(r.fiador1, r.fiador1_nome),
		bens_fiador1: r.bens_fiador1 || '',
		fiador2: pessoa(r.fiador2, r.fiador2_nome),
		bens_fiador2: r.bens_fiador2 || '',
		situacao: SITUACOES[r.situacao] || r.situacao,
		vigencia: [br(r.vigencia_inicial), br(r.vigencia_final)].filter(Boolean).join(' a '),
		duracao: String(r.duracao || ''),
		dia_fechamento: String(r.dia_fechamento || ''),
		dia_vencimento: String(r.dia_vencimento || ''),
		tipo_recebimento: pessoa(r.tipo_recebimento, r.tipo_recebimento_nome),
		forma_pagamento: pessoa(r.forma_pagamento, r.forma_pagamento_nome),
		indice: pessoa(r.indice_financeiro, r.indice_nome),
		relatorio: r.relatorio ? String(r.relatorio) : '',
		calcular_13: simNao(r.calcular_13),
		fatur_loja_decimo: r.fatur_loja_decimo === 'D' ? 'Dobrado' : 'Simples',
		taxa_repasse_13: num(r.taxa_repasse_13),
		calcular_irrf: simNao(r.calcular_irrf),
		agrupar_boleto: simNao(r.agrupar_boleto),
		unificar_imoveis: simNao(r.unificar_imoveis),
		valor_minimo_fatur: num(r.valor_minimo_fatur),
		perc_fatur: num(r.perc_fatur),
		data_carencia_fatur: br(r.data_carencia_fatur),
		valor_multa: num(r.valor_multa),
		valor_res_sperata: num(r.valor_res_sperata),
		imoveis: r.imoveis.map((i) => `${i.nome || i.imovel} (${num(i.valor_locacao)})`).join('; '),
		descontos: r.descontos.map((d) => `${d.imovel_nome || d.imovel}: ${br(d.vigencia_inicial)} a ${br(d.vigencia_final)}, ${d.valor_desconto ? num(d.valor_desconto) : `${num(d.perc_desconto)}%`}`).join('; '),
		parcelas: `${r.parcelas.length} parcela(s), ${abertas.length} em aberto (${num(abertas.reduce((t, p) => t + p.valor, 0))})`,
		anexos: r.anexos.map((x) => `${x.descricao} (${x.tipo})`).join('; '),
		data_cancelamento: br(r.data_cancelamento),
		data_duplicacao: br(r.data_duplicacao),
	};
};

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(permissao)}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof locacoes.ErroLocacao) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Contratos de locação: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const id = (req) => req.params.id;
const contexto = async (req) => ({
	liberadas: await filiais.permitidas(req),
	usuario: req.userId,
	supervisor: req.supervisor === 'S' || req.restrito === true,
	podeAlterarValor: await helper.verificarPermissao(PERMISSAO.alterarValor.codigo, req.userId),
});
const registrar = (req, acao, antes, depois) => auditoria.registrar(req, {
	...LOG, registroId: (depois || antes).codigo, acao, antes: antes ? paraLog(antes) : undefined, depois: depois ? paraLog(depois) : undefined,
	descricao: locacoes.descrever(depois || antes),
});

/** GET /locacao — listagem. */
module.exports.index = async function (req, res) {
	try {
		res.json(await locacoes.listar(req.query, { permitido: await filtrosLocacao.permitido(req), liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os contratos de locação');
	}
};

/** GET /locacao/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosLocacao.catalogo(req, res);

/** GET /locacao/opcoes — listas do formulário. */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosLocacao.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json(await locacoes.opcoes(empresas, doLogin && doLogin.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do cadastro');
	}
};

/** GET /locacao/imovel/:imovel?locacao=&inicio=&fim= — dados do imóvel escolhido no formulário. */
module.exports.imovel = async function (req, res) {
	try {
		res.json(await locacoes.dadosDoImovel(req.params.imovel, { locacaoAtual: req.query.locacao, inicio: req.query.inicio, fim: req.query.fim }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o imóvel');
	}
};

/** POST /locacao/calcular_parcelas — calcula as parcelas e o 13º sem gravar. */
module.exports.calcularParcelas = async function (req, res) {
	try {
		res.json(await locacoes.calcularParcelas(req.body, { liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'calcular as parcelas');
	}
};

module.exports.read = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await locacoes.ler(locacoes.codigoReal(id(req)), await filiais.permitidas(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o contrato de locação');
	}
};

/** GET /locacao/:id/resumo — prévia da listagem (histórico de observações com 449.09). */
module.exports.resumo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		const verObs = await helper.verificarPermissao(PERMISSAO.verObs.codigo, req.userId);
		const dados = await locacoes.resumo(id(req), await filiais.permitidas(req), { observacoes: verObs });
		if (dados.observacoes.bloqueado) {
			dados.observacoes.mensagem = `Sem permissão. Solicite a liberação em: ${caminho(PERMISSAO.verObs).replace(/&gt;/g, '>')}`;
		}
		res.json(dados);
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo do contrato');
	}
};

/** GET /locacao/:id/anexo/:anexo — arquivo do anexo (inline; ?baixar=1 para download). */
module.exports.anexo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		const x = await locacoes.anexo(id(req), req.params.anexo, await filiais.permitidas(req));
		const nome = `${String(x.descricao).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'anexo'}${x.tipo.toLowerCase()}`;
		res.setHeader('Content-Type', x.mime);
		res.setHeader('Content-Disposition', `${req.query.baixar === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.send(x.conteudo);
	} catch (erro) {
		responderErro(res, erro, 'abrir o anexo');
	}
};

/** Consultas em janela (Mais ações): parcelas, 13º e reajustes. */
const consulta = (funcao, contextoErro) => async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json({ data: await locacoes[funcao](id(req), await filiais.permitidas(req)) });
	} catch (erro) {
		responderErro(res, erro, contextoErro);
	}
};
/** GET /locacao/:id/parcelas — todas as parcelas (inclusive canceladas) e os descontos do contrato. */
module.exports.parcelas = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		const liberadas = await filiais.permitidas(req);
		const data = await locacoes.parcelasDe(id(req), liberadas);
		const r = await locacoes.ler(locacoes.codigoReal(id(req)), liberadas);
		res.json({ data, descontos: r.descontos });
	} catch (erro) {
		responderErro(res, erro, 'carregar as parcelas');
	}
};
/**
 * PUT /locacao/:id/parcelas — altera número, tipo de recebimento, valor bruto (449.12), desconto e vencimento das parcelas em
 * aberto ou em prévia (u_cadastroParcelasLocacao). Exige 449.03. Corpo: { parcelas: [...], confirmar_repetidas }.
 */
module.exports.alterarParcelas = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const ctx = await contexto(req);
		const r = await parcelasLocacao.alterar(id(req), req.body, ctx);
		await auditoria.registrar(req, {
			tabela: LOG.tabela, entidade: LOG.entidade, registroId: r.contrato.codigo, acao: 'A', antes: r.antes, depois: r.depois, rotulos: r.rotulos,
			descricao: locacoes.descrever(r.contrato),
		});
		res.json({ message: `${r.alteradas} parcela(s) alterada(s).`, alteradas: r.alteradas });
	} catch (erro) {
		if (erro instanceof locacoes.ErroLocacao && erro.tipo === 'sem_permissao') {
			return res.status(403).json({
				message: `${erro.message}<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho(PERMISSAO.alterarValor)}</small>`,
				permissao: PERMISSAO.alterarValor.codigo,
			});
		}
		responderErro(res, erro, 'gravar as parcelas');
	}
};
module.exports.decimos = consulta('decimosDe', 'carregar o 13º');
module.exports.reajustes = consulta('reajustes', 'carregar o histórico de reajustes');

/** GET /locacao/:id/observacoes — histórico de observações. Exige 449.09. */
module.exports.observacoes = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.verObs)) return;
		res.json({ data: await locacoes.observacoes(id(req), await filiais.permitidas(req)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar o histórico de observações');
	}
};

/** POST /locacao/:id/observacoes — { texto }. Exige 449.08. */
module.exports.registrarObservacao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.registrarObs)) return;
		const r = await locacoes.registrarObservacao(id(req), req.body || {}, await contexto(req)); // { observacao } ou { texto }
		res.status(201).json({ message: `Observação registrada no contrato ${r.numero}.` });
	} catch (erro) {
		responderErro(res, erro, 'registrar a observação');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { registro, avisos } = await locacoes.incluir(req.body, await contexto(req));
		await registrar(req, 'I', null, registro);
		res.status(201).json({ codigo: registro.codigo, numero: registro.numero, avisos, message: `Contrato de locação ${registro.numero} cadastrado.` });
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o contrato de locação');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await locacoes.alterar(id(req), req.body, await contexto(req));
		await registrar(req, 'A', antes, depois);
		res.json({ codigo: depois.codigo, numero: depois.numero, avisos, message: `Contrato de locação ${depois.numero} alterado.` });
	} catch (erro) {
		responderErro(res, erro, 'alterar o contrato de locação');
	}
};

/** POST /locacao/:id/cancelar ({ data, motivo }), /desativar e /ativar ({ motivo }). Exigem 449.06. */
const situacao = (tipo, verbo) => async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.cancelar)) return;
		const ctx = await contexto(req);
		const { antes, depois } = tipo === 'ativar' ? await locacoes.ativar(id(req), req.body, ctx) : await locacoes.encerrar(id(req), tipo, req.body, ctx);
		await registrar(req, 'A', antes, depois);
		res.json({ message: `Contrato ${depois.numero} ${verbo}.`, situacao: depois.situacao });
	} catch (erro) {
		responderErro(res, erro, `${tipo} o contrato de locação`);
	}
};
module.exports.cancelar = situacao('cancelar', 'cancelado');
module.exports.desativar = situacao('desativar', 'desativado');
module.exports.ativar = situacao('ativar', 'ativado');

/** POST /locacao/:id/duplicar — { vigencia_inicial, vigencia_final?, duracao?, copiar_anexos? }. Exige 449.07 e 449.02. */
module.exports.duplicar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.duplicar)) return;
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { origem, registro } = await locacoes.duplicar(id(req), req.body, await contexto(req));
		await registrar(req, 'I', null, registro);
		const depoisOrigem = await locacoes.ler(origem.numero);
		await registrar(req, 'A', origem, depoisOrigem);
		res.status(201).json({ codigo: registro.codigo, numero: registro.numero, message: `Contrato ${origem.numero} duplicado no contrato ${registro.numero}. Calcule as parcelas do contrato novo ao alterá-lo.` });
	} catch (erro) {
		responderErro(res, erro, 'duplicar o contrato de locação');
	}
};

/** DELETE /locacao ({ ids: [...] }) ou /locacao/:id (números separados por vírgula): tudo ou nada (409 com os que têm movimento). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const ids = req.params.id || (req.body && req.body.ids) || req.query.ids;
		const excluidos = await locacoes.excluir(ids, await contexto(req));
		for (const r of excluidos) await registrar(req, 'E', r, null);
		res.json({ message: excluidos.length === 1 ? `Contrato ${excluidos[0].numero} excluído.` : `${excluidos.length} contratos excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) contrato(s) de locação');
	}
};
