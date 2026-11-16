const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { compilar, sqlComValores } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const servico = require('../../services/financeiro/cartao_corporativo');
const filtros = require('./cartao_corporativo_filtros');
const base = require('./cartao_corporativo');

/*
 * Financeiro > Cartões corporativos > Compras. Sem a função 1035.10 (ver compras de todos os portadores) o usuário só vê
 * e lança as compras em que ele é o portador. A empresa segue a do cartão (liberação de filial).
 *
 *   GET    /cartao_corporativo/compras                 listagem (texto, cartao, portador, data_inicial, data_final, origem, situacao, comprovante, avancado...)
 *   GET    /cartao_corporativo/compras/filtros         catálogo do filtro avançado
 *   POST   /cartao_corporativo/compras/simular         parcelas, fatura de cada uma e limite (sem gravar)
 *   GET    /cartao_corporativo/compras/:id             compra com parcelas e comprovantes
 *   GET    /cartao_corporativo/compras/:id/resumo      prévia
 *   POST   /cartao_corporativo/compras                 lançar (1035.06)
 *   PUT    /cartao_corporativo/compras/:id             alterar (1035.06)
 *   DELETE /cartao_corporativo/compras/:ids            excluir, tudo ou nada (1035.04)
 *   POST   /cartao_corporativo/compras/:id/comprovantes          anexar comprovante (1035.06)
 *   GET    /cartao_corporativo/compras/:id/comprovantes/:anexo   baixar comprovante (1035.01)
 *   DELETE /cartao_corporativo/compras/:id/comprovantes/:anexo   remover comprovante (1035.06)
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const { permitido, responderErro } = base;

const LOG = { tabela: 'cartao_compra', entidade: 'Compra no cartão corporativo', rotulos: { ...servico.compras.ROTULOS, comprovantes: 'Comprovantes' } };
const ORIGEM = { M: 'Lançada na tela', N: 'Nota de entrada / título', A: 'Arquivo da fatura' };
const paraLog = (x) => x && ({
	cartao: x.cartao, portador: x.portador || '', data: x.data, fornecedor: x.fornecedor, descricao: x.descricao, documento: x.documento, valor: x.valor,
	parcelas: x.qtd_parcelas, plano: x.plano || '', centro: x.centro || '', projeto: x.projeto || '', observacao: x.observacao,
	comprovantes: (x.anexos || []).map((a) => a.nome).join(', '),
});

// Captura sob demanda (no máximo a cada minuto por empresa): títulos novos com o tipo de pagamento do cartão
const ultimaCaptura = new Map();
async function capturarSeVenceu() {
	const chave = bancoEmpresa.prefixo();
	if (Date.now() - (ultimaCaptura.get(chave) || 0) < 60000) return;
	ultimaCaptura.set(chave, Date.now());
	await servico.compras.capturar().catch((e) => { if (!/doesn't exist/i.test(e.message)) console.error('[cartao_corporativo] captura:', e.message); });
}

async function condicoes(req, q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`x.DESCRICAO LIKE :t${i}`, `x.DOCUMENTO LIKE :t${i}`, `lo.RAZAO_SOCIAL LIKE :t${i}`, `lo.NOME_FANTASIA LIKE :t${i}`, `pv.NOME LIKE :t${i}`, `cc.DESCRICAO LIKE :t${i}`];
		const numero = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(numero)) { repl[`n${i}`] = Number(numero); ou.push(`x.VALOR = :n${i}`); if (/^\d+$/.test(numero)) ou.push(`x.ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (n(q.cartao) > 0) { where.push('x.CARTAO_ID = :cartao'); repl.cartao = n(q.cartao); }
	if (n(q.portador) > 0) { where.push('po.COLABORADOR_ID = :portador'); repl.portador = n(q.portador); }
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_inicial || '')) { where.push('x.DATA_COMPRA >= :ini'); repl.ini = q.data_inicial; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_final || '')) { where.push('x.DATA_COMPRA <= :fim'); repl.fim = q.data_final; }
	if (['M', 'N', 'A'].includes(q.origem)) { where.push('x.ORIGEM = :origem'); repl.origem = q.origem; }
	if (['aberta', 'fechada', 'paga'].includes(q.situacao)) { where.push(`${filtros.SITUACAO_COMPRA()} = :situacao`); repl.situacao = q.situacao; }
	if (['S', 'N'].includes(q.comprovante)) where.push(`${filtros.COMPROVANTES()} ${q.comprovante === 'S' ? '> 0' : '= 0'}`);
	if (q.avancado) {
		const comp = compilar(q.avancado, filtros.camposCompras(), { permitido: () => true });
		if (comp.sql) where.push(sqlComValores(comp, (v) => db_financeiro.escape(v)));
	}
	const escopo = await base.escopoPortador(req);
	if (escopo) { where.push('x.PORTADOR_ID IN (:escopo)'); repl.escopo = escopo.length ? escopo : [-1]; }
	return { where: where.join(' AND ') + (await filiais.condicao(req, 'cc.FILIAL')), repl, restrito: !!escopo };
}

const FROM = () => `FROM ${FIN()}.cartao_compra x JOIN ${FIN()}.cartao_corporativo cc ON cc.ID = x.CARTAO_ID
	LEFT JOIN ${PUB()}.cad_forn lo ON lo.CODIGO = x.FORNECEDOR_ID
	LEFT JOIN ${FIN()}.cartao_portador po ON po.ID = x.PORTADOR_ID LEFT JOIN ${PUB()}.cad_vend pv ON pv.CODIGO = po.COLABORADOR_ID`;
const ORDENACOES = () => ({
	codigo: 'x.ID', data: 'x.DATA_COMPRA', descricao: 'x.DESCRICAO', cartao: 'cc.DESCRICAO', portador: filtros.PORTADOR_NOME, valor: 'x.VALOR', parcelas: 'x.PARCELAS',
	primeira_fatura: 'primeira_fatura', comprovante: 'comprovantes', situacao: 'situacao', origem: 'x.ORIGEM',
});

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		await capturarSeVenceu();
		const q = req.query;
		const cond = await condicoes(req, q);
		const [contagem] = await consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(x.VALOR), 0) AS soma ${FROM()} WHERE ${cond.where}`, cond.repl);
		const total = n(contagem.total);
		if (q.somente_total === '1') return res.json({ total });
		const catalogo = filtros.colunasCompras();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		let ordem = 'x.DATA_COMPRA DESC, x.ID DESC';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const dir = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES()[pedida.campo]) ordem = `${ORDENACOES()[pedida.campo]} ${dir}, x.ID ${dir}`;
			else if (pedida && extras.includes(pedida.campo)) ordem = `col_${pedida.campo} ${dir}, x.ID ${dir}`;
		} catch (e) { /* padrão */ }
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT x.ID AS id, DATE_FORMAT(x.DATA_COMPRA, '%Y-%m-%d') AS data, x.DESCRICAO AS descricao, x.DOCUMENTO AS documento,
				x.CARTAO_ID AS cartao, CONCAT(TRIM(cc.DESCRICAO), IF(TRIM(cc.FINAL) <> '', CONCAT(' • ', TRIM(cc.FINAL)), '')) AS cartao_nome,
				x.PORTADOR_ID AS portador, ${filtros.PORTADOR_NOME} AS portador_nome, x.FORNECEDOR_ID AS fornecedor, ${filtros.NOME_FORN('lo')} AS loja,
				x.VALOR AS valor, x.PARCELAS AS parcelas, ${filtros.PRIMEIRA_FATURA()} AS primeira_fatura, ${filtros.COMPROVANTES()} AS comprovantes,
				${filtros.SITUACAO_COMPRA()} AS situacao, x.ORIGEM AS origem, cc.COMPROVANTE_OBRIGATORIO AS comprovante_obrigatorio, po.COLABORADOR_ID AS portador_colaborador
				${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);
		res.json({
			total, soma: r2(contagem.soma), restrito_ao_portador: cond.restrito,
			data: linhas.map((l) => ({ ...l, valor: r2(l.valor), comprovantes: n(l.comprovantes), origem_nome: ORIGEM[l.origem] || l.origem })),
		});
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.filtros = filtros.catalogo('compras');

/** Compra visível ao usuário (filial e portador) ou 404. */
async function lerVisivel(req, res, id) {
	const x = await servico.compras.detalhe(null, n(helper.verificarDecodificarPk(id)));
	const escopo = x ? await base.escopoPortador(req) : null;
	if (!x || !(await filiais.liberada(req, x.filial)) || (escopo && !escopo.includes(n(x.portador)))) {
		res.status(404).json({ message: 'Compra não encontrada.' });
		return null;
	}
	return x;
}

async function opcoesUsuario(req) {
	const escopo = await base.escopoPortador(req);
	return { podeTodos: !escopo, portadoresDoUsuario: escopo || [], usuario: req.userId };
}

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const x = await lerVisivel(req, res, req.params.id);
		if (!x) return;
		const cartao = await servico.comum.lerCartao(null, x.cartao);
		res.json({ ...x, cartao_dados: cartao, origem_nome: ORIGEM[x.origem] || x.origem });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.resumo = module.exports.read;

module.exports.simular = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const d = servico.compras.normalizar(req.body || {});
		const cartao = d.cartao > 0 ? await servico.comum.lerCartao(null, d.cartao) : null;
		if (!cartao || !(await filiais.liberada(req, cartao.filial))) return res.status(404).json({ message: 'Cartão corporativo não encontrado.' });
		if (!d.data || !(d.valor > 0)) return res.json({ parcelas: [], limite: await servico.comum.limite(null, cartao), avisos: [] });
		res.json(await servico.compras.simular(null, cartao, d, { excetoCompra: n(req.body.compra) }));
	} catch (erro) {
		responderErro(res, erro);
	}
};

async function cartaoLiberado(req, res, id) {
	const cartao = n(id) > 0 ? await servico.comum.lerCartao(null, n(id)) : null;
	if (cartao && !(await filiais.liberada(req, cartao.filial))) {
		res.status(404).json({ message: 'Cartão corporativo não encontrado.' });
		return false;
	}
	return true;
}

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'compras')) return;
	try {
		const corpo = { ...(req.body || {}), origem: 'M' };
		if (!await cartaoLiberado(req, res, corpo.cartao)) return;
		const r = await servico.compras.lancar(corpo, await opcoesUsuario(req));
		await auditoria.registrar(req, { ...LOG, registroId: r.id, acao: 'I', depois: paraLog(r.depois), descricao: `Compra ${r.id} - ${r.depois.descricao}` });
		res.status(201).json({ ...r.depois, avisos: r.avisos, limite: r.limite });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'compras')) return;
	try {
		const atual = await lerVisivel(req, res, req.params.id);
		if (!atual) return;
		if (!await cartaoLiberado(req, res, (req.body || {}).cartao)) return;
		const { antes, depois } = await servico.compras.alterar(atual.id, req.body || {}, await opcoesUsuario(req));
		await auditoria.registrar(req, { ...LOG, registroId: atual.id, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: `Compra ${atual.id} - ${depois.descricao}` });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const ids = String(req.params.id).split(',').map((v) => n(helper.verificarDecodificarPk(v))).filter((x) => x > 0);
		const opcoes = await opcoesUsuario(req);
		const excluidas = await servico.compras.excluir(ids, { ...opcoes, visivel: (x) => filiais.liberada(req, x.filial) });
		for (const x of excluidas) await auditoria.registrar(req, { ...LOG, registroId: x.id, acao: 'E', antes: paraLog(x), descricao: `Compra ${x.id} - ${x.descricao}` });
		res.json({ message: `${excluidas.length} compra(s) excluída(s), com as parcelas no contas a pagar.` });
	} catch (erro) {
		responderErro(res, erro);
	}
};

// ---------- comprovantes ----------

module.exports.anexar = async function (req, res) {
	if (!await permitido(req, res, 'compras')) return;
	try {
		const x = await lerVisivel(req, res, req.params.id);
		if (!x) return;
		const a = await servico.compras.anexar(x.id, req.body || {}, { usuario: req.userId });
		const depois = await servico.compras.detalhe(null, x.id);
		await auditoria.registrar(req, { ...LOG, registroId: x.id, acao: 'A', antes: { comprovantes: x.anexos.map((y) => y.nome).join(', ') }, depois: { comprovantes: depois.anexos.map((y) => y.nome).join(', ') }, descricao: `Compra ${x.id}: comprovante ${a.nome} anexado` });
		res.status(201).json(a);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.comprovante = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const x = await lerVisivel(req, res, req.params.id);
		if (!x) return;
		const a = await servico.compras.lerAnexo(x.id, n(req.params.anexo));
		if (!a) return res.status(404).json({ message: 'Comprovante não encontrado.' });
		res.setHeader('Content-Type', a.mime);
		res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(a.nome)}"`);
		res.send(Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo || ''));
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.removerComprovante = async function (req, res) {
	if (!await permitido(req, res, 'compras')) return;
	try {
		const x = await lerVisivel(req, res, req.params.id);
		if (!x) return;
		const a = await servico.compras.removerAnexo(x.id, n(req.params.anexo));
		await auditoria.registrar(req, { ...LOG, registroId: x.id, acao: 'A', antes: { comprovantes: x.anexos.map((y) => y.nome).join(', ') }, depois: { comprovantes: x.anexos.filter((y) => y.id !== a.id).map((y) => y.nome).join(', ') }, descricao: `Compra ${x.id}: comprovante ${a.nome} removido` });
		res.json({ message: 'Comprovante removido.' });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.capturarSeVenceu = capturarSeVenceu;
