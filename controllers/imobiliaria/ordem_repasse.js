const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const ordens = require('../../services/imobiliaria/ordem_repasse');
const { empresaInicial } = require('../../services/imobiliaria/empresa_inicial');
const filtrosOrdem = require('./ordem_repasse_filtros');
const relatorios = require('../../services/imobiliaria/ordem_repasse_relatorios');

/*
 * Imobiliária > Ordens de Faturamento > Repasse: só a parte HTTP (permissão, empresas liberadas, leitura da requisição,
 * resposta e auditoria). As regras ficam em services/imobiliaria/ordem_repasse.js. Tudo segue as empresas liberadas
 * ao usuário (Colaboradores > Liberação de filial), pela empresa da ordem (filiais.condicao(req, 'O.LIG_ID_FILIAL')).
 * Faturamento (prévia 456.06 e definitivo 456.07), estornos (456.08 e 456.04), recálculos, IBS/CBS e NFS-e: ordem_repasse_acoes.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Faturamento > 456 - Repasse (IMOBILIARIA-TREEVIEW.TRV)
const ITEM = 'Faturamento &gt; 456 - Repasse';
const PERMISSAO = {
	consultar: { codigo: '456.01', funcao: 'Consultar (456.01)', acao: 'consultar as ordens de faturamento de repasse' },
	novo: { codigo: '456.02', funcao: 'Novo (456.02)', acao: 'cadastrar ordens de faturamento de repasse' },
	alterar: { codigo: '456.03', funcao: 'Alterar (456.03)', acao: 'alterar ordens de faturamento de repasse' },
	excluir: { codigo: '456.04', funcao: 'Excluir (456.04)', acao: 'excluir ordens de faturamento de repasse' },
	// Relatório do movimento e recibo do proprietário (o desktop não conferia permissão no recibo)
	relatorios: { codigo: '456.05', funcao: 'Relatórios (456.05)', acao: 'emitir os relatórios das ordens de faturamento de repasse' },
	previa: { codigo: '456.06', funcao: 'Prévia (456.06)', acao: 'fazer a prévia do faturamento das ordens de repasse' },
	definitivo: { codigo: '456.07', funcao: 'Definitivo (456.07)', acao: 'faturar em definitivo as ordens de repasse e gerar as NFS-e' },
	estornar: { codigo: '456.08', funcao: 'Estornar (456.08)', acao: 'estornar o faturamento das ordens de repasse' },
};
const caminho = (p) => `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; ${ITEM}`
	+ ` &gt; Marcar ${p.funcao}`;
// Títulos gerados (prévia e consulta): a permissão de consultar o contas a pagar
const PERMISSAO_TITULOS = { codigo: '115.01', caminho: 'Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)' };
const avisoTitulos = `Você não tem permissão para consultar o contas a pagar.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${PERMISSAO_TITULOS.caminho}</small>`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const ROTULOS_TIPOS = Object.fromEntries(ordens.CHAVES_TIPOS.map((c) => [c, ordens.TIPOS[c].rotulo]));
const LOG = {
	tabela: 'ordens_contrato_adm',
	entidade: 'Ordem de repasse',
	rotulos: {
		empresa: 'Empresa',
		descricao: 'Descrição',
		mes_referencia: 'Mês de referência',
		periodo: 'Período (vencimento dos títulos)',
		repassa: 'Repassa',
		contratos_inativos: 'Inclui contratos de administração inativos',
		proprietarios: 'Proprietários do filtro',
		ordem_locacao: 'Filtro pela ordem de aluguel',
		...ROTULOS_TIPOS,
		data_lancamento: 'Data de lançamento dos títulos',
		data_vencimento: 'Vencimento dos títulos',
		plano_financeiro: 'Conta (plano) financeira',
		tipo_recebimento: 'Tipo de pagamento',
		centro_custo: 'Centro de custo',
		situacao: 'Situação',
	},
};
const codigoNome = (c, nome) => (c ? `${c}${nome ? ` - ${nome}` : ''}` : '');
const quantos = (lista) => (lista.length ? `${lista.length} (${ordens.fmt(lista.reduce((t, i) => t + (Number(i.valor) || 0), 0))})` : '');
const paraLog = (o) => ({
	empresa: codigoNome(o.filial, o.empresa_nome),
	descricao: o.descricao,
	mes_referencia: o.mes_referencia,
	periodo: [ordens.br(o.data_pgto_inicial), ordens.br(o.data_pgto_final)].filter(Boolean).join(' a '),
	repassa: ordens.CHAVES_TIPOS.filter((c) => o[ordens.TIPOS[c].opcao] === 'S').map((c) => ordens.TIPOS[c].rotulo.toLowerCase()).join(', '),
	contratos_inativos: o.considerar_contratos_inativos === 'S' ? 'Sim' : 'Não',
	proprietarios: (o.proprietarios || []).map((p) => codigoNome(p.proprietario, p.nome)).join(', '),
	ordem_locacao: codigoNome(o.ordem_locacao, o.ordem_locacao_nome),
	...Object.fromEntries(ordens.CHAVES_TIPOS.map((c) => [c, quantos(o[c] || [])])),
	data_lancamento: ordens.br(o.data_lancamento),
	data_vencimento: ordens.br(o.data_vencimento),
	plano_financeiro: codigoNome(o.plano_financeiro, o.plano_nome),
	tipo_recebimento: codigoNome(o.tipo_recebimento, o.tipo_recebimento_nome),
	centro_custo: codigoNome(o.centro_custo, o.centro_custo_nome),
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
	console.error(`Ordens de repasse: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'O.LIG_ID_FILIAL');
const liberada = (req) => (filial) => filiais.liberada(req, filial);

/** Consulta com a permissão 456.01: devolve o resultado de `executar(req, filtro)` ou responde o erro. */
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

/** GET /ordem_repasse — listagem. */
module.exports.index = consulta('carregar as ordens de repasse',
	async (req, filtro) => ordens.listar(req.query, { permitido: await filtrosOrdem.permitido(req), filtroFilial: filtro }));

/** GET /ordem_repasse/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosOrdem.catalogo(req, res);

/** GET /ordem_repasse/opcoes — empresas liberadas, tipos de pagamento, centros de custo e valores iniciais. */
module.exports.opcoes = async function (req, res) {
	try {
		const empresas = await filtrosOrdem.empresasLiberadas(req);
		res.json({ ...(await ordens.opcoes(empresas)), ...(await empresaInicial(empresas)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

module.exports.read = consulta('carregar a ordem', (req, filtro) => ordens.lerCompleto(req.params.id, filtro));

/** GET /ordem_repasse/:id/resumo — prévia da listagem (títulos só com 115.01). */
module.exports.resumo = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		const verTitulos = await helper.verificarPermissao(PERMISSAO_TITULOS.codigo, req.userId);
		res.json(await ordens.resumo(req.params.id, await filtroFilial(req), { verTitulos, avisoTitulos }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o resumo da ordem');
	}
};

/** GET /ordem_repasse/:id/itens/:tipo — itens de um tipo ligados à ordem. */
module.exports.itens = consulta('carregar os itens da ordem', (req, filtro) => {
	if (!ordens.TIPOS[req.params.tipo]) throw new ordens.ErroOrdem('nao_encontrado', 'Tipo de item desconhecido.');
	return ordens.itensDoTipo(req.params.tipo, req.params.id, filtro);
});
module.exports.movimento = consulta('carregar o movimento da ordem', (req, filtro) => ordens.movimento(req.params.id, filtro));
module.exports.prenotas = consulta('carregar as pré-notas da ordem', (req, filtro) => ordens.prenotas(req.params.id, filtro));
module.exports.proprietarios = consulta('carregar os proprietários da ordem', async (req, filtro) => {
	const codigo = ordens.codigoReal(req.params.id);
	await ordens.lerOuFalhar(codigo, filtro);
	return { data: await ordens.proprietariosDaOrdem(codigo) };
});

/** GET /ordem_repasse/:id/titulos — títulos gerados pela ordem (456.01 e 115.01). */
module.exports.titulos = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		if (!(await helper.verificarPermissao(PERMISSAO_TITULOS.codigo, req.userId))) {
			return res.status(403).json({ message: avisoTitulos, permissao: PERMISSAO_TITULOS.codigo });
		}
		res.json(await ordens.titulos(req.params.id, await filtroFilial(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar os títulos da ordem');
	}
};

/** POST /ordem_repasse/filtrar — o "Filtrar" do cadastro (456.02 na inclusão, 456.03 com o código da ordem). Não grava nada. */
module.exports.filtrar = async function (req, res) {
	try {
		const corpo = req.body || {};
		if (await barrarSemPermissao(req, res, corpo.codigo ? PERMISSAO.alterar : PERMISSAO.novo)) return;
		res.json(await ordens.filtrar(corpo, { filtroFilial: await filtroFilial(req), liberada: liberada(req) }));
	} catch (erro) {
		responderErro(res, erro, 'filtrar os itens da ordem');
	}
};

/** POST /ordem_repasse — inclui a ordem (456.02). */
module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const { depois, avisos } = await ordens.gravar(null, req.body, { filtroFilial: await filtroFilial(req), liberada: liberada(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'I', depois: paraLog(depois), descricao: ordens.descrever(depois) });
		res.status(201).json({
			codigo: depois.codigo, message: `Ordem ${depois.codigo} gravada.`, ...(avisos.length ? { aviso: avisos.join(' ') } : {}), avisos,
		});
	} catch (erro) {
		responderErro(res, erro, 'gravar a ordem de repasse');
	}
};

/** PUT /ordem_repasse/:id — altera a ordem em aberto ou em prévia (456.03). */
module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, avisos } = await ordens.gravar(req.params.id, req.body, { filtroFilial: await filtroFilial(req), liberada: liberada(req) });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: ordens.descrever(depois) });
		res.json({ codigo: depois.codigo, message: `Ordem ${depois.codigo} alterada.`, ...(avisos.length ? { aviso: avisos.join(' ') } : {}), avisos });
	} catch (erro) {
		responderErro(res, erro, 'alterar a ordem de repasse');
	}
};

/** DELETE /ordem_repasse/:id (números separados por vírgula) ou DELETE /ordem_repasse com { ids } — tudo ou nada (456.04). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const ids = req.params.id !== undefined ? req.params.id : (req.body && req.body.ids);
		const excluidas = await ordens.excluir(ids, { filtroFilial: await filtroFilial(req) });
		for (const o of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: o.codigo, acao: 'E', antes: paraLog(o), descricao: ordens.descrever(o) });
			await auditoria.logDesktop(req, '3', `IMOBILIARIA: EXCLUSÃO ORDEM REPASSE NR. ${o.numero}`);
		}
		res.json({
			message: excluidas.length === 1 ? `Ordem ${excluidas[0].codigo} excluída.` : `${excluidas.length} ordens excluídas.`,
			excluidas: excluidas.map((o) => o.codigo),
		});
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) ordem(ns) de repasse');
	}
};

// ---------------------------------------------------------------- relatórios (456.05): movimento da ordem e recibo do proprietário

/** Relatório com a permissão 456.05: devolve o resultado de `executar(req, filtro)` ou responde o erro. */
function relatorio(contexto, executar) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, PERMISSAO.relatorios)) return;
			res.json(await executar(req, await filtroFilial(req)));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /ordem_repasse/:id/relatorio_movimento — dados do relatório do movimento da ordem. */
module.exports.relatorioMovimento = relatorio('montar o relatório do movimento da ordem',
	(req, filtro) => relatorios.relatorioMovimento(req.params.id, filtro, req.query));

/**
 * Rotas do recibo do proprietário de uma ordem (opções, dados, emissão e envio por e-mail), com a permissão de quem as
 * usa: `barrar(req, res)` responde 403 e devolve verdadeiro sem a permissão. As Ordens de repasse usam a 456.05; o
 * Relatório recibo do proprietário (Imobiliária > Recibos, controllers/imobiliaria/recibo_proprietario.js) usa a 457.01.
 * O id da ordem vem em req.params[parametro]. Empresas liberadas, auditoria e log do desktop são os mesmos nas duas telas.
 */
function rotasRecibo(barrar, parametro = 'id') {
	const comPermissao = (contexto, executar) => async function (req, res) {
		try {
			if (await barrar(req, res)) return;
			res.json(await executar(req, await filtroFilial(req)));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
	return {
		/** GET — valores iniciais, proprietários e modelos de e-mail da tela do recibo. */
		opcoes: comPermissao('carregar as opções do recibo',
			(req, filtro) => relatorios.opcoesRecibo(req.params[parametro], filtro, { tipoPessoa: req.query.tipo_pessoa })),

		/** GET — dados dos recibos dos proprietários (não grava nada). */
		recibo: comPermissao('montar o recibo do proprietário', (req, filtro) => relatorios.recibo(req.params[parametro], filtro, req.query)),

		/** POST — grava a emissão do recibo (só ordem faturada), como o desktop ao exibir o recibo. */
		async emissao(req, res) {
			try {
				if (await barrar(req, res)) return;
				const corpo = req.body || {};
				const r = await relatorios.registrarEmissao(req.params[parametro], await filtroFilial(req), corpo, req.userId);
				const o = r.ordem;
				if (r.atualizados.length) {
					await auditoria.registrar(req, {
						tabela: LOG.tabela, entidade: LOG.entidade, registroId: o.codigo, acao: 'A', descricao: `${o.numero} - ${o.descricao} - recibo do proprietário emitido`,
						antes: { recibo_emitido: '' }, depois: { recibo_emitido: r.atualizados.map((p) => `${p.proprietario} - ${p.nome} (título ${p.ct_pagar})`).join(', ') },
						rotulos: { recibo_emitido: 'Recibo do proprietário emitido' },
					});
				}
				if (r.referencia_alterada && o.situacao === 'F') {
					const df = String(corpo.data_faturamento || o.data_refer_fatur || '').slice(0, 10);
					const mes = /^\d{4}-\d{2}/.test(df) ? `${df.slice(5, 7)}/${df.slice(0, 4)}` : '';
					await auditoria.logDesktop(req, '5', `EMISSÃO DO RECIBO PROPRIETÁRIO. ALTERAÇÃO DA REFERÊNCIA DO RECIBO. Ordem: ${o.numero}-${o.descricao} ref.Mes/Ano: ${mes} alterado para (${String(corpo.referencia).trim()})`);
				}
				res.json({
					gravado: r.atualizados.length > 0, atualizados: r.atualizados,
					message: o.situacao !== 'F' ? 'Ordem não faturada: a emissão do recibo não é gravada.' : `Emissão do recibo gravada para ${r.atualizados.length} título(s).`,
				});
			} catch (erro) {
				responderErro(res, erro, 'gravar a emissão do recibo');
			}
		},

		/** POST — envia o recibo (PDF em base64) por e-mail ao proprietário; somente_montar devolve a mensagem sem enviar. */
		async enviar(req, res) {
			try {
				if (await barrar(req, res)) return;
				const corpo = req.body || {};
				const enviar = !(corpo.somente_montar === true || corpo.somente_montar === 'S' || corpo.somente_montar === '1');
				const r = await relatorios.emailRecibo(req.params[parametro], await filtroFilial(req), corpo, { usuario: req.userId, enviar });
				if (r.enviado) {
					const o = r.ordem;
					const p = r.proprietario;
					await auditoria.logDesktop(req, '5', `ENVIO DE EMAIL - RECIBO DO PROPRIETÁRIO: ${p.proprietario}-${p.nome} Ordem: ${o.numero}`);
					await auditoria.registrar(req, {
						tabela: LOG.tabela, entidade: LOG.entidade, registroId: o.codigo, acao: 'A', descricao: `${o.numero} - ${o.descricao} - recibo enviado por e-mail`,
						antes: { recibo_email: '' }, depois: { recibo_email: `${p.proprietario} - ${p.nome} <${p.email}>` }, rotulos: { recibo_email: 'Recibo do proprietário enviado por e-mail' },
					});
				}
				res.json({
					enviado: r.enviado, mensagem: r.mensagem, proprietario: { codigo: r.proprietario.proprietario, nome: r.proprietario.nome, email: r.proprietario.email },
					message: r.enviado ? `Recibo enviado para ${r.proprietario.email}.` : 'Mensagem montada (não enviada).',
				});
			} catch (erro) {
				responderErro(res, erro, 'enviar o recibo por e-mail');
			}
		},
	};
}

// Recibo pelas Ordens de repasse: permissão 456.05 (Relatórios)
const reciboDaOrdem = rotasRecibo((req, res) => barrarSemPermissao(req, res, PERMISSAO.relatorios));
/** GET /ordem_repasse/:id/recibo/opcoes */
module.exports.reciboOpcoes = reciboDaOrdem.opcoes;
/** GET /ordem_repasse/:id/recibo */
module.exports.recibo = reciboDaOrdem.recibo;
/** POST /ordem_repasse/:id/recibo/emissao */
module.exports.reciboEmissao = reciboDaOrdem.emissao;
/** POST /ordem_repasse/:id/recibo/enviar */
module.exports.reciboEnviar = reciboDaOrdem.enviar;

// Peças usadas pelas ações do menu (controllers/imobiliaria/ordem_repasse_acoes.js) e pelo Relatório recibo do proprietário (rotasRecibo)
module.exports._comum = { PERMISSAO, LOG, barrarSemPermissao, responderErro, filtroFilial, rotasRecibo };
