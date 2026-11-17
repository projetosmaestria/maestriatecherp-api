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
const compras = require('./cartao_compra');

/*
 * Financeiro > Cartões corporativos > Faturas.
 *
 *   GET    /cartao_corporativo/faturas                       listagem (texto, cartao, situacao, vencimento_inicial/final, avancado...)
 *   GET    /cartao_corporativo/faturas/filtros               catálogo do filtro avançado
 *   GET    /cartao_corporativo/faturas/:id                   fatura com itens, totais, título e o que pode ser feito
 *   GET    /cartao_corporativo/faturas/:id/resumo            prévia (mesma leitura)
 *   POST   /cartao_corporativo/faturas/:id/fechar            fecha e gera o título da fatura (1035.07)
 *   POST   /cartao_corporativo/faturas/:id/reabrir           reabre sem pagamento (1035.07)
 *   POST   /cartao_corporativo/faturas/:id/itens             lança encargo, tarifa ou estorno/crédito (1035.07)
 *   DELETE /cartao_corporativo/faturas/:id/itens/:item       exclui o lançamento avulso (1035.07)
 *   POST   /cartao_corporativo/faturas/:id/pagar             paga total ou parcial (1035.08)
 *   POST   /cartao_corporativo/faturas/:id/estornar          estorna o pagamento (1035.08)
 *   GET    /cartao_corporativo/faturas/:id/conferencia       situação da conferência pelo arquivo (1035.01)
 *   POST   /cartao_corporativo/faturas/:id/conferencia       importa o arquivo OFX/CSV (1035.09)
 *   POST   /cartao_corporativo/faturas/:id/conferencia/lancar   lança o que veio só no arquivo (1035.09)
 *   POST   /cartao_corporativo/faturas/:id/conferencia/ignorar  ignora/volta linhas do arquivo (1035.09)
 */

const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements = {}) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const { permitido, responderErro } = base;
const SITUACOES = { aberta: 'Aberta', fechada: 'Fechada', parcial: 'Paga em parte', paga: 'Paga' };
const competenciaBr = servico.comum.competenciaBr;

const LOG = {
	tabela: 'cartao_fatura', entidade: 'Fatura do cartão corporativo',
	rotulos: { situacao: 'Situação', total: 'Total', titulo: 'Título da fatura', pago: 'Valor pago', data_pagamento: 'Data do pagamento', saldo_levado: 'Saldo levado', lancamento: 'Lançamento' },
};
const paraLog = (f) => f && ({
	situacao: SITUACOES[f.situacao] || f.situacao, total: f.total, titulo: f.titulo || '', pago: f.pago || 0,
	data_pagamento: (f.titulo_dados && f.titulo_dados.data_pagamento) || '', saldo_levado: f.saldo_levado || 0,
});
const nomeFatura = (f) => `Fatura ${competenciaBr(f.competencia)} - ${f.cartao_dados ? f.cartao_dados.descricao : `cartão ${f.cartao}`}`;

async function condicoes(req, q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`cc.DESCRICAO LIKE :t${i}`, `cc.FINAL LIKE :t${i}`, `f.COMPETENCIA LIKE :t${i}`];
		const mmaaaa = /^(\d{2})\/(\d{4})$/.exec(p);
		if (mmaaaa) { repl[`c${i}`] = `${mmaaaa[2]}-${mmaaaa[1]}`; ou.push(`f.COMPETENCIA = :c${i}`); }
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`f.ID = :n${i}`, `f.TITULO_ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (n(q.cartao) > 0) { where.push('f.CARTAO_ID = :cartao'); repl.cartao = n(q.cartao); }
	if (SITUACOES[q.situacao]) { where.push(`${filtros.SITUACAO_FATURA} = :situacao`); repl.situacao = q.situacao; }
	if (q.situacao === 'a_pagar') where.push(`${filtros.SITUACAO_FATURA} IN ('fechada')`);
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.vencimento_inicial || '')) { where.push('f.DATA_VENCIMENTO >= :vi'); repl.vi = q.vencimento_inicial; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.vencimento_final || '')) { where.push('f.DATA_VENCIMENTO <= :vf'); repl.vf = q.vencimento_final; }
	// Faturas futuras vazias (criadas pelas parcelas) não aparecem sem lançamento, a não ser que já estejam fechadas
	if (q.vazias !== '1') where.push(`(f.SITUACAO = 'F' OR EXISTS (SELECT 1 FROM ${FIN()}.cartao_fatura_item i WHERE i.FATURA_ID = f.ID) OR f.DATA_INICIO <= CURDATE())`);
	if (q.avancado) {
		const comp = compilar(q.avancado, filtros.camposFaturas(), { permitido: () => true });
		if (comp.sql) where.push(sqlComValores(comp, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND ') + (await filiais.condicao(req, 'cc.FILIAL')), repl };
}

const FROM = () => `FROM ${FIN()}.cartao_fatura f JOIN ${FIN()}.cartao_corporativo cc ON cc.ID = f.CARTAO_ID LEFT JOIN ${FIN()}.ct_pagar tp ON tp.CODIGO = f.TITULO_ID`;
const ORDENACOES = () => ({
	codigo: 'f.ID', competencia: 'f.COMPETENCIA', fechamento: 'f.DATA_FECHAMENTO', vencimento: 'f.DATA_VENCIMENTO', total: 'total', pago: 'pago',
	saldo_levado: 'f.SALDO_LEVADO', situacao: 'situacao',
});

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		await compras.capturarSeVenceu();
		const q = req.query;
		const cond = await condicoes(req, q);
		const [contagem] = await consultar(`SELECT COUNT(*) AS total ${FROM()} WHERE ${cond.where}`, cond.repl);
		const total = n(contagem.total);
		if (q.somente_total === '1') return res.json({ total });
		const catalogo = filtros.colunasFaturas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		let ordem = "FIELD(situacao, 'fechada', 'aberta', 'parcial', 'paga'), f.DATA_VENCIMENTO DESC, f.ID DESC";
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const dir = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES()[pedida.campo]) ordem = `${ORDENACOES()[pedida.campo]} ${dir}, f.ID ${dir}`;
			else if (pedida && extras.includes(pedida.campo)) ordem = `col_${pedida.campo} ${dir}, f.ID ${dir}`;
		} catch (e) { /* padrão */ }
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
		const linhas = await consultar(`SELECT f.ID AS id, f.CARTAO_ID AS cartao, CONCAT(TRIM(cc.DESCRICAO), IF(TRIM(cc.FINAL) <> '', CONCAT(' • ', TRIM(cc.FINAL)), '')) AS cartao_nome,
				f.COMPETENCIA AS competencia, DATE_FORMAT(f.DATA_INICIO, '%Y-%m-%d') AS inicio, DATE_FORMAT(f.DATA_FECHAMENTO, '%Y-%m-%d') AS fechamento,
				DATE_FORMAT(f.DATA_VENCIMENTO, '%Y-%m-%d') AS vencimento, ${filtros.SITUACAO_FATURA} AS situacao, ${filtros.TOTAL_FATURA()} AS total,
				IFNULL(tp.VALOR_PAGO, 0) AS pago, f.SALDO_LEVADO AS saldo_levado, f.TITULO_ID AS titulo
				${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM()} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);
		res.json({
			total,
			data: linhas.map((l) => ({ ...l, total: r2(l.total), pago: r2(l.pago), saldo_levado: r2(l.saldo_levado), situacao_nome: SITUACOES[l.situacao] || l.situacao })),
		});
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.filtros = filtros.catalogo('faturas');

/** Fatura visível (filial do cartão) ou 404; sem 1035.10, os itens mostrados são só os do portador. */
async function lerVisivel(req, res, id) {
	const escopo = await base.escopoPortador(req);
	const f = await servico.faturas.detalhe(null, n(helper.verificarDecodificarPk(id)), { soPortadores: escopo });
	if (!f || !f.cartao_dados || !(await filiais.liberada(req, f.cartao_dados.filial))) {
		res.status(404).json({ message: 'Fatura não encontrada.' });
		return null;
	}
	return { ...f, itens_restritos: !!escopo };
}

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const f = await lerVisivel(req, res, req.params.id);
		if (!f) return;
		res.json({ ...f, situacao_nome: SITUACOES[f.situacao] || f.situacao });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.resumo = module.exports.read;

const opcoesVisivel = (req) => ({ visivel: base.visivel(req), usuario: req.userId });

async function registrar(req, faturaId, antes, depois, descricao) {
	await auditoria.registrar(req, { ...LOG, registroId: faturaId, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao });
}

module.exports.fechar = async function (req, res) {
	if (!await permitido(req, res, 'fechar')) return;
	try {
		const id = n(helper.verificarDecodificarPk(req.params.id));
		const r = await servico.faturas.fechar(id, opcoesVisivel(req));
		await registrar(req, id, r.antes, r.depois, `${nomeFatura(r.depois)}: fechada${r.titulo ? ` (título ${r.titulo})` : ''}`);
		res.json({ ...r.depois, avisos: r.avisos });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.reabrir = async function (req, res) {
	if (!await permitido(req, res, 'fechar')) return;
	try {
		const id = n(helper.verificarDecodificarPk(req.params.id));
		const r = await servico.faturas.reabrir(id, opcoesVisivel(req));
		await registrar(req, id, r.antes, r.depois, `${nomeFatura(r.depois)}: reaberta`);
		res.json(r.depois);
	} catch (erro) {
		responderErro(res, erro);
	}
};

const textoItem = (x) => `${servico.faturas.NOMES_TIPO[x.tipo] || x.tipo}: ${x.descricao} (R$ ${Number(x.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`;

module.exports.lancarItem = async function (req, res) {
	if (!await permitido(req, res, 'fechar')) return;
	try {
		const id = n(helper.verificarDecodificarPk(req.params.id));
		const r = await servico.faturas.lancarAvulso(id, req.body || {}, opcoesVisivel(req));
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: { lancamento: '' }, depois: { lancamento: textoItem(r) }, descricao: `Fatura ${id}: lançamento incluído${r.titulo ? ` (título ${r.titulo})` : ''}` });
		res.status(201).json(r);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.excluirItem = async function (req, res) {
	if (!await permitido(req, res, 'fechar')) return;
	try {
		const id = n(helper.verificarDecodificarPk(req.params.id));
		const x = await servico.faturas.excluirAvulso(id, n(req.params.item), opcoesVisivel(req));
		await auditoria.registrar(req, { ...LOG, registroId: id, acao: 'A', antes: { lancamento: textoItem(x) }, depois: { lancamento: '' }, descricao: `Fatura ${id}: lançamento excluído` });
		res.json({ message: 'Lançamento excluído da fatura.' });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.pagar = async function (req, res) {
	if (!await permitido(req, res, 'pagar')) return;
	try {
		const id = n(helper.verificarDecodificarPk(req.params.id));
		const r = await servico.faturas.pagar(id, req.body || {}, opcoesVisivel(req));
		const p = r.pagamento;
		await registrar(req, id, r.antes, r.depois, `${nomeFatura(r.depois)}: pagamento de R$ ${p.depois.valor_pago.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} na conta ${p.conta.nome}${p.parcial ? ` (parcial; saldo de R$ ${p.parcial.restante.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} para a fatura ${competenciaBr(p.fatura_seguinte.competencia)})` : ''}${p.antecipado ? ' - antecipado' : ''}`);
		res.json({ ...r.depois, pagamento: p });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.estornar = async function (req, res) {
	if (!await permitido(req, res, 'pagar')) return;
	try {
		const id = n(helper.verificarDecodificarPk(req.params.id));
		const r = await servico.faturas.estornar(id, opcoesVisivel(req));
		await registrar(req, id, r.antes, r.depois, `${nomeFatura(r.depois)}: pagamento estornado`);
		res.json(r.depois);
	} catch (erro) {
		responderErro(res, erro);
	}
};

// ---------- conferência pelo arquivo da fatura ----------

module.exports.conferencia = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const f = await lerVisivel(req, res, req.params.id);
		if (!f) return;
		res.json(await servico.conferencia.situacao(f.id, { soPortadores: await base.escopoPortador(req) }));
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.importar = async function (req, res) {
	if (!await permitido(req, res, 'conferir')) return;
	try {
		const f = await lerVisivel(req, res, req.params.id);
		if (!f) return;
		const b = req.body || {};
		const r = await servico.conferencia.importar(f.id, { nome: b.nome, conteudo: b.conteudo, base64: b.base64 !== false, inverter: b.inverter === true || b.inverter === 'S' }, { usuario: req.userId });
		await auditoria.registrar(req, { ...LOG, registroId: f.id, acao: 'A', antes: { lancamento: '' }, depois: { lancamento: `Arquivo ${b.nome || ''} importado (${r.conferencia.linhas} linhas)` }, descricao: `${nomeFatura(f)}: conferência pelo arquivo do banco` });
		res.status(201).json(r);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.lancarDoArquivo = async function (req, res) {
	if (!await permitido(req, res, 'conferir')) return;
	if (!await permitido(req, res, 'fechar')) return;
	try {
		const f = await lerVisivel(req, res, req.params.id);
		if (!f) return;
		const r = await servico.conferencia.lancar(f.id, (req.body || {}).lancamentos, opcoesVisivel(req));
		for (const x of r.feitos) {
			await auditoria.registrar(req, { ...LOG, registroId: f.id, acao: 'A', antes: { lancamento: '' }, depois: { lancamento: textoItem(x) }, descricao: `${nomeFatura(f)}: lançado pela conferência do arquivo` });
		}
		res.status(r.feitos.length ? 201 : 422).json({ ...r, message: r.feitos.length ? `${r.feitos.length} lançamento(s) incluído(s) na fatura.` : 'Nada foi lançado.' });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.ignorar = async function (req, res) {
	if (!await permitido(req, res, 'conferir')) return;
	try {
		const f = await lerVisivel(req, res, req.params.id);
		if (!f) return;
		const b = req.body || {};
		res.json(await servico.conferencia.ignorar(f.id, b.linhas, b.ignorar !== false));
	} catch (erro) {
		responderErro(res, erro);
	}
};
