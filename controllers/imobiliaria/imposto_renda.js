const { QueryTypes } = require('sequelize');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const notificacao = require('../../utils/notificacao');
const parametros = require('../../utils/parametros_cliente');
const xlog = require('../../databases/sq_xlog');
const principal = require('../../databases/sq_principal');
const ir = require('../../services/imobiliaria/imposto_renda');
const geracao = require('../../services/imobiliaria/imposto_renda_geracao');
const informe = require('../../services/imobiliaria/informe_rendimentos');
const filtrosIr = require('./imposto_renda_filtros');

/*
 * Imobiliária > Imposto de renda > Consulta imposto de renda e Informe de rendimentos: só a parte HTTP (permissão,
 * empresas liberadas, leitura da requisição, resposta, segundo plano e auditoria). Regras em
 * services/imobiliaria/imposto_renda.js, imposto_renda_geracao.js e informe_rendimentos.js.
 *
 * Permissões (Configurar Permissões > Aba Imobiliária > Imposto de Renda), como o desktop:
 *   458.01 consultar; 458.02 nova e alterar ordem; 458.03 excluir; 458.04 gerar o movimento e corrigir ligações
 *   (corrigir ligações também exige supervisor, como o desktop: CAD.isUsuarioSupervisor); 462.01 informe de rendimentos.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Imposto de Renda';
const PERMISSOES = {
	consultar: { codigo: '458.01', item: '458 - Consultar IRPF', funcao: 'Consultar (458.01)' },
	novo: { codigo: '458.02', item: '458 - Consultar IRPF', funcao: 'Novo (458.02)' },
	excluir: { codigo: '458.03', item: '458 - Consultar IRPF', funcao: 'Excluir (458.03)' },
	gerar: { codigo: '458.04', item: '458 - Consultar IRPF', funcao: 'Gerar Mvto Dimob (458.04)' },
	informe: { codigo: '462.01', item: '462 - Informe de Rendimentos', funcao: 'Acessar (462.01)' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, duplicado: 409, bloqueado: 409 };

// Auditoria (xlog.log_alteracao): a ordem e as gerações, com os nomes da tela
const LOG = {
	tabela: 'ordens_irpf',
	entidade: 'Ordem IRPF',
	rotulos: {
		empresa: 'Empresa', ano: 'Ano-calendário', exercicio_ir: 'Exercício', definitivo: 'Definitivo',
		geracao: 'Geração do movimento', correcao: 'Correção das ligações', linhas: 'Linhas do movimento', proprietarios: 'Proprietários',
		locacoes: 'Locações', aluguel_dimob: 'Aluguel (Dimob)', base_informe: 'Rendimento (informe)', ir_informe: 'I.R. retido (informe)',
	},
};
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const paraLog = (r, extra = {}) => (r ? {
	empresa: `${r.filial} - ${r.empresa_nome}`, ano: String(r.ano), exercicio_ir: String(r.exercicio_ir), definitivo: r.definitivo === 'S' ? 'Sim' : 'Não',
	linhas: String(r.qtd_linhas), proprietarios: String(r.qtd_proprietarios), locacoes: String(r.qtd_locacoes),
	aluguel_dimob: moeda(r.total_aluguel_dimob), base_informe: moeda(r.total_base_informe), ir_informe: moeda(r.total_ir_informe), ...extra,
} : null);
const agora = () => {
	const d = new Date();
	const p = (x) => String(x).padStart(2, '0');
	return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

async function barrar(req, res, permissao, acao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${permissao.item} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ir.ErroImpostoRenda || erro instanceof geracao.ErroGeracao || erro instanceof informe.ErroInforme) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Imposto de renda: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const acessoDe = async (req) => ({ filiais: await filiais.permitidas(req) });
const id = (req) => helper.verificarDecodificarPk(req.params.id);

/** Ação com uma permissão: devolve o resultado de `executar(req, acesso)` ou responde o erro. */
function comPermissao(permissao, contexto, acao, executar) {
	return async function (req, res) {
		try {
			if (await barrar(req, res, permissao, acao)) return;
			res.json(await executar(req, await acessoDe(req)));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Consulta
 * ------------------------------------------------------------------------------------------------------------- */

/** GET /imposto_renda — listagem das ordens IRPF. */
module.exports.index = comPermissao(PERMISSOES.consultar, 'carregar as ordens IRPF', 'consultar o imposto de renda',
	async (req, acesso) => ir.listar(req.query, { permitido: await filtrosIr.permitido(req), acesso }));

/** GET /imposto_renda/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosIr.catalogo(req, res);

/** GET /imposto_renda/opcoes — empresas liberadas, empresa e ano iniciais e se o usuário é supervisor (Corrigir ligações). */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosIr.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json({ ...ir.opcoes(empresas, doLogin && doLogin.filial), supervisor: !!(req.restrito || helper.ehSupervisor(req.supervisor)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /imposto_renda/:id e /:id/resumo — a ordem com os totais do movimento e quem gerou. */
module.exports.resumo = comPermissao(PERMISSOES.consultar, 'carregar a ordem IRPF', 'consultar o imposto de renda',
	(req, acesso) => ir.resumo(id(req), acesso));

/** GET /imposto_renda/:id/pares — quadro Proprietários × Locatários. */
module.exports.pares = comPermissao(PERMISSOES.consultar, 'carregar os proprietários e locatários', 'consultar o imposto de renda',
	(req, acesso) => ir.pares(id(req), acesso, req.query));

/** GET /imposto_renda/:id/meses — o movimento de um par, mês a mês. */
module.exports.meses = comPermissao(PERMISSOES.consultar, 'carregar o movimento do par', 'consultar o imposto de renda',
	(req, acesso) => ir.meses(id(req), acesso, req.query));

/** GET /imposto_renda/:id/andamento — a geração (ou correção) da empresa/ano da ordem está rodando? */
module.exports.andamento = comPermissao(PERMISSOES.consultar, 'consultar a geração', 'consultar o imposto de renda', async (req, acesso) => {
	const r = await ir.lerOuFalhar(id(req), acesso);
	return { em_andamento: await geracao.geracaoEmAndamento(r.filial, r.ano) };
});

/* ---------------------------------------------------------------------------------------------------------------
 * Nova, alterar e excluir
 * ------------------------------------------------------------------------------------------------------------- */

/** POST /imposto_renda { filial, ano, exercicio_ir } e PUT /imposto_renda/:id. */
module.exports.salvar = async function (req, res) {
	try {
		const codigo = req.params.id ? Number(id(req)) || 0 : 0;
		if (await barrar(req, res, PERMISSOES.novo, codigo ? 'alterar ordens IRPF' : 'incluir ordens IRPF')) return;
		const r = await ir.salvar(req.body || {}, { acesso: await acessoDe(req), id: codigo });
		const d = r.depois;
		await auditoria.registrar(req, {
			...LOG, registroId: r.id, acao: r.novo ? 'I' : 'A', descricao: ir.descrever(d),
			antes: r.novo ? null : paraLog(r.antes), depois: paraLog(d),
		});
		// Mesmo texto do desktop (u_cadastroOrdensIrpf.btnGravarClick)
		await auditoria.logDesktop(req, r.novo ? '1' : '2', `IMOBILIARIA, ORDEM IRPF ${r.id} Filial: ${d.filial} Ano calendário: ${d.ano} Exercício: ${d.exercicio_ir}`);
		res.status(r.novo ? 201 : 200).json({ id: r.id, message: r.novo ? `Ordem ${r.id} incluída: ano-calendário ${d.ano} da empresa ${d.filial}.` : `Ordem ${r.id} alterada.` });
	} catch (erro) {
		responderErro(res, erro, 'gravar a ordem IRPF');
	}
};

/** DELETE /imposto_renda/:ids — exclui as ordens com o movimento do ano, tudo ou nada. */
module.exports.excluir = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSOES.excluir, 'excluir ordens IRPF')) return;
		const ids = String(req.params.id || (req.body && req.body.ids) || '').split(',').map((x) => helper.verificarDecodificarPk(x));
		const excluidas = await ir.excluir(ids, await acessoDe(req));
		for (const r of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: 'E', descricao: ir.descrever(r), antes: paraLog(r) });
			await auditoria.logDesktop(req, '3', `IMOBILIARIA, exclusão movimento Dimob!  Filial: ${r.filial} Exercício: ${r.ano}`);
		}
		res.json({
			excluidas: excluidas.map((r) => r.id),
			message: excluidas.length === 1 ? `Ordem ${excluidas[0].id} excluída com o movimento de ${excluidas[0].ano}.` : `${excluidas.length} ordens excluídas com o movimento.`,
		});
	} catch (erro) {
		responderErro(res, erro, 'excluir a ordem IRPF');
	}
};

/* ---------------------------------------------------------------------------------------------------------------
 * Gerar movimento e corrigir ligações (segundo plano, com aviso no sino)
 * ------------------------------------------------------------------------------------------------------------- */

async function concluirNotificacao(idNotificacao, situacao, titulo, mensagem) {
	await xlog.query('UPDATE avisoslog SET SITUACAO = :situacao, TITULO = :titulo, HISTORICO = :mensagem, VISUALIZADO_USUARIO = \'N\', USUARIO_ALERTADO = \'N\' WHERE ID = :id',
		{ replacements: { id: idNotificacao, situacao, titulo: notificacao.texto(titulo, 150), mensagem: notificacao.texto(mensagem, 5000) } })
		.catch((e) => console.error('Imposto de renda (notificação):', e));
}

/** Progresso na mensagem da notificação, no máximo a cada 20 s. */
function progresso(idNotificacao, texto) {
	let ultimo = 0;
	return async (feito, total, _par, passada) => {
		if (Date.now() - ultimo < 20000 && feito !== total) return;
		ultimo = Date.now();
		await xlog.query('UPDATE avisoslog SET HISTORICO = :m WHERE ID = :id AND SITUACAO = \'P\'',
			{ replacements: { id: idNotificacao, m: notificacao.texto(`${texto} Em andamento: ${feito} de ${total} proprietário/locação${passada > 1 ? ' (aluguéis não repassados)' : ''}.`, 5000) } })
			.catch(() => null);
	};
}

/** Confere o escopo pedido (proprietário, locatário e locação existentes; a locação é da empresa da ordem). */
async function validarEscopo(escopo, ordem) {
	const erros = [];
	const nomes = {};
	const um = (sql, r) => principal.query(sql, { replacements: r, type: QueryTypes.SELECT }).then((l) => l[0]);
	if (escopo.proprietario) {
		const f = await um(`SELECT TRIM(RAZAO_SOCIAL) nome FROM ${filtrosIr.publico()}.cad_forn WHERE CODIGO = :c`, { c: escopo.proprietario });
		if (!f) erros.push(`Proprietário ${escopo.proprietario} não encontrado em Cadastros > Fornecedores.`); else nomes.proprietario = f.nome;
	}
	if (escopo.locatario) {
		const c = await um(`SELECT TRIM(NOME) nome FROM ${filtrosIr.publico()}.cad_clie WHERE CODIGO = :c`, { c: escopo.locatario });
		if (!c) erros.push(`Locatário ${escopo.locatario} não encontrado em Cadastros > Clientes.`); else nomes.locatario = c.nome;
	}
	if (escopo.locacao) {
		const l = await um('SELECT LIG_ID_FILIAL f FROM locacoes WHERE ID_LOCACAO = :l', { l: escopo.locacao });
		if (!l) erros.push(`Locação ${escopo.locacao} não encontrada.`);
		else if (Number(l.f) !== ordem.filial) erros.push(`A locação ${escopo.locacao} é da empresa ${l.f}, e a ordem é da empresa ${ordem.filial}.`);
		if (!escopo.proprietario) erros.push('Para gerar uma locação, informe também o proprietário.');
	}
	if (erros.length) throw new ir.ErroImpostoRenda('invalido', erros.join(' '), { erros });
	return nomes;
}

/**
 * POST /imposto_renda/:id/gerar { proprietario, locatario, locacao } — gera o movimento Dimob / informe do ano da ordem
 * (todos, um proprietário ou um par proprietário × locação) em segundo plano: responde 202 com a notificação, e o sino
 * avisa quando terminar (concluído ou erro; com erro nada muda, a geração é uma transação).
 */
module.exports.gerar = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSOES.gerar, 'gerar o movimento Dimob')) return;
		const acesso = await acessoDe(req);
		const ordem = await ir.lerOuFalhar(id(req), acesso);
		const escopo = geracao.normalizarEscopo(req.body || {});
		const nomes = await validarEscopo(escopo, ordem);
		if (await geracao.geracaoEmAndamento(ordem.filial, ordem.ano)) {
			return res.status(409).json({ message: `Já há uma geração do movimento de ${ordem.ano} da empresa ${ordem.filial} em andamento. Aguarde o aviso no sino.` });
		}
		const descricaoEscopo = geracao.descreverEscopo(escopo, nomes);
		const titulo = `Movimento IRPF ${ordem.ano} - empresa ${ordem.filial}`;
		const usuario = Number(req.userId) || 0;
		const idNotificacao = await notificacao.criar(usuario, {
			tipo: 'PROCESSAMENTO', titulo: `Gerando: ${titulo}`, situacao: 'P', link: `realty/income_tax_orders/view/${ordem.id}`,
			mensagem: `Gerando o movimento Dimob e do informe de rendimentos (${descricaoEscopo}). Você será avisado aqui quando terminar.`,
			registroTabela: 'ordens_irpf', registroId: ordem.id,
		});
		res.status(202).json({
			notificacao: idNotificacao, segundo_plano: true,
			message: `A geração do movimento de ${ordem.ano} (${descricaoEscopo}) foi para segundo plano. O sino avisa quando terminar.`,
		});
		setImmediate(async () => {
			const inicio = Date.now();
			try {
				const r = await geracao.gerar({ filial: ordem.filial, ano: ordem.ano, exercicio_ir: ordem.exercicio_ir }, escopo,
					{ aoProgresso: progresso(idNotificacao, `Gerando o movimento (${descricaoEscopo}).`) });
				const depois = await ir.lerOuFalhar(ordem.id, acesso);
				const texto = `${agora()} por ${descricaoEscopo}: ${r.totais.linhas} linha(s) de ${r.totais.proprietarios} proprietário(s), ${r.cnpj.length} par(es)`;
				await auditoria.registrar(req, {
					...LOG, registroId: ordem.id, acao: 'A', descricao: ir.descrever(ordem),
					antes: paraLog(ordem, { geracao: '' }), depois: paraLog(depois, { geracao: texto }),
				});
				await auditoria.logDesktop(req, '5', escopo.proprietario
					? `GEROU MOVIMENTO DIMOB, EXERCÍCIO (ANO CALENDÁRIO): ${ordem.ano}, Filial: ${ordem.filial}, Proprietário: ${escopo.proprietario}, Locatário: ${escopo.locatario}`
					: `GEROU MOVIMENTO DIMOB, EXERCÍCIO (ANO CALENDÁRIO): ${ordem.ano}, Filial: ${ordem.filial}`);
				const s = Math.max(1, Math.round((Date.now() - inicio) / 1000));
				await concluirNotificacao(idNotificacao, 'C', `Movimento gerado: ${titulo}`,
					r.totais.linhas
						? `Gerado em ${s} s (${descricaoEscopo}): ${r.totais.linhas} linha(s) de ${r.totais.proprietarios} proprietário(s) e ${r.totais.locacoes} locação(ões); aluguel Dimob R$ ${moeda(r.totais.aluguel_dimob)}, rendimento do informe R$ ${moeda(r.totais.base_informe)}, I.R. R$ ${moeda(r.totais.ir_informe)}.`
						: `Concluído em ${s} s (${descricaoEscopo}): nenhum recebimento ou pagamento no ano para gerar o movimento.`);
			} catch (erro) {
				if (!(erro instanceof geracao.ErroGeracao)) console.error('Imposto de renda (gerar):', erro);
				await concluirNotificacao(idNotificacao, 'E', `Movimento não gerado: ${titulo}`, erro instanceof geracao.ErroGeracao
					? erro.message
					: `Erro na geração (${descricaoEscopo}); nada foi alterado. ${String((erro && erro.message) || erro).slice(0, 300)}`);
			}
		});
	} catch (erro) {
		if (!res.headersSent) responderErro(res, erro, 'gerar o movimento Dimob');
	}
};

/**
 * POST /imposto_renda/:id/corrigir_ligacoes { proprietario } — liga os recebimentos das ordens de aluguel do ano ao
 * movimento da locação (FuncaoCorrigirLigacoes do desktop corrigida), em segundo plano. Só supervisor, com a 458.04.
 */
module.exports.corrigirLigacoes = async function (req, res) {
	try {
		if (!(req.restrito || helper.ehSupervisor(req.supervisor))) {
			return res.status(403).json({ message: 'Só um supervisor pode corrigir as ligações (como no MaestriaTech desktop).<br><br><b>Peça a um supervisor que faça a correção.</b>', permissao: 'supervisor' });
		}
		if (await barrar(req, res, PERMISSOES.gerar, 'corrigir as ligações do movimento Dimob')) return;
		const acesso = await acessoDe(req);
		const ordem = await ir.lerOuFalhar(id(req), acesso);
		const proprietario = Math.max(parseInt((req.body || {}).proprietario, 10) || 0, 0);
		const nomes = await validarEscopo({ proprietario }, ordem);
		if (await geracao.geracaoEmAndamento(ordem.filial, ordem.ano)) {
			return res.status(409).json({ message: `Há uma geração ou correção de ${ordem.ano} da empresa ${ordem.filial} em andamento. Aguarde o aviso no sino.` });
		}
		const quem = proprietario ? `proprietário ${proprietario}${nomes.proprietario ? ` - ${nomes.proprietario}` : ''}` : 'todos os proprietários';
		const titulo = `Ligações IRPF ${ordem.ano} - empresa ${ordem.filial}`;
		const idNotificacao = await notificacao.criar(Number(req.userId) || 0, {
			tipo: 'PROCESSAMENTO', titulo: `Corrigindo: ${titulo}`, situacao: 'P', link: `realty/income_tax_orders/view/${ordem.id}`,
			mensagem: `Corrigindo as ligações dos recebimentos com o movimento das locações (${quem}). Você será avisado aqui quando terminar.`,
			registroTabela: 'ordens_irpf', registroId: ordem.id,
		});
		res.status(202).json({ notificacao: idNotificacao, segundo_plano: true, message: `A correção das ligações de ${ordem.ano} (${quem}) foi para segundo plano. O sino avisa quando terminar.` });
		setImmediate(async () => {
			try {
				const c = await geracao.corrigirLigacoes(ordem, { proprietario });
				const resumo = `${c.ordens} ordem(ns) de aluguel, ${c.recebimentos} recebimento(s): ${c.inseridas} ligação(ões) incluída(s), ${c.atualizadas} atualização(ões) e ${c.movimentos} movimento(s) ligado(s) ao título`;
				await auditoria.registrar(req, {
					...LOG, registroId: ordem.id, acao: 'A', descricao: ir.descrever(ordem),
					antes: { correcao: '' }, depois: { correcao: `${agora()} (${quem}): ${resumo}` },
				});
				if (c.inseridas || c.atualizadas) {
					await auditoria.logDesktop(req, '5', `IMOBILIARIA, CORREÇÃO ligações no Dimob: Proprietario: ${proprietario || 'TODOS '} Filial: ${ordem.filial} Exercício: ${ordem.ano}`);
				}
				await concluirNotificacao(idNotificacao, 'C', `Ligações corrigidas: ${titulo}`, `${resumo}. Gere o movimento de novo para os valores considerarem as ligações corrigidas.`);
			} catch (erro) {
				if (!(erro instanceof geracao.ErroGeracao)) console.error('Imposto de renda (corrigir ligações):', erro);
				await concluirNotificacao(idNotificacao, 'E', `Ligações não corrigidas: ${titulo}`, erro instanceof geracao.ErroGeracao
					? erro.message : `Erro na correção; nada foi alterado. ${String((erro && erro.message) || erro).slice(0, 300)}`);
			}
		});
	} catch (erro) {
		if (!res.headersSent) responderErro(res, erro, 'corrigir as ligações');
	}
};

/* ---------------------------------------------------------------------------------------------------------------
 * Informe de rendimentos (462.01)
 * ------------------------------------------------------------------------------------------------------------- */

/** GET /informe_rendimentos/opcoes — empresas liberadas, empresa e ano iniciais. */
module.exports.informeOpcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosIr.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json(informe.opcoes(empresas, doLogin && doLogin.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções do informe');
	}
};

/** GET /informe_rendimentos?filial=&ano=&proprietario=&locatario=&imovel=[&somente_total=1] — dados do informe. */
module.exports.informe = comPermissao(PERMISSOES.informe, 'montar o informe de rendimentos', 'emitir o informe de rendimentos',
	(req, acesso) => (req.query.somente_total === '1' ? informe.contar(req.query, acesso) : informe.gerar(req.query, acesso)));

module.exports._interno = { paraLog, PERMISSOES, validarEscopo };
