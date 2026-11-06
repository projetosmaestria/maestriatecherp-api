const { QueryTypes } = require('sequelize');
const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const baixa = require('../../services/financeiro/baixa');
const filtros = require('./credito_fornecedor_filtros');

/*
 * Financeiro > Fornecedores > Créditos de fornecedores (TForm_CreditosFornec do desktop): extrato dos lançamentos de
 * crédito e débito dos fornecedores (financeiro.cred_forn) com o saldo, e os lançamentos manuais. Toda gravação passa
 * pelo serviço único de baixa (services/financeiro/baixa/credito_fornecedor.js), que acerta o saldo do fornecedor
 * (publico.cad_forn.CREDITO) junto.
 *
 *   GET    /credito_fornecedor                  listagem + resumo de saldos (111.01)
 *   GET    /credito_fornecedor/filtros          catálogo do filtro avançado
 *   GET    /credito_fornecedor/fornecedor/:id   saldo do fornecedor (gravado e pela soma dos lançamentos)
 *   GET    /credito_fornecedor/:id              lançamento com o fornecedor e as baixas que o geraram/usaram (111.01)
 *   POST   /credito_fornecedor                  novo lançamento manual (111.02)
 *   PUT    /credito_fornecedor/:id              histórico (111.03)
 *   DELETE /credito_fornecedor/:ids             exclusão, tudo ou nada (111.04)
 *   POST   /credito_fornecedor/recalcular/:fornecedor  recalcula o saldo do fornecedor pelos lançamentos (133.01)
 */

const PERMISSOES = {
	consultar: ['111.01', 'Consultar (111.01)', 'consultar'],
	novo: ['111.02', 'Novo (111.02)', 'lançar'],
	alterar: ['111.03', 'Alterar (111.03)', 'alterar'],
	excluir: ['111.04', 'Excluir (111.04)', 'excluir'],
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Movimentação &gt; Movimento de créditos/débitos &gt; 111 - Fornecedores';
const CAMINHO_RECALCULO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Utilitários &gt; 133 - Recalcular créditos dos fornecedores';

const FIN = () => bancoEmpresa.banco('financeiro');
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}) => db_financeiro.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const credito = baixa.creditoFornecedor;

const LOG = {
	tabela: 'cred_forn', entidade: 'Crédito de fornecedor',
	rotulos: { fornecedor: 'Fornecedor', tipo: 'Tipo', valor: 'Valor', data: 'Data', historico: 'Histórico' },
};
const LOG_FORNECEDOR = { tabela: 'cad_forn', entidade: 'Fornecedor', rotulos: { credito: 'Saldo de crédito' } };
const TIPO_TXT = { C: 'Crédito', D: 'Débito' };

async function permitido(req, res, chave) {
	const [codigo, funcao, acao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao} créditos de fornecedores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao}</small>` });
	return false;
}

function responderErro(res, erro) {
	if (erro instanceof baixa.ErroBaixa) return res.status(erro.status).json({ message: erro.message, erros: erro.detalhes || [erro.message] });
	console.log(erro);
	return res.status(500).json({ message: 'Não foi possível concluir a operação com os créditos de fornecedores.' });
}

const paraLog = (l, nomeFornecedor = '') => l && ({
	fornecedor: nomeFornecedor ? `${l.fornecedor} - ${nomeFornecedor}` : l.fornecedor, tipo: TIPO_TXT[l.tipo] || l.tipo, valor: l.valor, data: l.data,
	historico: l.historico,
});
const rotulo = (l) => `Lançamento ${l.codigo} - fornecedor ${l.fornecedor} - ${TIPO_TXT[l.tipo] || ''} de ${l.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;

/*
 * Condições da listagem. `semPeriodo` monta as mesmas condições sem as datas (saldo anterior e saldo final).
 * Busca por texto: cada palavra no histórico, na razão social, no nome fantasia ou no CNPJ/CPF do fornecedor; número
 * também no código do lançamento, no código do fornecedor e no valor. Valor de/até como os campos do desktop.
 */
function condicoes(q, { semPeriodo = false } = {}) {
	const where = ['cr.CODIGO > 0'];
	const repl = {};
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
	palavras.forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`${filtros.HISTORICO} LIKE :t${i}`, `fo.RAZAO_SOCIAL LIKE :t${i}`, `fo.NOME_FANTASIA LIKE :t${i}`, `fo.CNPJ LIKE :t${i}`];
		const numero = p.replace(/\./g, '').replace(',', '.');
		if (/^\d+(\.\d{1,2})?$/.test(numero)) {
			repl[`n${i}`] = Number(numero);
			ou.push(`cr.VALOR = :n${i}`);
			if (/^\d+$/.test(numero)) ou.push(`cr.CODIGO = :n${i}`, `cr.FORNECEDOR = :n${i}`);
		}
		where.push(`(${ou.join(' OR ')})`);
	});
	const fornecedor = Number(helper.verificarDecodificarPk(q.fornecedor)) || 0;
	if (fornecedor > 0) { where.push('cr.FORNECEDOR = :fornecedor'); repl.fornecedor = fornecedor; }
	if (['C', 'D'].includes(q.tipo)) { where.push('cr.CREDITO_DEBITO = :tipo'); repl.tipo = q.tipo; }
	const valorMin = Number(String(q.valor_inicial ?? '').replace(',', '.'));
	const valorMax = Number(String(q.valor_final ?? '').replace(',', '.'));
	if (valorMin > 0) { where.push('cr.VALOR >= :vmin'); repl.vmin = valorMin; }
	if (valorMax > 0) { where.push('cr.VALOR <= :vmax'); repl.vmax = valorMax; }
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
// Sem `fornecedor`, o cadastro do fornecedor fica de fora (contagens e somas sem filtro por campo dele são mais rápidas)
const FROM = (vinculos = false, fornecedor = true) => `FROM ${FIN()}.cred_forn cr ${fornecedor ? `LEFT JOIN ${PUB()}.cad_forn fo ON fo.CODIGO = cr.FORNECEDOR` : ''} ${vinculos ? filtros.JUNCAO_VINCULOS() : ''}`;
const usaFornecedor = (where) => /\bfo\./.test(where);

/** Lançamentos com vínculo de baixa de pagamento entre os informados. */
async function comBaixa(ids) {
	if (!ids.length) return new Set();
	const sql = (filtro) => `SELECT CREDITO AS c FROM ${FIN()}.contas_cred WHERE PAGAR_RECEB = 'P' ${filtro}
		UNION SELECT CREDITO FROM ${FIN()}.caixas_cred WHERE PAGAR_RECEB = 'P' ${filtro}`;
	const linhas = ids.length > 2000 ? await consultar(sql('')) : await consultar(sql('AND CREDITO IN (:ids)'), { ids });
	return new Set(linhas.map((l) => Number(l.c)));
}

/** Saldo do fornecedor logo depois de cada lançamento: soma corrida na ordem de data e código (uma consulta só). */
async function saldosApos(linhas) {
	const fornecedores = [...new Set(linhas.map((l) => Number(l.fornecedor)))];
	if (!fornecedores.length) return new Map();
	const todos = await consultar(`SELECT CODIGO AS codigo, FORNECEDOR AS fornecedor, CREDITO_DEBITO AS tipo, VALOR AS valor FROM ${FIN()}.cred_forn
		WHERE FORNECEDOR IN (:fornecedores) ORDER BY FORNECEDOR, DATA, CODIGO`, { fornecedores });
	const mapa = new Map();
	let atual = null, saldo = 0;
	for (const l of todos) {
		if (l.fornecedor !== atual) { atual = l.fornecedor; saldo = 0; }
		saldo = r2(saldo + (l.tipo === 'C' ? 1 : -1) * Number(l.valor));
		mapa.set(Number(l.codigo), saldo);
	}
	return mapa;
}

/** Símbolo e descrição das moedas dos lançamentos feitos em outra moeda (raros: só no desktop). */
async function moedas(ids) {
	const lista = [...new Set(ids.filter((n) => Number(n) > 0))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT ID AS id, TRIM(SIMBOLO) AS simbolo, TRIM(DESCRICAO) AS descricao FROM ${PRI()}.moedas WHERE ID IN (:lista)`, { lista }).catch(() => []);
	return new Map(linhas.map((m) => [Number(m.id), m]));
}
const textoMoeda = (l, mapa) => {
	if (!(Number(l.moeda_id) > 0)) return null;
	const m = mapa.get(Number(l.moeda_id));
	const indice = Number(l.indice_moeda) || 0;
	return { id: Number(l.moeda_id), simbolo: m ? m.simbolo : `Moeda ${l.moeda_id}`, descricao: m ? m.descricao : '', indice, valor_moeda: indice > 0 ? r2(l.valor / indice) : null };
};

const SOMAS = `IFNULL(SUM(IF(cr.CREDITO_DEBITO = 'C', cr.VALOR, 0)), 0) AS creditos, IFNULL(SUM(IF(cr.CREDITO_DEBITO = 'D', cr.VALOR, 0)), 0) AS debitos`;

const ORDENACOES = {
	codigo: 'cr.CODIGO', data: 'cr.DATA', fornecedor: filtros.NOME, credito: "IF(cr.CREDITO_DEBITO = 'C', cr.VALOR, 0)",
	debito: "IF(cr.CREDITO_DEBITO = 'D', cr.VALOR, 0)", valor: 'cr.VALOR', origem: filtros.ORIGEM,
};

/** Saldos do resumo: anterior ao período, créditos e débitos do período e o saldo ao fim (com os mesmos filtros). */
async function resumo(q, periodo) {
	const r = { creditos: r2(periodo.creditos), debitos: r2(periodo.debitos), anterior: 0 };
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.data_inicial || '')) {
		const base = condicoes(q, { semPeriodo: true });
		const [ant] = await consultar(`SELECT ${SOMAS} ${FROM(base.vinculos, usaFornecedor(base.where))} WHERE ${base.where} AND cr.DATA < :antes`, { ...base.repl, antes: q.data_inicial });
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
		const [contagem] = await consultar(`SELECT COUNT(*) AS total ${comSomas ? `, ${SOMAS}` : ''} ${FROM(cond.vinculos, usaFornecedor(cond.where))} WHERE ${cond.where}`, cond.repl);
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

		const linhas = await consultar(`SELECT cr.CODIGO AS codigo, DATE_FORMAT(cr.DATA, '%Y-%m-%d') AS data, cr.FORNECEDOR AS fornecedor,
			${filtros.NOME} AS fornecedor_nome, NULLIF(TRIM(fo.NOME_FANTASIA), '') AS fornecedor_fantasia, cr.CREDITO_DEBITO AS tipo, cr.VALOR AS valor,
			IF(cr.CREDITO_DEBITO = 'C', cr.VALOR, 0) AS credito, IF(cr.CREDITO_DEBITO = 'D', cr.VALOR, 0) AS debito,
			${filtros.HISTORICO} AS historico, cr.MOEDA_ID AS moeda_id, cr.INDICE_MOEDA AS indice_moeda
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
			${FROM(vinculos)} WHERE ${cond.where} ORDER BY ${ordem} ${pagina}`, cond.repl);

		// Origem, saldo do fornecedor e moeda das linhas devolvidas, calculados à parte
		const baixas = await comBaixa(linhas.map((l) => Number(l.codigo)));
		const saldos = pedidas.includes('saldo_apos') ? await saldosApos(linhas) : null;
		const mapaMoedas = await moedas(linhas.map((l) => l.moeda_id));
		const data = linhas.map(({ moeda_id: _moeda, indice_moeda: _indice, ...l }, i) => ({
			...l, valor: r2(l.valor), credito: r2(l.credito), debito: r2(l.debito), historico: l.historico || '',
			origem: baixas.has(Number(l.codigo)) ? 'baixa' : credito.ehDeNota(l.historico) ? 'nota' : 'manual',
			moeda: textoMoeda(linhas[i], mapaMoedas),
			...(saldos ? { saldo_apos: saldos.get(Number(l.codigo)) ?? null } : {}),
			...Object.fromEntries(extras.filter((c) => catalogo[c].tipo === 'moeda').map((c) => [`col_${c}`, l[`col_${c}`] === null ? null : r2(l[`col_${c}`])])),
		}));
		res.json({ total, data, resumo: comSomas ? await resumo(q, contagem) : undefined });
	} catch (erro) {
		responderErro(res, erro);
	}
};

/** GET /credito_fornecedor/filtros */
module.exports.filtros = (req, res) => filtros.catalogo(req, res);

/** Fornecedor com o saldo gravado e o saldo pela soma dos lançamentos. */
async function saldoFornecedor(codigo) {
	const [f] = await consultar(`SELECT fo.CODIGO AS codigo, ${filtros.NOME} AS nome, NULLIF(TRIM(fo.NOME_FANTASIA), '') AS fantasia,
		NULLIF(TRIM(fo.CNPJ), '') AS documento, NULLIF(CONCAT_WS('/', NULLIF(TRIM(fo.CIDADE), ''), NULLIF(TRIM(fo.ESTADO), '')), '') AS cidade,
		IF(fo.ATIVO = 'N', 'N', 'S') AS ativo, IFNULL(fo.CREDITO, 0) AS saldo,
		(SELECT IFNULL(SUM(IF(z.CREDITO_DEBITO = 'C', z.VALOR, -z.VALOR)), 0) FROM ${FIN()}.cred_forn z WHERE z.FORNECEDOR = fo.CODIGO) AS saldo_lancamentos,
		(SELECT COUNT(*) FROM ${FIN()}.cred_forn z WHERE z.FORNECEDOR = fo.CODIGO) AS lancamentos
		FROM ${PUB()}.cad_forn fo WHERE fo.CODIGO = :codigo`, { codigo });
	if (!f) return null;
	const saldo = r2(f.saldo), soma = r2(f.saldo_lancamentos);
	return { ...f, saldo, saldo_lancamentos: soma, lancamentos: Number(f.lancamentos), diferenca: r2(saldo - soma) };
}

/** GET /credito_fornecedor/fornecedor/:id — saldo do fornecedor. */
module.exports.fornecedor = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const f = codigo ? await saldoFornecedor(codigo) : null;
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		res.json(f);
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.read = async function (req, res) {
	if (!await permitido(req, res, 'consultar')) return;
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [l] = await credito.lancamentos(null, [codigo]);
		if (!l) return res.status(404).json({ message: 'Lançamento de crédito não encontrado.' });
		const uso = (await credito.usos(null, [codigo])).get(l.codigo);
		const motivo = credito.motivoVinculo(uso);
		const origem = uso.baixas.length ? 'baixa' : credito.ehDeNota(l.historico) ? 'nota' : 'manual';
		const { moeda_id: _moeda, indice_moeda: _indice, ...resto } = l;
		res.json({
			...resto, origem, baixas: uso.baixas, pode_excluir: !motivo, motivo_bloqueio: motivo,
			moeda: textoMoeda(l, await moedas([l.moeda_id])), fornecedor_dados: await saldoFornecedor(l.fornecedor),
		});
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.create = async function (req, res) {
	if (!await permitido(req, res, 'novo')) return;
	try {
		const b = req.body || {};
		const { lancamento, antes, depois } = await credito.lancarManual({
			fornecedor: helper.verificarDecodificarPk(b.fornecedor), tipo: b.tipo, valor: b.valor, historico: b.historico,
		});
		await auditoria.registrar(req, { ...LOG, registroId: lancamento.codigo, acao: 'I', depois: paraLog(lancamento, antes.nome), descricao: rotulo(lancamento) });
		res.status(201).json({ ...lancamento, saldo_anterior: antes.credito, saldo_atual: depois.credito });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.update = async function (req, res) {
	if (!await permitido(req, res, 'alterar')) return;
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const { antes, depois } = await credito.alterarManual(codigo, { historico: (req.body || {}).historico });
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
		const excluidos = await credito.excluirManual(codigos);
		for (const l of excluidos) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: paraLog(l), descricao: rotulo(l) });
		res.json({ message: `${excluidos.length} lançamento(s) de crédito excluído(s). O saldo do fornecedor foi ajustado.` });
	} catch (erro) {
		responderErro(res, erro);
	}
};

module.exports.recalcular = async function (req, res) {
	if (!await helper.verificarPermissao('133.01', req.userId)) {
		return res.status(403).json({ message: `Você não tem permissão para recalcular o crédito dos fornecedores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_RECALCULO} &gt; Marcar Acessar (133.01)</small>` });
	}
	try {
		const fornecedor = Number(helper.verificarDecodificarPk(req.params.fornecedor)) || 0;
		const { antes, depois } = await credito.recalcular(fornecedor);
		await auditoria.registrar(req, { ...LOG_FORNECEDOR, registroId: depois.codigo, acao: 'A', antes: { credito: antes.credito }, depois: { credito: depois.credito }, descricao: `${depois.codigo} - ${depois.nome}: crédito recalculado pelos lançamentos` });
		res.json({ fornecedor: depois.codigo, saldo_anterior: antes.credito, saldo: depois.credito, alterado: antes.credito !== depois.credito });
	} catch (erro) {
		responderErro(res, erro);
	}
};
