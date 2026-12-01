const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const repasse = require('../../services/imobiliaria/repasse_personalizado');
const filtrosRepasse = require('./repasse_personalizado_filtros');
const parametros = require('../../utils/parametros_cliente');

/*
 * Imobiliária > Relatórios gerenciais > Repasse personalizado: só a parte HTTP (permissão, empresas liberadas, leitura da
 * requisição, resposta e auditoria). As regras ficam em services/imobiliaria/repasse_personalizado.js.
 * Permissão única, como o desktop (Cad.Permissao('457', '01') no Novo, Alterar/reapurar, Excluir e Imprimir): consultar,
 * apurar, reapurar, imprimir, exportar e excluir.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Relatórios > 457 - Gerenciais (IMOBILIARIA-TREEVIEW.TRV)
const PERMISSAO = { codigo: '457.01', funcao: 'Acessar (457.01)' };
const caminho = `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Relatórios &gt; 457 - Gerenciais &gt; Marcar ${PERMISSAO.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, sem_resultado: 422, nao_encontrado: 404, duplicado: 409, bloqueado: 409 };

// Auditoria (xlog.log_alteracao): o relatório, com os nomes da tela
const LOG = {
	tabela: 'ordem_repasse_personalizado',
	entidade: 'Repasse personalizado',
	rotulos: {
		empresa: 'Empresa', proprietario: 'Proprietário', locatario: 'Locatário', ordem_repasse: 'Ordem de repasse', periodo: 'Período de pagamento',
		exibir_extras: 'Exibir detalhes dos extras', itens: 'Itens apurados', proprietarios: 'Proprietários', valor_repasse: 'Valor repasse',
		outros: 'Outros (extras)', usuario: 'Apurado por', apuracao: 'Apuração',
	},
};
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const paraLog = (s, apuracao = '') => {
	if (!s) return null;
	const r = s.relatorio;
	return {
		empresa: r.filial ? `${r.filial} - ${r.empresa_nome}` : 'Todas',
		proprietario: r.proprietario ? `${r.proprietario} - ${r.proprietario_nome}` : 'Todos',
		locatario: r.locatario ? `${r.locatario} - ${r.locatario_nome}` : 'Todos',
		ordem_repasse: r.ordem_repasse ? `${r.ordem_repasse}${r.ordem_descricao ? ` - ${r.ordem_descricao}` : ''}` : '',
		periodo: [repasse.br(r.data_pag_inicial), repasse.br(r.data_pag_final)].filter(Boolean).join(' a '),
		exibir_extras: r.exibir_extras === 'S' ? 'Sim' : 'Não',
		itens: String(s.totais.qtd),
		valor_repasse: moeda(s.totais.repasse),
		outros: moeda(s.totais.outros),
		usuario: r.usuario ? `${r.usuario}${r.usuario_nome ? ` - ${r.usuario_nome}` : ''}` : '',
		apuracao,
	};
};
const agora = () => {
	const d = new Date();
	const p = (x) => String(x).padStart(2, '0');
	return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

async function barrarSemPermissao(req, res, acao) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof repasse.ErroRepasse) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Repasse personalizado: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Empresas liberadas ao usuário: null (todas) ou a lista. */
const acessoDe = async (req) => ({ filiais: await filiais.permitidas(req) });

/** Ação com a permissão 457.01: devolve o resultado de `executar(req, acesso)` ou responde o erro. */
function comPermissao(contexto, acao, executar) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res, acao)) return;
			res.json(await executar(req, await acessoDe(req)));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /repasse_personalizado — listagem dos relatórios apurados. */
module.exports.index = comPermissao('carregar os relatórios de repasse personalizado', 'consultar o repasse personalizado',
	async (req, acesso) => repasse.listar(req.query, { permitido: await filtrosRepasse.permitido(req), acesso }));

/** GET /repasse_personalizado/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosRepasse.catalogo(req, res);

/** GET /repasse_personalizado/opcoes — empresas liberadas e a empresa inicial da apuração. */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosRepasse.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json(await repasse.opcoes(empresas, doLogin && doLogin.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /repasse_personalizado/ordens_repasse — busca das ordens de repasse (modal da apuração). */
module.exports.ordensRepasse = comPermissao('buscar as ordens de repasse', 'apurar o repasse personalizado',
	(req, acesso) => repasse.ordensRepasse(req.query, acesso));

/** GET /repasse_personalizado/:id — o relatório (filtros da apuração e totais). */
module.exports.ler = comPermissao('carregar o relatório de repasse personalizado', 'consultar o repasse personalizado',
	(req, acesso) => repasse.resumo(req.params.id, acesso));

/** GET /repasse_personalizado/:id/resumo — prévia. */
module.exports.resumo = module.exports.ler;

/** GET /repasse_personalizado/:id/itens — itens apurados (visualização e exportação). */
module.exports.itens = comPermissao('carregar os itens do repasse personalizado', 'consultar o repasse personalizado',
	(req, acesso) => repasse.itens(req.params.id, acesso, { ordem: req.query.ordem }));

/** GET /repasse_personalizado/:id/relatorio — dados do relatório em PDF. */
module.exports.relatorio = comPermissao('montar o relatório de repasse personalizado', 'imprimir o repasse personalizado',
	(req, acesso) => repasse.relatorio(req.params.id, acesso, {
		ordem: req.query.ordem,
		extras: req.query.extras === undefined || req.query.extras === '' ? undefined : String(req.query.extras).toUpperCase() === 'S',
	}));

/** POST /repasse_personalizado/apurar { id?, filial, proprietario, locatario, ordem_repasse, data_pag_inicial, data_pag_final, exibir_extras }. */
module.exports.apurar = async function (req, res) {
	try {
		const corpo = req.body || {};
		const id = Number(helper.verificarDecodificarPk(corpo.id || req.params.id || 0)) || 0;
		if (await barrarSemPermissao(req, res, id ? 'reapurar o repasse personalizado' : 'apurar o repasse personalizado')) return;
		const r = await repasse.apurar(corpo, { acesso: await acessoDe(req), usuario: req.userId, id });
		const rel = r.depois.relatorio;
		await auditoria.registrar(req, {
			...LOG, registroId: r.id, acao: r.novo ? 'I' : 'A', descricao: repasse.descrever(rel),
			antes: r.novo ? null : paraLog(r.antes), depois: paraLog(r.depois, r.novo ? '' : `Reapurado em ${agora()}`),
		});
		// Mesmo texto do log do desktop (u_relRepassePersonalizado.NovoApuracaoRepasse)
		await auditoria.logDesktop(req, r.novo ? '1' : '2', `RELATÓRIO REPASSE PERSONALIZADO Cód: ${r.id}`);
		res.status(r.novo ? 201 : 200).json({
			id: r.id, novo: r.novo, itens: r.itens, totais: r.totais,
			message: `${r.novo ? 'Apuração gravada' : 'Reapuração gravada'} no relatório ${r.id}: ${r.itens} item(ns) de ${r.totais.proprietarios} proprietário(s).`,
		});
	} catch (erro) {
		responderErro(res, erro, 'apurar o repasse personalizado');
	}
};

/** DELETE /repasse_personalizado/:ids — exclui os relatórios (itens e relatório), tudo ou nada. */
module.exports.excluir = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, 'excluir o repasse personalizado')) return;
		const ids = String(req.params.id || (req.body && req.body.ids) || '').split(',').map((x) => helper.verificarDecodificarPk(x));
		const excluidos = await repasse.excluir(ids, await acessoDe(req));
		for (const s of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: s.relatorio.id, acao: 'E', descricao: repasse.descrever(s.relatorio), antes: paraLog(s) });
			await auditoria.logDesktop(req, '3', `RELATÓRIO REPASSE PERSONALIZADO Cód: ${s.relatorio.id}`);
		}
		res.json({
			excluidos: excluidos.map((s) => s.relatorio.id),
			message: excluidos.length === 1 ? `Relatório ${excluidos[0].relatorio.id} excluído.` : `${excluidos.length} relatórios excluídos.`,
		});
	} catch (erro) {
		responderErro(res, erro, 'excluir o repasse personalizado');
	}
};

module.exports._interno = { paraLog, PERMISSAO };
