const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const parametrosCliente = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const baixa = require('../../services/financeiro/baixa');
const filtros = require('./credito_cliente_filtros');

/*
 * Financeiro > Créditos de clientes (TForm_CreditoCliente do desktop): extrato dos lançamentos de crédito e débito
 * dos clientes (financeiro.cred_clie) com o saldo, e os lançamentos manuais. Toda gravação passa pelo serviço único de
 * baixa (services/financeiro/baixa/credito.js), que acerta o saldo do cliente (publico.cad_clie.CREDITO) junto.
 *
 *   GET    /credito_cliente               listagem + resumo de saldos (123.01)
 *   GET    /credito_cliente/filtros       catálogo do filtro avançado
 *   GET    /credito_cliente/cliente/:id   saldo do cliente (gravado e pela soma dos lançamentos) e o cliente padrão
 *   GET    /credito_cliente/:id           lançamento com o cliente e onde foi gerado/usado (123.01)
 *   POST   /credito_cliente               novo lançamento manual (123.02)
 *   PUT    /credito_cliente/:id           histórico e característica (123.03)
 *   DELETE /credito_cliente/:ids          exclusão de lançamentos manuais, tudo ou nada (123.04)
 *   POST   /credito_cliente/recalcular/:cliente  recalcula o saldo do cliente pelos lançamentos (132.01)
 */

const PERMISSOES = {
	consultar: ['123.01', 'Consultar (123.01)', 'consultar'],
	novo: ['123.02', 'Novo (123.02)', 'lançar'],
	alterar: ['123.03', 'Alterar (123.03)', 'alterar'],
	excluir: ['123.04', 'Excluir (123.04)', 'excluir'],
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de créditos/débitos &gt; 123 - Clientes';
const CAMINHO_RECALCULO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Utilitários &gt; 132 - Recalcular créditos dos clientes';

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

const LOG = {
	tabela: 'cred_clie', entidade: 'Crédito de cliente',
	rotulos: { cliente: 'Cliente', tipo: 'Tipo', valor: 'Valor', data: 'Data', historico: 'Histórico', caracteristica: 'Característica' },
};
const LOG_CLIENTE = { tabela: 'cad_clie', entidade: 'Cliente', rotulos: { credito: 'Saldo de crédito', liberado: 'Crédito liberado' } };
const TIPO_TXT = { C: 'Crédito', D: 'Débito' };
const CARAC_TXT = { N: 'Normal', E: 'Especial' };

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao} créditos de clientes.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao}</small>` });
	return false;
}

function responderErro(res, erro) {
	if (erro instanceof baixa.ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: erro.detalhes || [erro.message] });
	console.log(erro);
	return res.status(500).json({ message: 'Não foi possível concluir a operação com os créditos de clientes.' });
}

const paraLog = (l, nomeCliente = '') => l && ({
	cliente: nomeCliente ? `${l.cliente} - ${nomeCliente}` : l.cliente, tipo: TIPO_TXT[l.tipo] || l.tipo, valor: l.valor, data: l.data,
	historico: l.historico, caracteristica: CARAC_TXT[l.caracteristica] || l.caracteristica,
});
const rotulo = (l) => `Lançamento ${l.codigo} - cliente ${l.cliente} - ${TIPO_TXT[l.tipo] || ''} de ${l.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;

/*
 * Condições da listagem. `semPeriodo` monta as mesmas condições sem as datas (saldo anterior e saldo final).
 * Busca por texto: cada palavra no histórico, no nome, no apelido ou no CPF/CNPJ do cliente; número também no código
 * do lançamento, no código do cliente e no valor.
 */
function condicoes(q, { semPeriodo = false } = {}) {
	const where = ['cr.CODIGO > 0'];
	const repl = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`${filtros.HISTORICO} LIKE :t${i}`, `cl.NOME LIKE :t${i}`, `cl.APELIDO LIKE :t${i}`, `cl.CPF LIKE :t${i}`];
		const numero = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(numero)) {
			repl[`n${i}`] = Number(numero);
			ou.push(`cr.VALOR = :n${i}`);
			if (/^\d+$/.test(numero)) ou.push(`cr.CODIGO = :n${i}`, `cr.CLIENTE = :n${i}`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	const cliente = Number(helper.verificarDecodificarPk(q.cliente)) || 0;
	if (cliente > 0) { where.push('cr.CLIENTE = :cliente'); repl.cliente = cliente; }
	if (['C', 'D'].includes(q.tipo)) { where.push('cr.CREDITO_DEBITO = :tipo'); repl.tipo = q.tipo; }
	if (['N', 'E'].includes(q.caracteristica)) { where.push('cr.CARAC_CREDITO = :carac'); repl.carac = q.caracteristica; }
	let vinculos = false;
	if (['manual', 'baixa', 'nota'].includes(q.origem)) { where.push(`${filtros.ORIGEM} = :origem`); repl.origem = q.origem; vinculos = true; }
	if (!semPeriodo) {
		if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_inicial || '')) { where.push('cr.DATA >= :ini'); repl.ini = q.data_inicial; }
		if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_final || '')) { where.push('cr.DATA <= :fim'); repl.fim = q.data_final; }
	}
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtros.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
		if (/"campo"\s*:\s*"origem"/.test(String(q.avancado))) vinculos = true;
	}
	return { where: where.join(' AND '), repl, vinculos };
}

// Com `vinculos`, junta a tabela derivada dos lançamentos usados/gerados em baixa (para filtrar ou ordenar pela origem)
// Sem `cliente`, o cadastro do cliente fica de fora (contagens e somas sem filtro por campo do cliente são bem mais rápidas)
const FROM = (vinculos = false, cliente = true) => `FROM ${FIN()}.cred_clie cr ${cliente ? `LEFT JOIN ${PUB()}.cad_clie cl ON cl.CODIGO = cr.CLIENTE` : ''} ${vinculos ? filtros.JUNCAO_VINCULOS() : ''}`;
const usaCliente = (where) => /\bcl\./.test(where);

/** Lançamentos com vínculo de baixa entre os informados (lista grande: lê todos os vínculos de uma vez). */
async function comBaixa(ids) {
	if (!ids.length) return new Set();
	const sql = (filtro) => `SELECT CREDITO AS c FROM ${FIN()}.contas_cred WHERE PAGAR_RECEB = 'R' ${filtro}
		UNION SELECT CREDITO FROM ${FIN()}.caixas_cred WHERE PAGAR_RECEB = 'R' ${filtro}`;
	const linhas = ids.length > 2000 ? await consultar(sql('')) : await consultar(sql('AND CREDITO IN (:ids)'), { ids });
	return new Set(linhas.map((l) => Number(l.c)));
}

/**
 * Saldo do cliente logo depois de cada lançamento: soma corrida de todos os lançamentos do cliente na ordem de data e
 * código, numa consulta só para os clientes das linhas (em vez de uma subconsulta por linha).
 */
async function saldosApos(linhas) {
	const clientes = [...new Set(linhas.map((l) => Number(l.cliente)))];
	if (!clientes.length) return new Map();
	const todos = await consultar(`SELECT CODIGO AS codigo, CLIENTE AS cliente, CREDITO_DEBITO AS tipo, VALOR AS valor FROM ${FIN()}.cred_clie
		WHERE CLIENTE IN (:clientes) ORDER BY CLIENTE, DATA, CODIGO`, { clientes });
	const mapa = new Map();
	let atual = null, saldo = 0;
	for (const l of todos) {
		if (l.cliente !== atual) { atual = l.cliente; saldo = 0; }
		saldo = r2(saldo + (l.tipo === 'C' ? 1 : -1) * Number(l.valor));
		mapa.set(Number(l.codigo), saldo);
	}
	return mapa;
}
const SOMAS = `IFNULL(SUM(IF(cr.CREDITO_DEBITO = 'C', cr.VALOR, 0)), 0) AS creditos, IFNULL(SUM(IF(cr.CREDITO_DEBITO = 'D', cr.VALOR, 0)), 0) AS debitos`;

const ORDENACOES = {
	codigo: 'cr.CODIGO', data: 'cr.DATA', cliente: filtros.NOME, credito: "IF(cr.CREDITO_DEBITO = 'C', cr.VALOR, 0)",
	debito: "IF(cr.CREDITO_DEBITO = 'D', cr.VALOR, 0)", valor: 'cr.VALOR', caracteristica: 'cr.CARAC_CREDITO', origem: filtros.ORIGEM,
};

/** Saldos do resumo: anterior ao período, créditos e débitos do período e o saldo ao fim (com os mesmos filtros). */
async function resumo(q, periodo) {
	const r = { creditos: r2(periodo.creditos), debitos: r2(periodo.debitos), anterior: 0 };
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_inicial || '')) {
		const base = condicoes(q, { semPeriodo: true });
		const [ant] = await consultar(`SELECT ${SOMAS} ${FROM(base.vinculos, usaCliente(base.where))} WHERE ${base.where} AND cr.DATA < :antes`, { ...base.repl, antes: q.data_inicial });
		r.anterior = r2(ant.creditos - ant.debitos);
	}
	r.periodo = r2(r.creditos - r.debitos);
	r.final = r2(r.anterior + r.periodo);
	return r;
}

module.exports.index = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const q = req.query;
		let cond;
		try {
			cond = condicoes(q);
		} catch (erro) {
			if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
			throw erro;
		}
		// Contagem e somas do período numa consulta só
		const comSomas = q.somente_total !== '1' && q.sem_resumo !== '1';
		const [contagem] = await consultar(`SELECT COUNT(*) AS total ${comSomas ? `, ${SOMAS}` : ''} ${FROM(cond.vinculos, usaCliente(cond.where))} WHERE ${cond.where}`, cond.repl);
		const total = Number(contagem.total);
		if (q.somente_total === '1') return res.json({ total });

		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql);
		let ordem = 'cr.DATA DESC, cr.CODIGO DESC';
		let vinculos = cond.vinculos;
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
			if (pedida && ORDENACOES[pedida.campo]) {
				ordem = `${ORDENACOES[pedida.campo]} ${direcao}, cr.CODIGO ${direcao}`;
				if (pedida.campo === 'origem') vinculos = true;
			} else if (pedida && extras.includes(pedida.campo)) ordem = `col_${pedida.campo} ${direcao}, cr.CODIGO ${direcao}`;
		} catch (e) { /* ordem inválida: usa a padrão */ }
		const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
		const pagina = limit > 0 ? `LIMIT ${limit} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';

		const linhas = await consultar(`SELECT cr.CODIGO AS codigo, DATE_FORMAT(cr.DATA, '%Y-%m-%d') AS data, cr.CLIENTE AS cliente,
			${filtros.NOME} AS cliente_nome, NULLIF(TRIM(cl.APELIDO), '') AS cliente_apelido, cr.CREDITO_DEBITO AS tipo, cr.VALOR AS valor,
			IF(cr.CREDITO_DEBITO = 'C', cr.VALOR, 0) AS credito, IF(cr.CREDITO_DEBITO = 'D', cr.VALOR, 0) AS debito,
			cr.CARAC_CREDITO AS caracteristica, ${filtros.HISTORICO} AS historico, cr.NOTA_ID AS nota_id
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM(vinculos)} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);

		// Origem e saldo do cliente das linhas devolvidas, calculados à parte (ver comBaixa e saldosApos)
		const baixas = await comBaixa(linhas.filter((l) => !(l.nota_id > 0)).map((l) => Number(l.codigo)));
		const saldos = pedidas.includes('saldo_apos') ? await saldosApos(linhas) : null;
		const data = linhas.map((l) => ({
			...l, valor: r2(l.valor), credito: r2(l.credito), debito: r2(l.debito), historico: l.historico || '',
			origem: l.nota_id > 0 ? 'nota' : baixas.has(Number(l.codigo)) ? 'baixa' : 'manual',
			...(saldos ? { saldo_apos: saldos.get(Number(l.codigo)) ?? null } : {}),
			...Object.fromEntries(extras.filter((c) => catalogo[c].tipo === 'moeda').map((c) => [`col_${c}`, l[`col_${c}`] === null ? null : r2(l[`col_${c}`])])),
		}));
		res.json({ total, data, resumo: comSomas ? await resumo(q, contagem) : undefined });
	} catch (erro) {
		responderErro(res, erro);
	}
};

/** GET /credito_cliente/filtros */
module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** Cliente com o saldo gravado, o saldo pela soma dos lançamentos e o liberado. */
async function saldoCliente(codigo) {
	const [c] = await consultar(`SELECT cl.CODIGO AS codigo, ${filtros.NOME} AS nome, NULLIF(TRIM(cl.APELIDO), '') AS apelido, NULLIF(TRIM(cl.CPF), '') AS documento,
		NULLIF(CONCAT_WS('/', NULLIF(TRIM(cl.CIDADE), ''), NULLIF(TRIM(cl.ESTADO), '')), '') AS cidade, IF(cl.ATIVO = 'N', 'N', 'S') AS ativo,
		IFNULL(cl.CREDITO, 0) AS saldo, IFNULL(cl.CRED_LIBERADO, 0) AS liberado,
		(SELECT IFNULL(SUM(IF(z.CREDITO_DEBITO = 'C', z.VALOR, -z.VALOR)), 0) FROM ${FIN()}.cred_clie z WHERE z.CLIENTE = cl.CODIGO) AS saldo_lancamentos,
		(SELECT COUNT(*) FROM ${FIN()}.cred_clie z WHERE z.CLIENTE = cl.CODIGO) AS lancamentos
		FROM ${PUB()}.cad_clie cl WHERE cl.CODIGO = :codigo`, { codigo });
	if (!c) return null;
	const saldo = r2(c.saldo), soma = r2(c.saldo_lancamentos);
	return { ...c, saldo, liberado: r2(c.liberado), saldo_lancamentos: soma, lancamentos: Number(c.lancamentos), diferenca: r2(saldo - soma) };
}

/** GET /credito_cliente/cliente/:id — saldo do cliente; sem cliente (0), só o cliente padrão da empresa. */
module.exports.cliente = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		// Cliente padrão do Novo, como o desktop (empresas.CLIENTE_PADRAO da empresa do login)
		const empresa = await parametrosCliente.empresaDoLogin().catch(() => ({}));
		const padrao = Number((empresa || {}).CLIENTE_PADRAO) || 0;
		if (!codigo) return res.json({ cliente_padrao: padrao ? await saldoCliente(padrao) : null });
		const c = await saldoCliente(codigo);
		if (!c) return res.status(404).json({ message: 'Cliente não encontrado.' });
		res.json(c);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [l] = await baixa.credito.lancamentos(null, [codigo]);
		if (!l) return res.status(404).json({ message: 'Lançamento de crédito não encontrado.' });
		const uso = (await baixa.credito.usos(null, [codigo])).get(l.codigo);
		const motivo = baixa.credito.motivoVinculo(uso);
		const origem = uso.nota ? 'nota' : uso.baixas.length ? 'baixa' : 'manual';
		res.json({ ...l, origem, nota: uso.nota, baixas: uso.baixas, pode_excluir: !motivo, motivo_bloqueio: motivo, cliente_dados: await saldoCliente(l.cliente) });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	try {
		const b = req.body || {};
		// antecipacao_pedido = S: crédito de antecipação do pedido `orcamento` (nota de débito da Reforma Tributária)
		const antecipacao = String(b.antecipacao_pedido || '').toUpperCase() === 'S' ? { orcamento: Number(b.orcamento) || 0 } : null;
		const { lancamento, antes, depois, pedido, nota_debito: notaDebito } = await baixa.credito.lancarManual({
			cliente: helper.verificarDecodificarPk(b.cliente), tipo: b.tipo, valor: b.valor, historico: b.historico, caracteristica: b.caracteristica || 'N', antecipacao,
		}, null, { usuario: req.userId, req });
		await auditoria.registrar(req, { ...LOG, registroId: lancamento.codigo, acao: 'I', depois: paraLog(lancamento, antes.nome), descricao: `${rotulo(lancamento)}${pedido ? `; antecipação do pedido ${pedido}` : ''}` });
		res.status(201).json({ ...lancamento, saldo_anterior: antes.credito, saldo_atual: depois.credito, pedido: pedido || null, nota_debito: notaDebito || null });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const b = req.body || {};
		const { antes, depois } = await baixa.credito.alterarManual(codigo, { historico: b.historico, caracteristica: b.caracteristica });
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: rotulo(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.delete = async function (req, res) {
	if (!await permitido(req, res, 'excluir')) return;
	try {
		const codigos = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter((n) => n > 0);
		const excluidos = await baixa.credito.excluirManual(codigos, null, { req });
		for (const l of excluidos) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: paraLog(l), descricao: rotulo(l) });
		res.json({ message: `${excluidos.length} lançamento(s) de crédito excluído(s). O saldo do cliente foi ajustado.` });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.recalcular = async function (req, res) {
	if (!await helper.verificarPermissao('132.01', req.userId)) {
		return res.status(403).json({ message: `Você não tem permissão para recalcular o crédito dos clientes.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_RECALCULO} &gt; Marcar Acessar (132.01)</small>` });
	}
	try {
		const cliente = Number(helper.verificarDecodificarPk(req.params.cliente)) || 0;
		const { antes, depois } = await baixa.credito.recalcular(cliente);
		const valores = (c) => ({ credito: c.credito, liberado: c.liberado });
		await auditoria.registrar(req, { ...LOG_CLIENTE, registroId: depois.codigo, acao: 'A', antes: valores(antes), depois: valores(depois), descricao: `${depois.codigo} - ${depois.nome}: crédito recalculado pelos lançamentos` });
		res.json({ cliente: depois.codigo, saldo_anterior: antes.credito, saldo: depois.credito, liberado: depois.liberado, alterado: antes.credito !== depois.credito || antes.liberado !== depois.liberado });
	} catch (erro) {
		responderErro(res, erro);
	}
};
