const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const contasAcesso = require('../../services/financeiro/contas_acesso');
const servico = require('../../services/financeiro/desconto_duplicata');
const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
const filtros = require('./desconto_duplicata_filtros');

/*
 * Financeiro > Movimentação > Descontos de duplicatas: parte HTTP (permissão, empresas liberadas, auditoria e log do
 * desktop). Regras em services/financeiro/desconto_duplicata. O cancelamento do desconto de um título e o estorno do
 * cancelamento (ações do contas a receber) usam a permissão 102.10 (Recebimentos > Cancelar desconto), como o desktop.
 */

// Colaboradores > Permissões de Acesso > Aba Financeiro > Movimentação > 129 - Descontos de duplicatas
const PERMISSAO = {
	acessar: { codigo: '129.01', funcao: 'Acessar (129.01)', acao: 'consultar', objeto: 'descontos de duplicatas' },
	novo: { codigo: '129.02', funcao: 'Novo (129.02)', acao: 'cadastrar', objeto: 'descontos de duplicatas' },
	alterar: { codigo: '129.03', funcao: 'Alterar (129.03)', acao: 'alterar', objeto: 'descontos de duplicatas' },
	efetuar: { codigo: '129.04', funcao: 'Efetuar (129.04)', acao: 'efetuar', objeto: 'descontos de duplicatas' },
	estornar: { codigo: '129.05', funcao: 'Estornar (129.05)', acao: 'estornar', objeto: 'descontos de duplicatas' },
	excluir: { codigo: '129.06', funcao: 'Excluir (129.06)', acao: 'excluir', objeto: 'descontos de duplicatas' },
	imprimir: { codigo: '129.07', funcao: 'Imprimir (129.07)', acao: 'imprimir o borderô e o relatório de', objeto: 'descontos de duplicatas' },
	cancelar: { codigo: '102.10', funcao: 'Cancelar desconto (102.10)', acao: 'cancelar o desconto de', objeto: 'títulos a receber', caminho: 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral' },
};
const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ';
const CAMINHO_129 = 'Aba Financeiro &gt; Movimentação &gt; 129 - Descontos de duplicatas';

const LOG = { tabela: 'desc_duplic', entidade: 'Desconto de duplicatas' };
const ROTULOS = {
	situacao: 'Situação', data_desconto: 'Data do desconto', conta: 'Conta', empresa: 'Empresa', fornecedor: 'Fornecedor', historico: 'Histórico',
	valor_duplicatas: 'Valor em duplicatas', valor_juros: 'Valor dos juros', valor_iof: 'Valor de IOF', valor_contrato: 'Valor do contrato',
	valor_documento: 'Valor do documento', valor_dinheiro: 'Valor em dinheiro', plano_dinheiro: 'Plano do dinheiro', plano_juros: 'Plano dos juros',
	plano_iof: 'Plano do IOF', plano_contrato: 'Plano do contrato', plano_documento: 'Plano do documento', centro: 'Centro de custo das duplicatas',
	centro_juros: 'Centro de custo dos juros', centro_iof: 'Centro de custo do IOF', titulos: 'Títulos',
};
const nome = (c, n) => (c ? `${c}${n ? ` - ${n}` : ''}` : '');
const paraLog = (d) => ({
	situacao: d.situacao_descricao, data_desconto: d.data_desconto ? d.data_desconto.split('-').reverse().join('/') : '', conta: nome(d.conta, d.conta_nome),
	empresa: nome(d.filial, d.empresa_nome), fornecedor: nome(d.fornecedor, d.fornecedor_nome), historico: d.historico,
	valor_duplicatas: d.valor_duplicatas, valor_juros: d.valor_juros, valor_iof: d.valor_iof, valor_contrato: d.valor_contrato,
	valor_documento: d.valor_documento, valor_dinheiro: d.valor_dinheiro, plano_dinheiro: nome(d.plano_dinheiro, d.plano_dinheiro_nome),
	plano_juros: nome(d.plano_juros, d.plano_juros_nome), plano_iof: nome(d.plano_iof, d.plano_iof_nome), plano_contrato: nome(d.plano_contrato, d.plano_contrato_nome),
	plano_documento: nome(d.plano_documento, d.plano_documento_nome), centro: nome(d.centro, d.centro_nome), centro_juros: nome(d.centro_juros, d.centro_juros_nome),
	centro_iof: nome(d.centro_iof, d.centro_iof_nome), titulos: (d.titulos || []).map((x) => `${x.codigo}${x.documento ? ` (${x.documento})` : ''}`).join(', '),
});
const descricao = (d) => `${d.data_desconto ? d.data_desconto.split('-').reverse().join('/') : ''} · ${d.conta_nome || `conta ${d.conta}`}`;

async function barrar(req, res, p) {
	if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao} ${p.objeto}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${p.caminho || CAMINHO_129} &gt; Marcar ${p.funcao}</small>`,
		permissao: p.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof servico.ErroDesconto || erro instanceof ErroBaixa) {
		const det = Array.isArray(erro.detalhes) ? { detalhes: erro.detalhes } : (erro.detalhes || {});
		return res.status(erro.status || 422).json({ message: erro.message, ...det });
	}
	if (erro && erro.original && erro.original.sqlState === '45000') return res.status(409).json({ message: erro.original.sqlMessage || erro.message });
	console.error(`Descontos de duplicatas: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const escopo = (req) => filiais.condicao(req, 'D.FILIAL');
const idDa = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const logDesktop = async (req, logs) => {
	for (const [acao, texto] of logs || []) await auditoria.logDesktop(req, acao, String(texto).slice(0, 1000));
};
const opcoesGravacao = (req) => ({
	contaLiberada: (c) => contasAcesso.visivel(req, { codigo: c.codigo, filial: c.filial }),
	filialLiberada: (f) => filiais.liberada(req, f),
});

/** GET /desconto_duplicata */
module.exports.index = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.acessar)) return;
		res.json(await servico.consulta.listar(req.query, { escopo: await escopo(req), permitido: await filtros.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os descontos de duplicatas');
	}
};

module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** GET /desconto_duplicata/titulos — títulos que podem entrar no desconto. */
module.exports.titulos = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.acessar)) return;
		res.json(await servico.consulta.titulosDisponiveis(req.query, { escopo: await filiais.condicao(req, 'R.FILIAL') }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os títulos');
	}
};

/** GET /desconto_duplicata/padroes — empresa e tipo de recebimento padrão do desconto (REC_PADRAO_DESC). */
module.exports.padroes = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.acessar)) return;
		const b = require('../../services/financeiro/baixa/banco');
		const lista = await filiais.permitidas(req);
		const [e] = await b.consultar(`SELECT E.FILIAL AS filial, IFNULL(E.REC_PADRAO_DESC, 0) AS tipo, TRIM(T.NOME) AS tipo_nome FROM ${b.PRI()}.empresas E
			LEFT JOIN ${b.FIN()}.tip_rece T ON T.CODIGO = E.REC_PADRAO_DESC ${lista ? `WHERE E.FILIAL IN (${lista.length ? lista.join(',') : 0})` : ''} ORDER BY E.FILIAL LIMIT 1`);
		res.json({ filial: e ? e.filial : 0, tipo_recebimento: e ? Number(e.tipo) : 0, tipo_recebimento_nome: e ? String(e.tipo_nome || '') : '' });
	} catch (erro) {
		responderErro(res, erro, 'carregar os padrões do desconto');
	}
};

/** GET /desconto_duplicata/contas — contas ativas que não são caixa, liberadas ao usuário (texto, limit, offset). */
module.exports.contas = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.acessar)) return;
		const b = require('../../services/financeiro/baixa/banco');
		const repl = {};
		const cond = ["IFNULL(C.TIPO_CONTA, '') <> 'C'", "IFNULL(C.ATIVA, 'S') <> 'N'"];
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			repl.t = `%${texto.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
			repl.c = /^\d+$/.test(texto) ? Number(texto) : -1;
			cond.push('(C.NOME LIKE :t OR C.AGENCIA LIKE :t OR C.CONTA LIKE :t OR C.CODIGO = :c)');
		}
		const where = `WHERE ${cond.join(' AND ')}${await contasAcesso.condicaoCompleta(req, 'C')}`;
		const limite = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
		const [{ total }] = await b.consultar(`SELECT COUNT(*) AS total FROM ${b.FIN()}.ct_mvto C ${where}`, repl);
		const data = await b.consultar(`SELECT C.CODIGO AS codigo, TRIM(C.NOME) AS nome, TRIM(C.BANCO) AS banco, TRIM(C.AGENCIA) AS agencia, TRIM(C.CONTA) AS conta_corrente,
				C.FILIAL AS filial, TRIM(E.NOME_REDUZ) AS empresa, C.TIPO_CONTA AS tipo
			FROM ${b.FIN()}.ct_mvto C LEFT JOIN ${b.PRI()}.empresas E ON E.FILIAL = C.FILIAL ${where} ORDER BY C.NOME LIMIT ${limite} OFFSET ${Math.max(parseInt(req.query.offset, 10) || 0, 0)}`, repl);
		res.json({ total: Number(total), data });
	} catch (erro) {
		responderErro(res, erro, 'carregar as contas');
	}
};

/** GET /desconto_duplicata/:id */
module.exports.read = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.acessar)) return;
		res.json(await servico.consulta.detalhe(idDa(req), { escopo: await escopo(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o desconto de duplicatas');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.novo)) return;
		const r = await servico.gravacao.incluir(req.body, opcoesGravacao(req));
		const depois = await servico.consulta.detalhe(r.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'I', depois: paraLog(depois), rotulos: ROTULOS, descricao: descricao(depois) });
		await logDesktop(req, [['1', r.log]]);
		res.status(201).json(depois);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o desconto de duplicatas');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.alterar)) return;
		const antes = await servico.consulta.detalhe(idDa(req), { escopo: await escopo(req) });
		const r = await servico.gravacao.alterar(antes.codigo, req.body, opcoesGravacao(req));
		const depois = await servico.consulta.detalhe(r.codigo);
		await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), rotulos: ROTULOS, descricao: descricao(depois) });
		await logDesktop(req, [['2', r.log]]);
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar o desconto de duplicatas');
	}
};

/** Efetuar ou estornar: mudam a situação (auditoria A com a situação e a data da efetivação). */
async function mudarSituacao(req, res, permissao, rotina, contexto) {
	try {
		if (await barrar(req, res, permissao)) return;
		const antes = await servico.consulta.detalhe(idDa(req), { escopo: await escopo(req) });
		const r = await rotina(antes.codigo);
		const depois = await servico.consulta.detalhe(antes.codigo);
		const situacao = (d) => ({ situacao: d.situacao_descricao, data_efetivacao: d.data_efetivacao || '' });
		await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'A', antes: situacao(antes), depois: situacao(depois), rotulos: { ...ROTULOS, data_efetivacao: 'Data da efetivação' }, descricao: descricao(depois) });
		await logDesktop(req, Array.isArray(r) ? r : r.logs);
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
}

module.exports.efetuar = (req, res) => mudarSituacao(req, res, PERMISSAO.efetuar, (c) => servico.efetivacao.efetuar(c), 'efetuar o desconto de duplicatas');
module.exports.estornar = (req, res) => mudarSituacao(req, res, PERMISSAO.estornar, (c) => servico.efetivacao.estornar(c), 'estornar o desconto de duplicatas');

/** DELETE /desconto_duplicata/:id — um ou vários códigos; os efetuados são estornados antes (exige também 129.05). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.excluir)) return;
		const condicao = await escopo(req);
		const ids = String(req.params.id || '').split(',').map((x) => Number(helper.verificarDecodificarPk(x)) || 0).filter((x) => x > 0);
		const antes = [];
		for (const id of ids) antes.push(await servico.consulta.detalhe(id, { escopo: condicao }));
		if (antes.some((d) => d.situacao === 'D') && (await barrar(req, res, PERMISSAO.estornar))) return;
		const r = await servico.efetivacao.excluir(ids);
		for (const d of antes) await auditoria.registrar(req, { ...LOG, registroId: d.codigo, acao: 'E', antes: paraLog(d), rotulos: ROTULOS, descricao: descricao(d) });
		await logDesktop(req, r.logs.filter(([acao]) => acao !== '3'));
		res.json({ message: ids.length === 1 ? `Desconto ${ids[0]} excluído.` : `${ids.length} descontos excluídos.`, excluidos: r.excluidos });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) desconto(s) de duplicatas');
	}
};

// ------------------------------------------------------------ títulos (contas a receber)

const LOG_TITULO = { tabela: 'ct_receb', entidade: 'Título a receber' };
const visivelTitulo = async (req, codigo) => {
	const b = require('../../services/financeiro/baixa/banco');
	const [r] = await b.consultar(`SELECT FILIAL AS filial FROM ${b.FIN()}.ct_receb WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
	if (!r || !(await filiais.liberada(req, r.filial))) throw new servico.ErroDesconto(404, `Título ${codigo} não encontrado.`);
};

/** GET /desconto_duplicata/titulo/:id/cancelamento — o que a tela do cancelamento precisa. */
module.exports.previaCancelamento = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.cancelar)) return;
		await visivelTitulo(req, idDa(req));
		res.json(await servico.efetivacao.previaCancelamento(idDa(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o desconto do título');
	}
};

/** POST /desconto_duplicata/titulo/:id/cancelar */
module.exports.cancelarTitulo = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.cancelar)) return;
		await visivelTitulo(req, idDa(req));
		const r = await servico.efetivacao.cancelarTitulo(idDa(req), req.body || {});
		await auditoria.registrar(req, { ...LOG_TITULO, registroId: r.titulo, acao: 'A', antes: { desconto: `Descontado (desconto ${r.desconto})` }, depois: { desconto: 'Desconto cancelado' }, rotulos: { desconto: 'Desconto de duplicatas' }, descricao: r.documento });
		await logDesktop(req, r.logs);
		res.json({ message: `Desconto do título ${r.documento || r.titulo} cancelado.`, ...r, logs: undefined });
	} catch (erro) {
		responderErro(res, erro, 'cancelar o desconto do título');
	}
};

/** POST /desconto_duplicata/titulo/:id/estornar_cancelamento */
module.exports.estornarCancelamento = async function (req, res) {
	try {
		if (await barrar(req, res, PERMISSAO.cancelar)) return;
		await visivelTitulo(req, idDa(req));
		const r = await servico.efetivacao.estornarCancelamento(idDa(req));
		await auditoria.registrar(req, { ...LOG_TITULO, registroId: r.titulo, acao: 'A', antes: { desconto: 'Desconto cancelado' }, depois: { desconto: `Descontado (desconto ${r.desconto})` }, rotulos: { desconto: 'Desconto de duplicatas' }, descricao: r.documento });
		await logDesktop(req, r.logs);
		res.json({ message: `Cancelamento do desconto do título ${r.documento || r.titulo} estornado.`, ...r, logs: undefined });
	} catch (erro) {
		responderErro(res, erro, 'estornar o cancelamento do desconto');
	}
};
