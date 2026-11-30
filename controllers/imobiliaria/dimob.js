const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const dimob = require('../../services/imobiliaria/dimob');
const filtrosDimob = require('./dimob_filtros');
const parametros = require('../../utils/parametros_cliente');

/*
 * Imobiliária > Imposto de renda > Consulta Dimob: só a parte HTTP (permissão, empresas liberadas, leitura da requisição,
 * resposta e auditoria). Regras em services/imobiliaria/dimob.js.
 *
 * Permissões, como o desktop (Configurar Permissões > Aba Imobiliária > Imposto de Renda):
 *   461.01 consultar (461 - Dimob, Acessar); 462.02 alterar os valores do mês (462 - Informe de Rendimentos, Alterar Valores).
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Imposto de Renda';
const PERMISSOES = {
	consultar: { codigo: '461.01', item: '461 - Dimob', funcao: 'Acessar (461.01)' },
	alterar: { codigo: '462.02', item: '462 - Informe de Rendimentos', funcao: 'Alterar Valores (462.02)' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, bloqueado: 409 };

// Auditoria (xlog.log_alteracao): o par da Consulta Dimob (o registro da tela), com os valores do mês alterado
const LOG = {
	tabela: 'mvto_irpf_cnpj',
	entidade: 'Consulta Dimob',
	rotulos: Object.fromEntries(dimob.VALORES.map(([c, , r]) => [c, r])),
};
const moeda = (v) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const paraLog = (v) => Object.fromEntries(dimob.VALORES.map(([c]) => [c, moeda(v[c])]));

async function barrar(req, res, permissao, acao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${permissao.item} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof dimob.ErroDimob) return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Consulta Dimob: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const acessoDe = async (req) => ({ filiais: await filiais.permitidas(req) });
const id = (req) => helper.verificarDecodificarPk(req.params.id);

function consulta(contexto, executar) {
	return async function (req, res) {
		try {
			if (await barrar(req, res, PERMISSOES.consultar, 'consultar a Dimob')) return;
			res.json(await executar(req, await acessoDe(req)));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /dimob — pares proprietário × locatário do ano com os totais. */
module.exports.index = consulta('carregar a Consulta Dimob', async (req, acesso) => dimob.listar(req.query, { permitido: await filtrosDimob.permitido(req), acesso }));

/** GET /dimob/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosDimob.catalogo(req, res);

/** GET /dimob/opcoes — empresas liberadas, o ano padrão (ano passado) e se pode alterar os valores (462.02). */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosDimob.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json({
			empresas, filial_inicial: 0, ano_inicial: new Date().getFullYear() - 1,
			pode_alterar: await helper.verificarPermissao(PERMISSOES.alterar.codigo, req.userId),
		});
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /dimob/:id e /:id/resumo — o par com os totais e os meses (prévia e visualização). */
module.exports.resumo = consulta('carregar o registro da Dimob', async (req, acesso) => {
	const m = await dimob.meses(id(req), acesso);
	return { ...m.registro, meses_lista: m.data };
});

/** GET /dimob/:id/meses — os meses do par. */
module.exports.meses = consulta('carregar os meses', (req, acesso) => dimob.meses(id(req), acesso));

/** GET /dimob/:id/meses/:mes/(recebimentos|taxa|imposto) — detalhes do mês. */
module.exports.recebimentos = consulta('carregar os recebimentos do mês', (req, acesso) => dimob.recebimentos(id(req), req.params.mes, acesso));
module.exports.taxa = consulta('carregar a taxa de administração do mês', (req, acesso) => dimob.taxa(id(req), req.params.mes, acesso));
module.exports.imposto = consulta('carregar o imposto do mês', (req, acesso) => dimob.imposto(id(req), req.params.mes, acesso));

/** GET /dimob/:id/notas e /:id/notas/mes?cliente=&mes=AAAA-MM — notas fiscais de serviço do proprietário. */
module.exports.notas = consulta('carregar as notas fiscais', (req, acesso) => dimob.notas(id(req), acesso));
module.exports.notasDoMes = consulta('carregar as notas do mês', (req, acesso) => dimob.notasDoMes(id(req), acesso, req.query));

/** PUT /dimob/:id/meses/:mes { valor_aluguel_dimob, valor_taxa_dimob, valor_ir_dimob, base_calculo, valor_taxa, valor_ir } */
module.exports.alterarMes = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSOES.consultar, 'consultar a Dimob')) return;
		if (await barrar(req, res, PERMISSOES.alterar, 'alterar os valores do informe de rendimentos')) return;
		const r = await dimob.alterarMes(id(req), req.params.mes, req.body || {}, await acessoDe(req));
		const reg = r.registro;
		const mm = String(r.mes.competencia).padStart(2, '0');
		await auditoria.registrar(req, {
			...LOG, registroId: reg.id, acao: 'A', descricao: `${dimob.descrever(reg)} · mês ${mm}/${reg.ano}`,
			antes: paraLog(r.antes), depois: paraLog(r.depois),
		});
		// Mesmo texto do desktop (u_alteracaoMvtoIrpf.btnGravarClick)
		const q = (c) => String(c).padStart(4, '0');
		await auditoria.logDesktop(req, '5', `ALTEROU VALORES DO IRPF MANUALMENTE. EXERCÍCIO (ANO CALENDÁRIO): ${reg.ano} MES: ${mm} `
			+ `, Proprietário: ${q(reg.proprietario)}/${reg.proprietario_nome} , Locatário: ${q(r.mes.locatario)}/${r.mes.locatario_nome || reg.locatario_nome} `
			+ `, Base Calculo de= ${moeda(r.antes.base_calculo)} para= ${moeda(r.depois.base_calculo)} `
			+ `, Taxa de= ${moeda(r.antes.valor_taxa)} para= ${moeda(r.depois.valor_taxa)} `
			+ `, Valor IR de= ${moeda(r.antes.valor_ir)} para= ${moeda(r.depois.valor_ir)} `);
		res.json({ id: reg.id, mes: r.mes.id, message: `Valores de ${mm}/${reg.ano} alterados.` });
	} catch (erro) {
		responderErro(res, erro, 'alterar os valores do mês');
	}
};

module.exports._interno = { PERMISSOES, paraLog };
