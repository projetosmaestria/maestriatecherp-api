const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const servico = require('../../services/financeiro/cartao_corporativo');
const baixa = require('../../services/financeiro/baixa');
const agrupamento = require('../../services/financeiro/agrupamento');
const filtros = require('./cartao_corporativo_filtros');

/*
 * Financeiro > Cartões corporativos > Cartões (cadastro do cartão e dos portadores). Permissão 1035 - Cartões
 * corporativos: 01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios, 06 Lançar compras, 07 Fechar e reabrir
 * faturas, 08 Pagar faturas, 09 Conferir fatura (OFX/CSV), 10 Ver compras de todos os portadores.
 * O cartão é de uma empresa: listagem, leitura e gravação seguem a liberação de filial do usuário (404 fora dela).
 *
 *   GET    /cartao_corporativo                 listagem (texto, filial, ativo, avancado, colunas, ordem, offset, limit, somente_total)
 *   GET    /cartao_corporativo/filtros         catálogo do filtro avançado
 *   GET    /cartao_corporativo/:id             cartão com os portadores
 *   GET    /cartao_corporativo/:id/resumo      prévia: limite, fatura aberta, faturas a pagar, últimas compras
 *   GET    /cartao_corporativo/:id/limite      limite usado/disponível (do cartão e do portador ?portador=)
 *   POST   /cartao_corporativo                 novo (1035.02)
 *   PUT    /cartao_corporativo/:id             alterar (1035.03)
 *   DELETE /cartao_corporativo/:ids            excluir, tudo ou nada (1035.04; com compras/faturas: 409)
 *   POST   /cartao_corporativo/capturar        traz os títulos com o tipo de pagamento dos cartões (1035.06)
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; 1035 - Cartões corporativos';
const PERMISSOES = {
	consultar: ['1035.01', 'Consultar', 'consultar os cartões corporativos'],
	novo: ['1035.02', 'Novo', 'cadastrar cartões corporativos'],
	alterar: ['1035.03', 'Alterar', 'alterar cartões corporativos'],
	excluir: ['1035.04', 'Excluir', 'excluir cartões corporativos e compras'],
	relatorios: ['1035.05', 'Relatórios', 'emitir relatórios dos cartões corporativos'],
	compras: ['1035.06', 'Lançar compras', 'lançar e alterar compras no cartão corporativo'],
	fechar: ['1035.07', 'Fechar e reabrir faturas', 'fechar, reabrir e lançar encargos/estornos nas faturas do cartão'],
	pagar: ['1035.08', 'Pagar faturas', 'pagar e estornar o pagamento das faturas do cartão'],
	conferir: ['1035.09', 'Conferir fatura (OFX/CSV)', 'conferir a fatura pelo arquivo do banco'],
	todos: ['1035.10', 'Ver compras de todos os portadores', 'ver e lançar compras de outros portadores'],
};

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao} (${codigo})</small>` });
	return false;
}

/** Erro de regra (422/404/409) com a lista; o resto vira 500 sem detalhes técnicos. */
function responderErro(res, erro, texto = 'Não foi possível concluir a operação com o cartão corporativo.') {
	if (erro instanceof servico.ErroCartao || erro instanceof baixa.ErroBaixa || erro instanceof agrupamento.ErroAgrupamento) {
		const detalhes = Array.isArray(erro.detalhes) ? erro.detalhes : (erro.detalhes && erro.detalhes.erros) || [erro.message];
		return res.status(erro.status).json({ message: erro.message, erros: detalhes });
	}
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (/doesn't exist/i.test(String(erro && erro.message))) {
		return res.status(409).json({ message: 'O banco desta empresa ainda não tem as tabelas dos cartões corporativos (script_cartao_corporativo.sql).' });
	}
	console.log(erro);
	return res.status(500).json({ message: texto });
}

/** O usuário enxerga o cartão (filial liberada)? */
const visivel = (req) => async (cartao) => !!cartao && filiais.liberada(req, cartao.filial);

/**
 * Escopo de portador: sem 1035.10, só os portadores do próprio usuário (lista de IDs de cartao_portador); com ela, null.
 * Supervisor e acesso restrito passam por verificarPermissao.
 */
async function escopoPortador(req) {
	if (await helper.verificarPermissao('1035.10', req.userId)) return null;
	return servico.comum.portadoresDoColaborador(null, req.userId);
}

const LOG = { tabela: 'cartao_corporativo', entidade: 'Cartão corporativo', rotulos: servico.cartoes.ROTULOS };
const SITUACAO = { S: 'Ativo', N: 'Inativo' };
const sn = (v) => (v === 'S' ? 'Sim' : 'Não');
function paraLog(x) {
	if (!x) return null;
	return {
		descricao: x.descricao, filial: x.filial, emissor: x.emissor, final: x.final, bandeira: x.bandeira, limite: x.limite, dia_fechamento: x.dia_fechamento,
		dia_vencimento: x.dia_vencimento, conta: x.conta || '', tipo_pagamento: x.tipo_pagamento || '', plano_compras: x.plano_compras || '', centro_custo: x.centro_custo || '',
		plano_juros: x.plano_juros || '', plano_iof: x.plano_iof || '', plano_multa: x.plano_multa || '', plano_tarifa: x.plano_tarifa || '',
		comprovante_obrigatorio: sn(x.comprovante_obrigatorio), limite_acao: x.limite_acao === 'B' ? 'Bloqueia' : 'Só avisa',
		aprovacao_alcada: x.aprovacao_alcada === 'F' ? 'Pela fatura' : 'A cada título (compra)', data_inicio: x.data_inicio,
		ativo: SITUACAO[x.ativo] || x.ativo, observacao: x.observacao, portadores: servico.cartoes.textoPortadores(x.portadores),
	};
}

// ---------- listagem ----------

async function condicoes(req, q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`cc.DESCRICAO LIKE :t${i}`, `cc.FINAL LIKE :t${i}`, `cc.BANDEIRA LIKE :t${i}`, `em.RAZAO_SOCIAL LIKE :t${i}`, `em.NOME_FANTASIA LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`cc.ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (n(q.filial) > 0) { where.push('cc.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (['S', 'N'].includes(q.ativo)) { where.push('cc.ATIVO = :ativo'); repl.ativo = q.ativo; }
	if (q.avancado) {
		const comp = compilar(q.avancado, filtros.camposCartoes(), { permitido: () => true });
		if (comp.sql) where.push(sqlComValores(comp, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND ') + (await filiais.condicao(req, 'cc.FILIAL')), repl };
}

const FROM = () => `FROM ${FIN()}.cartao_corporativo cc LEFT JOIN ${PUB()}.cad_forn em ON em.CODIGO = cc.EMISSOR_ID`;
const ORDENACOES = () => ({
	codigo: 'cc.ID', descricao: 'cc.DESCRICAO', empresa: 'cc.FILIAL', emissor: filtros.NOME_FORN('em'), limite: 'cc.LIMITE', usado: 'usado',
	disponivel: 'disponivel', fatura_aberta: 'fatura_aberta', portadores: 'portadores', ativo: 'cc.ATIVO', bandeira: 'cc.BANDEIRA',
});

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const q = req.query;
		const cond = await condicoes(req, q);
		const [contagem] = await consultar(`SELECT COUNT(*) AS total ${FROM()} WHERE ${cond.where}`, cond.repl);
		const total = n(contagem.total);
		if (q.somente_total === '1') return res.json({ total });
		const catalogo = filtros.colunasCartoes();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		let ordem = 'cc.ATIVO DESC, cc.DESCRICAO';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const dir = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES()[pedida.campo]) ordem = `${ORDENACOES()[pedida.campo]} ${dir}, cc.ID ${dir}`;
			else if (pedida && extras.includes(pedida.campo)) ordem = `col_${pedida.campo} ${dir}, cc.ID ${dir}`;
		} catch (e) { /* ordem inválida: padrão */ }
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT cc.ID AS id, TRIM(cc.DESCRICAO) AS descricao, TRIM(cc.FINAL) AS final, TRIM(cc.BANDEIRA) AS bandeira, cc.FILIAL AS filial,
				${filtros.EMPRESA()} AS empresa_nome, cc.EMISSOR_ID AS emissor, ${filtros.NOME_FORN('em')} AS emissor_nome, cc.LIMITE AS limite,
				${filtros.USADO()} AS usado, (cc.LIMITE - ${filtros.USADO()}) AS disponivel, cc.DIA_FECHAMENTO AS dia_fechamento, cc.DIA_VENCIMENTO AS dia_vencimento,
				${filtros.FATURA_ABERTA()} AS fatura_aberta, ${filtros.PORTADORES()} AS portadores, cc.ATIVO AS ativo
				${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);
		res.json({
			total,
			data: linhas.map((l) => ({ ...l, limite: r2(l.limite), usado: r2(l.usado), disponivel: r2(l.disponivel), fatura_aberta: r2(l.fatura_aberta), portadores: n(l.portadores) })),
		});
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.filtros = filtros.catalogo('cartoes');

async function lerVisivel(req, res, id) {
	const x = await servico.cartoes.detalhe(null, n(helper.verificarDecodificarPk(id)));
	if (!x || !(await filiais.liberada(req, x.filial))) {
		res.status(404).json({ message: 'Cartão corporativo não encontrado.' });
		return null;
	}
	return x;
}

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const x = await lerVisivel(req, res, req.params.id);
		if (!x) return;
		res.json({ ...x, limite_uso: await servico.comum.limite(null, x) });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.limite = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const x = await lerVisivel(req, res, req.params.id);
		if (!x) return;
		const portador = n(req.query.portador) > 0 ? await servico.comum.lerPortador(null, x.id, n(req.query.portador)) : null;
		res.json(await servico.comum.limite(null, x, { portador, excetoCompra: n(req.query.exceto_compra) }));
	} catch (erro) {
		responderErro(res, erro);
	}
};

/** Prévia do cartão: limite, faturas abertas/a pagar e as últimas compras (só as do próprio portador sem 1035.10). */
module.exports.resumo = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const x = await lerVisivel(req, res, req.params.id);
		if (!x) return;
		const escopo = await escopoPortador(req);
		const faturas = await consultar(`SELECT f.ID AS id, f.COMPETENCIA AS competencia, DATE_FORMAT(f.DATA_VENCIMENTO, '%Y-%m-%d') AS vencimento,
				${filtros.SITUACAO_FATURA} AS situacao, ${filtros.TOTAL_FATURA()} AS total, IFNULL(tp.VALOR_PAGO, 0) AS pago
			FROM ${FIN()}.cartao_fatura f LEFT JOIN ${FIN()}.ct_pagar tp ON tp.CODIGO = f.TITULO_ID
			WHERE f.CARTAO_ID = :id AND (f.SITUACAO = 'A' OR IFNULL(tp.VALOR_PAGO, 0) = 0 OR f.DATA_VENCIMENTO >= DATE_SUB(CURDATE(), INTERVAL 40 DAY))
			ORDER BY f.COMPETENCIA DESC LIMIT 6`, { id: x.id });
		const compras = escopo && !escopo.length ? [] : await consultar(`SELECT x.ID AS id, DATE_FORMAT(x.DATA_COMPRA, '%Y-%m-%d') AS data, x.DESCRICAO AS descricao, x.VALOR AS valor,
				x.PARCELAS AS parcelas, COALESCE(NULLIF(TRIM(pv.NOME), ''), TRIM(pv.APELIDO)) AS portador
			FROM ${FIN()}.cartao_compra x LEFT JOIN ${FIN()}.cartao_portador po ON po.ID = x.PORTADOR_ID LEFT JOIN ${PUB()}.cad_vend pv ON pv.CODIGO = po.COLABORADOR_ID
			WHERE x.CARTAO_ID = :id ${escopo ? 'AND x.PORTADOR_ID IN (:escopo)' : ''} ORDER BY x.DATA_COMPRA DESC, x.ID DESC LIMIT 5`, { id: x.id, escopo: escopo || [-1] });
		res.json({
			cartao: x, limite: await servico.comum.limite(null, x),
			faturas: faturas.map((f) => ({ ...f, total: r2(f.total), pago: r2(f.pago) })), compras: compras.map((c) => ({ ...c, valor: r2(c.valor) })),
			compras_restritas: !!escopo,
		});
	} catch (erro) {
		responderErro(res, erro);
	}
};

// ---------- gravação ----------

async function conferirFilial(req, res, filial) {
	if (n(filial) > 0 && !(await filiais.liberada(req, filial))) {
		res.status(422).json({ message: 'A empresa escolhida não está liberada para você (Colaboradores > Liberação de filial).', erros: ['Empresa não liberada para o usuário.'] });
		return false;
	}
	return true;
}

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	try {
		if (!await conferirFilial(req, res, (req.body || {}).filial)) return;
		const { id, depois } = await servico.cartoes.incluir(req.body || {}, { usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'I', depois: paraLog(depois), descricao: `${id} - ${depois.descricao}` });
		res.status(201).json(depois);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const atual = await lerVisivel(req, res, req.params.id);
		if (!atual) return;
		if (!await conferirFilial(req, res, (req.body || {}).filial)) return;
		const { antes, depois } = await servico.cartoes.alterar(atual.id, req.body || {});
		await auditoria.registrar(req, { ...LOG, registroId: atual.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `${atual.id} - ${depois.descricao}` });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const ids = String(req.params.id).split(',').map((v) => n(helper.verificarDecodificarPk(v))).filter((x) => x > 0);
		for (const id of ids) {
			const x = await servico.cartoes.detalhe(null, id);
			if (!x || !(await filiais.liberada(req, x.filial))) return res.status(404).json({ message: `Cartão corporativo ${id} não encontrado.` });
		}
		const excluidos = await servico.cartoes.excluir(ids);
		for (const x of excluidos) await auditoria.registrar(req, { ...LOG, registroId: x.id, acao: 'E', antes: paraLog(x), descricao: `${x.id} - ${x.descricao}` });
		res.json({ message: `${excluidos.length} cartão(ões) excluído(s).` });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.capturar = async function (req, res) {
	if (!await permitido(req, res, 'compras')) return;
	try {
		const criadas = await servico.compras.capturar({ cartao: n(req.body && req.body.cartao) });
		res.json({ compras: criadas, message: criadas.length ? `${criadas.length} compra(s) trazida(s) do contas a pagar.` : 'Nenhum título novo com o tipo de pagamento dos cartões.' });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.permitido = permitido;
module.exports.responderErro = responderErro;
module.exports.visivel = visivel;
module.exports.escopoPortador = escopoPortador;
module.exports.PERMISSOES = PERMISSOES;
module.exports.CAMINHO = CAMINHO;
