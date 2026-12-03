const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const notificacao = require('../../utils/notificacao');
const motor = require('../../services/vendas/comissao_motor');
const dadosMotor = require('../../services/vendas/comissao_motor/dados');
const { empresasComNome } = require('./comissao_gerenciador_filtros');

/*
 * Vendas > Comissões > Gerador de comissões (desktop VENDAS/GeradorComissao.pas, 344; levantamento e decisões em
 * docs/comissoes/levantamento_motor.md). Lista os faturamentos que geram comissão e (re)calcula as comissões pelo motor
 * da API (services/vendas/comissao_motor), com simulação antes de gravar.
 *
 *   GET  /comissao_gerador/opcoes     empresas liberadas ao usuário e os parâmetros do cálculo (abertura da tela)
 *   GET  /comissao_gerador            faturamentos do período (data de saída), server-side, com a comissão gravada hoje
 *   POST /comissao_gerador/simular    { notas | comissoes | filtros, vendedor } atual × novo por nota e vendedor, sem gravar
 *   POST /comissao_gerador/gerar      idem, gravando; até LIMITE_NA_HORA notas na hora, acima em segundo plano (sino)
 *
 * Seleção (decisão 5): `notas` (códigos da grid), `comissoes` (códigos de comis_pgto, o "Recalcular" do Gerenciador de
 * comissões: as notas delas) ou, sem os dois, todas as notas dos `filtros` da tela. Com `vendedor`, só as comissões dele
 * são recalculadas (decisão 6). Permissão 344.01 em tudo (403); só as empresas liberadas ao usuário (filiais.condicao):
 * nota de empresa não liberada fica de fora e, se nenhuma sobrar, 404.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => db_principal.query(sql, { replacements, type: QueryTypes.SELECT });
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;

const PERMISSAO = '344.01';
const CAMINHO_344 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; Comissões &gt; 344 - Gerador de comissões';
const LIMITE_SIMULAR = 3000; // ~25 s de simulação na base dp (3.338 notas em 28 s): abaixo do tempo limite dos proxies
const LIMITE_NA_HORA = 1000;
const MAX_DIAS = 366;

class ErroPedido extends Error {
	constructor(status, message, erros) { super(message); this.status = status; this.erros = erros || [message]; }
}

async function exigir(req, res) {
	if (await helper.verificarPermissao(PERMISSAO, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para gerar comissões.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_344} &gt; Marcar Acessar (344.01)</small>` });
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof ErroPedido) return res.status(erro.status).json({ message: erro.message, erros: erro.erros });
	console.error(`Gerador de comissões (${contexto}):`, erro);
	if (res.headersSent) return undefined;
	return res.status(500).json({ message: 'Não foi possível concluir o gerador de comissões agora. Nada foi gravado nas notas que não terminaram.' });
}

const codigo = (v) => n(helper.verificarDecodificarPk(String(v ?? '').trim()));
const codigos = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map(codigo).filter((x) => Number.isInteger(x) && x > 0))];
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
const dias = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Nota sem pedido de venda (ou devolução): as do modo Faturamentos quando a comissão é sobre o pedido. */
const SEM_PEDIDO = () => `(T.TIPO = 'D' OR NOT EXISTS (SELECT 1 FROM ${PRI()}.pedidos_nf PN WHERE PN.NF = N.CODIGO AND PN.COMP_VEND = 'V'))`;
const NOME_CLIENTE = "COALESCE(NULLIF(TRIM(C.NOME), ''), TRIM(C.APELIDO))";
const PAGA = "(CP.DATA_PGTO > '1900-01-01' OR IFNULL(CP.comis_paga, 0) <> 0)";
const CANCELADA = "(N.CANCELADA = 'S' OR N.SITUACAO_NFE IN ('C', 'D'))";
const FROM = () => `FROM ${PRI()}.cad_nf N
	LEFT JOIN ${PRI()}.cad_nf ND ON ND.CODIGO = N.NF_DEVOLVIDA
	LEFT JOIN ${PRI()}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
	LEFT JOIN ${PRI()}.transacoes D ON D.FILIAL = ND.FILIAL AND D.CODIGO = ND.TRANSACAO
	LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE
	LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'C'`;

const ORDENS = {
	faturamento: 'S.NOME {d}, N.NUMERO_NF {d}', saida: 'N.DATA_SAIDA_ENTRADA {d}, N.NUMERO_NF {d}', emissao: 'N.DATA_EMISSAO {d}, N.NUMERO_NF {d}',
	cliente: `${NOME_CLIENTE} {d}`, empresa: 'N.FILIAL {d}, N.NUMERO_NF {d}', total_nf: 'N.TOTAL_NF {d}', comissao: 'comissao {d}',
};
function ordem(q) {
	let lista = [];
	try { lista = q.ordem ? JSON.parse(q.ordem) : []; } catch (e) { lista = []; }
	const o = (Array.isArray(lista) ? lista : []).find((x) => x && ORDENS[x.campo]);
	const d = o && String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
	return (o ? ORDENS[o.campo] : ORDENS.saida).replace(/\{d\}/g, d);
}

/**
 * Condições da listagem (e do "gerar todas as filtradas"). Período pela data de saída/entrada, como o desktop, obrigatório
 * e de até um ano. Lança ErroPedido 422 com a lista dos problemas.
 */
async function condicoes(req, q, sobrePedido = null) {
	const erros = [];
	const inicio = dataIso(q.data_inicial);
	const fim = dataIso(q.data_final);
	if (!inicio || !fim) erros.push('Informe o período (data de saída/entrada inicial e final).');
	else if (inicio > fim) erros.push('A data inicial é depois da final.');
	else if (dias(inicio, fim) > MAX_DIAS) erros.push('O período pode ter no máximo um ano: divida em partes.');
	const comissao = String(q.comissao || '');
	if (comissao && !['com', 'sem', 'paga', 'sem_paga'].includes(comissao)) erros.push('Filtro de comissão inválido.');
	if (erros.length) throw new ErroPedido(422, erros.join(' '), erros);

	const where = [dadosMotor.CONDICAO_TRANSACAO, 'N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim'];
	// Comissão sobre o pedido: a nota que veio de pedido é recalculada pelo modo Pedidos (decisão 1 do levantamento_pedido.md)
	if (sobrePedido === null ? (await parametros()).sobre_pedido : sobrePedido) where.push(SEM_PEDIDO());
	const repl = { inicio: `${inicio} 00:00:00`, fim: `${fim} 23:59:59` };
	const condFilial = await filiais.condicao(req, 'N.FILIAL');
	if (condFilial) where.push(condFilial.replace(/^ AND /, ''));
	if (n(q.filial)) { where.push('N.FILIAL = :filial'); repl.filial = n(q.filial); }
	const vendedor = codigo(q.vendedor);
	if (vendedor) { where.push(`EXISTS (SELECT 1 FROM ${PRI()}.vend_nf VO WHERE VO.COD_NF = N.CODIGO AND VO.VENDEDOR = :vendedor)`); repl.vendedor = vendedor; }
	const texto = String(q.texto || '').trim().slice(0, 80);
	if (texto) {
		if (/^\d{1,12}$/.test(texto)) { where.push('(N.NUMERO_NF = :numero OR N.CODIGO_CLI_FOR = :numero)'); repl.numero = Number(texto); }
		else { where.push('(C.NOME LIKE :texto OR C.APELIDO LIKE :texto)'); repl.texto = `%${texto}%`; }
	}
	const existe = (cond) => `EXISTS (SELECT 1 FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF = N.CODIGO AND ${cond})`;
	if (comissao === 'com') where.push(existe('CP.COMISSAO <> 0'));
	if (comissao === 'sem') where.push(`NOT ${existe('CP.COMISSAO <> 0')}`);
	if (comissao === 'paga') where.push(existe(PAGA));
	if (comissao === 'sem_paga') where.push(`NOT ${existe(PAGA)}`);
	return { where: where.join(' AND '), repl, vendedor };
}

/** Parâmetros do cálculo que a tela mostra (as colunas que não existirem valem o padrão do desktop). */
async function parametros() {
	const ctx = await dadosMotor.contexto(null);
	const p = ctx.parametros;
	return {
		tipo: p.TIPO_PGTO_COMIS === 'P' ? 'P' : 'F', liberacao: p.LIBER_COMIS || 'AF', faixa: p.COMISSAO_POR_FAIXA_DE_VALOR === 'S',
		regras: ctx.catalogo.regras.length,
		// Comissão sobre o pedido (COMIS_ORC): o modo Pedidos é o padrão e o modo Faturamentos trata só notas sem pedido e devoluções
		sobre_pedido: p.COMIS_ORC === 'S', devolucoes: p.COMISSAO_PEDIDO_FATURAMENTO === 'S',
	};
}

const AVISO_SEM_REGRA = 'Não há regra de comissão cadastrada: o gerador vai remover as comissões não pagas das notas geradas. Cadastre as regras em Vendas > Cadastros > Regras de comissão.';

/** GET /comissao_gerador/opcoes */
module.exports.opcoes = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const [liberadas, empresas, p] = await Promise.all([filiais.permitidas(req), empresasComNome().catch(() => []), parametros()]);
		return res.json({
			empresas: (liberadas === null ? empresas : empresas.filter((e) => liberadas.includes(Number(e.valor)))).map(({ valor, texto }) => ({ valor, texto })),
			parametros: p, avisos: p.regras ? [] : [AVISO_SEM_REGRA], limite_na_hora: LIMITE_NA_HORA, limite: LIMITE_SIMULAR,
		});
	} catch (erro) {
		return responderErro(res, erro, 'opções');
	}
};

/** GET /comissao_gerador */
module.exports.index = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const q = req.query || {};
		const c = await condicoes(req, q);
		const [tot] = await consultar(`SELECT COUNT(*) AS quantidade, IFNULL(SUM(N.TOTAL_NF * IF(T.TIPO = 'D', -1, 1)), 0) AS total_nf ${FROM()} WHERE ${c.where}`, c.repl);
		const total = n(tot && tot.quantidade);
		if (String(q.somente_total) === '1') return res.json({ total });
		const [com] = await consultar(`SELECT IFNULL(SUM(CP.COMISSAO), 0) AS comissao, IFNULL(SUM(IF(${PAGA}, CP.COMISSAO, 0)), 0) AS paga
			FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF IN (SELECT N.CODIGO ${FROM()} WHERE ${c.where})${c.vendedor ? ' AND CP.VEND = :vendedor' : ''}`, c.repl);
		// limit=-1: todos (exportação; o período já é de no máximo um ano)
		const todos = String(q.limit) === '-1';
		const limite = Math.min(Math.max(n(q.limit) || 50, 1), 500);
		const offset = Math.max(n(q.offset), 0);
		const paginacao = todos ? '' : `LIMIT ${limite} OFFSET ${offset}`;
		const filtroVend = c.vendedor ? ' AND CP.VEND = :vendedor' : '';
		const linhas = await consultar(`SELECT N.CODIGO AS codigo, N.FILIAL AS filial,
			TRIM(S.NOME) AS serie, N.NUMERO_NF AS numero_nf, IF(N.DATA_EMISSAO > '1900-01-01', DATE_FORMAT(N.DATA_EMISSAO, '%Y-%m-%d'), NULL) AS emissao,
			IF(N.DATA_SAIDA_ENTRADA > '1900-01-01', DATE_FORMAT(N.DATA_SAIDA_ENTRADA, '%Y-%m-%d'), NULL) AS saida,
			N.CODIGO_CLI_FOR AS cliente, N.CLI_FOR AS cli_for, ${NOME_CLIENTE} AS cliente_nome, TRIM(C.APELIDO) AS cliente_fantasia,
			TRIM(T.NOME) AS transacao, T.TIPO AS transacao_tipo, N.NF_DEVOLVIDA AS nf_devolvida, IF(${CANCELADA}, 'S', 'N') AS cancelada,
			N.TOTAL_NF AS total_nf, N.TOTAL_PRODUTOS AS total_produtos, N.TOTAL_SERVICOS AS total_servicos,
			(SELECT GROUP_CONCAT(DISTINCT COALESCE(NULLIF(TRIM(V.APELIDO), ''), TRIM(V.NOME)) ORDER BY VO.SEQ SEPARATOR ', ')
				FROM ${PRI()}.vend_nf VO LEFT JOIN ${PUB()}.cad_vend V ON V.CODIGO = VO.VENDEDOR WHERE VO.COD_NF = N.CODIGO) AS vendedores,
			(SELECT COUNT(*) FROM ${PRI()}.vend_nf VO WHERE VO.COD_NF = N.CODIGO) AS qtde_vendedores,
			(SELECT IFNULL(SUM(CP.COMISSAO), 0) FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF = N.CODIGO${filtroVend}) AS comissao,
			(SELECT COUNT(*) FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF = N.CODIGO AND CP.COMISSAO <> 0${filtroVend}) AS comissoes,
			(SELECT COUNT(*) FROM ${PRI()}.comis_pgto CP WHERE CP.COD_NF = N.CODIGO AND ${PAGA}${filtroVend}) AS pagas
			${FROM()} WHERE ${c.where} ORDER BY ${ordem(q)} ${paginacao}`, c.repl);
		// Nome da empresa pelo mesmo critério do filtro (parâmetro EXIBIR_NOME_FILIAL)
		const [p, empresas] = await Promise.all([parametros(), empresasComNome().catch(() => [])]);
		const nomeEmpresa = new Map(empresas.map((e) => [n(e.valor), e.nome]));
		return res.json({
			total,
			totais: { quantidade: total, total_nf: r2(tot.total_nf), comissao: r2(com && com.comissao), paga: r2(com && com.paga) },
			parametros: p,
			avisos: p.regras ? [] : [AVISO_SEM_REGRA],
			data: linhas.map((l) => ({
				...l, empresa: nomeEmpresa.get(n(l.filial)) || `Empresa ${l.filial}`, id: helper.verificarCodificarPk(l.codigo), codigo: helper.verificarCodificarPk(l.codigo),
				devolucao: l.transacao_tipo === 'D', total_nf: r2(l.total_nf), total_produtos: r2(l.total_produtos), total_servicos: r2(l.total_servicos),
				comissao: r2(l.comissao), comissoes: n(l.comissoes), pagas: n(l.pagas), qtde_vendedores: n(l.qtde_vendedores),
			})),
		});
	} catch (erro) {
		return responderErro(res, erro, 'listagem');
	}
};

/**
 * Notas do pedido (simular/gerar): as da grid, as das comissões do Gerenciador ou as dos filtros. Só as empresas
 * liberadas; ErroPedido 422 sem seleção ou acima do limite, 404 se nenhuma estiver visível.
 */
async function notasDoPedido(req, corpo) {
	const condFilial = await filiais.condicao(req, 'N.FILIAL');
	let lista = [];
	if (corpo.notas !== undefined && corpo.notas !== null && corpo.notas !== '') {
		const pedidas = codigos(corpo.notas);
		if (!pedidas.length) throw new ErroPedido(422, 'Marque ao menos um faturamento.');
		if (pedidas.length > LIMITE_SIMULAR) throw new ErroPedido(422, `Marque no máximo ${LIMITE_SIMULAR.toLocaleString('pt-BR')} faturamentos por vez.`);
		lista = (await consultar(`SELECT N.CODIGO AS codigo FROM ${PRI()}.cad_nf N WHERE N.CODIGO IN (:pedidas)${condFilial}`, { pedidas })).map((x) => n(x.codigo));
	} else if (corpo.comissoes !== undefined && corpo.comissoes !== null && corpo.comissoes !== '') {
		const pedidas = codigos(corpo.comissoes);
		if (!pedidas.length) throw new ErroPedido(422, 'Marque ao menos uma comissão.');
		if (pedidas.length > LIMITE_SIMULAR) throw new ErroPedido(422, `Marque no máximo ${LIMITE_SIMULAR.toLocaleString('pt-BR')} comissões por vez.`);
		lista = (await consultar(`SELECT DISTINCT N.CODIGO AS codigo FROM ${PRI()}.comis_pgto CP JOIN ${PRI()}.cad_nf N ON N.CODIGO = CP.COD_NF
			WHERE CP.CODIGO IN (:pedidas)${condFilial}`, { pedidas })).map((x) => n(x.codigo));
	} else {
		const c = await condicoes(req, corpo.filtros || {});
		const [t] = await consultar(`SELECT COUNT(*) AS q ${FROM()} WHERE ${c.where}`, c.repl);
		if (n(t && t.q) > LIMITE_SIMULAR) {
			throw new ErroPedido(422, `Os filtros trazem ${n(t.q).toLocaleString('pt-BR')} faturamentos: o máximo por vez é ${LIMITE_SIMULAR.toLocaleString('pt-BR')}. Diminua o período ou escolha um vendedor ou uma empresa.`);
		}
		lista = (await consultar(`SELECT N.CODIGO AS codigo ${FROM()} WHERE ${c.where} ORDER BY N.FILIAL, N.SERIE, N.NUMERO_NF`, c.repl)).map((x) => n(x.codigo));
	}
	if (!lista.length) throw new ErroPedido(404, 'Nenhum faturamento encontrado (ou eles são de empresas que não estão liberadas para você).');
	return lista;
}

/** Vendedor do recálculo (decisão 6): o informado ou 0 (todos). */
const vendedorDoPedido = (corpo) => codigo(corpo.vendedor);

/** Acrescenta ao resultado do motor os nomes de cliente e vendedores e a diferença de cada nota. */
async function detalhar(resultado) {
	const notas = resultado.notas || [];
	const codigosNotas = notas.map((x) => n(x.nota));
	const cab = codigosNotas.length ? await consultar(`SELECT N.CODIGO AS codigo, ${NOME_CLIENTE} AS cliente_nome, N.FILIAL AS filial, TRIM(S.NOME) AS serie,
		N.NUMERO_NF AS numero_nf, IF(N.DATA_SAIDA_ENTRADA > '1900-01-01', DATE_FORMAT(N.DATA_SAIDA_ENTRADA, '%Y-%m-%d'), NULL) AS saida
		FROM ${PRI()}.cad_nf N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.SERIE LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'C'
		WHERE N.CODIGO IN (:lista)`, { lista: codigosNotas }) : [];
	const porNota = new Map(cab.map((c) => [n(c.codigo), c]));
	const vends = [...new Set(notas.flatMap((x) => (x.vendedores || []).map((v) => n(v.vendedor))))];
	const nomes = vends.length ? new Map((await consultar(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(APELIDO), ''), TRIM(NOME)) AS nome FROM ${PUB()}.cad_vend WHERE CODIGO IN (:vends)`,
		{ vends })).map((v) => [n(v.codigo), v.nome])) : new Map();
	const saida = notas.map((x) => {
		const c = porNota.get(n(x.nota)) || {};
		const vendedores = (x.vendedores || []).map((v) => ({
			vendedor: n(v.vendedor), nome: nomes.get(n(v.vendedor)) || `Colaborador ${v.vendedor}`,
			atual: { linhas: n(v.atual.linhas), base: r2(v.atual.base), comissao: r2(v.atual.comissao) },
			novo: { linhas: n(v.novo.linhas), base: r2(v.novo.base), comissao: r2(v.novo.comissao) },
			diferenca: r2(n(v.novo.comissao) - n(v.atual.comissao)),
		}));
		const diferenca = r2(vendedores.reduce((s, v) => s + v.diferenca, 0));
		const mudou = vendedores.some((v) => Math.abs(v.diferenca) >= 0.005 || Math.abs(v.novo.base - v.atual.base) >= 0.005 || v.novo.linhas !== v.atual.linhas);
		return {
			id: helper.verificarCodificarPk(x.nota), filial: n(c.filial || x.filial), serie: c.serie || '', numero_nf: c.numero_nf || null, saida: c.saida || null,
			numero: x.numero, cliente: n(x.cliente), cliente_nome: c.cliente_nome || '', situacao: x.situacao, motivo: x.motivo || '',
			vendedores, diferenca, mudou, creditos: (x.creditos || []).length,
		};
	});
	const r = resultado.resumo || {};
	return {
		resumo: {
			total: n(r.total), situacoes: r.situacoes || {}, comissao_atual: r2(r.comissao_atual), comissao_nova: r2(r.comissao_nova),
			diferenca: r2(n(r.comissao_nova) - n(r.comissao_atual)), com_diferenca: saida.filter((x) => x.mudou).length,
		},
		notas: saida,
	};
}

const temValor = (v) => v !== undefined && v !== null && v !== '';

function corpoDe(req) {
	const corpo = req.body && typeof req.body === 'object' ? req.body : {};
	return corpo;
}

/** POST /comissao_gerador/simular */
module.exports.simular = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const corpo = corpoDe(req);
		// "Recalcular" do Gerenciador com a comissão sobre o pedido: as notas que vieram de pedido recalculam pelo pedido (decisão 11)
		if (temValor(corpo.comissoes) && (await parametros()).sobre_pedido) return require('./comissao_gerador_pedido').simular(req, res);
		const notas = await notasDoPedido(req, corpo);
		const resultado = await motor.gerar({ notas, vendedor: vendedorDoPedido(corpo), simular: true });
		return res.json({ ...(await detalhar(resultado)), parametros: await parametros(), limite_na_hora: LIMITE_NA_HORA });
	} catch (erro) {
		return responderErro(res, erro, 'simular');
	}
};

const textoSituacoes = (s) => {
	const rotulos = { gerada: 'gerada(s)', paga: 'com comissão já paga (sem mudança)', cancelada: 'cancelada(s)', sem_comissao: 'sem comissão pela transação',
		data_invalida: 'com data inválida', nao_encontrada: 'não encontrada(s)', bloqueada: 'bloqueada(s) por crédito já usado numa baixa' };
	return Object.entries(s || {}).map(([k, v]) => `${v} ${rotulos[k] || k}`).join(', ');
};

/** POST /comissao_gerador/gerar */
module.exports.gerar = async function (req, res) {
	try {
		if (!(await exigir(req, res))) return;
		const corpo = corpoDe(req);
		if (temValor(corpo.comissoes) && (await parametros()).sobre_pedido) return require('./comissao_gerador_pedido').gerar(req, res);
		const notas = await notasDoPedido(req, corpo);
		const vendedor = vendedorDoPedido(corpo);
		if (notas.length <= LIMITE_NA_HORA) {
			const resultado = await motor.gerar({ notas, vendedor, req });
			const d = await detalhar(resultado);
			return res.json({ ...d, segundo_plano: false, message: `Comissões geradas: ${textoSituacoes(d.resumo.situacoes)}.` });
		}
		const usuario = n(req.userId);
		const titulo = `Gerador de comissões: ${notas.length.toLocaleString('pt-BR')} faturamentos`;
		const id = await notificacao.criar(usuario, {
			tipo: 'PROCESSAMENTO', titulo, situacao: 'P', link: 'sales/commission_generator',
			mensagem: `Em processamento${vendedor ? ` (só o vendedor ${vendedor})` : ''}. Cada faturamento é gravado à parte: as comissões das notas já processadas valem mesmo se a rotina parar.`,
		});
		res.status(202).json({
			segundo_plano: true, notificacao: id,
			message: `São ${notas.length.toLocaleString('pt-BR')} faturamentos: a geração foi para segundo plano. O sino avisa quando terminar.`,
		});
		setImmediate(async () => {
			try {
				const resultado = await motor.gerar({ notas, vendedor, req });
				const r = resultado.resumo;
				await notificacao.concluir(id, {
					situacao: 'C', titulo: `${titulo}: concluído`,
					mensagem: `${textoSituacoes(r.situacoes)}. Comissão antes R$ ${r2(r.comissao_atual).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}, depois R$ ${r2(r.comissao_nova).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`,
				});
			} catch (erro) {
				console.error('Gerador de comissões (segundo plano):', erro);
				await notificacao.concluir(id, {
					situacao: 'E', titulo: `${titulo}: interrompido`,
					mensagem: 'A geração parou com erro. As notas já processadas ficaram gravadas; rode o gerador de novo para as demais (as já geradas são recalculadas sem duplicar).',
				}).catch((e) => console.error('Gerador de comissões (notificação):', e));
			}
		});
		return undefined;
	} catch (erro) {
		return responderErro(res, erro, 'gerar');
	}
};

module.exports._interno = {
	condicoes, notasDoPedido, detalhar, ordem, LIMITE_NA_HORA, LIMITE_SIMULAR, PERMISSAO, MAX_DIAS,
	// Usados pelo modo Pedidos (comissao_gerador_pedido.js)
	exigir, responderErro, ErroPedido, parametros, codigo, codigos, dataIso, dias, textoSituacoes, temValor, corpoDe, NOME_CLIENTE, PAGA,
};
