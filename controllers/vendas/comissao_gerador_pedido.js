const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const notificacao = require('../../utils/notificacao');
const motorPedido = require('../../services/vendas/comissao_motor/pedido');
const { empresasComNome } = require('./comissao_gerenciador_filtros');
const gerador = require('./comissao_gerador');

/*
 * Vendas > Comissões > Gerador de comissões, modo Pedidos (desktop VENDAS/GeradorComisOrca.pas, 344; levantamento e
 * decisões em docs/comissoes/levantamento_pedido.md). Com a comissão sobre o pedido (COMIS_ORC = S), recalcula a comissão
 * dos itens de cada pedido e a leva às notas dele pelo motor do pedido (services/vendas/comissao_motor/pedido.js).
 *
 *   GET  /comissao_gerador/pedidos           pedidos do período (data de baixa), server-side, com a comissão gravada hoje
 *   POST /comissao_gerador/pedidos/simular   { pedidos | comissoes | filtros, vendedor } atual × novo, sem gravar
 *   POST /comissao_gerador/pedidos/gerar     idem, gravando; até LIMITE_NA_HORA pedidos na hora, acima em segundo plano
 *
 * Seleção: `pedidos` (códigos da grid), `comissoes` (códigos de comis_pgto, o "Recalcular" do Gerenciador: os pedidos das
 * notas delas, e as notas sem pedido pelo motor do faturamento) ou os `filtros` da tela (com "Buscar faturamentos de
 * devolução" ligado, também as devoluções do período — decisão 8). Permissão 344.01 (403); só as empresas liberadas.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const g = gerador._interno;

const SITUACOES = ['AP', 'AI', 'FP', 'FI', 'BM'];
const ROTULO_SITUACAO = { AP: 'Aprovado', AI: 'Aprovado', FP: 'Faturado parcial', FI: 'Faturado', BM: 'Baixado manualmente' };
const COMISSOES = ['com', 'sem', 'paga', 'sem_paga'];

const FROM = () => `FROM ${PRI()}.cad_orca CO LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = CO.CLIENTE`;
const NOTAS_DO_PEDIDO = () => `SELECT PN.NF FROM ${PRI()}.pedidos_nf PN WHERE PN.PEDIDO = CO.CODIGO AND PN.COMP_VEND = 'V'`;
const PAGA = "(CP.DATA_PGTO > '1900-01-01' OR IFNULL(CP.comis_paga, 0) <> 0)";

const ORDENS = {
	pedido: 'CO.CODIGO {d}', baixa: 'CO.DATA_BAIXA {d}, CO.CODIGO {d}', cliente: `${g.NOME_CLIENTE} {d}`, empresa: 'CO.FILIAL {d}, CO.CODIGO {d}',
	total: 'CO.TOTAL_GERAL {d}', comissao: 'comissao {d}',
};
function ordem(q) {
	let lista = [];
	try { lista = q.ordem ? JSON.parse(q.ordem) : []; } catch (e) { lista = []; }
	const o = (Array.isArray(lista) ? lista : []).find((x) => x && ORDENS[x.campo]);
	const d = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
	return (o ? ORDENS[o.campo] : ORDENS.baixa).replace(/\{d\}/g, d);
}

/** Condições da listagem: período pela data de baixa (obrigatório, até um ano — decisão 2). ErroPedido 422 com os problemas. */
async function condicoes(req, q) {
	const erros = [];
	const inicio = g.dataIso(q.data_inicial);
	const fim = g.dataIso(q.data_final);
	if (!inicio || !fim) erros.push('Informe o período (data de baixa do pedido inicial e final).');
	else if (inicio > fim) erros.push('A data inicial é depois da final.');
	else if (g.dias(inicio, fim) > g.MAX_DIAS) erros.push('O período pode ter no máximo um ano: divida em partes.');
	const comissao = String(q.comissao || '');
	if (comissao && !COMISSOES.includes(comissao)) erros.push('Filtro de comissão inválido.');
	if (erros.length) throw new g.ErroPedido(422, erros.join(' '), erros);

	const where = ['CO.SITUACAO IN (:situacoes)', 'CO.CODIGO <> 0', 'CO.DATA_BAIXA BETWEEN :inicio AND :fim'];
	const repl = { situacoes: SITUACOES, inicio: `${inicio} 00:00:00`, fim: `${fim} 23:59:59` };
	const condFilial = await filiais.condicao(req, 'CO.FILIAL');
	if (condFilial) where.push(condFilial.replace(/^ AND /, ''));
	if (n(q.filial)) { where.push('CO.FILIAL = :filial'); repl.filial = n(q.filial); }
	const vendedor = g.codigo(q.vendedor);
	if (vendedor) { where.push(`EXISTS (SELECT 1 FROM ${PRI()}.vend_orca VO WHERE VO.ORCAMENTO = CO.CODIGO AND VO.VENDEDOR = :vendedor)`); repl.vendedor = vendedor; }
	const texto = String(q.texto || '').trim().slice(0, 80);
	if (texto) {
		if (/^\d{1,12}$/.test(texto)) { where.push('(CO.CODIGO = :numero OR CO.CLIENTE = :numero)'); repl.numero = Number(texto); }
		else { where.push('(C.NOME LIKE :texto OR C.APELIDO LIKE :texto)'); repl.texto = `%${texto}%`; }
	}
	const filtroVend = vendedor ? ' AND CP.VEND = :vendedor' : '';
	const comGerada = `EXISTS (SELECT 1 FROM ${PRI()}.comis_gerorca CG WHERE CG.COD_PED = CO.CODIGO AND CG.TIPO IN ('P', 'S') AND CG.COMISSAO <> 0${vendedor ? ' AND CG.VEND = :vendedor' : ''})`;
	const comPaga = `EXISTS (SELECT 1 FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF IN (${NOTAS_DO_PEDIDO()}) AND ${PAGA}${filtroVend})`;
	if (comissao === 'com') where.push(comGerada);
	if (comissao === 'sem') where.push(`NOT ${comGerada}`);
	if (comissao === 'paga') where.push(comPaga);
	if (comissao === 'sem_paga') where.push(`NOT ${comPaga}`);
	return { where: where.join(' AND '), repl, vendedor, inicio, fim };
}

/** Devoluções do período que entram na geração (decisão 8), nas empresas liberadas e no filtro de empresa/vendedor. */
async function devolucoesDoPeriodo(req, c, filtros, p) {
	if (!p.devolucoes) return [];
	const liberadas = await filiais.permitidas(req);
	let lista = liberadas === null ? null : liberadas.map(Number);
	if (n(filtros.filial)) lista = (lista || [n(filtros.filial)]).filter((f) => f === n(filtros.filial));
	return (await motorPedido.listarDevolucoes({ inicio: c.inicio, fim: c.fim, vendedor: c.vendedor, filiais: lista })).map((x) => n(x.codigo));
}

/** GET /comissao_gerador/pedidos */
module.exports.index = async function (req, res) {
	try {
		if (!(await g.exigir(req, res))) return;
		const q = req.query || {};
		const c = await condicoes(req, q);
		const [tot] = await consultar(`SELECT COUNT(*) AS quantidade, IFNULL(SUM(CO.TOTAL_GERAL), 0) AS total ${FROM()} WHERE ${c.where}`, c.repl);
		const total = n(tot && tot.quantidade);
		if (String(q.somente_total) === '1') return res.json({ total });
		const filtroCg = c.vendedor ? ' AND CG.VEND = :vendedor' : '';
		const filtroCp = c.vendedor ? ' AND CP.VEND = :vendedor' : '';
		const [com] = await consultar(`SELECT
			(SELECT IFNULL(SUM(CG.COMISSAO), 0) FROM ${PRI()}.comis_gerorca CG WHERE CG.TIPO IN ('P', 'S')${filtroCg} AND CG.COD_PED IN (SELECT CO.CODIGO ${FROM()} WHERE ${c.where})) AS comissao,
			(SELECT IFNULL(SUM(CP.COMISSAO), 0) FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF IN (SELECT PN.NF FROM ${PRI()}.pedidos_nf PN WHERE PN.COMP_VEND = 'V'
				AND PN.PEDIDO IN (SELECT CO.CODIGO ${FROM()} WHERE ${c.where}))${filtroCp}) AS comissao_notas`, c.repl);
		const todos = String(q.limit) === '-1';
		const limite = Math.min(Math.max(n(q.limit) || 50, 1), 500);
		const offset = Math.max(n(q.offset), 0);
		const linhas = await consultar(`SELECT CO.CODIGO AS codigo, CO.FILIAL AS filial, CO.SITUACAO AS situacao,
			IF(CO.DATA_BAIXA > '1900-01-01', DATE_FORMAT(CO.DATA_BAIXA, '%Y-%m-%d'), NULL) AS baixa,
			CO.CLIENTE AS cliente, ${g.NOME_CLIENTE} AS cliente_nome, TRIM(C.APELIDO) AS cliente_fantasia, CO.TOTAL_GERAL AS total,
			(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(V.APELIDO), ''), TRIM(V.NOME)) ORDER BY VO.SEQ SEPARATOR ', ')
				FROM ${PRI()}.vend_orca VO LEFT JOIN ${PUB()}.cad_vend V ON V.CODIGO = VO.VENDEDOR WHERE VO.ORCAMENTO = CO.CODIGO) AS vendedores,
			(SELECT COUNT(*) FROM ${PRI()}.vend_orca VO WHERE VO.ORCAMENTO = CO.CODIGO) AS qtde_vendedores,
			(SELECT GROUP_CONCAT(CONCAT(TRIM(S.NOME), ' ', N.NUMERO_NF) ORDER BY N.NUMERO_NF SEPARATOR ', ') FROM ${PRI()}.pedidos_nf PN
				JOIN ${PRI()}.cad_nf N ON N.CODIGO = PN.NF LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
				WHERE PN.PEDIDO = CO.CODIGO AND PN.COMP_VEND = 'V') AS notas,
			(SELECT COUNT(*) FROM ${PRI()}.pedidos_nf PN WHERE PN.PEDIDO = CO.CODIGO AND PN.COMP_VEND = 'V') AS qtde_notas,
			(SELECT IFNULL(SUM(CG.COMISSAO), 0) FROM ${PRI()}.comis_gerorca CG WHERE CG.COD_PED = CO.CODIGO AND CG.TIPO IN ('P', 'S')${filtroCg}) AS comissao,
			(SELECT IFNULL(SUM(CP.COMISSAO), 0) FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF IN (${NOTAS_DO_PEDIDO()})${filtroCp}) AS comissao_notas,
			(SELECT COUNT(*) FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF IN (${NOTAS_DO_PEDIDO()}) AND ${PAGA}${filtroCp}) AS pagas
			${FROM()} WHERE ${c.where} ORDER BY ${ordem(q)} ${todos ? '' : `LIMIT ${limite} OFFSET ${offset}`}`, c.repl);
		const [p, empresas] = await Promise.all([g.parametros(), empresasComNome().catch(() => [])]);
		const nomeEmpresa = new Map(empresas.map((e) => [n(e.valor), e.nome]));
		const devolucoes = p.devolucoes ? (await devolucoesDoPeriodo(req, c, q, p)).length : 0;
		return res.json({
			total, devolucoes,
			totais: { quantidade: total, total: r2(tot.total), comissao: r2(com && com.comissao), comissao_notas: r2(com && com.comissao_notas) },
			parametros: p,
			data: linhas.map((l) => ({
				...l, empresa: nomeEmpresa.get(n(l.filial)) || `Empresa ${l.filial}`, id: helper.verificarCodificarPk(l.codigo), pedido: n(l.codigo),
				codigo: helper.verificarCodificarPk(l.codigo), situacao_texto: ROTULO_SITUACAO[String(l.situacao || '').trim()] || l.situacao, total: r2(l.total),
				comissao: r2(l.comissao), comissao_notas: r2(l.comissao_notas), pagas: n(l.pagas), qtde_vendedores: n(l.qtde_vendedores), qtde_notas: n(l.qtde_notas),
			})),
		});
	} catch (erro) {
		return g.responderErro(res, erro, 'listagem de pedidos');
	}
};

/**
 * O que processar: { pedidos, notas (pelo motor do faturamento: devoluções do período ou notas sem pedido do "Recalcular") }.
 * Só as empresas liberadas; 422 sem seleção ou acima do limite; 404 se nada estiver visível.
 */
async function selecao(req, corpo, p) {
	const condPedido = await filiais.condicao(req, 'CO.FILIAL');
	const condNota = await filiais.condicao(req, 'N.FILIAL');
	const limite = g.LIMITE_SIMULAR;
	let pedidos = [];
	let notas = [];
	if (g.temValor(corpo.pedidos)) {
		const pedidas = g.codigos(corpo.pedidos);
		if (!pedidas.length) throw new g.ErroPedido(422, 'Marque ao menos um pedido.');
		if (pedidas.length > limite) throw new g.ErroPedido(422, `Marque no máximo ${limite.toLocaleString('pt-BR')} pedidos por vez.`);
		pedidos = (await consultar(`SELECT CO.CODIGO AS codigo FROM ${PRI()}.cad_orca CO WHERE CO.CODIGO IN (:pedidas)${condPedido}`, { pedidas })).map((x) => n(x.codigo));
	} else if (g.temValor(corpo.comissoes)) {
		const pedidas = g.codigos(corpo.comissoes);
		if (!pedidas.length) throw new g.ErroPedido(422, 'Marque ao menos uma comissão.');
		if (pedidas.length > limite) throw new g.ErroPedido(422, `Marque no máximo ${limite.toLocaleString('pt-BR')} comissões por vez.`);
		// Nota que veio de pedido (pedidos_nf de venda) recalcula pelo pedido; devolução e nota sem pedido, pelo faturamento
		const linhas = await consultar(`SELECT DISTINCT N.CODIGO AS nota, IF(T.TIPO = 'D', 0, IFNULL(PN.PEDIDO, 0)) AS pedido
			FROM ${PRI()}.comis_pgto CP JOIN ${PRI()}.cad_nf N ON N.CODIGO = CP.COD_NF
			LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
			LEFT JOIN ${PRI()}.pedidos_nf PN ON PN.NF = N.CODIGO AND PN.COMP_VEND = 'V'
			WHERE CP.CODIGO IN (:pedidas)${condNota}`, { pedidas });
		pedidos = [...new Set(linhas.map((x) => n(x.pedido)).filter(Boolean))];
		notas = [...new Set(linhas.filter((x) => !n(x.pedido)).map((x) => n(x.nota)))];
	} else {
		const filtros = corpo.filtros || {};
		const c = await condicoes(req, filtros);
		const [t] = await consultar(`SELECT COUNT(*) AS q ${FROM()} WHERE ${c.where}`, c.repl);
		if (n(t && t.q) > limite) {
			throw new g.ErroPedido(422, `Os filtros trazem ${n(t.q).toLocaleString('pt-BR')} pedidos: o máximo por vez é ${limite.toLocaleString('pt-BR')}. Diminua o período ou escolha um vendedor ou uma empresa.`);
		}
		pedidos = (await consultar(`SELECT CO.CODIGO AS codigo ${FROM()} WHERE ${c.where} ORDER BY CO.DATA_BAIXA, CO.CODIGO`, c.repl)).map((x) => n(x.codigo));
		notas = await devolucoesDoPeriodo(req, c, filtros, p);
	}
	if (!pedidos.length && !notas.length) throw new g.ErroPedido(404, 'Nenhum pedido encontrado (ou eles são de empresas que não estão liberadas para você).');
	return { pedidos, notas };
}

/** Nomes de vendedores, clientes e notas para a janela da simulação (atual × novo por pedido e vendedor). */
async function detalhar(resultado) {
	const pedidos = resultado.pedidos || [];
	const vends = [...new Set(pedidos.flatMap((p) => [...(p.vendedores || []), ...(p.notas || []).flatMap((x) => x.vendedores || [])].map((v) => n(v.vendedor))))];
	const nomes = vends.length ? new Map((await consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) AS nome FROM ${PUB()}.cad_vend WHERE CODIGO IN (:vends)`,
		{ vends })).map((v) => [n(v.codigo), v.nome])) : new Map();
	const nome = (v) => nomes.get(n(v)) || `Colaborador ${v}`;
	const vendedor = (v) => ({
		vendedor: n(v.vendedor), nome: nome(v.vendedor),
		atual: { linhas: n(v.atual.linhas), base: r2(v.atual.base), comissao: r2(v.atual.comissao) },
		novo: { linhas: n(v.novo.linhas), base: r2(v.novo.base), comissao: r2(v.novo.comissao) },
		diferenca: r2(n(v.novo.comissao) - n(v.atual.comissao)),
	});
	// A comissão a pagar (das notas) por vendedor, somada nas notas do pedido
	const aPagar = (p) => {
		const m = new Map();
		for (const x of p.notas || []) {
			for (const v of x.vendedores || []) {
				const a = m.get(n(v.vendedor)) || { vendedor: n(v.vendedor), atual: { linhas: 0, base: 0, comissao: 0 }, novo: { linhas: 0, base: 0, comissao: 0 } };
				for (const lado of ['atual', 'novo']) for (const k of ['linhas', 'base', 'comissao']) a[lado][k] += n(v[lado][k]);
				m.set(n(v.vendedor), a);
			}
		}
		return [...m.values()].map(vendedor);
	};
	const avisos = motorPedido.AVISOS;
	const saida = pedidos.map((p) => {
		const vendedores = aPagar(p);
		const doPedido = (p.vendedores || []).map(vendedor);
		const mudou = vendedores.some((v) => Math.abs(v.diferenca) >= 0.005 || Math.abs(v.novo.base - v.atual.base) >= 0.005)
			|| doPedido.some((v) => Math.abs(v.diferenca) >= 0.005);
		return {
			id: helper.verificarCodificarPk(p.pedido), pedido: n(p.pedido), filial: n(p.filial), cliente: n(p.cliente), cliente_nome: p.cliente_nome || '',
			baixa: p.data_baixa || null, situacao: p.situacao, motivo: p.motivo || '', avisos: (p.avisos || []).map((a) => avisos[a] || a),
			vendedores, vendedores_pedido: doPedido, diferenca: r2(vendedores.reduce((s, v) => s + v.diferenca, 0)), mudou,
			notas: (p.notas || []).map((x) => ({ nota: helper.verificarCodificarPk(x.nota), numero: x.numero, situacao: x.situacao, motivo: x.motivo || '' })),
		};
	});
	const notas = resultado.devolucoes ? (await g.detalhar(resultado.devolucoes)).notas : [];
	const r = resultado.resumo || {};
	return {
		modo: 'pedidos',
		resumo: {
			total: n(r.total), situacoes: r.situacoes || {}, notas: n(r.notas), devolucoes: n(r.devolucoes),
			comissao_atual: r2(r.comissao_atual), comissao_nova: r2(r.comissao_nova), diferenca: r2(r.diferenca),
			pedido_atual: r2(r.pedido_atual), pedido_novo: r2(r.pedido_novo),
			com_diferenca: saida.filter((x) => x.mudou).length + notas.filter((x) => x.mudou).length,
		},
		pedidos: saida, notas,
	};
}

const vendedorDe = (corpo) => g.codigo(corpo.vendedor);

/** POST /comissao_gerador/pedidos/simular (e o "Recalcular" do Gerenciador com a comissão sobre o pedido) */
module.exports.simular = async function (req, res) {
	try {
		if (!(await g.exigir(req, res))) return;
		const corpo = g.corpoDe(req);
		const p = await g.parametros();
		const sel = await selecao(req, corpo, p);
		const resultado = await motorPedido.gerarPedidos({ pedidos: sel.pedidos, devolucoes: sel.notas, vendedor: vendedorDe(corpo), simular: true });
		return res.json({ ...(await detalhar(resultado)), parametros: p, limite_na_hora: g.LIMITE_NA_HORA });
	} catch (erro) {
		return g.responderErro(res, erro, 'simular pedidos');
	}
};

const ROTULOS = {
	gerada: 'gerado(s)', paga: 'com comissão já paga (sem mudança)', sem_vendedor: 'sem vendedores gravados (sem mudança)', nao_encontrada: 'não encontrado(s)',
	bloqueada: 'bloqueado(s) por crédito já usado numa baixa',
};
const textoSituacoes = (s) => Object.entries(s || {}).map(([k, v]) => `${v} ${ROTULOS[k] || k}`).join(', ');
const textoResultado = (r) => `Pedidos: ${textoSituacoes(r.situacoes) || 'nenhum'}${n(r.devolucoes) ? `; ${n(r.devolucoes)} faturamento(s) sem pedido ou devolução recalculado(s)` : ''}.`;

/** POST /comissao_gerador/pedidos/gerar */
module.exports.gerar = async function (req, res) {
	try {
		if (!(await g.exigir(req, res))) return;
		const corpo = g.corpoDe(req);
		const p = await g.parametros();
		const sel = await selecao(req, corpo, p);
		const vendedor = vendedorDe(corpo);
		const quantidade = sel.pedidos.length + sel.notas.length;
		if (quantidade <= g.LIMITE_NA_HORA) {
			const resultado = await motorPedido.gerarPedidos({ pedidos: sel.pedidos, devolucoes: sel.notas, vendedor, req });
			const d = await detalhar(resultado);
			return res.json({ ...d, segundo_plano: false, message: `Comissões geradas. ${textoResultado(d.resumo)}` });
		}
		const usuario = n(req.userId);
		const titulo = `Gerador de comissões: ${sel.pedidos.length.toLocaleString('pt-BR')} pedidos`;
		const id = await notificacao.criar(usuario, {
			tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link: 'sales/commission_generator',
			mensagem: `Em processamento${vendedor ? ` (só o vendedor ${vendedor})` : ''}. Cada pedido é gravado à parte: os já processados valem mesmo se a rotina parar.`,
		});
		res.status(202).json({
			segundo_plano: true, notificacao: id,
			message: `São ${sel.pedidos.length.toLocaleString('pt-BR')} pedidos${sel.notas.length ? ` e ${sel.notas.length.toLocaleString('pt-BR')} devoluções` : ''}: a geração foi para segundo plano. O sino avisa quando terminar.`,
		});
		setImmediate(async () => {
			try {
				const resultado = await motorPedido.gerarPedidos({ pedidos: sel.pedidos, devolucoes: sel.notas, vendedor, req });
				const r = resultado.resumo;
				await notificacao.concluir(id, {
					situacao: 'C', titulo: `${titulo}: concluído`,
					mensagem: `${textoResultado(r)} Comissão a pagar antes R$ ${r2(r.comissao_atual).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}, depois R$ ${r2(r.comissao_nova).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`,
				});
			} catch (erro) {
				console.error('Gerador de comissões, pedidos (segundo plano):', erro);
				await notificacao.concluir(id, {
					situacao: 'E', titulo: `${titulo}: interrompido`,
					mensagem: 'A geração parou com erro. Os pedidos já processados ficaram gravados; rode o gerador de novo para os demais (os já gerados são recalculados sem duplicar).',
				}).catch((e) => console.error('Gerador de comissões (notificação):', e));
			}
		});
		return undefined;
	} catch (erro) {
		return g.responderErro(res, erro, 'gerar pedidos');
	}
};

module.exports._interno = { condicoes, selecao, detalhar, ordem, SITUACOES };
